import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const buildDir = path.resolve(__dirname, '../build')
fs.mkdirSync(buildDir, { recursive: true })

// Precompute CRC32 table for PNG chunk encoding
const crcTable = new Uint32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  crcTable[n] = c >>> 0
}

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function createPngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(data.length, 0)
  const crcInput = Buffer.concat([typeBuf, data])
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(crcInput), 0)
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf])
}

function encodeRgbaToPng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8  // 8-bit depth
  ihdr[9] = 6  // RGBA color type
  ihdr[10] = 0 // compression
  ihdr[11] = 0 // filter
  ihdr[12] = 0 // interlace

  const stride = width * 4
  const rawScanlines = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1)
    rawScanlines[rowStart] = 0 // Filter type 0 (None)
    rgba.copy(rawScanlines, rowStart + 1, y * stride, (y + 1) * stride)
  }

  const compressed = zlib.deflateSync(rawScanlines, { level: 9 })

  return Buffer.concat([
    signature,
    createPngChunk('IHDR', ihdr),
    createPngChunk('IDAT', compressed),
    createPngChunk('IEND', Buffer.alloc(0))
  ])
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

/**
 * Signed distance to a rounded box centered at origin with half-extents (bx, by) and corner radius r
 */
function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r
  const qy = Math.abs(py) - by + r
  const outDist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0))
  const inDist = Math.min(Math.max(qx, qy), 0)
  return outDist + inDist - r
}

/**
 * Renders anti-aliased dark minimalist Aether Player icon at `size x size`.
 */
function renderAetherIconRgba(size, isTray = false) {
  const buf = Buffer.alloc(size * size * 4)
  const half = size / 2
  const aa = 1.15

  const boxExtent = size * (isTray ? 0.46 : 0.435)
  const cornerRadius = size * (isTray ? 0.24 : 0.225)

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5 - half
      const py = y + 0.5 - half
      const nx = px / boxExtent
      const ny = py / boxExtent

      const distBox = sdRoundedBox(px, py, boxExtent, boxExtent, cornerRadius)
      const maskAlpha = 1 - smoothstep(-aa * 0.5, aa * 0.5, distBox)

      const idx = (y * size + x) * 4
      if (maskAlpha <= 0.001) {
        buf[idx] = 0
        buf[idx + 1] = 0
        buf[idx + 2] = 0
        buf[idx + 3] = 0
        continue
      }

      // Base deep obsidian #0B0C10 + subtle midnight sapphire & violet fluid glow
      const glow1 = Math.exp(-((nx + 0.32) ** 2 + (ny + 0.34) ** 2) * 1.65)
      const glow2 = Math.exp(-((nx - 0.35) ** 2 + (ny - 0.3) ** 2) * 1.85)

      let r = 11 + glow1 * 34 + glow2 * 44
      let g = 13 + glow1 * 48 + glow2 * 26
      let b = 20 + glow1 * 102 + glow2 * 88

      // Concentric Aether acoustic halo + luminous ring + center core
      const radial = Math.hypot(nx, ny)
      const angle = Math.atan2(ny, nx)

      // Outer luminous orbital ring
      const outerRingRadius = isTray ? 0.58 : 0.54
      const outerRingThickness = isTray ? 0.085 : 0.048
      const outerDist = Math.abs(radial - outerRingRadius)
      const outerSweep = 0.62 + 0.38 * Math.cos(angle - 0.75)
      const outerRing =
        (1 - smoothstep(outerRingThickness * 0.45, outerRingThickness + (aa / boxExtent), outerDist)) *
        outerSweep

      // Inner delicate harmonic ring (desktop icon)
      let innerRing = 0
      if (!isTray) {
        const innerDist = Math.abs(radial - 0.33)
        const innerSweep = 0.45 + 0.55 * Math.sin(angle + 1.1)
        innerRing =
          (1 - smoothstep(0.014, 0.032 + aa / boxExtent, innerDist)) * innerSweep * 0.58
      }

      // Central luminous pearl core
      const coreRadius = isTray ? 0.19 : 0.135
      const core = 1 - smoothstep(coreRadius * 0.65, coreRadius + aa / boxExtent, radial)
      const coreBloom = Math.exp(-(radial ** 2) * (isTray ? 12 : 16)) * 0.35

      const emblem = clamp01(outerRing * 0.92 + innerRing + core * 0.98 + coreBloom)

      r = r * (1 - emblem * 0.75) + 244 * emblem
      g = g * (1 - emblem * 0.75) + 246 * emblem
      b = b * (1 - emblem * 0.75) + 255 * emblem

      // Crisp inner bevel rim along the squircle edge
      const borderBand =
        (1 - smoothstep(0, aa * 1.4, Math.abs(distBox + size * 0.012))) *
        (isTray ? 0.32 : 0.22) *
        (0.65 - 0.35 * ((nx + ny) * 0.5))

      r = Math.min(255, r + borderBand * 255)
      g = Math.min(255, g + borderBand * 255)
      b = Math.min(255, b + borderBand * 255)

      buf[idx] = Math.round(r)
      buf[idx + 1] = Math.round(g)
      buf[idx + 2] = Math.round(b)
      buf[idx + 3] = Math.round(maskAlpha * 255)
    }
  }

  return encodeRgbaToPng(size, size, buf)
}

/**
 * Packs multiple PNG buffers (e.g. 256, 48, 32, 16) into a valid Windows .ico file.
 */
function encodeMultiPngIco(entries) {
  const count = entries.length
  const headerSize = 6
  const dirEntrySize = 16
  let dataOffset = headerSize + count * dirEntrySize

  const header = Buffer.alloc(headerSize)
  header.writeUInt16LE(0, 0)     // Reserved
  header.writeUInt16LE(1, 2)     // Type = 1 (ICO)
  header.writeUInt16LE(count, 4) // Image count

  const dirBuffers = []
  const imgBuffers = []

  for (const { size, png } of entries) {
    const dir = Buffer.alloc(dirEntrySize)
    dir[0] = size >= 256 ? 0 : size // 0 represents 256px in ICO spec
    dir[1] = size >= 256 ? 0 : size
    dir[2] = 0                      // Color palette
    dir[3] = 0                      // Reserved
    dir.writeUInt16LE(1, 4)         // Color planes
    dir.writeUInt16LE(32, 6)        // Bits per pixel
    dir.writeUInt32LE(png.length, 8)
    dir.writeUInt32LE(dataOffset, 12)

    dirBuffers.push(dir)
    imgBuffers.push(png)
    dataOffset += png.length
  }

  return Buffer.concat([header, ...dirBuffers, ...imgBuffers])
}

const png256 = renderAetherIconRgba(256, false)
const png48 = renderAetherIconRgba(48, false)
const png32 = renderAetherIconRgba(32, false)
const png16 = renderAetherIconRgba(16, true)
const trayPng = renderAetherIconRgba(32, true)

const icoBuffer = encodeMultiPngIco([
  { size: 256, png: png256 },
  { size: 48, png: png48 },
  { size: 32, png: png32 },
  { size: 16, png: png16 }
])

fs.writeFileSync(path.join(buildDir, 'icon.ico'), icoBuffer)
fs.writeFileSync(path.join(buildDir, 'icon.png'), png256)
fs.writeFileSync(path.join(buildDir, 'tray.png'), trayPng)

console.log('[Icons] Generated build/icon.ico (%d bytes), build/icon.png (%d bytes), build/tray.png (%d bytes)',
  icoBuffer.length,
  png256.length,
  trayPng.length
)
