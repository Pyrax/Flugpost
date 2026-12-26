import { build, sheetOf, type Tool, unpack } from '../chip.ts'
import {
  hallColors,
  hallCorners,
  lampColors,
  lampCorners,
  rackColors,
  rackCorners,
} from './planes.ts'
import {
  type Lamp,
  lamps,
  narrow,
  openRacks,
  type Place,
  type View,
  walls,
  wide,
} from './stands.ts'

/** The pictures on the planes: the hall with all of its lights and with one of them off, and the open racks. */
interface Sheets {
  lit: string
  off: string
  rack: string
}
export interface Look {
  sheets: Sheets
  isDark: boolean
  isNarrow: boolean
}

/** What changes from one drawing to the next. */
interface Moment {
  /** How far the eye has moved from where the picture was taken. */
  eye: Place
  /** How much of the light is gone. */
  dim: number
}

/** By night and by day. The tints are for green, amber, blue and red lamps. */
const night = {
  tints: [0.33, 1, 0.52, 1, 0.66, 0.24, 0.46, 0.76, 1, 1, 0.3, 0.22],
  solid: 0.4,
  hot: 0.6,
  light: [0.27, 0.32, 0.35],
  lamp: 1.2,
  haze: [0.13, 0.18, 0.21],
  thick: [0, 0.006],
  mirror: 0.5,
}
const day: typeof night = {
  tints: [0.04, 0.6, 0.3, 0.75, 0.42, 0, 0.1, 0.4, 0.78, 0.78, 0.12, 0.06],
  solid: 1,
  hot: 0,
  light: [1, 1.05, 1.03],
  lamp: 0,
  haze: [0.74, 0.78, 0.76],
  thick: [0.24, 0.006],
  mirror: 0.4,
}

const float = 4

/** Puts corners on the chip, as so many numbers for each attribute. */
function shapeOf(gl: WebGL2RenderingContext, corners: number[], ...sizes: number[]) {
  const shape = gl.createVertexArray()
  const all = sizes.reduce((sum, size) => sum + size, 0)
  gl.bindVertexArray(shape)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(corners), gl.STATIC_DRAW)
  let before = 0
  for (const [place, size] of sizes.entries()) {
    gl.enableVertexAttribArray(place)
    gl.vertexAttribPointer(place, size, gl.FLOAT, false, all * float, before * float)
    before += size
  }
  const count = corners.length / all
  return {
    draw(kind: number): void {
      gl.bindVertexArray(shape)
      gl.drawArrays(kind, 0, count)
    },
    /** Lets in one more number for each corner, which changes. */
    change(place: number, values: Uint8Array, buffer: WebGLBuffer): void {
      gl.bindVertexArray(shape)
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.bufferData(gl.ARRAY_BUFFER, values, gl.DYNAMIC_DRAW)
      gl.enableVertexAttribArray(place)
      gl.vertexAttribPointer(place, 1, gl.UNSIGNED_BYTE, false, 0, 0)
    },
  }
}

function setUp(gl: WebGL2RenderingContext) {
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  const group = (all: Lamp[]) => {
    const corners = all.flatMap(({ place, size, color }) => [...place, size, color])
    const shape = shapeOf(gl, corners, 4, 1)
    const buffer = gl.createBuffer()
    const states = new Uint8Array(all.length)
    return {
      draw: () => shape.draw(gl.POINTS),
      blink(turn: number): void {
        for (const [index, { isOn }] of all.entries()) states[index] = isOn(turn) ? 1 : 0
        shape.change(2, states, buffer)
      },
    }
  }
  return {
    hall: build(gl, hallCorners, hallColors, 'place'),
    rack: build(gl, rackCorners, rackColors, 'place', 'on', 'kind'),
    lamp: build(gl, lampCorners, lampColors, 'place', 'kind', 'on'),
    walls: shapeOf(gl, walls, 3),
    images: shapeOf(gl, openRacks.images, 3, 2, 1),
    fronts: shapeOf(gl, openRacks.fronts, 3, 2, 1),
    cables: shapeOf(gl, openRacks.cables, 3, 2, 1),
    inRows: group(lamps.inRows),
    onRacks: group(lamps.onRacks),
  }
}

/** Where the eye looks, so that everything is exactly where the picture on the page has it, which is there before. */
function aimAt(canvas: HTMLCanvasElement, { shape, middle, reach }: View) {
  const [width, height] = [canvas.clientWidth || 1, canvas.clientHeight || 1]
  const picture = canvas.closest('.scene')?.querySelector<HTMLElement>('.hall')
  // It can be higher than the window. The rest of what style.css does with it is `object-fit: cover`.
  const own = picture?.offsetHeight || height
  const high = Math.max(own, width / shape)
  const across = high * shape
  const [x = 0.5, y = 0.5] = picture
    ? getComputedStyle(picture)
        .objectPosition.split(' ')
        .map((it) => Number.parseFloat(it) / 100)
    : middle
  return {
    vanish: [
      (x * (width - across) + middle[0] * across) / width,
      1 - (y * (own - high) + middle[1] * high) / height,
    ],
    scale: [(reach[0] * across) / width, (reach[1] * high) / height],
    /** How many dots a meter has at a distance of one meter. */
    dots: (reach[1] * high * canvas.height) / height,
    /** How many dots a pixel has. */
    dense: canvas.width / width,
  }
}

const pause = () => new Promise((done) => setTimeout(done, 40))

/** Draws the hall on a canvas. There is none where the browser or the graphics chip cannot do that. */
export function painter(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false, alpha: false })
  if (!gl) return undefined
  let tools = setUp(gl)
  const sheets = new Map<string, WebGLTexture>()
  let look: Look | undefined
  let aim = { vanish: [0.5, 0.5], scale: [1, 1], dots: 1, dense: 1 }
  const viewOf = ({ isNarrow }: Look) => (isNarrow ? narrow : wide)

  const use = ({ program, at }: Tool, { eye, dim }: Moment) => {
    // biome-ignore lint/correctness/useHookAtTopLevel: it belongs to WebGL and not to React
    gl.useProgram(program)
    gl.uniform2fv(at.vanish ?? null, aim.vanish)
    gl.uniform2fv(at.scale ?? null, aim.scale)
    gl.uniform3fv(at.eye ?? null, eye)
    gl.uniform1f(at.dim ?? null, dim)
    return at
  }
  const drawHall = (moment: Moment, { middle, reach }: View) => {
    const at = use(tools.hall, moment)
    gl.uniform2fv(at.middle ?? null, middle)
    gl.uniform2fv(at.reach ?? null, reach)
    gl.uniform1i(at.lit ?? null, 0)
    gl.uniform1i(at.off ?? null, 1)
    tools.walls.draw(gl.TRIANGLES)
  }
  const drawRacks = (
    kind: 'images' | 'fronts' | 'cables',
    moment: Moment,
    { light, lamp, haze, thick, mirror }: typeof night,
  ) => {
    const at = use(tools.rack, moment)
    gl.uniform1i(at.sheet ?? null, 2)
    gl.uniform3fv(at.light ?? null, light)
    gl.uniform1f(at.lamp ?? null, lamp)
    gl.uniform3fv(at.haze ?? null, haze)
    gl.uniform2fv(at.thick ?? null, thick)
    gl.uniform1f(at.mirror ?? null, kind === 'images' ? mirror : 0)
    tools[kind].draw(gl.TRIANGLES)
  }
  const drawLamps = (kind: 'inRows' | 'onRacks', moment: Moment, colors: typeof night) => {
    const at = use(tools.lamp, moment)
    gl.uniform3fv(at['tints[0]'] ?? null, colors.tints)
    gl.uniform1f(at.solid ?? null, colors.solid)
    gl.uniform1f(at.hot ?? null, colors.hot)
    gl.uniform2fv(at.thick ?? null, colors.thick)
    gl.uniform1f(at.dots ?? null, aim.dots)
    gl.uniform1f(at.least ?? null, 3 * aim.dense)
    tools[kind].draw()
  }

  return {
    /** Answers whether it could. */
    draw(moment: Moment): boolean {
      const all = Object.values(look?.sheets ?? {}).map((it) => sheets.get(it))
      if (!look || !all.every(Boolean) || gl.isContextLost()) return false
      for (const [index, sheet] of all.entries()) {
        gl.activeTexture(gl.TEXTURE0 + index)
        gl.bindTexture(gl.TEXTURE_2D, sheet ?? null)
      }
      gl.viewport(0, 0, canvas.width, canvas.height)
      const colors = look.isDark ? night : day
      drawHall(moment, viewOf(look))
      drawRacks('images', moment, colors)
      // By day, the haze swallows the lamps of the closed racks.
      if (look.isDark) drawLamps('inRows', moment, colors)
      drawRacks('fronts', moment, colors)
      drawLamps('onRacks', moment, colors)
      drawRacks('cables', moment, colors)
      return true
    },
    /** After the window or the picture on the page has changed its size. */
    measure(): void {
      if (look) aim = aimAt(canvas, viewOf(look))
    },
    blink(turn: number): void {
      if (gl.isContextLost()) return
      tools.inRows.blink(turn)
      tools.onRacks.blink(turn)
    },
    /** Answers once the pictures are on the graphics chip. The ones that nobody sees any more leave it at once. */
    async show(next: Look): Promise<void> {
      look = next
      const wanted = Object.values(next.sheets)
      for (const [address, sheet] of sheets)
        if (!wanted.includes(address)) {
          gl.deleteTexture(sheet)
          sheets.delete(address)
        }
      const missing = wanted.filter((address) => !sheets.has(address))
      const widthOf = (address: string) =>
        address === next.sheets.rack ? 1152 : next.isNarrow ? 828 : 2048
      const sources = await Promise.all(missing.map((it) => unpack(it, widthOf(it))))
      for (const [index, address] of missing.entries()) {
        const source = sources[index]
        if (!source || gl.isContextLost() || look !== next) return
        if (!sheets.has(address)) sheets.set(address, sheetOf(gl, source, gl.RGBA8, gl.RGBA))
        // Whoever moves sees a little more than the picture has. What follows after its edge is its mirror image.
        for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
          gl.texParameteri(gl.TEXTURE_2D, side, gl.MIRRORED_REPEAT)
        // Each one takes the chip a moment.
        await pause()
      }
    },
    /** A phone takes the memory of the chip away from an app that nobody sees. */
    restore(): void {
      tools = setUp(gl)
      sheets.clear()
    },
    leave: () => gl.getExtension('WEBGL_lose_context')?.loseContext(),
  }
}
