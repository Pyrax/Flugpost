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
uniform sampler2D relief, lights;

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

/** Where the ground looks to. The upper half of the map says how steep it is to the east, the lower one to the north. */
vec3 slope(Hit hit, float strong) {
  vec2 halves = vec2(1.0, 0.5);
  vec2 spot = vec2(hit.map.x, clamp(hit.map.y * 0.5, 0.002, 0.498));
  float toEast = textureGrad(relief, spot, hit.dx * halves, hit.dy * halves).r;
  float toNorth = textureGrad(relief, spot + vec2(0.0, 0.5), hit.dx * halves, hit.dy * halves).r;
  vec2 steep = (vec2(toEast, toNorth) - 0.502) * 2.0 * strong * here;
  // Seen from the side, the mountains would only flicker.
  steep *= smoothstep(0.0, 0.45, hit.near.z);
  vec3 east = normalize(vec3(hit.place.z, 0.0, -hit.place.x) + 1e-5);
  return normalize(hit.near - turn * (east * steep.x + cross(hit.place, east) * steep.y));
}

/** Light adds up only in linear colors. The square is close enough to what a screen does. */
vec3 linear(vec3 seen) { return seen * seen; }
/** Bright parts get closer to white and never reach it. A little noise hides the steps between dark colors. */
vec4 finish(vec3 light, float alpha) {
  float noise = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  return vec4(sqrt(light) + noise / 255.0 * alpha, alpha);
}
`

/** A globe on a desk, under a large window at the upper left. The night lies on it, with the lights of the cities. */
export const chartColors = `${ground}
uniform sampler2D chart;
void main() {
  Hit hit = meet();
  vec3 map = mix(bare, textureGrad(chart, hit.map, hit.dx, hit.dy).rgb, here);
  float isSea = smoothstep(0.05, 0.13, map.b - map.r) * here;
  vec3 ink = linear(mix(map, vec3(1.0), net(hit) * mix(0.55, 0.3, here)));
  vec3 up = slope(hit, 0.85);

  vec3 toLamp = normalize(vec3(-0.66, 0.74, 0.50));
  float lamp = max(0.0, (dot(up, toLamp) + 0.25) / 1.25);
  // What comes from all sides is blue from above and warmer from the desk, and less of it gets to the edge.
  vec3 room = mix(vec3(0.44, 0.42, 0.43), vec3(0.46, 0.56, 0.70), up.y * 0.5 + 0.5);
  room *= mix(0.55, 1.0, smoothstep(0.0, 0.7, hit.near.z));
  vec3 light = vec3(1.0, 0.96, 0.89) * lamp * 0.93 + room * 0.66;

  float high = dot(hit.place, sun);
  float day = smoothstep(-0.20, 0.16, high);
  light *= mix(vec3(0.27, 0.35, 0.56), vec3(1.0), day);
  ink *= light;
  float city = textureGrad(lights, hit.map, hit.dx, hit.dy).r * here;
  ink += vec3(1.0, 0.72, 0.36) * city * city * 0.9 * (1.0 - smoothstep(-0.12, 0.0, high));

  // The varnish shows the window, most of all on the smooth sea.
  float shine = max(0.0, dot(mix(up, hit.near, isSea), normalize(toLamp + vec3(0.0, 0.0, 1.0))));
  float gloss = pow(shine, 160.0) * 0.16 + pow(shine, 24.0) * 0.06;
  ink += vec3(1.0, 0.98, 0.94) * gloss * mix(0.35, 1.0, isSea) * mix(0.4, 1.0, day);
  float edge = pow(1.0 - hit.near.z, 3.5);
  ink = mix(ink, vec3(0.62, 0.74, 0.86) * (0.45 + 0.75 * smoothstep(-0.6, 0.8, dot(hit.near, toLamp))), edge * 0.42);

  // It throws a soft shadow to the lower right.
  float shadow = smoothstep(0.12, -0.05, length(at - vec2(0.04, -0.055)) - 1.0);
  shadow *= 0.34 * smoothstep(-0.75, 0.35, dot(normalize(at + 1e-4), vec2(0.6, -0.8)));
  shadow *= 1.0 - hit.inside;
  color = finish(ink, 1.0) * hit.inside + vec4(vec3(0.20, 0.27, 0.38), 1.0) * shadow;
}`

/** The earth from far above, in the light of the sun. Where it is night, one sees the lights of the cities. */
export const spaceColors = `${ground}
uniform sampler2D day;
void main() {
  Hit hit = meet();
  vec3 seen = mix(bare, textureGrad(day, hit.map, hit.dx, hit.dy).rgb, here);
  float isSea = smoothstep(0.0, 0.06, seen.b - max(seen.r, seen.g) * 1.25) * here;
  vec3 ground = linear(seen);
  vec3 up = normalize(mix(slope(hit, 1.0), hit.near, isSea));
  vec3 toEye = vec3(0.0, 0.0, 1.0);
  vec3 toSun = turn * sun;
  float high = dot(hit.place, sun);

  // Low sun is red, and it makes the shadows of the mountains long.
  vec3 sunny = mix(vec3(1.0, 0.42, 0.18), vec3(1.0, 0.95, 0.88), smoothstep(0.0, 0.30, high));
  float falls = max(0.0, dot(up, toSun)) * smoothstep(-0.03, 0.08, high);
  float isDay = smoothstep(-0.14, 0.30, high);
  vec3 ink = ground * (sunny * falls * 3.1 + vec3(0.22, 0.38, 0.70) * isDay * 0.32);
  // The sea mirrors the sun, and at the edge the sky.
  float mirror = max(0.0, dot(hit.near, normalize(toSun + toEye)));
  float glint = pow(mirror, 500.0) * 0.16 + pow(mirror, 48.0) * 0.10;
  ink += sunny * vec3(1.0, 0.82, 0.58) * glint * isSea * smoothstep(0.04, 0.4, high);
  ink += vec3(0.05, 0.14, 0.34) * pow(1.0 - hit.near.z, 3.0) * isSea * isDay;

  // The night has the moon and the lamps of the cities, with some light in the air around them.
  float moon = 0.3 + 0.9 * max(0.0, dot(up, normalize(vec3(-0.5, 0.6, 0.62))));
  vec3 dark = (ground * vec3(0.045, 0.075, 0.16) + vec3(0.0004, 0.0016, 0.0048)) * moon;
  float city = textureGrad(lights, hit.map, hit.dx, hit.dy).r * here;
  float glow = textureGrad(lights, hit.map, hit.dx * 9.0, hit.dy * 9.0).r * here;
  dark += vec3(1.0, 0.70, 0.36) * city * city * 1.5 + vec3(1.0, 0.44, 0.13) * (glow * glow * 0.5 + city * 0.05);
  ink += dark * (1.0 - smoothstep(-0.10, 0.10, high));
  ink += vec3(0.16, 0.30, 0.62) * net(hit) * mix(0.10, 0.012, here);

  // The more air one looks through, the bluer it is. Where the sun goes down, it glows.
  float air = 1.0 - exp(-0.034 / (max(0.0, hit.near.z - 1.0 / far) + 0.045));
  float dusk = smoothstep(-0.22, 0.02, high) * (1.0 - smoothstep(0.02, 0.32, high));
  vec3 sky = mix(vec3(0.13, 0.33, 0.86), vec3(0.42, 0.68, 1.0), air) * isDay + vec3(0.85, 0.34, 0.14) * dusk * 0.25;
  ink = ink * (1.0 - air * 0.75) + sky * air * 0.85 + vec3(0.006, 0.016, 0.04) * air;

  // Around the globe it thins out quickly, and shines only on the side of the sun.
  float beside = max(0.0, length(at) - 1.0);
  float side = dot(normalize(vec3(at, 0.0) + 1e-4), toSun);
  float shines = smoothstep(-0.30, 0.55, side);
  vec3 halo = vec3(0.30, 0.58, 1.0) * exp(-beside * 110.0) * 0.62 + vec3(0.05, 0.19, 0.66) * exp(-beside * 34.0) * 0.26;
  halo *= shines + 0.035;
  halo += vec3(0.9, 0.34, 0.12) * exp(-beside * 80.0) * 0.12 * smoothstep(-0.35, -0.05, side) * (1.0 - smoothstep(-0.05, 0.3, side));
  halo *= 1.0 - smoothstep(0.6, 1.0, beside / (size - 1.0));
  vec4 ball = finish(1.0 - exp(-ink * 1.25), 1.0) * hit.inside;
  vec4 around = vec4(sqrt(1.0 - exp(-halo * 1.25)), 0.0) * (1.0 - hit.inside);
  around.a = around.b * 0.5;
  color = ball + around;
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
