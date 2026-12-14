import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import pngToIco from 'png-to-ico'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const buildDir = path.resolve(__dirname, '../build')
const rendererAssetsDir = path.resolve(__dirname, '../src/renderer/src/assets')

fs.mkdirSync(buildDir, { recursive: true })
fs.mkdirSync(rendererAssetsDir, { recursive: true })

const sourceIconPath = path.join(buildDir, 'source-icon.jpg')
if (!fs.existsSync(sourceIconPath)) {
  throw new Error(`Missing source image at ${sourceIconPath}`)
}

/**
 * Renders a center-cropped 1:1 square icon at `size x size` with a smooth
 * anti-aliased 22% rounded-rectangle transparent mask and subtle inner rim.
 */
async function renderRoundedIconPng(inputBuffer, size) {
  const radius = Number((size * 0.22).toFixed(2))
  const strokeWidth = Math.max(0.75, Number((size / 160).toFixed(2)))
  const inset = Number((strokeWidth / 2).toFixed(2))
  const innerSize = Number((size - strokeWidth).toFixed(2))
  const innerRadius = Math.max(1, Number((radius - inset).toFixed(2)))

  const maskSvg = Buffer.from(
    `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${size}" height="${size}" rx="${radius}" ry="${radius}" fill="#ffffff"/>
    </svg>`
  )

  const bevelSvg = Buffer.from(
    `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">
      <rect x="${inset}" y="${inset}" width="${innerSize}" height="${innerSize}" rx="${innerRadius}" ry="${innerRadius}" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="${strokeWidth}"/>
    </svg>`
  )

  return sharp(inputBuffer)
    .resize(size, size, {
      fit: 'cover',
      position: 'centre',
      kernel: sharp.kernel.lanczos3
    })
    .ensureAlpha()
    .composite([
      { input: maskSvg, blend: 'dest-in' },
      { input: bevelSvg, blend: 'over' }
    ])
    .png({ compressionLevel: 9 })
    .toBuffer()
}

async function main() {
  const srcBuffer = fs.readFileSync(sourceIconPath)
  const meta = await sharp(srcBuffer).metadata()
  console.log(
    `[Icons] Loaded build/source-icon.jpg (${meta.width}x${meta.height}, format=${meta.format})`
  )

  const icoSizes = [16, 32, 48, 64, 128, 256]
  const pngBySize = new Map()

  for (const size of icoSizes) {
    const pngBuf = await renderRoundedIconPng(srcBuffer, size)
    pngBySize.set(size, pngBuf)
  }

  // Pack all 6 standard Windows ICO layers (16, 32, 48, 64, 128, 256)
  const icoLayers = icoSizes.map((s) => pngBySize.get(s))
  const icoBuffer = await pngToIco(icoLayers)

  // Verify ICO header explicitly: magic 0x0000 0x0001 and count === 6
  const reserved = icoBuffer.readUInt16LE(0)
  const icoType = icoBuffer.readUInt16LE(2)
  const layerCount = icoBuffer.readUInt16LE(4)
  if (reserved !== 0 || icoType !== 1 || layerCount !== icoSizes.length) {
    throw new Error(
      `Invalid ICO header: reserved=${reserved}, type=${icoType}, count=${layerCount}`
    )
  }

  const icon256 = pngBySize.get(256)
  const tray32 = pngBySize.get(32)
  const tray64 = pngBySize.get(64)

  fs.writeFileSync(path.join(buildDir, 'icon.ico'), icoBuffer)
  fs.writeFileSync(path.join(buildDir, 'icon.png'), icon256)
  fs.writeFileSync(path.join(buildDir, 'tray.png'), tray32)
  fs.writeFileSync(path.join(buildDir, 'tray@2x.png'), tray64)

  // Also stage 256x256 icon.png into renderer assets for default no-cover track placeholder
  fs.writeFileSync(path.join(rendererAssetsDir, 'app-icon.png'), icon256)

  console.log(
    `[Icons] Successfully generated:\n` +
      `  - build/icon.ico (${icoBuffer.length} bytes, ${layerCount} layers: ${icoSizes.join(', ')}px)\n` +
      `  - build/icon.png (${icon256.length} bytes, 256x256 rounded PNG)\n` +
      `  - build/tray.png (${tray32.length} bytes, 32x32) + build/tray@2x.png (${tray64.length} bytes, 64x64)`
  )
}

main().catch((err) => {
  console.error('[Icons] Failed to generate icons:', err)
  process.exit(1)
})
