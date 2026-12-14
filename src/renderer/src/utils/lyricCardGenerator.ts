import type { LyricLine, TrackItem } from '@shared/types'
import { formatTime } from './format'
import type { FluidPalette } from './paletteExtractor'

export interface LyricCardOptions {
  track: TrackItem
  line: LyricLine
  coverDataUrl: string | null
  palette: FluidPalette
}

const CARD_W = 1080
const CARD_H = 1350

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const trimmed = text.trim()
  if (!trimmed) return ['']

  // Character/token hybrid wrapping supporting both CJK and Latin words cleanly
  const tokens = trimmed.match(/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]|[^\s\u4e00-\u9fff]+|\s+/g) ?? [trimmed]
  const lines: string[] = []
  let current = ''

  for (const token of tokens) {
    const candidate = current + token
    if (ctx.measureText(candidate).width <= maxWidth || current.length === 0) {
      current = candidate
    } else {
      lines.push(current.trim())
      current = token.trimStart()
      if (lines.length >= maxLines - 1) {
        // Truncate final line gracefully if exceedingly long
        break
      }
    }
  }

  if (current.trim()) {
    let last = current.trim()
    while (ctx.measureText(last).width > maxWidth && last.length > 2) {
      last = `${last.slice(0, -2).trimEnd()}…`
    }
    lines.push(last)
  }

  return lines.slice(0, maxLines)
}

async function loadCoverImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = url
  })
}

/**
 * Generates a high-resolution (1080x1350) minimalist PNG lyric card DataURL
 * blending the cover's extracted palette, blurred atmosphere, album artwork,
 * song metadata, and selected lyric line, then immediately frees Canvas memory.
 */
export async function generateLyricCardPngDataUrl(
  options: LyricCardOptions
): Promise<string> {
  const { track, line, coverDataUrl, palette } = options

  const canvas = document.createElement('canvas')
  canvas.width = CARD_W
  canvas.height = CARD_H
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context for lyric card')
  }

  try {
    // 1. Deep obsidian base + 4 harmonious radial fluid light fields
    ctx.fillStyle = '#08090E'
    ctx.fillRect(0, 0, CARD_W, CARD_H)

    const coverImg = coverDataUrl ? await loadCoverImage(coverDataUrl) : null

    // Optional soft blurred cover wash for organic tonal richness
    if (coverImg) {
      ctx.save()
      ctx.filter = 'blur(88px) saturate(125%)'
      ctx.globalAlpha = 0.34
      ctx.drawImage(coverImg, -140, -140, CARD_W + 280, CARD_H + 280)
      ctx.restore()
    }

    ctx.save()
    ctx.globalCompositeOperation = 'screen'
    const anchors: [number, number, number][] = [
      [0.22, 0.2, 760],
      [0.82, 0.28, 720],
      [0.74, 0.82, 820],
      [0.24, 0.78, 690]
    ]
    for (let i = 0; i < 4; i++) {
      const [ax, ay, rad] = anchors[i]
      const [r, g, b] = palette.blobs[i]
      const grad = ctx.createRadialGradient(
        CARD_W * ax,
        CARD_H * ay,
        0,
        CARD_W * ax,
        CARD_H * ay,
        rad
      )
      grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.76)`)
      grad.addColorStop(0.5, `rgba(${r}, ${g}, ${b}, 0.32)`)
      grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`)
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, CARD_W, CARD_H)
    }
    ctx.restore()

    // Subtle dark optical veil for crisp typography contrast
    const veil = ctx.createLinearGradient(0, 0, 0, CARD_H)
    veil.addColorStop(0, 'rgba(7, 8, 13, 0.28)')
    veil.addColorStop(0.55, 'rgba(7, 8, 13, 0.42)')
    veil.addColorStop(1, 'rgba(6, 7, 11, 0.68)')
    ctx.fillStyle = veil
    ctx.fillRect(0, 0, CARD_W, CARD_H)

    // Subtle procedural film noise tile to eliminate 8-bit PNG banding
    const tile = document.createElement('canvas')
    tile.width = 128
    tile.height = 128
    const tileCtx = tile.getContext('2d')
    if (tileCtx) {
      const imgData = tileCtx.createImageData(128, 128)
      const d = imgData.data
      for (let i = 0; i < d.length; i += 4) {
        const v = (Math.random() * 255) | 0
        d[i] = v
        d[i + 1] = v
        d[i + 2] = v
        d[i + 3] = 9
      }
      tileCtx.putImageData(imgData, 0, 0)
      const pattern = ctx.createPattern(tile, 'repeat')
      if (pattern) {
        ctx.save()
        ctx.globalCompositeOperation = 'overlay'
        ctx.fillStyle = pattern
        ctx.fillRect(0, 0, CARD_W, CARD_H)
        ctx.restore()
      }
      tile.width = 0
      tile.height = 0
    }

    // 2. Editorial Frosted Inner Card Frame
    const frameX = 76
    const frameY = 76
    const frameW = CARD_W - 152
    const frameH = CARD_H - 152

    ctx.save()
    drawRoundedRectPath(ctx, frameX, frameY, frameW, frameH, 44)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.036)'
    ctx.fill()
    ctx.lineWidth = 1.5
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.11)'
    ctx.stroke()
    ctx.restore()

    // 3. Top Header: Rounded Album Cover + Song Title & Artist
    const coverX = 148
    const coverY = 152
    const coverSize = 236
    const [gr, gg, gb] = palette.ambientGlow

    ctx.save()
    ctx.shadowColor = `rgba(${gr}, ${gg}, ${gb}, 0.55)`
    ctx.shadowBlur = 54
    ctx.shadowOffsetY = 22
    drawRoundedRectPath(ctx, coverX, coverY, coverSize, coverSize, 28)
    ctx.fillStyle = '#10131C'
    ctx.fill()
    ctx.restore()

    ctx.save()
    drawRoundedRectPath(ctx, coverX, coverY, coverSize, coverSize, 28)
    ctx.clip()
    if (coverImg) {
      ctx.drawImage(coverImg, coverX, coverY, coverSize, coverSize)
    } else {
      const discGrad = ctx.createLinearGradient(
        coverX,
        coverY,
        coverX + coverSize,
        coverY + coverSize
      )
      discGrad.addColorStop(0, '#1A1F2E')
      discGrad.addColorStop(1, '#0B0D14')
      ctx.fillStyle = discGrad
      ctx.fillRect(coverX, coverY, coverSize, coverSize)

      const cx = coverX + coverSize / 2
      const cy = coverY + coverSize / 2
      for (const r of [84, 58, 22]) {
        ctx.beginPath()
        ctx.arc(cx, cy, r, 0, Math.PI * 2)
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)'
        ctx.lineWidth = 1.5
        ctx.stroke()
      }
    }
    ctx.restore()

    // Inner hairline ring around cover
    ctx.save()
    drawRoundedRectPath(ctx, coverX, coverY, coverSize, coverSize, 28)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)'
    ctx.lineWidth = 1.5
    ctx.stroke()
    ctx.restore()

    // Track Metadata beside cover
    const metaX = coverX + coverSize + 48
    const metaMaxW = CARD_W - 148 - metaX
    const fontStack =
      '"Inter", "Source Han Sans SC", "Noto Sans CJK SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif'

    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)'
    ctx.font = `600 34px ${fontStack}`
    ctx.textBaseline = 'top'
    const titleLines = wrapCanvasText(ctx, track.title, metaMaxW, 2)
    let metaCursorY = coverY + 52
    for (const tl of titleLines) {
      ctx.fillText(tl, metaX, metaCursorY)
      metaCursorY += 46
    }

    ctx.fillStyle = 'rgba(255, 255, 255, 0.56)'
    ctx.font = `400 24px ${fontStack}`
    const artistLine = wrapCanvasText(ctx, track.artist, metaMaxW, 1)[0] ?? track.artist
    ctx.fillText(artistLine, metaX, metaCursorY + 8)

    if (track.album && track.album !== '未知专辑') {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.36)'
      ctx.font = `400 20px ${fontStack}`
      const albumLine = wrapCanvasText(ctx, track.album, metaMaxW, 1)[0] ?? track.album
      ctx.fillText(albumLine, metaX, metaCursorY + 46)
    }

    // 4. Center Hero: Golden Lyric Quote
    const quoteX = 148
    const quoteMaxW = CARD_W - 296
    let lyricY = 515

    // Minimalist opening quote mark
    ctx.fillStyle = 'rgba(255, 255, 255, 0.20)'
    ctx.font = `600 72px Georgia, serif`
    ctx.fillText('“', quoteX - 6, lyricY - 56)

    ctx.fillStyle = 'rgba(255, 255, 255, 0.98)'
    ctx.font = `600 46px ${fontStack}`
    const primaryLines = wrapCanvasText(ctx, line.text, quoteMaxW, 5)
    for (const pl of primaryLines) {
      ctx.fillText(pl, quoteX, lyricY)
      lyricY += 68
    }

    if (line.translation) {
      lyricY += 20
      ctx.fillStyle = 'rgba(255, 255, 255, 0.62)'
      ctx.font = `400 28px ${fontStack}`
      const transLines = wrapCanvasText(ctx, line.translation, quoteMaxW, 3)
      for (const trl of transLines) {
        ctx.fillText(trl, quoteX, lyricY)
        lyricY += 44
      }
    }

    // 5. Bottom Editorial Footer
    const footerY = CARD_H - 168
    ctx.beginPath()
    ctx.moveTo(148, footerY)
    ctx.lineTo(CARD_W - 148, footerY)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)'
    ctx.lineWidth = 1
    ctx.stroke()

    ctx.fillStyle = 'rgba(255, 255, 255, 0.42)'
    ctx.font = `500 20px ${fontStack}`
    ctx.textAlign = 'left'
    ctx.fillText(formatTime(line.time), 148, footerY + 28)

    ctx.fillStyle = 'rgba(255, 255, 255, 0.36)'
    ctx.font = `600 18px ${fontStack}`
    ctx.textAlign = 'right'
    ctx.fillText('AETHER PLAYER', CARD_W - 148, footerY + 30)

    return canvas.toDataURL('image/png')
  } finally {
    // Release large pixel backing store immediately to prevent memory retention
    canvas.width = 0
    canvas.height = 0
  }
}
