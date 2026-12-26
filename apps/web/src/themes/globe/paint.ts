import {
  ballCorners,
  chartColors,
  pinColors,
  pinCorners,
  routeColors,
  routeCorners,
  spaceColors,
} from './shaders.ts'
import { distance, matrixOf, type Spot, vectorOf } from './sphere.ts'
import type { Order, Pixels } from './unpack.ts'

/** How far the picture goes beyond the globe, in its radii. The routes and the air need this room. */
export const margin = 1.19

/** What the ground looks like, how steep it is, and the lights of the cities. */
export type Maps = Record<'ground' | 'relief' | 'lights', string>

/** A route from a place to the person, and how far it is on its way. */
export interface Way {
  from: Spot
  /** How much of it is there, from nothing to 1. */
  grown: number
  /** Where the letter is that flies along it. Beyond 1 there is none. */
  letter: number
  strong: number
}

/** Everything that one picture of the globe shows. */
export interface Picture {
  middle: Spot
  sun: Spot
  isDark: boolean
  /** How far the maps have faded in. Until then there are only the lines of a globe. */
  here: number
  pins: { at: Spot; isChosen: boolean }[]
  /** The ring that goes out from the chosen place, from 0 to 1. */
  wave: number
  home: Spot | undefined
  ways: Way[]
  /** Red, green and blue of the lines, of the rim around a dot, and of the globe as long as it has no map. */
  ink: number[]
  rim: number[]
  bare: number[]
}

type Uniforms = Record<string, WebGLUniformLocation | null>
interface Tool {
  program: WebGLProgram
  at: Uniforms
}

function build(gl: WebGL2RenderingContext, corners: string, colors: string): Tool {
  const program = gl.createProgram()
  for (const [kind, text] of [
    [gl.VERTEX_SHADER, corners],
    [gl.FRAGMENT_SHADER, colors],
  ] as const) {
    const shader = gl.createShader(kind) as WebGLShader
    gl.shaderSource(shader, text)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  // All of them have the corners in the same place, so they can share their setup.
  gl.bindAttribLocation(program, 0, 'corner')
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost())
    throw new Error(`The globe cannot be drawn: ${gl.getProgramInfoLog(program)}`)
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) ?? 0
  const names = Array.from({ length: count }, (_, at) => gl.getActiveUniform(program, at)?.name)
  return {
    program,
    at: Object.fromEntries(
      names.flatMap((name) => (name ? [[name, gl.getUniformLocation(program, name)]] : [])),
    ),
  }
}

const steps = 72

function setUp(gl: WebGL2RenderingContext) {
  const tools = {
    chart: build(gl, ballCorners, chartColors),
    space: build(gl, ballCorners, spaceColors),
    route: build(gl, routeCorners, routeColors),
    pin: build(gl, pinCorners, pinColors),
  }
  const shapeOf = (corners: number[]) => {
    const shape = gl.createVertexArray()
    gl.bindVertexArray(shape)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(corners), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    return shape
  }
  const square = shapeOf([-1, -1, 1, -1, -1, 1, 1, 1])
  const ribbon = shapeOf(
    Array.from({ length: steps + 1 }, (_, at) => [at / steps, -1, at / steps, 1]).flat(),
  )
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  return { ...tools, square, ribbon }
}

/** How wide the maps are. A phone shows no more than 2048 of them, and more would only take its memory. */
const widths: Record<keyof Maps, number> = { ground: 3072, relief: 2048, lights: 3072 }
const widthOf = (map: keyof Maps, side: number) => Math.min(widths[map], side > 1300 ? 3072 : 2048)

async function load(address: string, width: number): Promise<TexImageSource> {
  const worker = new Worker(new URL('./unpack.ts', import.meta.url), { type: 'module' })
  const map = await new Promise<Pixels | undefined>((done) => {
    worker.onmessage = ({ data }: MessageEvent<Pixels | undefined>) => done(data)
    worker.onerror = () => done(undefined)
    const order: Order = { address: new URL(address, location.href).href, width }
    worker.postMessage(order)
  })
  worker.terminate()
  if (map) return new ImageData(map.data, map.width)
  const image = new Image()
  image.src = address
  await image.decode()
  return image
}

const pause = () => new Promise((done) => setTimeout(done, 40))

/** Draws the globe on a canvas. There is none where the browser or the graphics chip cannot do that. */
export function painter(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false, alpha: true })
  if (!gl) return undefined
  let tools = setUp(gl)
  const sharp = gl.getExtension('EXT_texture_filter_anisotropic')
  const sheets = new Map<string, WebGLTexture>()
  let wanted: string[] = []

  const put = (map: string, address: string, source: TexImageSource) => {
    const texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    // Only the ground has colors.
    const [inside, format] = map === 'ground' ? [gl.RGBA8, gl.RGBA] : [gl.R8, gl.RED]
    gl.texImage2D(gl.TEXTURE_2D, 0, inside, format, gl.UNSIGNED_BYTE, source)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    // Towards the edge, one looks at the map from the side.
    if (sharp) gl.texParameteri(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 4)
    sheets.set(address, texture)
  }

  const use = ({ program, at }: Tool, { middle }: Picture) => {
    // biome-ignore lint/correctness/useHookAtTopLevel: it belongs to WebGL and not to React
    gl.useProgram(program)
    gl.uniformMatrix3fv(at.turn ?? null, false, matrixOf(middle))
    gl.uniform1f(at.far ?? null, distance)
    gl.uniform1f(at.size ?? null, margin)
    gl.uniform1f(at.pixel ?? null, (2 * margin) / canvas.width)
    return at
  }

  const ball = (picture: Picture) => {
    const at = use(picture.isDark ? tools.space : tools.chart, picture)
    gl.uniform3fv(at.sun ?? null, vectorOf(picture.sun))
    gl.uniform3fv(at.bare ?? null, picture.bare)
    gl.uniform1f(at.here ?? null, picture.here)
    for (const [index, address] of wanted.entries()) {
      gl.activeTexture(gl.TEXTURE0 + index)
      gl.bindTexture(gl.TEXTURE_2D, sheets.get(address) ?? null)
    }
    gl.uniform1i(at.chart ?? at.day ?? null, 0)
    gl.uniform1i(at.relief ?? null, 1)
    gl.uniform1i(at.lights ?? null, 2)
    gl.bindVertexArray(tools.square)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  const routes = (picture: Picture, dense: number) => {
    if (!picture.home) return
    const at = use(tools.route, picture)
    gl.uniform3fv(at.to ?? null, vectorOf(picture.home))
    gl.uniform3fv(at.ink ?? null, picture.ink)
    gl.uniform1f(at.wide ?? null, 1.5 * dense)
    gl.bindVertexArray(tools.ribbon)
    for (const { from, grown, letter, strong } of picture.ways) {
      gl.uniform3fv(at.from ?? null, vectorOf(from))
      gl.uniform1f(at.grown ?? null, grown)
      gl.uniform1f(at.letter ?? null, letter)
      gl.uniform1f(at.strong ?? null, strong)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 2 * steps + 2)
    }
  }

  const pins = (picture: Picture, dense: number) => {
    const at = use(tools.pin, picture)
    gl.uniform3fv(at.ink ?? null, picture.ink)
    gl.uniform3fv(at.rim ?? null, picture.rim)
    gl.bindVertexArray(tools.square)
    for (const { at: spot, isChosen } of picture.pins) {
      gl.uniform3fv(at.place ?? null, vectorOf(spot))
      gl.uniform1f(at.across ?? null, (isChosen ? 64 : 16) * dense)
      gl.uniform1f(at.core ?? null, (isChosen ? 5 : 3.6) * dense)
      gl.uniform1f(at.wave ?? null, isChosen ? picture.wave : 0)
      gl.drawArrays(gl.POINTS, 0, 1)
    }
  }

  return {
    draw(picture: Picture): void {
      if (gl.isContextLost()) return
      const dense = canvas.width / (canvas.clientWidth || canvas.width)
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      ball(picture)
      routes(picture, dense)
      pins(picture, dense)
    },
    /** Answers once the maps are on the graphics chip. The ones that nobody sees any more leave it at once. */
    async show(maps: Maps | undefined): Promise<void> {
      wanted = Object.values(maps ?? {})
      for (const [address, texture] of sheets)
        if (!wanted.includes(address)) {
          gl.deleteTexture(texture)
          sheets.delete(address)
        }
      const missing = (Object.entries(maps ?? {}) as [keyof Maps, string][]).filter(
        ([, address]) => !sheets.has(address),
      )
      const sources = await Promise.all(
        missing.map(([map, address]) => load(address, widthOf(map, canvas.width))),
      )
      for (const [index, [map, address]] of missing.entries()) {
        const source = sources[index]
        if (!source || gl.isContextLost()) return
        if (wanted.includes(address) && !sheets.has(address)) put(map, address, source)
        // Each one takes the chip a moment, and in between the globe can turn on.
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
