/*
 * What the graphics chip draws. The hall is a box without a front: five planes, on which the picture lies as if a
 * projector stood where the camera was. From there, nobody can tell it from the picture. As soon as the eye moves, the
 * walls, the floor and the end of the aisle move as they would in a real hall. The open racks are planes as well.
 */

const eye = `#version 300 es
precision highp float;
/** Where the aisle vanishes, and how large something is at a distance of one meter. Both in parts of the canvas. */
uniform vec2 vanish, scale;
/** How far the eye has moved: to the right, up and forward. */
uniform vec3 eye;
vec4 see(vec3 place) {
  vec3 from = place - eye;
  return vec4((vanish * 2.0 - 1.0) * from.z + 2.0 * scale * from.xy, 0.0, from.z);
}
`

export const hallCorners = `${eye}
in vec3 place;
/** The same for the picture, from where it was taken. */
uniform vec2 middle, reach;
out vec3 at;
void main() {
  // The walls begin right beside the eye, wherever it is.
  vec3 here = vec3(place.xy, max(place.z, eye.z + 0.2));
  at = vec3(middle * here.z + reach * vec2(here.x, -here.y), here.z);
  gl_Position = see(here);
}`

export const hallColors = `#version 300 es
precision highp float;
in vec3 at;
uniform sampler2D lit, off;
/** How much of the light is gone. */
uniform float dim;
out vec4 color;
void main() {
  color = vec4(mix(textureProj(lit, at).rgb, textureProj(off, at).rgb, dim), 1.0);
}`

export const rackCorners = `${eye}
in vec3 place;
/** Where it is on the front of the rack, from 0 to 1. */
in vec2 on;
/** The column of the sheet. */
in float kind;
out vec2 at;
out vec3 here;
flat out float which;
void main() {
  at = on;
  here = place;
  which = kind;
  gl_Position = see(place);
}`

export const rackColors = `#version 300 es
precision highp float;
in vec2 at;
in vec3 here;
flat in float which;
uniform sampler2D sheet;
uniform vec3 eye;
uniform float dim;
/** The light on the racks, and how much more there is below the light that fails. */
uniform vec3 light;
uniform float lamp;
/** The haze: its color, and how thick it is. */
uniform vec3 haze;
uniform vec2 thick;
/** How much one sees of an image in the floor. It is 0 for everything else. */
uniform float mirror;
out vec4 color;
void main() {
  // The sheet has the front and the cables of two racks beside each other. The side is as plain as the frame.
  vec2 on = which < 0.0 ? vec2(0.006, 0.5) : vec2((which + clamp(at.x, 0.02, 0.98)) / 4.0, 1.0 - at.y);
  vec4 it = texture(sheet, on);
  float near = (here.z - 8.5) / 3.0;
  float bright = 1.0 + lamp * exp(-near * near) * (1.0 - dim);
  vec3 seen = sqrt(it.rgb * it.rgb * light * (0.4 + 0.6 * at.y) * bright);
  float far = here.z - eye.z;
  seen = mix(seen, haze * bright, clamp(thick.x + far * far * thick.y, 0.0, 1.0));
  // The edges are as soft as the chip would make them with four times the memory.
  vec2 edge = min(at, 1.0 - at) / fwidth(at);
  float alpha = it.a * clamp(min(edge.x, edge.y), 0.0, 1.0);
  if (mirror > 0.0) alpha *= mirror * (1.0 - at.y) * (1.0 - at.y);
  color = vec4(seen * alpha, alpha);
}`

export const lampCorners = `${eye}
/** The last number is its size in meters. */
in vec4 place;
in float kind;
in float on;
uniform vec3 tints[4];
/** How many dots a meter has at a distance of one meter, and how many the smallest lamp has. */
uniform float dots, least;
uniform vec2 thick;
out vec4 shine;
void main() {
  float far = place.z - eye.z;
  gl_Position = see(place.xyz);
  gl_PointSize = max(least, dots * place.w / far);
  shine = vec4(tints[int(kind)], 1.0) * clamp(1.0 - far * far * thick.y, 0.0, 1.0);
  // Whatever is off lies outside of everything.
  if (on < 0.5) gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
}`

export const lampColors = `#version 300 es
precision highp float;
in vec4 shine;
/** How much a lamp covers, as the rest of it is only light, and how white its middle is. */
uniform float solid, hot;
out vec4 color;
void main() {
  float far = length(gl_PointCoord - 0.5) * 2.0;
  float core = smoothstep(0.3, 0.14, far);
  float around = pow(max(0.0, 1.0 - far), 2.2) * 0.7;
  float alpha = max(core, around);
  // A bright lamp is almost white in its middle.
  vec3 tone = mix(shine.rgb, shine.aaa, hot * smoothstep(0.24, 0.0, far));
  color = vec4(tone, solid * shine.a) * alpha;
}`
