import type { Order, Pixels } from './unpack.ts'

/** What themes need to draw on the graphics chip. */

export interface Tool {
  program: WebGLProgram
  at: Record<string, WebGLUniformLocation | null>
}

/** Builds a program, or fails where the chip cannot do it. The first attributes get the places 0, 1 and so on. */
export function build(
  gl: WebGL2RenderingContext,
  corners: string,
  colors: string,
  ...attributes: string[]
): Tool {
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
  for (const [place, name] of attributes.entries()) gl.bindAttribLocation(program, place, name)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost())
    throw new Error(`The theme cannot be drawn: ${gl.getProgramInfoLog(program)}`)
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) ?? 0
  const names = Array.from({ length: count }, (_, at) => gl.getActiveUniform(program, at)?.name)
  return {
    program,
    at: Object.fromEntries(
      names.flatMap((name) => (name ? [[name, gl.getUniformLocation(program, name)]] : [])),
    ),
  }
}

/** Puts a picture on the chip, for something that one also sees from the side or from far away. */
export function sheetOf(
  gl: WebGL2RenderingContext,
  source: TexImageSource,
  inside: number,
  format: number,
): WebGLTexture {
  const sheet = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, sheet)
  gl.texImage2D(gl.TEXTURE_2D, 0, inside, format, gl.UNSIGNED_BYTE, source)
  gl.generateMipmap(gl.TEXTURE_2D)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  const sharp = gl.getExtension('EXT_texture_filter_anisotropic')
  if (sharp) gl.texParameteri(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 4)
  return sheet
}

/** A picture that is ready for the chip, unpacked beside the page. */
export async function unpack(address: string, width: number): Promise<TexImageSource> {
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
