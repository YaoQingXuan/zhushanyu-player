import fs from 'node:fs'
import path from 'node:path'
import { protocol } from 'electron'

const MIME_MAP: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.aac': 'audio/aac'
}

/**
 * Must be called BEFORE app.whenReady()
 */
export function registerLocalAudioScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'local-audio',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
        bypassCSP: true
      }
    }
  ])
}

/**
 * Wraps Node fs.ReadStream in a Web ReadableStream with strict cleanup on cancel/abort
 * so rapid progress-bar scrubbing never leaks file descriptors or loads full FLAC into RAM.
 */
function createFileReadableStream(
  filePath: string,
  range: { start: number; end: number },
  signal?: AbortSignal
): ReadableStream<Uint8Array> {
  let nodeStream: fs.ReadStream | null = null
  let closed = false

  const cleanup = (): void => {
    if (closed) return
    closed = true
    if (nodeStream) {
      nodeStream.removeAllListeners()
      nodeStream.destroy()
      nodeStream = null
    }
  }

  return new ReadableStream<Uint8Array>({
    start(controller) {
      if (signal?.aborted) {
        cleanup()
        try {
          controller.close()
        } catch {
          // ignore already closed controller
        }
        return
      }

      nodeStream = fs.createReadStream(filePath, {
        start: range.start,
        end: range.end,
        highWaterMark: 64 * 1024
      })

      const onAbort = (): void => {
        cleanup()
        try {
          controller.close()
        } catch {
          // ignore
        }
      }

      signal?.addEventListener('abort', onAbort, { once: true })

      nodeStream.on('data', (chunk: Buffer | string) => {
        if (closed) return
        try {
          const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
          const copy = new Uint8Array(buf.byteLength)
          copy.set(buf)
          controller.enqueue(copy)
        } catch {
          cleanup()
        }
      })

      nodeStream.on('end', () => {
        signal?.removeEventListener('abort', onAbort)
        if (closed) return
        closed = true
        nodeStream = null
        try {
          controller.close()
        } catch {
          // ignore
        }
      })

      nodeStream.on('error', (err) => {
        signal?.removeEventListener('abort', onAbort)
        if (closed) return
        closed = true
        nodeStream = null
        try {
          controller.error(err)
        } catch {
          // ignore
        }
      })
    },
    cancel() {
      cleanup()
    }
  })
}

function resolveFilePathFromRequest(requestUrl: string): string | null {
  try {
    const parsed = new URL(requestUrl)
    const queryPath = parsed.searchParams.get('path')
    if (queryPath) {
      return path.normalize(queryPath)
    }

    // Fallback if path was encoded directly in pathname
    const rawPath = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''))
    return rawPath ? path.normalize(rawPath) : null
  } catch {
    return null
  }
}

/**
 * Registers the `local-audio://` protocol handler with full HTTP 206 Partial Content
 * range streaming and CORS (`Access-Control-Allow-Origin: *`) support.
 */
export function setupLocalAudioProtocolHandler(): void {
  protocol.handle('local-audio', async (request: Request): Promise<Response> => {
    const corsHeaders: Record<string, string> = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': 'Range, Content-Type, Accept',
      'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges'
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: corsHeaders
      })
    }

    const filePath = resolveFilePathFromRequest(request.url)
    if (!filePath || !path.isAbsolute(filePath)) {
      return new Response('Invalid audio path', {
        status: 400,
        headers: corsHeaders
      })
    }

    const ext = path.extname(filePath).toLowerCase()
    const mimeType = MIME_MAP[ext]
    if (!mimeType) {
      return new Response('Unsupported audio extension', {
        status: 415,
        headers: corsHeaders
      })
    }

    let stat: fs.Stats
    try {
      stat = await fs.promises.stat(filePath)
      if (!stat.isFile()) {
        return new Response('Not a regular file', {
          status: 404,
          headers: corsHeaders
        })
      }
    } catch {
      return new Response('Audio file not found', {
        status: 404,
        headers: corsHeaders
      })
    }

    const totalSize = stat.size
    const baseHeaders: Record<string, string> = {
      ...corsHeaders,
      'Content-Type': mimeType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache'
    }

    if (totalSize === 0) {
      return new Response(null, {
        status: 200,
        headers: {
          ...baseHeaders,
          'Content-Length': '0'
        }
      })
    }

    const rangeHeader = request.headers.get('range') || request.headers.get('Range')

    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
      if (!match) {
        return new Response(null, {
          status: 416,
          headers: {
            ...baseHeaders,
            'Content-Range': `bytes */${totalSize}`
          }
        })
      }

      const [, startStr, endStr] = match
      let start = 0
      let end = totalSize - 1

      if (startStr === '' && endStr !== '') {
        // Suffix byte-range-spec: bytes=-500
        const suffixLength = Number.parseInt(endStr, 10)
        if (Number.isNaN(suffixLength) || suffixLength <= 0) {
          return new Response(null, {
            status: 416,
            headers: {
              ...baseHeaders,
              'Content-Range': `bytes */${totalSize}`
            }
          })
        }
        start = Math.max(0, totalSize - suffixLength)
        end = totalSize - 1
      } else {
        start = startStr ? Number.parseInt(startStr, 10) : 0
        end = endStr ? Math.min(Number.parseInt(endStr, 10), totalSize - 1) : totalSize - 1
      }

      if (
        Number.isNaN(start) ||
        Number.isNaN(end) ||
        start < 0 ||
        start >= totalSize ||
        start > end
      ) {
        return new Response(null, {
          status: 416,
          headers: {
            ...baseHeaders,
            'Content-Range': `bytes */${totalSize}`
          }
        })
      }

      const chunkSize = end - start + 1
      const stream =
        request.method === 'HEAD'
          ? null
          : createFileReadableStream(filePath, { start, end }, request.signal)

      return new Response(stream, {
        status: 206,
        statusText: 'Partial Content',
        headers: {
          ...baseHeaders,
          'Content-Range': `bytes ${start}-${end}/${totalSize}`,
          'Content-Length': String(chunkSize)
        }
      })
    }

    // Standard streaming response when no Range header is sent (still streamed, never Base64/buffered)
    const fullStream =
      request.method === 'HEAD'
        ? null
        : createFileReadableStream(filePath, { start: 0, end: totalSize - 1 }, request.signal)

    return new Response(fullStream, {
      status: 200,
      headers: {
        ...baseHeaders,
        'Content-Length': String(totalSize)
      }
    })
  })
}
