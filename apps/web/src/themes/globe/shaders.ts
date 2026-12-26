/*
 * What the graphics chip draws. There is no mesh: for each pixel, the program looks along the line from the eye and finds
 * where it meets the ball. So the edge is always round, and one square is enough.
 */

const start = `#version 300 es
precision highp float;
uniform mat3 turn;
uniform float far, size;
`

/** `at` is the place on the screen in radii of the globe, with a margin for the air around it. */
export const ballCorners = `${start}
in vec2 corner;
out vec2 at;
void main() {
  at = corner * size;
  gl_Position = vec4(corner, 0.0, 1.0);
}`

const ground = `${start}
in vec2 at;
out vec4 color;
uniform float pixel, here;
uniform vec3 sun, bare;

struct Hit { vec3 near; vec3 place; vec2 map; vec2 dx; vec2 dy; float inside; };

/** Where the eye meets the ball, and where that is on the map. */
Hit meet() {
  float thin = far * far - 1.0;
  vec3 ray = normalize(vec3(at / sqrt(thin), -1.0));
  float middle = -far * ray.z;
  float way = middle - sqrt(max(0.0, middle * middle - thin));
  Hit hit;
  hit.near = normalize(vec3(0.0, 0.0, far) + way * ray);
  hit.place = hit.near * turn;
  float lon = atan(hit.place.x, hit.place.z) / 6.2831853;
  hit.map = vec2(lon + 0.5, 0.5 - asin(clamp(hit.place.y, -1.0, 1.0)) / 3.14159265);
  // The map ends in the Pacific. Its other side would be a whole map away, which makes a seam.
  float other = fract(lon + 1.0);
  hit.dx = vec2(abs(dFdx(lon)) < abs(dFdx(other)) ? dFdx(lon) : dFdx(other), dFdx(hit.map.y));
  hit.dy = vec2(abs(dFdy(lon)) < abs(dFdy(other)) ? dFdy(lon) : dFdy(other), dFdy(hit.map.y));
  hit.inside = clamp((1.0 - length(at)) / pixel + 0.5, 0.0, 1.0);
  return hit;
}

/** Lines of latitude and longitude, each 15 degrees. They thin out where they meet at the poles. */
float net(Hit hit) {
  vec2 every = vec2(24.0, 12.0);
  vec2 wide = (abs(hit.dx) + abs(hit.dy)) * every;
  vec2 off = abs(fract(hit.map * every + 0.5) - 0.5);
  vec2 line = 1.0 - smoothstep(wide * 0.15, wide * 0.95, off);
  line.x *= 1.0 - smoothstep(0.93, 0.985, abs(hit.place.y));
  return max(line.x, line.y) * smoothstep(0.08, 0.5, hit.near.z);
}
`

/** A relief map by day. The night lies on it as a shadow. */
export const chartColors = `${ground}
uniform sampler2D chart;
void main() {
  Hit hit = meet();
  vec3 land = textureGrad(chart, hit.map, hit.dx, hit.dy).rgb;
  vec3 ink = mix(bare, land, here);
  ink = mix(ink, vec3(1.0), net(hit) * mix(0.55, 0.26, here));
  float day = smoothstep(-0.12, 0.12, dot(hit.place, sun));
  ink *= mix(vec3(0.60, 0.68, 0.82), vec3(1.0), day);
  // A lamp from the upper left makes it a ball.
  float lamp = dot(hit.near, normalize(vec3(-0.45, 0.6, 0.66)));
  ink *= mix(vec3(0.66, 0.72, 0.80), vec3(1.05), smoothstep(-0.35, 0.85, lamp));
  float edge = 1.0 - hit.near.z;
  ink = mix(ink, vec3(0.90, 0.95, 0.98), 0.62 * pow(edge, 2.6));
  float beside = max(0.0, length(at) - 1.0);
  float air = 0.5 * exp(-beside * 26.0) * (1.0 - hit.inside);
  color = vec4(ink * hit.inside + vec3(1.0) * air, hit.inside + air);
}`

/** The earth from far above. Where it is night, one sees the lights of the cities. */
export const spaceColors = `${ground}
uniform sampler2D day, lights;
void main() {
  Hit hit = meet();
  vec3 land = mix(bare, textureGrad(day, hit.map, hit.dx, hit.dy).rgb, here);
  float light = textureGrad(lights, hit.map, hit.dx, hit.dy).r * here;
  float high = dot(hit.place, sun);
  float isDay = smoothstep(-0.10, 0.22, high);
  vec3 toEye = vec3(0.0, 0.0, 1.0);
  vec3 toSun = turn * sun;

  float isSea = smoothstep(0.0, 0.06, land.b - max(land.r, land.g) * 1.25);
  vec3 lit = pow(land, vec3(0.82)) * (0.2 + 1.05 * max(high, 0.0));
  float glint = pow(max(dot(reflect(-toSun, hit.near), toEye), 0.0), 26.0);
  lit += vec3(1.0, 0.86, 0.66) * glint * isSea * 0.4;
  // The sun is red where it goes down.
  lit = mix(lit, lit * vec3(1.5, 0.82, 0.55), smoothstep(0.24, 0.0, high) * 0.7);

  float moon = 0.35 + 0.65 * max(0.0, dot(hit.near, normalize(vec3(-0.5, 0.55, 0.67))));
  vec3 dark = (pow(land, vec3(0.9)) * vec3(0.15, 0.21, 0.34) + vec3(0.004, 0.011, 0.026)) * moon;
  vec3 lamps = mix(vec3(1.0, 0.56, 0.2), vec3(1.0, 0.88, 0.66), light) * pow(light, 1.15) * 1.35;
  vec3 ink = mix(dark + lamps, lit, isDay);
  ink += vec3(0.45, 0.62, 0.85) * net(hit) * mix(0.22, 0.05, here);

  // The air is blue at the edge, and brightest where the sun shines through it.
  float edge = 1.0 - max(hit.near.z - 1.0 / far, 0.0);
  float shine = smoothstep(-0.35, 0.5, dot(normalize(vec3(at, 0.0) + 1e-4), toSun));
  vec3 sky = mix(vec3(0.10, 0.24, 0.52), vec3(0.36, 0.66, 1.0), shine);
  ink = mix(ink, sky, pow(edge, 5.0) * (0.42 + 0.5 * shine));
  float beside = max(0.0, length(at) - 1.0);
  float air = (exp(-beside * 34.0) * 0.55 + exp(-beside * 11.0) * 0.2) * (0.35 + 0.75 * shine);
  air *= 1.0 - smoothstep(0.7, 1.0, beside / (size - 1.0));
  vec3 around = sky * air * (1.0 - hit.inside);
  color = vec4(ink * hit.inside + around, hit.inside + (1.0 - hit.inside) * air * 0.6);
}`

/** Brings a point near the ground to the screen, and tells whether the globe is in front of it. */
const above = `
uniform float pixel;
vec3 seen(vec3 place) {
  vec3 near = turn * place;
  vec2 at = near.xy * sqrt(far * far - 1.0) / (far - near.z);
  float front = smoothstep(0.0, 0.12, near.z - 1.0 / far);
  return vec3(at, max(front, smoothstep(1.0, 1.02, length(at))));
}
`

/** A route is a ribbon from one place to the other, over the great circle between them. */
export const routeCorners = `${start}${above}
in vec2 corner;
uniform vec3 from, to;
uniform float wide;
out vec3 along;
vec3 way(float part) {
  float angle = acos(clamp(dot(from, to), -1.0, 1.0));
  vec3 ground = (sin((1.0 - part) * angle) * from + sin(part * angle) * to) / max(sin(angle), 1e-4);
  return ground * (1.004 + 0.32 * (angle / 3.1416) * 4.0 * part * (1.0 - part));
}
void main() {
  vec3 here = seen(way(corner.x));
  vec2 next = seen(way(corner.x + 0.01)).xy;
  vec2 straight = normalize(next - here.xy + 1e-6);
  vec2 at = here.xy + vec2(-straight.y, straight.x) * corner.y * wide * pixel;
  along = vec3(corner, here.z);
  gl_Position = vec4(at / size, 0.0, 1.0);
}`

/** What flies along a route draws a short tail behind it. */
export const routeColors = `${start}
in vec3 along;
out vec4 color;
uniform vec3 ink;
uniform float grown, letter, strong;
void main() {
  float behind = letter - along.x;
  float tail = step(0.0, behind) * exp(-behind * 16.0);
  float sharp = 1.0 - smoothstep(0.35, 1.0, abs(along.y));
  float line = (strong + tail * (1.0 - strong)) * step(along.x, grown);
  float alpha = line * sharp * along.z * smoothstep(0.0, 0.03, along.x) * smoothstep(1.0, 0.97, along.x);
  color = vec4(mix(ink, vec3(1.0), tail * 0.55), 1.0) * alpha;
}`

/** The places of the news, as dots with a ring. */
export const pinCorners = `${start}${above}
uniform vec3 place;
uniform float across;
out float front;
void main() {
  vec3 here = seen(place * 1.002);
  front = here.z;
  gl_Position = vec4(here.xy / size, 0.0, 1.0);
  gl_PointSize = across;
}`

export const pinColors = `${start}
in float front;
out vec4 color;
uniform vec3 ink, rim;
uniform float across, core, wave;
void main() {
  float off = length(gl_PointCoord - 0.5) * across;
  float point = clamp(core - off + 0.5, 0.0, 1.0);
  float ring = clamp(core * 1.5 - off + 0.5, 0.0, 1.0);
  float reach = mix(core, across * 0.5 - 1.5, wave);
  float pulse = (1.0 - smoothstep(0.0, 1.6, abs(off - reach))) * (1.0 - wave) * step(0.001, wave);
  vec4 body = vec4(mix(rim, ink, point), 1.0) * ring;
  color = (body + vec4(ink, 1.0) * pulse * (1.0 - ring)) * front;
}`
