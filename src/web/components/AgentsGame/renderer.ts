import type { OfficeLook } from "./looks.js";
import { MATERIAL, rgb, SHAPE_SIZE, type Light, type Model, type Vec3 } from "./model.js";
import { AISLE_TOP, type Area } from "./room-plan.js";

/** What of the office is on the canvas, in metres. */
export interface Camera {
    /** What the middle of the canvas looks at, to the right and up on the screen. */
    centerX: number;
    centerY: number;
    /** Half of what is seen. */
    halfWidth: number;
    halfHeight: number;
}

/** The one room that keeps its colors while all else turns gray. */
export interface Focus {
    area: Area;
    /** From 0, all as usual, to 1. */
    amount: number;
}

const DIAGONAL = Math.SQRT1_2;
const TILT = Math.PI / 6;
/** The directions of the screen in the office: seen from the front corner, 30 degrees from above. */
const RIGHT: Vec3 = [DIAGONAL, 0, -DIAGONAL];
const UP: Vec3 = [-Math.sin(TILT) * DIAGONAL, Math.cos(TILT), -Math.sin(TILT) * DIAGONAL];
const FORWARD: Vec3 = [-Math.cos(TILT) * DIAGONAL, -Math.sin(TILT), -Math.cos(TILT) * DIAGONAL];

const MAX_LIGHTS = 96;
/** Texels of the lamp texture for each lamp: place and reach, color, box. */
const LIGHT_ROWS = 3;
/** The canvas is cut into tiles that know which lamps reach them: one bit for each, 32 in a number. */
const TILE_COLUMNS = 64;
const TILE_ROWS = 36;
/** Metres beyond its box a lamp still shines: 0.05 of fading and 0.05 by which LIGHT looks aside. */
const BOX_EDGE = 0.1;
const NO_BOX = [-1000, -1000, 1000, 1000];
const SHADOW_SIZE = 4096;
/** What of the surroundings casts shadows too, and how high the office may get. */
const MARGIN = 4;
const LOWEST = -1;
const HIGHEST = 5;
/** Metres the edge of a shadow is soft, and by which a surface does not shade itself. */
const SHADOW_BLUR = 0.058;
const SHADOW_BIAS = 0.048;
/** Corners and shadows are worked out for every second dot, then spread along surfaces. */
const SHADE_STEP = 2;
/** Depth where nothing was drawn. */
const NOTHING = 999;
/** Steps in a quarter of a rounded edge: few where the edge is too small to see them. */
const ROUND_STEPS = [1, 2, 3, 5];
/** Dots by which an edge with few steps may be off. */
const EDGE_ERROR = 0.12;
/** Shapes lie in a batch by the radius of their edges, in metres up to these. */
const RADIUS_GROUPS = [0.006, 0.015, 0.031, 0.061, 0.121, Infinity];
const BLUR_REACH = 2.4;
/** Metres around its area that still belong to a room: half of its walls, or the whole wall of the building. */
const ROOM_EDGE = 0.08;
const BUILDING_EDGE = 0.25;
/** Up to here it is the floor between the rooms; the carpet of a room lies higher. */
const AISLE_HEIGHT = AISLE_TOP + 0.002;
/** How far what is not in focus fades to the brightness of the ground outside. */
const FADED = 0.35;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DShadow;
`;

/** One triangle over everything. */
const FULL_VERTEX = `${HEAD}
void main() {
    gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0, 0, 1);
}`;

/** One rounded box stands for every shape: its corners slide apart to the wanted size. */
const SHAPE_VERTEX = `${HEAD}
layout(location = 0) in vec3 aNormal;
layout(location = 1) in vec3 aCorner;
layout(location = 2) in vec3 aMiddle;
layout(location = 3) in vec3 aHalf;
layout(location = 4) in vec2 aRounding;
layout(location = 5) in vec2 aTurn;
layout(location = 6) in vec3 aColor;
layout(location = 7) in vec2 aSurface;
uniform mat4 uProjection;
out vec3 vNormal, vPlace, vInside;
flat out vec3 vColor;
flat out vec2 vSurface;
void main() {
    vec3 radius = min(aRounding.xyx, aHalf);
    vec3 place = aCorner * (aHalf - radius) + aNormal * radius;
    vec3 normal = normalize(aNormal / max(radius, vec3(0.004)));
    vInside = place / aHalf;
    float c = cos(aTurn.y), s = sin(aTurn.y);
    place = vec3(place.x, c * place.y - s * place.z, s * place.y + c * place.z);
    normal = vec3(normal.x, c * normal.y - s * normal.z, s * normal.y + c * normal.z);
    c = cos(aTurn.x);
    s = sin(aTurn.x);
    place = vec3(c * place.x + s * place.z, place.y, c * place.z - s * place.x);
    normal = vec3(c * normal.x + s * normal.z, normal.y, c * normal.z - s * normal.x);
    vPlace = place + aMiddle;
    vNormal = normal;
    vColor = aColor;
    vSurface = aSurface;
    gl_Position = uProjection * vec4(vPlace, 1);
}`;

/** Color and glow, then direction and depth of what is in front. */
const SHAPE_FRAGMENT = `${HEAD}
in vec3 vNormal, vPlace, vInside;
flat in vec3 vColor;
flat in vec2 vSurface;
uniform vec3 uForward;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oSurface;
float random(vec2 seed) {
    seed = fract(seed * vec2(0.1031, 0.1030));
    seed += dot(seed, seed.yx + 33.33);
    return fract((seed.x + seed.y) * seed.x);
}
/** Like random, but flowing from one whole place to the next. */
float cloud(vec2 place) {
    vec2 cell = floor(place);
    vec2 inside = smoothstep(0.0, 1.0, place - cell);
    return mix(mix(random(cell), random(cell + vec2(1, 0)), inside.x), mix(random(cell + vec2(0, 1)), random(cell + 1.0), inside.x), inside.y);
}
void main() {
    vec3 normal = normalize(vNormal);
    vec3 color = vColor;
    int material = int(vSurface.x + 0.5);
    bool isTop = normal.y > 0.6;
    if(material == ${MATERIAL.PLANKS} && isTop) {
        float row = floor(vPlace.z / 0.34);
        float along = (vPlace.x + random(vec2(row, 1)) * 9.0) / 2.1;
        color *= 0.97 * (0.93 + 0.13 * random(vec2(floor(along), row)));
        if(fract(vPlace.z / 0.34) < 0.05 || fract(along) < 0.01) { color *= 0.86; }
    }
    else if(material == ${MATERIAL.BOARDS} && !isTop) {
        // upright boards
        float along = (abs(normal.x) > abs(normal.z) ? vPlace.z : vPlace.x) / 0.2;
        color *= 0.93 + 0.13 * random(vec2(floor(along) + 200.0, 3));
        if(fract(along) < 0.14) { color *= 0.76; }
    }
    else if(material == ${MATERIAL.HERRINGBONE} && isTop) {
        // boards as long as four are wide, in turn along x and along z
        vec2 place = vPlace.xz / 0.24;
        vec2 cell = floor(place);
        float turn = mod(cell.x - cell.y, 8.0);
        bool isAlongX = turn < 4.0;
        vec2 first = isAlongX ? cell - vec2(turn, 0) : cell - vec2(0, 7.0 - turn);
        vec2 inside = place - first;
        vec2 toEdge = min(inside, (isAlongX ? vec2(4, 1) : vec2(1, 4)) - inside);
        color *= (isAlongX ? 0.98 : 0.9) + 0.09 * random(first + 200.0);
        if(min(toEdge.x, toEdge.y) < 0.05) { color *= 0.88; }
    }
    else if(material == ${MATERIAL.TILES} && isTop) {
        vec2 place = vPlace.xz / 0.7;
        vec2 toEdge = 0.5 - abs(fract(place) - 0.5);
        color *= 0.96 + 0.06 * random(floor(place) + 200.0);
        if(min(toEdge.x, toEdge.y) < 0.022) { color *= 0.86; }
    }
    else if(material == ${MATERIAL.TERRAZZO} && isTop) {
        // one chip of stone in each cell, turned and cut differently
        vec2 place = vPlace.xz / 0.2;
        vec2 cell = floor(place) + 200.0;
        float size = 0.12 + 0.2 * random(cell + 7.0);
        vec2 middle = vec2(random(cell), random(cell + 31.0)) * (1.0 - 2.0 * size) + size;
        float angle = random(cell + 53.0) * 3.14;
        vec2 away = mat2(cos(angle), sin(angle), -sin(angle), cos(angle)) * (fract(place) - middle);
        if(abs(away.x) + abs(away.y) * 1.5 < size) {
            float kind = random(cell + 71.0);
            color *= kind < 0.35 ? vec3(0.8, 0.8, 0.83) : kind < 0.6 ? vec3(1.02, 0.86, 0.76) : kind < 0.8 ? vec3(0.8, 0.91, 0.87) : vec3(1.12);
        }
        vec2 slab = 0.5 - abs(fract(vPlace.xz / 2.0) - 0.5);
        if(min(slab.x, slab.y) < 0.006) { color *= 0.88; }
    }
    else if(material == ${MATERIAL.CHECK} && isTop) {
        vec2 place = vPlace.xz / 0.7;
        vec2 cell = floor(place);
        vec2 toEdge = 0.5 - abs(fract(place) - 0.5);
        color *= (mod(cell.x + cell.y, 2.0) < 0.5 ? 1.05 : 0.83) + 0.03 * random(cell + 200.0);
        if(min(toEdge.x, toEdge.y) < 0.014) { color *= 0.92; }
    }
    else if(material == ${MATERIAL.HEXAGONS} && isTop) {
        // the middles are two grids, one half a step aside of the other; the nearer one counts
        const vec2 STEP = vec2(1, 1.7320508);
        vec2 place = vPlace.xz / 0.56;
        vec2 inFirst = mod(place, STEP) - STEP * 0.5;
        vec2 inSecond = mod(place - STEP * 0.5, STEP) - STEP * 0.5;
        vec2 inside = dot(inFirst, inFirst) < dot(inSecond, inSecond) ? inFirst : inSecond;
        float toEdge = 0.5 - max(abs(inside.x), dot(abs(inside), STEP * 0.5));
        color *= 0.91 + 0.13 * random(floor((place - inside) / STEP * 2.0 + 0.5) + 200.0);
        if(toEdge < 0.026) { color *= 0.84; }
    }
    else if(material == ${MATERIAL.STONE} && isTop) {
        // large slabs, each row half a slab aside, with veins that stop at the joints
        vec2 place = vPlace.xz / vec2(2.0, 1.2);
        place.x += mod(floor(place.y), 2.0) * 0.5;
        vec2 slab = floor(place) + 200.0;
        vec2 grain = vPlace.xz + random(slab) * 40.0 + 200.0;
        float soft = cloud(grain * 1.3) * 0.65 + cloud(grain * 3.7) * 0.35;
        color *= 0.9 + 0.1 * random(slab + 9.0) + 0.22 * (soft - 0.5);
        color *= 1.0 + 0.07 * (1.0 - smoothstep(0.0, 0.02, abs(soft - 0.5)));
        vec2 toEdge = (0.5 - abs(fract(place) - 0.5)) * vec2(2.0, 1.2);
        if(min(toEdge.x, toEdge.y) < 0.013) { color *= 0.82; }
    }
    else if(material == ${MATERIAL.PARQUET} && isTop) {
        // squares of four boards, in turn along x and along z
        vec2 place = vPlace.xz / 0.8;
        vec2 cell = floor(place);
        vec2 inside = fract(place);
        bool isAlongX = mod(cell.x + cell.y, 2.0) < 0.5;
        float across = (isAlongX ? inside.y : inside.x) * 4.0;
        color *= (isAlongX ? 0.97 : 0.89) + 0.08 * random(cell * 4.0 + vec2(floor(across), 200));
        vec2 toEdge = 0.5 - abs(inside - 0.5);
        if(min(toEdge.x, toEdge.y) < 0.014 || fract(across) < 0.05) { color *= 0.87; }
    }
    else if(material == ${MATERIAL.SCREEN}) {
        // lines of text of different length
        vec2 cell = vInside.xy * vec2(8, 5);
        float row = floor(cell.y);
        float width = 0.15 + random(vec2(row, floor(vPlace.x * 3.0))) * 0.7;
        float isText = step(fract(vInside.x * 0.5 + 0.5), width) * step(0.3, fract(cell.y));
        color = mix(color * 0.35, vec3(0.55, 0.9, 1) * (0.5 + 0.5 * random(vec2(row, 2))), isText);
    }
    else if(material == ${MATERIAL.RUG} && isTop) {
        vec2 fromMiddle = abs(vInside.xz);
        float border = max(fromMiddle.x, fromMiddle.y);
        if(border > 0.86 && border < 0.92) { color *= 1.25; }
        vec2 diamond = abs(fract(vPlace.xz * 1.1) - 0.5);
        if(border < 0.8 && abs(diamond.x + diamond.y - 0.32) < 0.05) { color *= 1.14; }
    }
    else if(material == ${MATERIAL.LEAVES}) {
        color *= 0.86 + 0.26 * (vInside.y * 0.5 + 0.5);
    }
    oColor = vec4(color, vSurface.y);
    oSurface = vec4(normal, dot(vPlace, uForward));
}`;

const DEPTH_ONLY = `${HEAD}
void main() {}`;

/** Where the dots of the canvas are in the office. */
const PLACES = `
uniform sampler2D uSurface;
uniform vec3 uRight, uUp, uForward;
uniform vec2 uCenter, uHalf, uSize;
const float NOTHING = ${NOTHING - 1}.0;
vec4 surfaceAt(ivec2 dot) { return texelFetch(uSurface, clamp(dot, ivec2(0), ivec2(uSize) - 1), 0); }
vec3 placeOf(ivec2 dot, float depth) {
    vec2 seen = ((vec2(dot) + 0.5) / uSize * 2.0 - 1.0) * uHalf + uCenter;
    return uRight * seen.x + uUp * seen.y + uForward * depth;
}
`;

/** How open a place is to its surroundings, and how much of the sun reaches it. */
const SHADE = `${HEAD}${PLACES}
uniform sampler2DShadow uShadow;
uniform mat4 uSunProjection;
uniform vec2 uShadowBlur;
uniform float uShadowBias, uCorners;
out vec4 oShade;
const int SUN_TAPS = 20;
const int CORNER_TAPS = 22;
const float GOLDEN_TURN = 2.4;
void main() {
    ivec2 dotAt = ivec2(gl_FragCoord.xy) * ${SHADE_STEP};
    vec4 surface = surfaceAt(dotAt);
    if(surface.w > NOTHING) {
        oShade = vec4(1);
        return;
    }
    vec3 normal = surface.xyz;
    vec3 place = placeOf(dotAt, surface.w);
    float turn = fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584)))) * 6.28;

    vec3 inSun = (uSunProjection * vec4(place + normal * 0.045, 1)).xyz * 0.5 + 0.5;
    float sun = 0.0;
    for(int i = 0; i < SUN_TAPS; i++) {
        float angle = float(i) * GOLDEN_TURN + turn;
        vec2 aside = vec2(cos(angle), sin(angle)) * sqrt((float(i) + 0.5) / float(SUN_TAPS));
        sun += texture(uShadow, vec3(inSun.xy + aside * uShadowBlur, inSun.z - uShadowBias));
    }

    vec3 aside = normalize(cross(abs(normal.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0), normal));
    vec3 across = cross(normal, aside);
    float hidden = 0.0;
    for(int i = 0; i < CORNER_TAPS; i++) {
        float n = float(i) + 0.5;
        float angle = n * GOLDEN_TURN + turn;
        float rise = 1.0 - n / float(CORNER_TAPS);
        vec3 way = (aside * cos(angle) + across * sin(angle)) * sqrt(1.0 - rise * rise) + normal * (rise + 0.12);
        vec3 probe = place + normal * 0.03 + way * (0.12 + 0.62 * fract(n * 0.618));
        vec2 onScreen = (vec2(dot(probe, uRight), dot(probe, uUp)) - uCenter) / uHalf * 0.5 + 0.5;
        // nothing is known beyond the edge of the picture
        if(onScreen != clamp(onScreen, 0.0, 1.0)) { continue; }
        float behind = dot(probe, uForward) - texture(uSurface, onScreen).w;
        hidden += step(0.02, behind) * smoothstep(1.3, 0.2, behind);
    }
    oShade = vec4(1.0 - hidden / float(CORNER_TAPS) * uCorners, sun / float(SUN_TAPS), 0, 1);
}`;

const LIGHT = `${HEAD}${PLACES}
uniform sampler2D uColor, uLamps, uShade;
uniform vec3 uSun, uSunColor, uSky, uGround, uOutside;
uniform highp usampler2D uTiles;
uniform vec3 uLampPower;
uniform float uEdges, uOutline, uGlow;
out vec4 oColor;

/** The coarse shade, taken only from dots on the same surface. */
vec2 shadeAt(ivec2 dotAt, vec3 normal, float depth) {
    ivec2 first = ivec2(floor((vec2(dotAt) - 1.0) / ${SHADE_STEP}.0 - 1.0));
    ivec2 last = textureSize(uShade, 0) - 1;
    vec2 sum = vec2(0);
    float weights = 0.0;
    for(int i = 0; i < 16; i++) {
        ivec2 at = clamp(first + ivec2(i % 4, i / 4), ivec2(0), last);
        vec4 there = surfaceAt(at * ${SHADE_STEP});
        float weight = max(0.0001, step(abs(there.w - depth), 0.14) * step(0.8, dot(there.xyz, normal)));
        sum += texelFetch(uShade, at, 0).xy * weight;
        weights += weight;
    }
    return sum / weights;
}

/** Takes the first lamp out of a tile; -1 when none is left. */
int nextLamp(inout uvec4 tile) {
    for(int part = 0; part < 3; part++) {
        uint left = tile[part];
        if(left != 0u) {
            tile[part] = left & (left - 1u);
            // the exponent of a power of two is the place of its bit
            return part * 32 + (floatBitsToInt(float(left ^ tile[part])) >> 23) - 127;
        }
    }
    return -1;
}

vec3 lampLight(vec3 place, vec3 normal, float openness) {
    vec3 sum = vec3(0);
    vec2 spot = place.xz + normal.xz * 0.05;
    uvec4 tile = texelFetch(uTiles, ivec2(gl_FragCoord.xy / uSize * vec2(${TILE_COLUMNS}, ${TILE_ROWS})), 0);
    for(int i = nextLamp(tile); i >= 0; i = nextLamp(tile)) {
        vec4 lamp = texelFetch(uLamps, ivec2(i, 0), 0);
        vec3 way = lamp.xyz - place;
        float far = length(way) / lamp.w;
        if(far >= 1.0) { continue; }
        vec4 box = texelFetch(uLamps, ivec2(i, 2), 0);
        vec2 inBox = smoothstep(-0.05, 0.12, spot - box.xy) * smoothstep(-0.05, 0.12, box.zw - spot);
        float falloff = 1.0 - far * far;
        falloff *= falloff / (1.0 + far * far * 4.0);
        float facing = max(0.0, dot(normal, normalize(way)) * 0.85 + 0.15);
        sum += texelFetch(uLamps, ivec2(i, 1), 0).rgb * falloff * facing * inBox.x * inBox.y;
    }
    return sum * uLampPower * (0.4 + 0.6 * openness);
}

void main() {
    ivec2 dotAt = ivec2(gl_FragCoord.xy);
    vec4 surface = texelFetch(uSurface, dotAt, 0);
    float depth = surface.w;
    if(depth > NOTHING) {
        oColor = vec4(uOutside, 1);
        return;
    }
    vec3 normal = surface.xyz;
    vec4 color = texelFetch(uColor, dotAt, 0);
    vec2 shade = shadeAt(dotAt, normal, depth);
    vec3 light = mix(uGround, uSky, normal.y * 0.5 + 0.5) * shade.x;
    light += uSunColor * max(0.0, dot(normal, uSun)) * shade.y * (0.55 + 0.45 * shade.x);
    light += lampLight(placeOf(dotAt, depth), normal, shade.x);
    vec3 lit = color.rgb * light;

    // a light line along a fold, a darker one around a shape
    float fold = 0.0, border = 0.0;
    for(int i = 0; i < 4; i++) {
        vec4 beside = surfaceAt(dotAt + ivec2(i == 0 ? 1 : i == 1 ? -1 : 0, i == 2 ? 1 : i == 3 ? -1 : 0));
        float behind = beside.w - depth;
        border = max(border, smoothstep(0.22, 0.5, behind));
        if(abs(behind) < 0.2) {
            fold = max(fold, (1.0 - dot(normal, beside.xyz)) * step(0.0, dot(normal - beside.xyz, vec3(0.3, 1, 0.2))));
        }
    }
    lit *= 1.0 + uEdges * smoothstep(0.15, 0.6, fold) * (1.0 - border);
    lit *= 1.0 - uOutline * border;

    lit = mix(lit, color.rgb * uGlow, clamp(color.a, 0.0, 1.0));
    lit += color.rgb * max(0.0, color.a - 1.0) * uGlow;
    oColor = vec4(lit, 1);
}`;

const GLASS = `${HEAD}
in vec3 vNormal, vPlace, vInside;
flat in vec3 vColor;
flat in vec2 vSurface;
uniform sampler2D uSurface;
uniform vec3 uForward;
uniform float uShine;
out vec4 oColor;
void main() {
    if(dot(vPlace, uForward) > texelFetch(uSurface, ivec2(gl_FragCoord.xy), 0).w + 0.01) { discard; }
    // two slanted reflections
    float across = fract((vPlace.x + vPlace.z) * 0.33 - vPlace.y * 0.5);
    float gleam = step(0.42, across) * step(across, 0.5) + step(0.55, across) * step(across, 0.58);
    float seen = vSurface.y + gleam * 0.1;
    oColor = vec4(mix(vColor, vec3(1), gleam * 0.7) * uShine * seen, seen);
}`;

const BRIGHT = `${HEAD}
uniform sampler2D uColor;
uniform vec2 uStep;
uniform float uFrom;
out vec4 oColor;
void main() {
    vec3 sum = vec3(0);
    for(int i = 0; i < 4; i++) {
        vec3 color = texture(uColor, (gl_FragCoord.xy + (vec2(i & 1, i >> 1) - 0.5) * 0.5) * uStep).rgb;
        float peak = max(color.r, max(color.g, color.b));
        sum += color * max(0.0, peak - uFrom) / max(peak, 0.001);
    }
    oColor = vec4(min(sum * 0.25, vec3(3)), 1);
}`;

const BLUR = `${HEAD}
uniform sampler2D uColor;
uniform vec2 uStep, uAlong;
out vec4 oColor;
void main() {
    vec2 at = gl_FragCoord.xy * uStep;
    vec3 sum = texture(uColor, at).rgb * 0.227;
    sum += (texture(uColor, at + uAlong * 1.385).rgb + texture(uColor, at - uAlong * 1.385).rgb) * 0.316;
    sum += (texture(uColor, at + uAlong * 3.231).rgb + texture(uColor, at - uAlong * 3.231).rgb) * 0.0703;
    oColor = vec4(sum, 1);
}`;

/** Takes the color from everything outside the area; glass and bloom are in the picture by then. */
const UNFOCUS = `
    vec3 place = placeOf(ivec2(gl_FragCoord.xy), surfaceAt(ivec2(gl_FragCoord.xy)).w);
    vec2 beyond = max(uAreaFrom - place.xz, place.xz - uAreaTo);
    float gray = mix(dot(color, vec3(0.3, 0.59, 0.11)), uFaded, ${FADED});
    // the floor between the rooms lies lower than theirs and is never part of one
    float isOutside = max(smoothstep(0.0, 0.05, max(beyond.x, beyond.y)), step(place.y, ${AISLE_HEIGHT}));
    color = mix(color, vec3(gray), uFocus * isOutside);
`;

const finish = (isFocused: boolean) => `${HEAD}${isFocused ? PLACES : "uniform vec2 uSize;"}
uniform sampler2D uColor, uNear, uWide;
uniform vec2 uAreaFrom, uAreaTo;
uniform float uFocus, uFaded;
uniform float uBloom, uVignette, uSaturation;
uniform vec3 uTint;
out vec4 oColor;
void main() {
    vec2 at = gl_FragCoord.xy / uSize;
    vec3 color = texelFetch(uColor, ivec2(gl_FragCoord.xy), 0).rgb;
    color += (texture(uNear, at).rgb * 0.5 + texture(uWide, at).rgb * 0.6) * uBloom;
    color *= 1.0 - dot(at - 0.5, at - 0.5) * uVignette;
    color *= uTint;
    // bright parts bend toward white instead of being cut
    vec3 over = max(color - 0.74, 0.0);
    color = min(color, 0.74) + 0.26 * over / (over + 0.26);
    color = mix(vec3(dot(color, vec3(0.3, 0.59, 0.11))), color, uSaturation);${isFocused ? UNFOCUS : ""}
    // noise smaller than one step of color, against bands
    color += (fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584)))) - 0.5) / 200.0;
    oColor = vec4(color, 1);
}`;

interface Program {
    program: WebGLProgram;
    uniforms: Map<string, { place: WebGLUniformLocation; type: number }>;
}

type Textures = Record<string, WebGLTexture>;
type Numbers = Record<string, number | readonly number[]>;

interface Target {
    frame: WebGLFramebuffer;
    textures: WebGLTexture[];
    width: number;
    height: number;
}

/** Everything whose size follows the canvas. */
interface Targets {
    surfaces: Target;
    shade: Target;
    lit: Target;
    near: [Target, Target];
    wide: [Target, Target];
}

interface Batch {
    buffer: WebGLBuffer;
    /** Shapes in each of RADIUS_GROUPS, which follow each other in the buffer. */
    counts: number[];
}

/** The rounded box with some number of steps. */
interface Mesh {
    array: WebGLVertexArrayObject;
    triangleCount: number;
    /** Dots the radius of an edge may have for it. */
    maxRadius: number;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function normalized(way: Vec3): Vec3 {
    const length = Math.hypot(...way);
    return [way[0] / length, way[1] / length, way[2] / length];
}

/** From where to where the office reaches along a direction. */
function extent(way: Vec3, room: { width: number; depth: number }): { middle: number; half: number } {
    const low = [-MARGIN, LOWEST, -MARGIN];
    const high = [room.width + MARGIN, HIGHEST, room.depth + MARGIN];
    let middle = 0;
    let half = 0;
    way.forEach((part, i) => {
        middle += part * (low[i] + high[i]) / 2;
        half += Math.abs(part) * (high[i] - low[i]) / 2;
    });
    return { middle, half };
}

/** Looks along `axes[2]` without perspective; columns first, as WebGL reads it. */
function projection(axes: [Vec3, Vec3, Vec3], extents: { middle: number; half: number }[]): number[] {
    const columns = [0, 1, 2].flatMap((column) => [...axes.map((axis, i) => axis[column] / extents[i].half), 0]);
    return [...columns, ...extents.map(({ middle, half }) => -middle / half), 1];
}

/** Directions and corners of the rounded box, and the triangles between them. */
function roundedBox(steps: number): { points: Float32Array<ArrayBuffer>; triangles: Uint16Array<ArrayBuffer> } {
    const points: number[] = [];
    const triangles: number[] = [];
    const columns = 4 * (steps + 1);
    const rows = 2 * (steps + 1);
    for(let row = 0; row < rows; row++) {
        const isUpper = row <= steps;
        const down = (isUpper ? row : row - 1) / (2 * steps) * Math.PI;
        for(let column = 0; column < columns; column++) {
            const quarter = Math.floor(column / (steps + 1));
            const around = (quarter + column % (steps + 1) / steps) * Math.PI / 2;
            const corner = (quarter + 0.5) * Math.PI / 2;
            points.push(
                Math.sin(down) * Math.cos(around), Math.cos(down), Math.sin(down) * Math.sin(around),
                Math.sign(Math.cos(corner)), isUpper ? 1 : -1, Math.sign(Math.sin(corner)),
            );
        }
    }
    const at = (column: number, row: number) => row * columns + column % columns;
    for(let row = 0; row < rows - 1; row++) {
        for(let column = 0; column < columns; column++) {
            triangles.push(at(column, row), at(column + 1, row), at(column, row + 1), at(column + 1, row), at(column + 1, row + 1), at(column, row + 1));
        }
    }
    for(const row of [0, rows - 1]) {
        const [a, b, c, d] = [0, 1, 2, 3].map((quarter) => at(quarter * (steps + 1), row));
        // seen from outside, all triangles turn the same way
        triangles.push(...row === 0 ? [a, c, b, a, d, c] : [a, b, c, a, c, d]);
    }
    return { points: new Float32Array(points), triangles: new Uint16Array(triangles) };
}

/** The largest radius among the edges of a shape, whose numbers start at `from`; cut to its size as in SHAPE_VERTEX. */
function radiusOf(shapes: number[], from: number): number {
    // read one by one: this runs for every shape of the people in every picture
    const halfWidth = shapes[from + 3];
    const halfHeight = shapes[from + 4];
    const halfDepth = shapes[from + 5];
    const round = shapes[from + 6];
    const roundY = shapes[from + 7];
    return Math.max(Math.min(round, Math.max(halfWidth, halfDepth)), Math.min(roundY, halfHeight));
}

/** What lives on the graphics card. It is made anew when the card was taken away for a while. */
class Resources {
    readonly shape: Program;
    readonly shadow: Program;
    readonly shade: Program;
    readonly light: Program;
    readonly glass: Program;
    readonly bright: Program;
    readonly blur: Program;
    readonly finish: Program;
    readonly finishFocused: Program;
    readonly still: Batch;
    readonly moving: Batch;
    readonly panes: Batch;
    readonly shadowMap: Target;
    readonly lamps: WebGLTexture;
    readonly tiles: WebGLTexture;
    targets: Targets | null = null;
    private readonly noPoints: WebGLVertexArrayObject;
    private readonly meshes: Mesh[];
    /** Undoes all that was made, except `targets`. */
    private readonly undo: (() => void)[] = [];
    private scratch = new Float32Array(0);

    constructor(private readonly gl: WebGL2RenderingContext) {
        try {
            this.shape = this.link(SHAPE_VERTEX, SHAPE_FRAGMENT);
            this.shadow = this.link(SHAPE_VERTEX, DEPTH_ONLY);
            this.shade = this.link(FULL_VERTEX, SHADE);
            this.light = this.link(FULL_VERTEX, LIGHT);
            this.glass = this.link(SHAPE_VERTEX, GLASS);
            this.bright = this.link(FULL_VERTEX, BRIGHT);
            this.blur = this.link(FULL_VERTEX, BLUR);
            this.finish = this.link(FULL_VERTEX, finish(false));
            this.finishFocused = this.link(FULL_VERTEX, finish(true));

            this.meshes = ROUND_STEPS.map((steps) => this.mesh(steps));
            this.still = this.batch();
            this.moving = this.batch();
            this.panes = this.batch();
            this.noPoints = this.vertexArray();

            this.shadowMap = this.target(SHADOW_SIZE, SHADOW_SIZE, [], gl.LINEAR, true);
            gl.bindTexture(gl.TEXTURE_2D, this.shadowMap.textures[0]);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
            this.undo.push(() => this.freeTarget(this.shadowMap));
            this.lamps = this.texture(MAX_LIGHTS, LIGHT_ROWS, gl.RGBA32F, gl.NEAREST);
            this.undo.push(() => gl.deleteTexture(this.lamps));
            this.tiles = this.texture(TILE_COLUMNS, TILE_ROWS, gl.RGBA32UI, gl.NEAREST);
            this.undo.push(() => gl.deleteTexture(this.tiles));
        }
        catch (err) {
            this.free();
            throw err;
        }
    }

    free(): void {
        this.freeTargets();
        for(const one of this.undo.splice(0).reverse()) {
            one();
        }
    }

    private link(vertex: string, fragment: string): Program {
        const { gl } = this;
        const program = gl.createProgram();
        this.undo.push(() => gl.deleteProgram(program));
        const logs: (string | null)[] = [];
        const shaders = ([[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const).map(([kind, source]) => {
            const shader = gl.createShader(kind);
            if(shader != null) {
                gl.shaderSource(shader, source);
                gl.compileShader(shader);
                gl.attachShader(program, shader);
            }
            return shader;
        });
        gl.linkProgram(program);
        const isLinked = gl.getProgramParameter(program, gl.LINK_STATUS) as boolean | null;
        for(const shader of shaders) {
            if(shader != null) {
                logs.push(isLinked === true ? null : gl.getShaderInfoLog(shader));
                gl.deleteShader(shader);
            }
        }
        if(isLinked !== true) {
            throw new Error(`office shader: ${logs.join("\n")} ${gl.getProgramInfoLog(program)}`);
        }
        const uniforms: Program["uniforms"] = new Map();
        for(let i = 0; i < (gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number); i++) {
            const info = gl.getActiveUniform(program, i);
            const place = info == null ? null : gl.getUniformLocation(program, info.name);
            if(info != null && place != null) {
                uniforms.set(info.name, { place, type: info.type });
            }
        }
        return { program, uniforms };
    }

    private vertexArray(): WebGLVertexArrayObject {
        const array = this.gl.createVertexArray();
        this.undo.push(() => this.gl.deleteVertexArray(array));
        return array;
    }

    private buffer(kind: number, data: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer> | null): WebGLBuffer {
        const { gl } = this;
        const buffer = gl.createBuffer();
        this.undo.push(() => gl.deleteBuffer(buffer));
        if(data != null) {
            gl.bindVertexArray(null);
            gl.bindBuffer(kind, buffer);
            gl.bufferData(kind, data, gl.STATIC_DRAW);
        }
        return buffer;
    }

    private batch(): Batch {
        return { buffer: this.buffer(this.gl.ARRAY_BUFFER, null), counts: [] };
    }

    private mesh(steps: number): Mesh {
        const { gl } = this;
        const { points, triangles } = roundedBox(steps);
        const pointBuffer = this.buffer(gl.ARRAY_BUFFER, points);
        const triangleBuffer = this.buffer(gl.ELEMENT_ARRAY_BUFFER, triangles);
        const array = this.vertexArray();
        gl.bindVertexArray(array);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, triangleBuffer);
        gl.bindBuffer(gl.ARRAY_BUFFER, pointBuffer);
        this.attributes(0, [3, 3], 0, 0);
        gl.bindVertexArray(null);
        const isFinest = steps === Math.max(...ROUND_STEPS);
        return { array, triangleCount: triangles.length, maxRadius: isFinest ? Infinity : EDGE_ERROR / (1 - Math.cos(Math.PI / 4 / steps)) };
    }

    /** Reads numbers of these sizes, one after the other, from the bound buffer. */
    private attributes(from: number, sizes: number[], perShape: number, start: number): void {
        const { gl } = this;
        const stride = sizes.reduce((sum, size) => sum + size, 0) * 4;
        let offset = start * stride;
        sizes.forEach((size, i) => {
            gl.enableVertexAttribArray(from + i);
            gl.vertexAttribPointer(from + i, size, gl.FLOAT, false, stride, offset);
            gl.vertexAttribDivisor(from + i, perShape);
            offset += size * 4;
        });
    }

    fillBatch(batch: Batch, shapes: number[]): void {
        const { gl } = this;
        if(this.scratch.length < shapes.length) {
            this.scratch = new Float32Array(Math.ceil(shapes.length * 1.5));
        }
        const groupOf: number[] = [];
        batch.counts = RADIUS_GROUPS.map(() => 0);
        for(let from = 0; from < shapes.length; from += SHAPE_SIZE) {
            const radius = radiusOf(shapes, from);
            const group = RADIUS_GROUPS.findIndex((limit) => radius <= limit);
            groupOf.push(group);
            batch.counts[group] += 1;
        }
        // where the next shape of each group goes
        const next = batch.counts.map((_, group) => batch.counts.slice(0, group).reduce((sum, count) => sum + count, 0));
        const { scratch } = this;
        groupOf.forEach((group, shape) => {
            const from = shape * SHAPE_SIZE;
            const to = next[group] * SHAPE_SIZE;
            for(let i = 0; i < SHAPE_SIZE; i++) {
                scratch[to + i] = shapes[from + i];
            }
            next[group] += 1;
        });
        gl.bindBuffer(gl.ARRAY_BUFFER, batch.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, this.scratch, gl.DYNAMIC_DRAW, 0, shapes.length);
    }

    /** `metre`: how many dots of the target it takes. */
    drawBatch({ buffer, counts }: Batch, metre: number): void {
        const { gl } = this;
        const meshes = RADIUS_GROUPS.map((radius) => this.meshes.find(({ maxRadius }) => radius * metre <= maxRadius));
        let start = 0;
        let count = 0;
        counts.forEach((ofGroup, group) => {
            count += ofGroup;
            const mesh = meshes[group];
            // neighbors with the same mesh are drawn at once
            if(mesh == null || mesh === meshes[group + 1]) {
                return;
            }
            if(count > 0) {
                gl.bindVertexArray(mesh.array);
                gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
                // the order of Model: SHAPE_SIZE numbers
                this.attributes(2, [3, 3, 2, 2, 3, 2], 1, start);
                gl.drawElementsInstanced(gl.TRIANGLES, mesh.triangleCount, gl.UNSIGNED_SHORT, 0, count);
            }
            start += count;
            count = 0;
        });
    }

    private texture(width: number, height: number, format: number, filter: number): WebGLTexture {
        const { gl } = this;
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return texture;
    }

    /** With `hasDepth`, the depth is the last of its textures. */
    private target(width: number, height: number, formats: number[], filter: number, hasDepth = false): Target {
        const { gl } = this;
        const frame = gl.createFramebuffer();
        const textures = formats.map((format) => this.texture(width, height, format, filter));
        gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
        textures.forEach((texture, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, texture, 0));
        gl.drawBuffers(textures.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
        if(hasDepth) {
            const depth = this.texture(width, height, gl.DEPTH_COMPONENT24, filter);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
            textures.push(depth);
        }
        return { frame, textures, width, height };
    }

    private freeTarget({ frame, textures }: Target): void {
        this.gl.deleteFramebuffer(frame);
        textures.forEach((texture) => this.gl.deleteTexture(texture));
    }

    makeTargets(width: number, height: number): void {
        const { gl } = this;
        this.freeTargets();
        const half = [Math.ceil(width / SHADE_STEP), Math.ceil(height / SHADE_STEP)] as const;
        const soft = (part: number): [Target, Target] => {
            const one = () => this.target(Math.ceil(width / part), Math.ceil(height / part), [gl.RGBA16F], gl.LINEAR);
            return [one(), one()];
        };
        this.targets = {
            surfaces: this.target(width, height, [gl.RGBA16F, gl.RGBA32F], gl.NEAREST, true),
            shade: this.target(...half, [gl.RGBA8], gl.NEAREST),
            lit: this.target(width, height, [gl.RGBA16F], gl.LINEAR),
            near: soft(2),
            wide: soft(8),
        };
    }

    private freeTargets(): void {
        if(this.targets != null) {
            const { surfaces, shade, lit, near, wide } = this.targets;
            [surfaces, shade, lit, ...near, ...wide].forEach((target) => this.freeTarget(target));
            this.targets = null;
        }
    }

    /** `target` null is the canvas. */
    bind(target: Target | null): void {
        const { gl } = this;
        gl.bindFramebuffer(gl.FRAMEBUFFER, target?.frame ?? null);
        gl.viewport(0, 0, target?.width ?? gl.drawingBufferWidth, target?.height ?? gl.drawingBufferHeight);
    }

    use({ program, uniforms }: Program, textures: Textures, numbers: Numbers): void {
        const { gl } = this;
        gl.useProgram(program);
        Object.entries(textures).forEach(([name, texture], i) => {
            gl.activeTexture(gl.TEXTURE0 + i);
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.uniform1i(uniforms.get(name)?.place ?? null, i);
        });
        gl.activeTexture(gl.TEXTURE0);
        for(const [name, value] of Object.entries(numbers)) {
            const uniform = uniforms.get(name);
            if(uniform == null) {
                continue;
            }
            if(typeof value === "number") {
                if(uniform.type === gl.INT) {
                    gl.uniform1i(uniform.place, value);
                }
                else {
                    gl.uniform1f(uniform.place, value);
                }
            }
            else if(uniform.type === gl.FLOAT_MAT4) {
                gl.uniformMatrix4fv(uniform.place, false, value);
            }
            else if(uniform.type === gl.FLOAT_VEC2) {
                gl.uniform2fv(uniform.place, value);
            }
            else {
                gl.uniform3fv(uniform.place, value);
            }
        }
    }

    /** Runs a program for every dot of a target. */
    cover(program: Program, target: Target | null, textures: Textures, numbers: Numbers): void {
        this.bind(target);
        this.use(program, textures, numbers);
        this.gl.bindVertexArray(this.noPoints);
        this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
    }
}

/** Draws the office on a canvas with sun, lamps, soft shadows and glass. */
export class OfficeRenderer {
    private resources: Resources | null;
    private still: Model | null = null;
    private moving: Model | null = null;
    /** Draws the last picture again. */
    private repeat: (() => void) | null = null;
    private readonly lampNumbers = new Float32Array(MAX_LIGHTS * LIGHT_ROWS * 4);
    private readonly tileNumbers = new Uint32Array(TILE_COLUMNS * TILE_ROWS * 4);
    private readonly abort = new AbortController();

    /** Null where the browser or the graphics card cannot do it. */
    static create(canvas: HTMLCanvasElement): OfficeRenderer | null {
        const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false });
        if(gl == null || gl.isContextLost()) {
            return null;
        }
        const resources = OfficeRenderer.load(gl);
        return resources == null ? null : new OfficeRenderer(canvas, gl, resources);
    }

    private static load(gl: WebGL2RenderingContext): Resources | null {
        if(gl.getExtension("EXT_color_buffer_float") == null) {
            return null;
        }
        try {
            return new Resources(gl);
        }
        catch (err) {
            // the card may go away at any moment; only a shader it refuses is a fault
            if(gl.isContextLost() === false) {
                console.error(err);
            }
            return null;
        }
    }

    private constructor(private readonly canvas: HTMLCanvasElement, private readonly gl: WebGL2RenderingContext, resources: Resources) {
        this.resources = resources;
        const options = { signal: this.abort.signal };
        canvas.addEventListener("webglcontextlost", (event) => {
            // without this the browser does not give it back
            event.preventDefault();
            this.resources = null;
        }, options);
        canvas.addEventListener("webglcontextrestored", () => {
            this.resources = OfficeRenderer.load(gl);
            if(this.still != null) {
                this.setStill(this.still);
            }
            if(this.moving != null) {
                this.setMoving(this.moving);
            }
            this.repeat?.();
        }, options);
    }

    /** The furniture; it changes now and then. */
    setStill(model: Model): void {
        this.still = model;
        this.resources?.fillBatch(this.resources.still, model.solid);
        this.resources?.fillBatch(this.resources.panes, model.glass);
    }

    /** The people, anew for every picture. Glass in it is not drawn. */
    setMoving(model: Model): void {
        this.moving = model;
        this.resources?.fillBatch(this.resources.moving, model.solid);
    }

    /** In dots of the picture. The canvas is empty until the next `draw`. */
    resize(width: number, height: number): void {
        const wide = Math.max(1, Math.round(width));
        const high = Math.max(1, Math.round(height));
        if(this.canvas.width !== wide || this.canvas.height !== high) {
            this.canvas.width = wide;
            this.canvas.height = high;
        }
    }

    /** `room`: the floor the shadows of the sun have to cover. */
    draw(camera: Camera, look: OfficeLook, room: { width: number; depth: number }, focus: Focus | null = null): void {
        this.repeat = () => this.draw(camera, look, room, focus);
        const { gl, resources } = this;
        if(resources == null || gl.isContextLost()) {
            return;
        }
        const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
        if(resources.targets?.lit.width !== width || resources.targets.lit.height !== height) {
            resources.makeTargets(width, height);
        }
        if(resources.targets == null) {
            return;
        }
        const { surfaces, shade, lit, near, wide } = resources.targets;
        const { lighting } = look;

        const sun = normalized(lighting.sun);
        const sunWay: Vec3 = [-sun[0], -sun[1], -sun[2]];
        const sunRight = normalized(cross([0, 1, 0], sunWay));
        const sunAxes: [Vec3, Vec3, Vec3] = [sunRight, cross(sunWay, sunRight), sunWay];
        const sunExtents = sunAxes.map((axis) => extent(axis, room));
        const sunProjection = projection(sunAxes, sunExtents);
        // the ground goes on behind the office, as far back as the top of the screen shows it
        const inView = extent(FORWARD, room);
        const groundReach = Math.abs(camera.centerY / Math.tan(TILT) - inView.middle) + camera.halfHeight / Math.tan(TILT) + 2 * HIGHEST;
        const view = projection([RIGHT, UP, FORWARD], [
            { middle: camera.centerX, half: camera.halfWidth },
            { middle: camera.centerY, half: camera.halfHeight },
            { middle: inView.middle, half: Math.max(inView.half, groundReach) },
        ]);

        gl.disable(gl.BLEND);
        gl.enable(gl.DEPTH_TEST);
        resources.bind(resources.shadowMap);
        gl.clearBufferfv(gl.DEPTH, 0, [1]);
        resources.use(resources.shadow, {}, { uProjection: sunProjection });
        const shadowMetre = SHADOW_SIZE / 2 / Math.min(sunExtents[0].half, sunExtents[1].half);
        resources.drawBatch(resources.still, shadowMetre);
        resources.drawBatch(resources.moving, shadowMetre);

        resources.bind(surfaces);
        gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
        gl.clearBufferfv(gl.COLOR, 1, [0, 1, 0, NOTHING]);
        gl.clearBufferfv(gl.DEPTH, 0, [1]);
        resources.use(resources.shape, {}, { uProjection: view, uForward: FORWARD });
        const metre = width / 2 / camera.halfWidth;
        // the far sides of the shapes are hidden by the near ones
        gl.enable(gl.CULL_FACE);
        resources.drawBatch(resources.still, metre);
        resources.drawBatch(resources.moving, metre);
        gl.disable(gl.CULL_FACE);
        gl.disable(gl.DEPTH_TEST);

        const [color, surface] = surfaces.textures;
        const places = {
            uRight: RIGHT, uUp: UP, uForward: FORWARD, uSize: [width, height],
            uCenter: [camera.centerX, camera.centerY], uHalf: [camera.halfWidth, camera.halfHeight],
        };
        resources.cover(resources.shade, shade, { uSurface: surface, uShadow: resources.shadowMap.textures[0] }, {
            ...places, uSunProjection: sunProjection, uCorners: lighting.corners,
            uShadowBlur: [SHADOW_BLUR / (2 * sunExtents[0].half), SHADOW_BLUR / (2 * sunExtents[1].half)],
            uShadowBias: SHADOW_BIAS / (2 * sunExtents[2].half),
        });
        this.loadLamps(resources, camera);
        resources.cover(resources.light, lit, { uSurface: surface, uColor: color, uLamps: resources.lamps, uTiles: resources.tiles, uShade: shade.textures[0] }, {
            ...places, uSun: sun, uSunColor: lighting.sunColor, uSky: lighting.sky, uGround: lighting.ground, uOutside: rgb(look.outside),
            uLampPower: lighting.lampColor.map((part) => part * lighting.lamps), uEdges: lighting.edges, uOutline: lighting.outline, uGlow: lighting.glow,
        });

        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        resources.use(resources.glass, { uSurface: surface }, { uProjection: view, uForward: FORWARD, uShine: lighting.shine });
        resources.drawBatch(resources.panes, metre);
        gl.disable(gl.BLEND);

        this.soften(resources, lit, near, lighting.bloomFrom, BLUR_REACH);
        this.soften(resources, near[0], wide, 0, BLUR_REACH * 1.5);
        const pictures = { uColor: lit.textures[0], uNear: near[0].textures[0], uWide: wide[0].textures[0] };
        const finishing = {
            uSize: [width, height], uBloom: lighting.bloom, uVignette: lighting.vignette, uSaturation: lighting.saturation, uTint: lighting.tint,
        };
        if(focus == null || focus.amount <= 0) {
            resources.cover(resources.finish, null, pictures, finishing);
            return;
        }
        const [x0, z0, x1, z1] = focus.area;
        resources.cover(resources.finishFocused, null, { ...pictures, uSurface: surface }, {
            ...finishing, ...places, uFocus: Math.min(1, focus.amount), uFaded: dot(rgb(look.outside), [0.3, 0.59, 0.11]),
            uAreaFrom: [x0 - (x0 > 0 ? ROOM_EDGE : BUILDING_EDGE), z0 - ROOM_EDGE], uAreaTo: [x1 + ROOM_EDGE, z1 + ROOM_EDGE],
        });
    }

    /** Frees what it holds on the graphics card. The canvas can be given to `create` again. */
    dispose(): void {
        this.abort.abort();
        this.resources?.free();
        this.resources = null;
        this.still = null;
        this.moving = null;
        this.repeat = null;
    }

    /** Only lamps whose light is in sight; those of the people first, should there be too many. */
    private loadLamps({ lamps, tiles }: Resources, camera: Camera): void {
        const isInSight = ({ at, reach }: Light) => Math.abs(dot(at, RIGHT) - camera.centerX) < camera.halfWidth + reach
            && Math.abs(dot(at, UP) - camera.centerY) < camera.halfHeight + reach;
        const lights = [...this.moving?.lights ?? [], ...this.still?.lights ?? []].filter(isInSight).slice(0, MAX_LIGHTS);
        const numbers = this.lampNumbers;
        this.tileNumbers.fill(0);
        lights.forEach((light, i) => {
            const { at, reach, color, box } = light;
            numbers.set([...at, reach], i * 4);
            numbers.set(color, (MAX_LIGHTS + i) * 4);
            numbers.set(box ?? NO_BOX, (MAX_LIGHTS * 2 + i) * 4);
            this.markTiles(light, i, camera);
        });
        const { gl } = this;
        gl.bindTexture(gl.TEXTURE_2D, lamps);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, MAX_LIGHTS, LIGHT_ROWS, gl.RGBA, gl.FLOAT, numbers);
        gl.bindTexture(gl.TEXTURE_2D, tiles);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TILE_COLUMNS, TILE_ROWS, gl.RGBA_INTEGER, gl.UNSIGNED_INT, this.tileNumbers);
    }

    /** Notes a lamp in every tile its light can reach. */
    private markTiles({ at, reach, box }: Light, index: number, camera: Camera): void {
        const [x0, z0, x1, z1] = box ?? NO_BOX;
        // the light is a ball; of its box only the part as high as the ball counts
        const middleX = dot(at, RIGHT);
        const middleY = dot(at, UP);
        const left = Math.max(middleX - reach, dot([x0 - BOX_EDGE, 0, z1 + BOX_EDGE], RIGHT));
        const right = Math.min(middleX + reach, dot([x1 + BOX_EDGE, 0, z0 - BOX_EDGE], RIGHT));
        const low = Math.max(middleY - reach, dot([x1 + BOX_EDGE, at[1] - reach, z1 + BOX_EDGE], UP));
        const high = Math.min(middleY + reach, dot([x0 - BOX_EDGE, at[1] + reach, z0 - BOX_EDGE], UP));
        const tileOf = (place: number, center: number, half: number, count: number) =>
            Math.min(count - 1, Math.max(0, Math.floor(((place - center) / half + 1) / 2 * count)));
        const lastColumn = tileOf(right, camera.centerX, camera.halfWidth, TILE_COLUMNS);
        const lastRow = tileOf(high, camera.centerY, camera.halfHeight, TILE_ROWS);
        for(let row = tileOf(low, camera.centerY, camera.halfHeight, TILE_ROWS); row <= lastRow; row++) {
            for(let column = tileOf(left, camera.centerX, camera.halfWidth, TILE_COLUMNS); column <= lastColumn; column++) {
                this.tileNumbers[(row * TILE_COLUMNS + column) * 4 + Math.floor(index / 32)] |= 1 << index % 32;
            }
        }
    }

    /** What shines over its edges; the result is in the first of the pair. */
    private soften(resources: Resources, from: Target, [result, other]: [Target, Target], brighterThan: number, reach: number): void {
        const step = [1 / result.width, 1 / result.height];
        resources.cover(resources.bright, result, { uColor: from.textures[0] }, { uStep: step, uFrom: brighterThan });
        for(let round = 1; round <= 2; round++) {
            resources.cover(resources.blur, other, { uColor: result.textures[0] }, { uStep: step, uAlong: [step[0] * round * reach, 0] });
            resources.cover(resources.blur, result, { uColor: other.textures[0] }, { uStep: step, uAlong: [0, step[1] * round * reach] });
        }
    }
}
