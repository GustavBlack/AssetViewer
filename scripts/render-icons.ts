// Build every shipped icon from the approved raw art,
// icon/assetViewer_icon_rawArt.png (0.6.0; before that, from build/icon.svg).
//
// Outputs:
//   build/icon.ico   multi-size Windows ICO (16..256), every entry PNG-encoded;
//                    electron-builder puts it in the exe resource, and the
//                    file-association ProgIDs point at it (DefaultIcon exe,0).
//   build/icon.png   256x256 PNG (electron-builder fallback).
//   src/renderer/assets/app-icon-16.png, app-icon-32.png
//   src/renderer/assets/app-icon-{16,20,24,32}.png
//                    the titlebar mark for 100 / 125 / 150 / 200 % display
//                    scaling — produced by the same code as the ICO entries,
//                    not a second hand-kept file.
//
// What is done to the art, and what is not:
//
//  - Background. The art is an opaque square: the mark (a white hexagon
//    outline around a cube) on a #2F2F2E field. Everything outside the hexagon
//    becomes transparent, so the icon sits on any surface, the #141414
//    titlebar included.
//  - Padding. The mark fills 74% of the art's canvas; it is cropped to the
//    hexagon plus a small margin.
//  - Sizes above 32 px are the art itself, resampled (Lanczos), with a light
//    unsharp mask at 48.
//  - At 32 px and below the art's 2.6%-wide outline and its seams come out
//    under a pixel and fade away. Those sizes are redrawn from the art's own
//    geometry and colours, with the outline, the gap and the seams held at a
//    whole pixel (one and a half at 32) and the vertical edges placed on pixel
//    boundaries. Same hexagon, same cube, same palette.
//
// The geometry below was measured from the art (1304 x 1304):
//   hexagon   (664,143) (1144,350) (1144,980) (664,1186) (184,980) (184,350)
//   outline   25 px wide, then a 26 px dark gap, then the cube
//   cube      silhouette top (664,207), sides x = 236 / 1093, junction (664,577)
//
// PNG-in-ICO is valid for every entry size on Windows Vista and later; the
// container is assembled here (ICONDIR + ICONDIRENTRY + PNG blobs).

import * as fs from 'fs'
import * as path from 'path'
import sharp from 'sharp'

const ROOT = path.resolve(__dirname, '..')
export const RAW_ART_PATH = path.join(ROOT, 'icon', 'assetViewer_icon_rawArt.png')
export const ICO_PATH = path.join(ROOT, 'build', 'icon.ico')
export const PNG_PATH = path.join(ROOT, 'build', 'icon.png')
/** Titlebar mark: 16 logical px at 1x, 1.25x, 1.5x and 2x. */
export const TITLEBAR_SIZES = [16, 20, 24, 32] as const
export const titlebarIconPath = (size: number): string =>
  path.join(ROOT, 'src', 'renderer', 'assets', `app-icon-${size}.png`)

/** Entry sizes carried inside the ICO, ascending. */
export const ICO_SIZES = [16, 24, 32, 48, 64, 96, 128, 256] as const
/** The standalone PNG size. */
export const PNG_SIZE = 256
/** At and below this size the mark is redrawn (see the header). */
export const REDRAWN_MAX_SIZE = 32

type Point = [number, number]

// ----- The art's geometry (pixels of the 1304 x 1304 source) -----------------

const ART_SIZE = 1304
const HEXAGON: Point[] = [
  [664, 143],
  [1144, 350],
  [1144, 980],
  [664, 1186],
  [184, 980],
  [184, 350],
]
/** The cube's silhouette, same vertex order as the hexagon, and its junction. */
const CUBE: Point[] = [
  [664, 207],
  [1093, 392],
  [1093, 938],
  [664, 1123],
  [236, 938],
  [236, 392],
]
const CUBE_JUNCTION: Point = [664, 577]

/** Colours sampled from the art. */
const COLOR_OUTLINE = '#fef4f2'
const COLOR_FIELD = '#2f2f2e'
const COLOR_TOP = '#c2c1c4'
const COLOR_LEFT = '#8f8f8f'
const COLOR_RIGHT = '#525457'

/** Margin around the hexagon in the cropped master, as a fraction of its height. */
const MASTER_MARGIN = 0.03

interface IcoEntry {
  width: number
  height: number
  data: Buffer
}

export function buildIco(entries: IcoEntry[]): Buffer {
  // ICONDIR: reserved(2)=0, type(2)=1, count(2)
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(entries.length, 4)

  // ICONDIRENTRY per image: 16 bytes each.
  const dirSize = 16 * entries.length
  const dir = Buffer.alloc(dirSize)
  let dataOffset = 6 + dirSize

  entries.forEach((entry, i) => {
    const base = i * 16
    // 0 means 256 for width/height fields.
    dir.writeUInt8(entry.width === 256 ? 0 : entry.width, base + 0)
    dir.writeUInt8(entry.height === 256 ? 0 : entry.height, base + 1)
    dir.writeUInt8(0, base + 2) // color count (legacy, 0)
    dir.writeUInt8(0, base + 3) // reserved
    dir.writeUInt16LE(1, base + 4) // color planes
    dir.writeUInt16LE(32, base + 6) // bits per pixel
    dir.writeUInt32LE(entry.data.length, base + 8)
    dir.writeUInt32LE(dataOffset, base + 12)
    dataOffset += entry.data.length
  })

  return Buffer.concat([header, dir, ...entries.map((e) => e.data)])
}

const points = (poly: Point[]): string => poly.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(' ')

/** Deterministic PNG encoding (fixed compression, no metadata). */
const png = (image: sharp.Sharp): Promise<Buffer> =>
  image.png({ compressionLevel: 9, adaptiveFiltering: false, palette: false }).toBuffer()

/**
 * The art with everything outside the hexagon made transparent, cropped to a
 * square around the hexagon. The mask is inset by one pixel so none of the
 * field's colour survives on the antialiased outer edge.
 */
export async function renderMaster(): Promise<Buffer> {
  const centre: Point = [664, 664.5]
  const inset = HEXAGON.map(([x, y]): Point => {
    const dx = x - centre[0]
    const dy = y - centre[1]
    const len = Math.hypot(dx, dy)
    return [x - dx / len, y - dy / len]
  })
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${ART_SIZE}" height="${ART_SIZE}"><polygon points="${points(inset)}" fill="#fff"/></svg>`
  )
  const masked = await sharp(RAW_ART_PATH)
    .ensureAlpha()
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer()

  const hexHeight = HEXAGON[3][1] - HEXAGON[0][1]
  const side = Math.round(hexHeight * (1 + 2 * MASTER_MARGIN))
  const left = Math.round(centre[0] - side / 2)
  const top = Math.round(centre[1] - side / 2)
  return png(sharp(masked).extract({ left, top, width: side, height: side }))
}

/** Move each edge of a convex polygon inward by `d` (vertices clockwise on screen). */
function insetPolygon(poly: Point[], d: number): Point[] {
  const n = poly.length
  const lines = poly.map((a, i) => {
    const b = poly[(i + 1) % n]
    const ex = b[0] - a[0]
    const ey = b[1] - a[1]
    const len = Math.hypot(ex, ey)
    // Inward normal for a clockwise polygon in y-down coordinates.
    const nx = -ey / len
    const ny = ex / len
    return { px: a[0] + nx * d, py: a[1] + ny * d, ex, ey }
  })
  return lines.map((line, i) => {
    const prev = lines[(i + n - 1) % n]
    // Intersection of the previous offset edge with this one.
    const cross = prev.ex * line.ey - prev.ey * line.ex
    const t = ((line.px - prev.px) * line.ey - (line.py - prev.py) * line.ex) / cross
    return [prev.px + prev.ex * t, prev.py + prev.ey * t] as Point
  })
}

/**
 * The mark redrawn for a small size: the art's hexagon, with the outline, the
 * gap and the seams set in output pixels instead of scaled away.
 */
export function smallMarkSvg(size: number): string {
  // Outline, gap and seam in output pixels: whole pixels, so they are drawn
  // solid instead of as two half-lit columns.
  const stroke = size < 28 ? 1 : 1.5

  // Fit the hexagon's height to the canvas, half a pixel clear at top and
  // bottom. Horizontally the mark is centred on a pixel centre and its half
  // width ends in .5, which puts the two vertical walls on pixel boundaries
  // and the vertical seam on one pixel column.
  const hexTop = HEXAGON[0][1]
  const hexHeight = HEXAGON[3][1] - hexTop
  const scaleY = (size - 1) / hexHeight
  const artHalfWidth = (HEXAGON[1][0] - HEXAGON[5][0]) / 2
  const halfWidth = Math.round(artHalfWidth * scaleY - 0.5) + 0.5
  const scaleX = halfWidth / artHalfWidth
  const centreX = size / 2 - 0.5
  const map = ([x, y]: Point): Point => [centreX + (x - 664) * scaleX, 0.5 + (y - hexTop) * scaleY]

  const hexagon = HEXAGON.map(map)
  const field = insetPolygon(hexagon, stroke)
  const cube = insetPolygon(field, stroke)
  const seam = stroke
  // The junction keeps its place in the cube's height (the art looks slightly
  // down on the cube, so it sits above the middle).
  const t = (CUBE_JUNCTION[1] - CUBE[0][1]) / (CUBE[3][1] - CUBE[0][1])
  const junction: Point = [centreX, cube[0][1] + (cube[3][1] - cube[0][1]) * t]

  const topFace = [cube[0], cube[1], junction, cube[5]]
  const rightFace = [junction, cube[1], cube[2], cube[3]]
  const leftFace = [cube[5], junction, cube[3], cube[4]]
  const line = (a: Point, b: Point): string =>
    `<line x1="${a[0].toFixed(3)}" y1="${a[1].toFixed(3)}" x2="${b[0].toFixed(3)}" y2="${b[1].toFixed(3)}" stroke="${COLOR_FIELD}" stroke-width="${seam.toFixed(3)}"/>`

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
    `<polygon points="${points(hexagon)}" fill="${COLOR_OUTLINE}"/>`,
    `<polygon points="${points(field)}" fill="${COLOR_FIELD}"/>`,
    `<polygon points="${points(topFace)}" fill="${COLOR_TOP}"/>`,
    `<polygon points="${points(leftFace)}" fill="${COLOR_LEFT}"/>`,
    `<polygon points="${points(rightFace)}" fill="${COLOR_RIGHT}"/>`,
    line(junction, cube[1]),
    line(junction, cube[5]),
    line(junction, cube[3]),
    `</svg>`,
  ].join('')
}

/** One square icon at `size`, from the master (or redrawn, when small). */
export async function renderSize(master: Buffer, size: number): Promise<Buffer> {
  if (size <= REDRAWN_MAX_SIZE) {
    return png(sharp(Buffer.from(smallMarkSvg(size)), { density: 72 }).resize(size, size))
  }
  let image = sharp(master).resize(size, size, { kernel: 'lanczos3' })
  if (size <= 48) image = image.sharpen({ sigma: 0.6 })
  return png(image)
}

export interface IconSet {
  ico: Buffer
  png: Buffer
  /** The titlebar mark's PNG, by size. */
  titlebar: Map<number, Buffer>
  /** Each ICO entry's PNG, by size. */
  entries: Map<number, Buffer>
}

/** Every artifact, in memory (the test compares these with the files on disk). */
export async function buildIconSet(): Promise<IconSet> {
  const master = await renderMaster()
  const entries = new Map<number, Buffer>()
  for (const size of ICO_SIZES) entries.set(size, await renderSize(master, size))
  const ico = buildIco(ICO_SIZES.map((size) => ({ width: size, height: size, data: entries.get(size)! })))
  const titlebar = new Map<number, Buffer>()
  for (const size of TITLEBAR_SIZES) titlebar.set(size, entries.get(size) ?? (await renderSize(master, size)))
  return { ico, png: entries.get(PNG_SIZE)!, titlebar, entries }
}

async function main(): Promise<void> {
  const set = await buildIconSet()
  fs.writeFileSync(ICO_PATH, set.ico)
  fs.writeFileSync(PNG_PATH, set.png)
  fs.mkdirSync(path.dirname(titlebarIconPath(16)), { recursive: true })
  for (const [size, data] of set.titlebar) fs.writeFileSync(titlebarIconPath(size), data)
  console.log(
    `icon.ico (${ICO_SIZES.join(', ')}), icon.png (${PNG_SIZE}) and the titlebar icons (${TITLEBAR_SIZES.join(', ')}) written from ${path.relative(ROOT, RAW_ART_PATH)}`
  )
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
