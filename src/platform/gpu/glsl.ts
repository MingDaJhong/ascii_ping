/**
 * GPU 版的畫面（renderer.ts）用的 shader。每一段都是 core/ 裡 CPU 版的同一個公式改寫成 GLSL：
 *
 *   echo   每個地形格（25 公分）的回波記憶：從最近幾個 ping 直接算出來（core/sonar.ts 的 updateEcho，CPU 版是一格一格累積的）
 *   light  每一格的探照燈：照在水裡的東西、照在岩石上、水裡看得到的光柱（core/render.ts 的 lightBeam）
 *   field  每個取樣點：海水、岩石（回波 + 探照燈）、聲納的波前、潛水艇（render.ts 的 base、ring、sub；core/sub.ts）
 *   sprite 海雪、魚的回波、魚、氣泡疊上去：只有比底下亮才蓋過去（用深度測試留下最亮的那個）
 *   codes  指定的字（魚 < >、小氣泡 o .）：每格一個，用 MAX 混色留下優先的那個
 *   cell   每一格：平均亮度、最亮的材質、要不要細分（core/field.ts 的 resolve），再挑字、上色（core/hifi.ts 的 paint）
 *   blur   光暈：每格發多少光，橫的、直的各模糊幾次（platform/calibrate.ts 的 boxBlur，邊緣外面當成 0）
 *
 * 關卡的環境（core/level/env.ts）分散在這幾步：light 同時算每一格的霧（ENV_CELL 的 envCell，第二個輸出）；
 * field 畫冰、熔岩、熱水柱、噴發柱、信標（ENV_FIELD）；sprite 畫熔岩碎塊；cell 把霧、冰縫的光、浮冰、四周的暗疊到每個取樣點
 *
 * 常數都從 core/ 拿（下面的 consts()），改 core/ 的常數兩邊一起變；公式改了要兩邊一起改。
 * 世界的 x 一直往右長（開一小時就幾萬公尺），float32 不夠準：所以 shader 裡的 x 一律是「離畫面左邊幾公尺」，
 * 要整數座標的地方（地形塊、雜湊）在 CPU 用 double 先算好整數的部分
 */
import { EDGE_REL, EDGE_T, OBJ, SX, SY } from '../../core/field'
import { MAT, MAT_COUNT } from '../../core/grid'
import { TILE } from '../../core/ocean'
import { BAYER, CONTRAST, DUO_BG, DUO_BG_MAX, PATTERN_GAIN, RES, VMAX } from '../../core/hifi'
import {
  BEAM_DEPTH, BEAM_HALF, BEAM_I, BEAM_PEN, BEAM_PEN_E, BEAM_RANGE, BEAM_RAYS, CHG_BASE, CHG_HULL, CHG_HULL_R, CHG_HZ, CHG_LINE, CHG_NEAR, CHG_NEAR_K,
  CHG_PULSE, CHG_SKIN, CHG_SPARK, CHG_V, CHG_VEIN, ECHO_GAIN, EMI_LINES, HAZE, ICE_DEPTH, ORE_GLINT, PL_BASE, PL_FAT, PL_FLICK, PL_HOT, PL_K,
  PL_LINE, PL_R, PL_V, ROCK_LIT, SKIN_FADE, VIGNETTE, LUME_DOT, LUME_EDGE, LUME_K, LUME_PATCH, LUME_PULSE, LUME_SKIN, LUME_V,
} from '../../core/render'
import { ATTEN, BINS, BLIP_TERMS, ECHO_TERMS, ORE_ECHO, ORE_FADE, RANGE, RING_TAIL, SHADOW, SPEED } from '../../core/sonar'
import {
  BLADE_C, BLADE_S, BLADES, BLUR_D, BOW0, BOW_P, BU0, BU1, BV0, BV1, DECK_H, DECK_U0, DECK_U1, DECK_W, DOME_U0, FAIR_LE, FAIR_S, FAIR_SWL, FAIR_SWT, FAIR_TE,
  FLAT, HATCH_H, HATCH_R, HATCH_U, HN as HN_, HUB_A, HUB_B, HUB_R0, HUB_R1, HUB_U, HULL_R, HX, HY, HZ0, LAMP_U, LAMP_V, LN, LX, LY, LZ, NAV_U, NAV_V,
  NOTHING, PLANE_T, PLANE_V, POD_BACK, POD_R, POD_U0, POD_U1, PORT_R, PORT_V, PORTS, PROP_R, PROP_U, RIM_R, RUD_BOT, RUD_T, RUD_TE, RUD_TOP,
  SAIL_B, SAIL_ROUND, SAIL_T0, SAIL_T1, SAIL_TOP, SAIL_U0, SAIL_U1, STERN0, STERN_K, STERNP_LE, STERNP_S, STERNP_SW, STERNP_T, STERNP_TE,
  SNAG_U0, SNAG_U1, SNAG_V, STROBE_U, STROBE_V, TU0, TV0, U_BOW, U_STERN, HOLE_EDGE, CRACK_R, PATCH_K, WEAR_SCR, WEAR_DENT, WEAR_TEAR,
} from '../../core/sub'
import { CHUNK, CHUNK_M, DMAX, ROWS, SKIN, STRIDE, TEX, Y0, Y1 } from '../../core/terrain'
import {
  BOMB_G, BOMBS, BURST, CLIFF_BAND, CLIFF_ECHO, CLIFF_FRONT, CLIFF_KEEP, CLIFF_WAVE, COLD_FOG, DOUBLE, EMBERS, FLOE_A, FOG_F, ICE_FOG, MURK, NCLIFF, NFLOE,
  CRATE_H, CRATE_LAMP, CRATE_R, CRATE_W, NSNAG, NVEIL, NVENT, NVOLC, NZONE, PLUME_W, SHAFT_F, SNAG_DOWN, SNAG_PAD, STREAK_F, GLARE_HIDE, GLARE_R, GLARE_V, NLUME,
} from '../../core/level/env'
import { GOAL_R } from '../../core/level/plan'
import { GLOW } from '../screen'

/** 最多記幾個 ping（回波記憶留 ECHO_KEEP 秒；world.pastPings 最多 ECHO_PINGS 個，加上還在傳的） */
export const NP = 24
/** 地形塊的貼圖放幾塊（畫面最寬 132 公尺 ≈ 4 塊多，加上左右各一塊） */
export const NSLOT = 8

const f = (x: number): string => {
  const s = String(x)
  return /[.e]/.test(s) ? s : `${s}.0`
}

/** 跟 core/ 一樣的常數 */
function consts(): string {
  const mats = Object.entries(MAT).map(([k, v]) => `const int M_${k} = ${v};`).join('\n')
  const decay = (terms: readonly (readonly [number, number])[]): string =>
    terms.map(([a, tau]) => `${f(a)} * exp(-age / ${f(tau)})`).join(' + ')
  return `
${mats}
const int OBJ_WATER = ${OBJ.WATER};
const int OBJ_ROCK = ${OBJ.ROCK};
const int OBJ_SUB = ${OBJ.SUB};
const int SX = ${SX};
const int SY = ${SY};
const float TEX = ${f(TEX)};
const int CHUNK = ${CHUNK};
const float CHUNK_M = ${f(CHUNK_M)};
const int ROWS = ${ROWS};
const int STRIDE = ${STRIDE};
const float Y0 = ${f(Y0)};
const float Y1 = ${f(Y1)};
const float DMAX = ${f(DMAX)};
const float SKIN = ${f(SKIN)};
const float SKIN_FADE = ${f(SKIN_FADE)};
const float SPEED = ${f(SPEED)};
const float RANGE = ${f(RANGE)};
const int BINS = ${BINS};
const float SHADOW = ${f(SHADOW)};
const float ATTEN = ${f(ATTEN)};
const float RING_TAIL = ${f(RING_TAIL)};
const int BEAM_RAYS = ${BEAM_RAYS};
const float BEAM_HALF = ${f(BEAM_HALF)};
const float BEAM_RANGE = ${f(BEAM_RANGE)};
const float BEAM_I = ${f(BEAM_I)};
const float BEAM_PEN = ${f(BEAM_PEN)};
const float BEAM_PEN_E = ${f(BEAM_PEN_E)};
const float BEAM_DEPTH = ${f(BEAM_DEPTH)};
const float ROCK_LIT = ${f(ROCK_LIT)};
const float HAZE = ${f(HAZE)};
const float TILE = ${f(TILE)};
const int NP = ${NP};
const int NSLOT = ${NSLOT};
const float ICE_DEPTH = ${f(ICE_DEPTH)};
const float ORE_ECHO = ${f(ORE_ECHO)};
const float ORE_FADE = ${f(ORE_FADE)};
const uint ORE_GLINT = ${ORE_GLINT}u;
const float CHG_SKIN = ${f(CHG_SKIN)};
const float CHG_VEIN = ${f(CHG_VEIN)};
const float CHG_LINE = ${f(CHG_LINE)};
const float CHG_V = ${f(CHG_V)};
const float CHG_BASE = ${f(CHG_BASE)};
const float CHG_PULSE = ${f(CHG_PULSE)};
const float CHG_NEAR = ${f(CHG_NEAR)};
const float CHG_NEAR_K = ${f(CHG_NEAR_K)};
const float PL_R = ${f(PL_R)};
const float PL_K = ${f(PL_K)};
const float PL_LINE = ${f(PL_LINE)};
const float PL_FAT = ${f(PL_FAT)};
const float PL_V = ${f(PL_V)};
const float PL_BASE = ${f(PL_BASE)};
const float PL_FLICK = ${f(PL_FLICK)};
const float PL_HOT = ${f(PL_HOT)};
const float CHG_HZ = ${f(CHG_HZ)};
const float CHG_SPARK = ${f(CHG_SPARK)};
const float CHG_HULL = ${f(CHG_HULL)};
const float CHG_HULL_R = ${f(CHG_HULL_R)};
const float VIGNETTE = ${f(VIGNETTE)};
const float ECHO_GAIN = ${f(ECHO_GAIN)};
const int NVENT = ${NVENT};
const int NVOLC = ${NVOLC};
const int NZONE = ${NZONE};
const int NFLOE = ${NFLOE};
const int NVEIL = ${NVEIL};
const int NSNAG = ${NSNAG};
const int NCLIFF = ${NCLIFF};
const float CLIFF_FRONT = ${f(CLIFF_FRONT)};
const float CLIFF_WAVE = ${f(CLIFF_WAVE)};
const float CLIFF_ECHO = ${f(CLIFF_ECHO)};
const float CLIFF_BAND = ${f(CLIFF_BAND)};
const float CLIFF_KEEP = ${f(CLIFF_KEEP)};
const int EMBERS = ${EMBERS};
const float FOG_F = ${f(FOG_F)};
const float SHAFT_F = ${f(SHAFT_F)};
const float STREAK_F = ${f(STREAK_F)};
const float GOAL_R = ${f(GOAL_R)};
const float GLARE_V = ${f(GLARE_V)};
const float GLARE_R = ${f(GLARE_R)};
const float GLARE_HIDE = ${f(GLARE_HIDE)};
const int NLUME = ${NLUME};
const float LUME_SKIN = ${f(LUME_SKIN)};
const float LUME_V = ${f(LUME_V)};
const float LUME_K = ${f(LUME_K)};
const float LUME_PATCH = ${f(LUME_PATCH)};
const uint LUME_DOT = ${LUME_DOT}u;
const float LUME_PULSE = ${f(LUME_PULSE)};
const float LUME_EDGE = ${f(LUME_EDGE)};
const float PI = 3.141592653589793;
const float TAU = 6.283185307179586;

float echoDecay(float age) { return age < 0.0 ? 0.0 : ${decay(ECHO_TERMS)}; }
float blipDecay(float age) { return age < 0.0 ? 0.0 : ${decay(BLIP_TERMS)}; }
`
}

/** 雜湊、雜訊（core/noise.ts）：uint 的乘法跟 Math.imul 一樣只留低 32 位元，算出來的位元一模一樣 */
const NOISE = `
uint hashU(int x, int y, int seed) {
  uint h = (uint(x) * 0x27d4eb2du) ^ (uint(y) * 0x165667b1u) ^ (uint(seed) * 0x9e3779b1u);
  h = (h ^ (h >> 15u)) * 0x85ebca6bu;
  h = (h ^ (h >> 13u)) * 0xc2b2ae35u;
  return h ^ (h >> 16u);
}
// 0～1：只用前 24 位元（float 只有 24 位元，整個 32 位元轉過來最大的幾個會變成 1.0）
float hash2(int x, int y, int seed) { return float(hashU(x, y, seed) >> 8u) / 16777216.0; }

/** 值雜訊，座標已經拆成整數、小數（大的 x 在 CPU 先拆好，float 才夠準） */
float vnoiseI(int xi, float fx, int yi, float fy, int seed) {
  float u = fx * fx * (3.0 - 2.0 * fx);
  float v = fy * fy * (3.0 - 2.0 * fy);
  float a = hash2(xi, yi, seed);
  float b = hash2(xi + 1, yi, seed);
  float c = hash2(xi, yi + 1, seed);
  float d = hash2(xi + 1, yi + 1, seed);
  float top = a + (b - a) * u;
  float bot = c + (d - c) * u;
  return top + (bot - top) * v;
}
float vnoise2(float x, float y, int seed) {
  float xf = floor(x);
  float yf = floor(y);
  return vnoiseI(int(xf), x - xf, int(yf), y - yf, seed);
}
/** 兩邊順序隨便的 smoothstep（GLSL 的 smoothstep 第一個比第二個大的時候沒有定義） */
float sst(float a, float b, float x) {
  float t = clamp((x - a) / (b - a), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
`

/** 聲納的 ping：位置（離畫面左邊幾公尺、y）、發出去多久、還在不在 world.pings 裡；每個方向碰到岩石多遠 */
const PINGS = `
uniform vec4 u_ping[NP]; // x、y、發出去幾秒、1 = 還在 world.pings 裡（波前、閃光只看這些）
uniform int u_np;
uniform sampler2D u_hits; // BINS × NP：每個 ping 每個方向碰到岩石的距離

int binOf(float dx, float dy) {
  if (dx == 0.0 && dy == 0.0) return 0;
  int b = int(floor(atan(dy, dx) * (float(BINS) / TAU)));
  if (b < 0) b += BINS;
  if (b >= BINS) b -= BINS;
  return b;
}
float hitOf(int p, float dx, float dy) { return texelFetch(u_hits, ivec2(binOf(dx, dy), p), 0).r; }
/** 聲影：波前剩幾成（Ping.shade） */
float pshade(int p, float dx, float dy, float r) {
  float h = hitOf(p, dx, dy);
  if (r <= h + 0.6) return 1.0;
  if (r >= h + 2.0) return SHADOW;
  return 1.0 + (SHADOW - 1.0) * (r - h - 0.6) / 1.4;
}
float ringAmp(float R) {
  if (R >= RANGE) return 0.0;
  float fade = R > RANGE - 35.0 ? (RANGE - R) / 35.0 : 1.0;
  return exp(-R / 170.0) * (1.0 + 1.2 * exp(-R / 2.5)) * fade * fade;
}
float ringProfile(float u, float w) {
  if (u > 3.0 * w) return 0.0;
  float z = u / w;
  float front = exp(-z * z);
  if (u >= 0.0) return front;
  float tail = 0.09 * exp(u / 2.2);
  float a = (u + 3.2) / (w * 1.3);
  return max(front, tail) + 0.24 * exp(-a * a);
}
`

/** 地形：地形塊並排放在一張貼圖上（每塊 STRIDE 欄 × ROWS 列：距離、法向量） */
const TERRAIN = `
uniform sampler2D u_terr;
uniform int u_slot[NSLOT]; // 第 kBase + n 塊放在第幾格（-1 = 沒有）
uniform float u_xoff;      // 畫面左邊 - 第 kBase 塊的左邊（公尺）

int slotOf(int kr) { return kr >= 0 && kr < NSLOT ? u_slot[kr] : -1; }
vec4 terrAt(int kr, int a, int b) {
  int s = slotOf(kr);
  if (s < 0) return vec4(DMAX, 0.0, 1.0, 0.0);
  return texelFetch(u_terr, ivec2(s * STRIDE + a, b), 0);
}
/** 到岩壁的距離（Terrain.sdf：雙線性內插）。xr：離畫面左邊幾公尺 */
float sdfAt(float xr, float y) {
  if (y <= Y0 + TEX || y >= Y1 - TEX) return -DMAX;
  float xl = xr + u_xoff;
  float kf = floor(xl / CHUNK_M);
  int kr = int(kf);
  float fx = (xl - kf * CHUNK_M) / TEX - 0.5;
  if (fx < 0.0) {
    kr--;
    fx += float(CHUNK);
  }
  int a = min(CHUNK - 1, int(floor(fx)));
  float tx = fx - float(a);
  float fy = (y - Y0) / TEX - 0.5;
  int b = min(ROWS - 2, int(floor(fy)));
  float ty = fy - float(b);
  int s = slotOf(kr);
  if (s < 0) return DMAX;
  int c = s * STRIDE + a;
  float s00 = texelFetch(u_terr, ivec2(c, b), 0).r;
  float s10 = texelFetch(u_terr, ivec2(c + 1, b), 0).r;
  float s01 = texelFetch(u_terr, ivec2(c, b + 1), 0).r;
  float s11 = texelFetch(u_terr, ivec2(c + 1, b + 1), 0).r;
  float top = s00 + (s10 - s00) * tx;
  float bot = s01 + (s11 - s01) * tx;
  return top + (bot - top) * ty;
}
`

/**
 * 關卡的環境（core/level/env.ts 的 EnvFrame）：CPU 每一格算好畫面附近每個熱泉、火山現在的狀態，當成 uniform 傳上來。
 * x 一律是「離畫面左邊幾公尺」
 */
const ENV_U = `
uniform bool u_envOn;
uniform float u_et;
uniform float u_emps;
uniform vec2 u_eye;           // 潛水艇（船身中間）：混濁的水照離它多遠算看不看得到
uniform float u_glare;        // 探照燈開著 = 1：濁水的反光（env.ts 的 GLARE_V）
uniform int u_nVent;
uniform vec4 u_vent[NVENT];   // x、y、a（噴多強）、pre（快要噴了）
uniform vec4 u_vent2[NVENT];  // smoke（黑煙、冷霧）、seed、h（噴多遠）、dir × w（正的往上噴，絕對值是噴口多寬）
uniform int u_nVolc;
uniform vec4 u_volc[NVOLC];   // x、y、erupt、warn
uniform vec4 u_volc2[NVOLC];  // glow、te（噴發開始以後幾秒）、cycle、seed
uniform vec4 u_volc3[NVOLC];  // 火山灰：ashD、ashR、rise；噴發柱多高 H
uniform vec4 u_volc4[NVOLC];  // 大小 s、強度 I、噴多久 D
uniform vec4 u_volc5[NVOLC];  // 衝擊波：跑到多遠、多強；連噴兩次的第二次在第幾秒（沒有是 -1）；火山口到洞頂多高
uniform vec4 u_volc6[NVOLC];  // 熔岩流多亮、往左、往右流多遠；一直冒的濃煙多濃
uniform vec4 u_volc7[NVOLC];  // 山腳、山高、左右的山腳多遠（熔岩流貼著山坡）
uniform int u_nZone;
uniform vec4 u_zone[NZONE];   // x0、x1、fog、ice
uniform vec4 u_zone2[NZONE];  // top（冰層的底）、y0、y1、cold
uniform vec4 u_zone3[NZONE];  // 濁流的前緣 x、寬、多強；火山的濃煙多濃
uniform int u_nFloe;
uniform vec4 u_floe[NFLOE];   // x、y、hx、hy（已經照視差、海流算好在畫面上的位置）
uniform vec4 u_floe2[NFLOE];  // seed、kind（0 浮冰、1 泥沙碎屑）、fa（淡入淡出）
uniform int u_nVeil;
uniform vec4 u_veil[NVEIL];   // 一團團的泥沙：x、y、rx、ry
uniform vec4 u_veil2[NVEIL];  // 多濃
uniform int u_nSnag;
uniform vec4 u_snag[NSNAG];   // 漂流網、纏絲水母：x、y、r、kind（0 漂流網、1 纏絲水母）
uniform vec4 u_snag2[NSNAG];  // seed
uniform int u_nCliff;
uniform vec4 u_cliff[NCLIFF];  // 海中斷崖：x0、x1（離畫面左邊幾公尺）、下緣 yb、上緣 yt
uniform vec4 u_cliff2[NCLIFF]; // 相位 ph
uniform vec4 u_beacon;        // 燈的 x、y、桿子插在哪裡、1 = 畫面附近有信標
uniform vec2 u_goal;          // 目的地那一圈的中心
uniform vec2 u_nbF;           // 霧的雜訊座標（(畫面左邊 - 海流帶走的距離) × FOG_F）的整數、小數部分
uniform vec2 u_nbS;           // 光束的雜訊座標（畫面左邊 × SHAFT_F）
uniform vec2 u_nbT;           // 泥沙紋路的雜訊座標（(畫面左邊 - 海流帶走的距離) × STREAK_F）

`

const ENV_CELL = `
/** 水域的權重（env.ts 的 zoneW）：Z = u_zone、Z2 = u_zone2 */
float zoneW(vec4 Z, vec4 Z2, float x, float y) {
  if (x < Z.x - 15.0 || x > Z.y + 15.0 || y < Z2.y - 10.0 || y > Z2.z + 10.0) return 0.0;
  return sst(Z.x - 15.0, Z.x + 15.0, x) * sst(Z.y + 15.0, Z.y - 15.0, x) * sst(Z2.y - 10.0, Z2.y + 10.0, y) * sst(Z2.z + 10.0, Z2.z - 10.0, y);
}

/**
 * 每一格的霧（env.ts 的 envCell）：回傳 霧多濃、霧多亮、材質 + 聲納看到的東西被擋多少（a，0～0.95：整數是材質、小數是 a）、冰縫的光
 */
vec4 envCell(float x, float y, float haze) {
  if (!u_envOn) return vec4(0.0, 0.0, float(M_SILT), 0.0);
  float t = u_et;
  float fog = 0.0;
  float smoke = 0.0;
  float ice = 0.0;
  float cold = 0.0;
  float top = 0.0;
  float wTop = 0.0;
  float surge = 0.0;
  for (int k = 0; k < NZONE; k++) {
    if (k >= u_nZone) break;
    vec4 Z = u_zone[k];
    vec4 Z2 = u_zone2[k];
    float w = zoneW(Z, Z2, x, y);
    if (w <= 0.0) continue;
    vec4 Z3 = u_zone3[k];
    fog += w * Z.z;
    if (Z3.w > 0.0) smoke += w * Z3.w * (0.5 + 0.5 * sst(Z2.y + 50.0, Z2.y + 5.0, y));
    ice += w * Z.w;
    cold += w * Z2.w;
    if (w * Z.w > wTop) {
      wTop = w * Z.w;
      top = Z2.x;
    }
    if (Z3.z > 0.0) surge += w * Z3.z * sst(Z3.y, 0.0, abs(x - Z3.x));
  }
  float ma = 0.0;
  float mc = 0.0;
  for (int k = 0; k < NVENT; k++) {
    if (k >= u_nVent) break;
    vec4 V = u_vent[k];
    vec4 V2 = u_vent2[k];
    float dir = V2.w < 0.0 ? -1.0 : 1.0;
    float h = (y - V.y) * dir;
    float hm = V2.z * 0.9;
    if (V2.x <= 0.01 || h < -2.0 || h > hm) continue;
    float hp = max(h, 0.0);
    float dx = (x - V.x) / ((1.4 + 0.45 * hp) * (abs(V2.w) / 1.6));
    float sm = V2.x * 0.5 * exp(-dx * dx) * (1.0 - hp / hm);
    if (dir > 0.0) ma = max(ma, sm);
    else mc = max(mc, sm);
  }
  float veil = 0.0;
  for (int k = 0; k < NVEIL; k++) {
    if (k >= u_nVeil) break;
    vec4 VL = u_veil[k];
    float dx = (x - VL.x) / VL.z;
    float dy = (y - VL.y) / VL.w;
    float q = dx * dx + dy * dy;
    if (q < 6.0) veil += u_veil2[k].x * exp(-q);
  }
  // 火山灰、衝擊波揚起的泥沙（跟 CPU 一樣：先不乘雜訊、很遠的不算）
  float ash = 0.0;
  float ring = 0.0;
  for (int k = 0; k < NVOLC; k++) {
    if (k >= u_nVolc) break;
    vec4 C = u_volc[k];
    vec4 C3 = u_volc3[k];
    vec4 C5 = u_volc5[k];
    float dx = x - C.x;
    float s6 = pow(u_volc4[k].x, 0.6);
    if (C3.x > 0.0) {
      float dy = y - (C.y + C3.z);
      float q = (dx * dx + dy * dy * 1.8) / (C3.y * C3.y);
      if (q < 12.0) {
        float a = C3.x * 0.8 * exp(-q);
        // 噴發柱裡面不要被火山灰蓋住（跟 env.ts 一樣：plumeSway、plumeHalfW）
        if (C.z > 0.0) {
          float hp = y - C.y;
          if (hp > -1.0 && hp < C3.w) {
            float hq = max(0.0, hp);
            float r = abs(dx - sin(hq * 0.11 - t * 0.7 + u_volc2[k].w) * 0.12 * hq) / ((1.6 + 0.42 * min(hq, ${f(PLUME_W)})) * s6);
            if (r < 1.0) a *= r * r;
          }
        }
        ash = max(ash, a);
      }
    }
    if (C5.y > 0.0) {
      float q = (length(vec2(dx, y - C.y)) - C5.x) / 2.2;
      if (q * q < 9.0) ring = max(ring, C5.y * 0.7 * exp(-q * q));
    }
    float fume = u_volc6[k].w;
    if (fume > 0.01) {
      float hp = y - C.y;
      float Hf = min(26.0 * s6 + 8.0, 0.9 * C5.w);
      if (hp > -2.0 && hp < Hf) {
        float hq = max(0.0, hp);
        float fx = dx / ((1.8 + 0.35 * hq) * s6);
        if (fx * fx < 9.0) ash = max(ash, fume * 0.55 * exp(-fx * fx) * (1.0 - hq / Hf));
      }
    }
  }
  if (fog <= 0.0 && smoke <= 0.0 && ice <= 0.0 && cold <= 0.0 && ma <= 0.0 && mc <= 0.0 && veil <= 0.0 && surge <= 0.0 && ash <= 0.0 && ring <= 0.0) {
    return vec4(0.0, 0.0, float(M_SILT), 0.0);
  }
  float a = u_nbF.y + x * FOG_F;
  float af = floor(a);
  float yy = y * FOG_F;
  float yf = floor(yy);
  float n1 = vnoiseI(int(u_nbF.x) + int(af), a - af, int(yf), yy - yf, 61);
  float dens = ${f(MURK)} * ((fog + veil) * (0.6 + 0.8 * n1) + surge * 1.4);
  float smk = smoke * (0.35 + 0.8 * n1);
  float dt = dens + smk;
  float mz = 0.0;
  float glr = 0.0;
  if (dt > 0.0) {
    float d = length(vec2(x - u_eye.x, y - u_eye.y));
    mz = min(0.985, 1.0 - exp(-dt * (0.35 + d / 12.0) * (1.0 + 0.4 * dt)));
    // 濁水開燈的反光（env.ts 的 GLARE_V）
    if (u_glare > 0.0 && dens > 0.0) glr = u_glare * GLARE_V * min(1.0, dens) * exp(-d / GLARE_R) * sst(1.5, 6.0, d) * (0.55 + 0.9 * n1);
  }
  float mi = 0.0;
  float shaft = 0.0;
  if (ice > 0.0 || cold > 0.0 || mc > 0.0) {
    mi = (ice * ${f(ICE_FOG)} * sst(top - 26.0, top - 6.0, y) + cold * ${f(COLD_FOG)}) * (0.5 + n1) + mc;
    if (ice > 0.0) {
      float sa = u_nbS.y + (x + 0.45 * (top - y)) * SHAFT_F;
      float sf = floor(sa);
      float st = t * 0.05;
      float stf = floor(st);
      float ray = vnoiseI(int(u_nbS.x) + int(sf), sa - sf, int(stf), st - stf, 63);
      shaft = ice * sst(top - 46.0, top - 3.0, y) * ray * ray * ray * 0.55;
    }
  }
  float lava = 0.0;
  ma = max(ma, max(ash * (0.5 + n1), ring * (0.6 + 0.6 * n1)));
  float mr = max(ma, 0.2 * min(1.0, smk));
  if (mr > 0.0) {
    for (int k = 0; k < NVOLC; k++) {
      if (k >= u_nVolc) break;
      vec4 C = u_volc[k];
      lava += u_volc2[k].x * 0.45 * exp(-length(vec2(x - C.x, y - C.y)) / (9.0 * sqrt(pow(u_volc4[k].x, 0.6))));
    }
  }
  float m = min(0.985, 1.0 - (1.0 - mz) * (1.0 - min(0.9, mi)) * (1.0 - min(0.95, ma)));
  int mat = mz >= mi && mz >= ma ? (smk > dens ? M_ASH : M_SILT) : mi >= ma ? (mc > mi * 0.5 ? M_BRINE : M_ICE_FG) : M_ASH;
  float streak = 0.0;
  if (dens > 0.05) {
    float a2 = u_nbT.y + x * STREAK_F;
    float a2f = floor(a2);
    float y2 = y * 0.45;
    float y2f = floor(y2);
    float n2 = vnoiseI(int(u_nbT.x) + int(a2f), a2 - a2f, int(y2f), y2 - y2f, 65);
    streak = min(1.0, dens) * sst(0.58, 0.9, n2) * (0.09 + 0.1 * surge);
  }
  float grain = m * (0.035 + 0.07 * n1) + streak;
  float lit = m * haze * (0.9 + 0.8 * min(1.0, dt));
  float glow = mr * lava * 0.9;
  if (glow > 0.03 && glow > 1.5 * (grain + lit + glr)) mat = M_EMBER;
  float ac = min(0.95, 0.35 * m + (u_glare > 0.0 && dt > 0.0 ? GLARE_HIDE * u_glare * mz * (dens / dt) : 0.0));
  return vec4(m, grain + lit + glow + glr, float(mat) + ac, shaft);
}

/**
 * 前面的浮冰、泥沙碎屑（env.ts 的 floeAt）：擋住多少、自己多亮、材質。冰的厚薄、裂縫照格子的中心 (xc, yc) 算
 * （跟 CPU 版一樣一格一個）
 */
vec3 floeAt(float x, float y, float xc, float yc) {
  vec3 o = vec3(0.0, 0.0, float(M_ICE_FG));
  for (int k = 0; k < NFLOE; k++) {
    if (k >= u_nFloe) break;
    vec4 F = u_floe[k];
    vec4 F2 = u_floe2[k];
    int seed = int(F2.x);
    float lx = x - F.x;
    float ly = y - F.y;
    if (abs(lx) > F.z + 3.0 || abs(ly) > F.w + 3.0) continue;
    float r = min(F.z, F.w) * 0.55;
    float qx = abs(lx) - (F.z - r);
    float qy = abs(ly) - (F.w - r);
    float d = length(max(vec2(qx, qy), 0.0)) + min(max(qx, qy), 0.0) - r;
    d += 2.6 * (vnoise2(lx * 0.16, ly * 0.16, 67 + seed) - 0.5);
    if (d > 0.0) continue;
    float depth = -d;
    float rim = depth < 0.7 ? 1.0 - depth / 0.7 : 0.0;
    float cn = vnoise2((xc - F.x) * 0.3, (yc - F.y) * 0.3, 69 + seed);
    float crack = 1.0 - sst(0.0, 0.05, abs(cn - 0.5));
    float thick = sst(0.2, 0.8, vnoise2((xc - F.x) * 0.07, (yc - F.y) * 0.07, 71 + seed));
    bool ice = F2.y < 0.5;
    float fa = F2.z;
    float a = ice ? max(${f(FLOE_A.BASE)} + ${f(FLOE_A.THICK)} * thick, rim * ${f(FLOE_A.RIM)}) * fa
      : (${f(FLOE_A.DEBRIS)} + ${f(FLOE_A.DEBRIS_THICK)} * thick) * fa;
    if (a > o.x) {
      o = ice ? vec3(a, (0.07 + 0.06 * thick + 0.22 * crack + 0.5 * rim) * fa, float(M_ICE_FG))
        : vec3(a, (0.02 + 0.03 * thick + 0.06 * rim) * fa, float(M_DEBRIS));
    }
  }
  return o;
}
`

/** 取樣點上的熱水柱、噴發柱、熔岩、信標（env.ts 的 jetAt、lavaAt、beaconAt；要 SUB 的 blink） */
const ENV_FIELD = `
float jetAt(float x, float y, out int m) {
  float sum = 0.0;
  float best = 0.0;
  m = 0;
  float t = u_et;
  for (int k = 0; k < NVENT; k++) {
    if (k >= u_nVent) break;
    vec4 V = u_vent[k];
    if (V.z <= 0.0 && V.w <= 0.0) continue;
    vec4 V2 = u_vent2[k];
    float dir = V2.w < 0.0 ? -1.0 : 1.0;
    float H = V2.z;
    float h = (y - V.y) * dir;
    if (h < -0.3 || h > H) continue;
    float hp = max(h, 0.0);
    float w = (0.9 + 0.3 * hp) * (abs(V2.w) / 1.6);
    // 先用左右擺的上限（0.1 × hp）篩：離水柱太遠的點不用算 sin、雜訊（篩掉的本來就會被下面篩掉，結果一樣）。
    // 一整片地熱的時候畫面上有 16 個噴口，每個海水的取樣點都要跑一遍，手機的 GPU 吃不消
    if (abs(x - V.x) > w + 0.1 * hp) continue;
    float seed = V2.y;
    float dx = x - V.x - sin(hp * 0.17 - t * 1.1 + seed) * 0.1 * hp;
    if (abs(dx) > w) continue;
    float core = 1.0 - abs(dx) / w;
    float n = vnoise2(dx * 0.8, (h - t * 8.0) * 0.3, 77 + int(seed));
    float val = V.z * core * sqrt(core) * sst(0.0, 0.5, 1.0 - hp / H) * (0.3 + 0.9 * n) * 0.9 +
      V.w * core * (hp < 8.0 ? 1.0 - hp / 8.0 : 0.0) * (0.25 + 0.6 * n) * 0.35;
    sum += val;
    if (val > best) {
      best = val;
      m = dir > 0.0 ? M_STEAM : M_BRINE;
    }
  }
  for (int k = 0; k < NVOLC; k++) {
    if (k >= u_nVolc) break;
    vec4 C = u_volc[k];
    if (C.z <= 0.0) continue;
    float H = u_volc3[k].w;
    float sc = u_volc4[k].x;
    float h = y - C.y;
    if (h < -1.0 || h > H) continue;
    float hp = max(h, 0.0);
    float s6 = pow(sc, 0.6);
    float w = (1.6 + 0.42 * min(hp, ${f(PLUME_W)})) * s6;
    // 同上：先用左右擺的上限（0.12 × hp）篩，結果一樣
    if (abs(x - C.x) > w + 0.12 * hp) continue;
    float seed = u_volc2[k].w;
    float dx = x - C.x - sin(hp * 0.11 - t * 0.7 + seed) * 0.12 * hp;
    if (abs(dx) > w) continue;
    float core = 1.0 - abs(dx) / w;
    // 一團一團往上翻滾的煙（env.ts 的 jetAt）
    float p = vnoise2(dx * 0.13 / s6, (h - t * 4.5) * 0.1, 83 + int(seed));
    float cq = core - 0.5 * (1.0 - p);
    if (cq <= 0.0) continue;
    float n = vnoise2(dx * 0.45 / pow(sc, 0.5), (h - t * 6.0) * 0.22, 79 + int(seed));
    float val = C.z * cq * sqrt(cq) * sst(0.0, 0.6, 1.0 - hp / H) * (0.25 + 0.85 * n) * (0.75 + 0.5 * p) * 1.5;
    sum += val;
    if (val > best) {
      best = val;
      m = hp < 6.0 * s6 ? M_EMBER : p > 0.45 && cq > 0.15 ? M_STEAM : M_ASH;
    }
  }
  return sum;
}

vec2 lavaAt(float x, float y, float ds, float nx, float ny) {
  vec2 o = vec2(0.0);
  float t = u_et;
  for (int k = 0; k < NVOLC; k++) {
    if (k >= u_nVolc) break;
    vec4 C = u_volc[k];
    float glow = u_volc2[k].x;
    float sc = pow(u_volc4[k].x, 0.6);
    float dx = x - C.x;
    float dy = y - C.y;
    float d = sqrt(dx * dx + dy * dy);
    float rp = 6.5 * sc;
    if (d < rp && ds > -3.0) {
      float q = 1.0 - d / rp;
      o.x += glow * q * q * (0.5 + 0.8 * vnoise2(dx * 0.7 + t * 0.35, dy * 0.7 - t * 0.15, 91)) * 1.7;
    }
    if (d < 34.0 * sc) {
      float face = d > 0.0 ? max(0.0, -(nx * dx + ny * dy) / d) : 1.0;
      o.y += glow * 0.6 * exp(-d / (9.0 * sc)) * (0.35 + 0.65 * face) * exp(ds / 2.2);
    }
    // 熔岩流（env.ts 的 lavaAt）
    float flowA = u_volc6[k].x;
    if (flowA > 0.0 && ds > -1.2) {
      float L = dx < 0.0 ? u_volc6[k].y : u_volc6[k].z;
      float ad = abs(dx);
      if (L > 0.0 && ad < L + 2.0) {
        vec4 C7 = u_volc7[k];
        float off = y - (C7.x + C7.y - (dx < 0.0 ? C7.y / C7.z : C7.y / C7.w) * ad);
        float tol = 2.5 + 0.4 * u_volc4[k].x;
        if (off > -tol - 0.5 && off < tol) {
          float front = sst(L + 1.5, L - 3.0, ad);
          float strm = sst(0.32, 0.58, vnoise2(ad * 0.08, dx < 0.0 ? 7.3 : 0.0, 93 + int(u_volc2[k].w)));
          float fl = vnoise2(ad * 0.55 - t * 0.9, y * 0.55, 95);
          o.x += flowA * front * (0.3 + 0.7 * strm) * (0.4 + 0.85 * fl) * exp(ds / 0.7) * 1.25;
          o.y += flowA * 0.45 * front * (0.4 + 0.6 * strm) * exp(ds / 1.8);
        }
      }
    }
  }
  return o;
}

/** 漂流網、纏絲水母（env.ts 的 snagAt）：每一團的樣子，取最亮的 */
float snagAt(float x, float y, out int m) {
  m = 0;
  float best = 0.0;
  float t = u_et;
  float lw = max(0.06, 0.5 * u_emps);
  for (int k = 0; k < NSNAG; k++) {
    if (k >= u_nSnag) break;
    vec4 S = u_snag[k];
    float r = S.z;
    float sd = u_snag2[k].x;
    float dx = x - S.x;
    float dy = y - S.y;
    if (abs(dx) > r + ${f(SNAG_PAD)} || dy > r + ${f(SNAG_PAD)} || dy < ${f(-SNAG_DOWN)} * r) continue;
    float v = 0.0;
    int mm = 0;
    if (S.w < 0.5) {
      float d = sqrt(dx * dx + dy * dy * 1.7) / r;
      if (d < 1.1) {
        float n1 = vnoise2(dx * 1.3 + sd * 3.1, dy * 1.5, 51);
        float n2 = vnoise2(dx * 0.7, dy * 2.1 + sd * 1.7, 53);
        float w = 0.06 * (1.2 - d) + 0.22 * u_emps;
        if (abs(n1 - 0.5) < w || abs(n2 - 0.5) < 0.8 * w) {
          v = 0.46 - 0.12 * d;
          mm = M_DEBRIS;
        }
      }
      if (mm == 0 && dy < -0.4 * r) {
        for (int i = 0; i < 3; i++) {
          float xi = r * 0.45 * float(i - 1) + 0.5 * sin(dy * 1.2 + t * 0.7 + float(i) * 2.1 + sd);
          if (abs(dx - xi) < lw) {
            v = 0.3 * (1.0 + dy / (${f(SNAG_DOWN)} * r)) + 0.1;
            mm = M_DEBRIS;
            break;
          }
        }
      }
    } else if (S.w > 1.5) {
      // 打撈箱
      float ax = abs(dx);
      float ay = abs(dy);
      float ly = dy - ${f(CRATE_LAMP)};
      float d = sqrt(dx * dx + ly * ly);
      float bl = blink(t, 1.8, 0.25, sd);
      if (ax < ${f(CRATE_W)} && ay < ${f(CRATE_H)}) {
        float e = max(0.16, 0.7 * u_emps);
        bool rim = ax > ${f(CRATE_W)} - e || ay > ${f(CRATE_H)} - e || abs(ay * ${f(CRATE_W / CRATE_H)} - ax) < 0.8 * e;
        v = rim ? 0.55 : 0.2;
        mm = rim ? M_LOOT : M_HULL_RUST;
      } else if (d < 0.3 + 0.4 * u_emps) {
        v = 0.3 + 0.9 * bl;
        mm = M_LOOT;
      } else if (ax < lw && dy > 0.0 && dy < ${f(CRATE_LAMP)}) {
        v = 0.35;
        mm = M_HULL;
      } else if (d < ${f(CRATE_R - CRATE_LAMP)}) {
        float q = 1.0 - d / ${f(CRATE_R - CRATE_LAMP)};
        v = 0.5 * bl * q * q;
        mm = M_LOOT;
      }
    } else {
      float pulse = 0.5 + 0.5 * sin(t * 1.7 + sd * 2.3);
      float ex = dx / (0.75 * r * (0.92 + 0.08 * pulse));
      float ey = (dy - 0.1 * r) / (0.55 * r);
      float e2 = ex * ex + ey * ey;
      if (ey > 0.0 && e2 < 1.0) {
        v = 0.3 + 0.25 * pulse * (1.0 - e2) + (e2 > 0.75 ? 0.2 : 0.0);
        mm = M_SNAG;
      } else if (dy < 0.1 * r) {
        float down = (0.1 * r - dy) / r;
        for (int i = 0; i < 6; i++) {
          float xi = (float(i) / 5.0 - 0.5) * 1.2 * r + 0.3 * down * sin(dy * 0.9 + t * 1.1 + float(i) * 1.7 + sd);
          if (abs(dx - xi) < lw) {
            v = 0.32 * (1.0 - down / ${f(SNAG_DOWN)}) + 0.06;
            mm = M_SNAG;
            break;
          }
        }
      }
    }
    if (v > best) {
      best = v;
      m = mm;
    }
  }
  return best;
}

float beaconAt(float x, float y, out int m) {
  m = 0;
  float v = 0.0;
  if (u_beacon.w < 0.5) return 0.0;
  float t = u_et;
  float mps = u_emps;
  float dx = x - u_beacon.x;
  float dy = y - u_beacon.y;
  if (abs(dx) < max(0.2, 0.55 * mps) && y > u_beacon.z - 1.0 && y < u_beacon.y - 0.6) {
    v = dx < 0.0 ? 0.42 : 0.3;
    m = M_HULL;
  }
  float d = sqrt(dx * dx + dy * dy);
  float bl = blink(t, 1.4, 0.3, 0.0);
  if (d < 0.75) {
    v = 0.5 + 0.9 * bl;
    m = M_BEACON;
  } else if (d < 3.2) {
    float q = 1.0 - d / 3.2;
    float hv = bl * 0.55 * q * q;
    if (hv > v) {
      v = hv;
      m = M_BEACON;
    }
  }
  float ph = fract(t / 2.8);
  float R = 2.0 + 26.0 * ph;
  if (abs(d - R) < 0.45 + 0.6 * mps) {
    float pv = 0.45 * (1.0 - ph);
    if (pv > v) {
      v = pv;
      m = M_BEACON;
    }
  }
  float gx = x - u_goal.x;
  float gy = y - u_goal.y;
  float dg = sqrt(gx * gx + gy * gy);
  if (abs(dg - GOAL_R) < max(0.12, 0.6 * mps)) {
    float ang = atan(gy, gx);
    if (fract(ang * (12.0 / TAU) + t * 0.05) < 0.55 && v < 0.26) {
      v = 0.26;
      m = M_BEACON;
    }
  }
  return v;
}
`

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`

/** 蓋住整個畫面的大三角形（跟 webgl.ts 的一樣） */
export const FULL_VERT = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`

// ── echo：回波記憶 ───────────────────────────────────────────────────
export const ECHO_FRAG = HEAD + consts() + PINGS + TERRAIN + `
uniform ivec2 u_e0; // 第 0 欄、第 0 列是哪個地形格（欄從第 kBase 塊的左邊算）
out vec4 o;

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int g = u_e0.x + p.x;
  int b = u_e0.y + p.y;
  o = vec4(0.0, 1e9, 0.0, 0.0);
  if (g < 0 || b < 0 || b >= ROWS) return;
  int kr = g / CHUNK;
  int a = g - kr * CHUNK;
  if (slotOf(kr) < 0) return;
  vec4 T = terrAt(kr, a, b);
  // 岩壁表面（SKIN 以內）才記回波
  if (T.r > 0.35 || T.r < -SKIN) return;
  // 礦石：回波只有一半、消散得非常快（照 ORE_FADE 倍的時間褪：誰比較亮、輸出的「過了幾秒」都照這個算）
  bool ore = T.a > 1.5 && T.a < 2.5;
  float fade = ore ? ORE_FADE : 1.0;
  float xr = (float(g) + 0.5) * TEX - u_xoff;
  float y = Y0 + (float(b) + 0.5) * TEX;
  float A = 0.0;
  float age = 1e9;
  for (int k = 0; k < NP; k++) {
    if (k >= u_np) break;
    vec4 P = u_ping[k];
    float dx = xr - P.x;
    float dy = y - P.y;
    float r = sqrt(dx * dx + dy * dy);
    if (r > min(RANGE, P.z * SPEED)) continue; // 波前還沒掃到
    if (r > hitOf(k, dx, dy) + SKIN) continue; // 聲影
    float face = -(T.g * dx + T.b * dy) / (r > 0.0 ? r : 1.0);
    float An = (0.3 + 0.7 * max(0.0, face)) * exp(-r / ATTEN) * (ore ? ORE_ECHO : 1.0); // 礦石的回波只有一半
    float an = (P.z - r / SPEED) * fade; // 打到以後過了幾秒（礦石乘 ORE_FADE）
    // 跟 updateEcho 一樣：新的比舊的現在剩下的亮才換掉（兩個 ping 誰先掃到這裡，就照誰先寫）
    if (A <= 0.0) {
      A = An;
      age = an;
    } else if (an <= age) {
      if (An >= A * echoDecay(age - an)) {
        A = An;
        age = an;
      }
    } else if (!(A >= An * echoDecay(an - age))) {
      A = An;
      age = an;
    }
  }
  o = vec4(A, age, 0.0, 0.0);
}`

// ── light：探照燈（每一格） ─────────────────────────────────────────
export const LIGHT_FRAG = HEAD + consts() + NOISE + ENV_U + ENV_CELL + `
uniform bool u_on;
uniform vec2 u_lamp;  // 燈頭（離畫面左邊幾公尺、y）
uniform vec2 u_dir;   // 光錐中線的方向
uniform float u_span;
uniform sampler2D u_beamHit; // BEAM_RAYS × 1：每條光線走多遠碰到岩石
uniform float u_mps;
uniform float u_y0;
uniform float u_t;
layout(location = 0) out vec4 o; // 照在水裡的東西、照在岩石上、水裡看得到的光柱
layout(location = 1) out vec4 oEnv; // 關卡：這一格的霧（envCell）

vec4 beam(float x, float y) {
  if (!u_on) return vec4(0.0);
  float ex = x - u_lamp.x;
  float ey = y - u_lamp.y;
  float along = ex * u_dir.x + ey * u_dir.y;
  if (along <= 0.0) return vec4(0.0);
  float r = sqrt(ex * ex + ey * ey);
  if (r > BEAM_RANGE) return vec4(0.0);
  float off = atan(ex * u_dir.y - ey * u_dir.x, along);
  float ao = abs(off);
  if (ao > u_span) return vec4(0.0);
  int ray = int(floor((off + u_span) / (2.0 * u_span) * float(BEAM_RAYS - 1) + 0.5));
  float hit = texelFetch(u_beamHit, ivec2(ray, 0), 0).r;
  float occW = 1.0;
  float occR = 1.0;
  if (r > hit) {
    float dr = r - hit;
    if (dr > BEAM_PEN) return vec4(0.0);
    occR = exp(-dr / BEAM_PEN_E);
    occW = dr < 0.6 ? 1.0 - dr / 0.6 : 0.0;
  }
  float q = ao / BEAM_HALF;
  float ang = sst(BEAM_HALF + 0.06, BEAM_HALF - 0.1, ao) * (1.0 - 0.3 * q * q);
  float fr = 1.0 - r / BEAM_RANGE;
  float fall = sqrt(fr) * sqrt(sqrt(fr)) / (1.0 + 0.008 * r);
  float streak = vnoise2(off * 15.0 + u_t * 0.08, r * 0.06 - u_t * 0.03, 23);
  float base = BEAM_I * ang * fall;
  float lit = base * (0.8 + 0.25 * streak);
  return vec4(lit * occW, lit * occR, base * occW * (0.1 + 0.9 * streak * streak * streak), 0.0);
}

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  float x = (float(c.x * SX) + float(SX) * 0.5) * u_mps;
  float y = u_y0 - (float(c.y * SY) + float(SY) * 0.5) * u_mps;
  o = beam(x, y);
  oEnv = envCell(x, y, o.b);
}`

// ── field：每個取樣點 ───────────────────────────────────────────────
/**
 * 潛水艇（core/sub.ts）：沒在轉身的時候不會動的部分查 SubSprite 的表（朝右、朝左各一張），會動、會閃的現算；
 * 轉身的時候整艘現算（sub3：每個取樣點往畫面裡打一條光線，看先碰到哪個零件）。公式跟 sub.ts 一行一行對應
 */
const SUB = `
uniform vec2 u_sub;      // 位置（離畫面左邊幾公尺、y）
uniform vec2 u_subCS;    // 俯仰角的 cos、sin
uniform vec2 u_subK;     // 偏航角的 cos（k：1 朝右、-1 朝左）、sin（kz：船頭往鏡頭多少）
uniform vec2 u_flipCS;   // 打光轉回來多少的 cos、sin（SubPose.flip：船身翹起來的時候打光照世界的方向）
uniform bool u_flipped;  // 打光有沒有轉（SubPose.flip ≠ 0：翹起來的時候不查表）
uniform float u_subIce;  // 船殼的冰（0～1）
uniform float u_subSnag; // 纏在螺旋槳上的東西（0～1）
uniform vec4 u_subHole;  // 船殼的破洞：半徑（0 = 沒有）、局部座標 u、v、補好了沒（1 = 補丁）
uniform vec4 u_subCrack[2]; // 破洞的兩條裂縫：u、v、半長（0 = 沒有）、焊好了沒（1 = 焊道）
uniform float u_subZap;  // 船殼上的電弧（0～1）
uniform float u_subWear; // 船殼被撞得多爛（0～1，World.dent）
uniform int u_zapK;      // 電弧換到第幾個形狀（floor(t × ZAP_HZ)，CPU 先算好：float 的 t 剛好在整數邊上的時候兩邊才會一樣）
uniform sampler2D u_tab; // SubSprite 的表：亮度、材質（朝右、朝左、翻過去朝右、翻過去朝左各 nv 列）
uniform ivec2 u_tabN;    // 一張表幾格（nu、nv）
uniform float u_tabRes;
uniform float u_subT;    // 世界的時間（燈閃爍）
uniform float u_pingAge; // 最近一次 ping 過了多久
uniform float u_sonar;   // 聲納能不能發（SubPose.sonar：1 可以、0 發不出去，聲納罩暗掉）
uniform bool u_lightOn;
uniform bool u_power;    // 有沒有電（過熱停機的時候沒有：艙裡的燈、航行燈、閃光燈全暗，天線頂的紅燈快閃求救）
uniform float u_prop;    // 螺旋槳轉到哪裡（已經除掉整圈）
uniform float u_propSpeed;
uniform float u_portBurst; // 接觸不良的那個舷窗現在暗掉了沒（CPU 算好：1 = 暗掉）

const float PORTS[${PORTS.length}] = float[${PORTS.length}](${PORTS.map(f).join(', ')});
const float HULL_R = ${f(HULL_R)};
const float NONE = -1e30;

float blink(float t, float period, float on, float phase) {
  float x = mod(t + phase, period);
  if (x > on + 0.12) return 0.0;
  if (x < on) return 1.0;
  return 1.0 - (x - on) / 0.12;
}

float portGlow(int k, float t) {
  float pk = PORTS[k] * 1.37;
  float base = 0.9 + 0.07 * sin(t * 0.9 + pk) + 0.04 * sin(t * 2.3 + pk * 2.1);
  if (k == ${PORTS.indexOf(-0.6)} && u_portBurst > 0.5) return sin(t * 47.0) > 0.0 ? base : 0.25;
  return base;
}

// 船身的半徑²、斜率（sub.ts 的 hullR2、hullDR2）
float hullR2(float u) {
  if (u > ${f(BOW0)}) {
    float e = (u - ${f(BOW0)}) / ${f(U_BOW - BOW0)};
    return HULL_R * HULL_R * (1.0 - e * pow(e, ${f(BOW_P - 1)}));
  }
  if (u < ${f(STERN0)}) {
    if (u < ${f(U_STERN)}) return -1.0;
    float r = HULL_R * (${f(STERN_K)} + ${f(1 - STERN_K)} * sin((u - ${f(U_STERN)}) * ${f(Math.PI / 2 / (STERN0 - U_STERN))}));
    return r * r;
  }
  return HULL_R * HULL_R;
}
float hullDR2(float u) {
  if (u > ${f(BOW0)}) {
    float e = (u - ${f(BOW0)}) / ${f(U_BOW - BOW0)};
    return ${f(-HULL_R * HULL_R * BOW_P / (U_BOW - BOW0))} * pow(e, ${f(BOW_P - 1)});
  }
  if (u < ${f(STERN0)}) {
    float c = ${f(Math.PI / 2 / (STERN0 - U_STERN))};
    float x = (u - ${f(U_STERN)}) * c;
    float r = HULL_R * (${f(STERN_K)} + ${f(1 - STERN_K)} * sin(x));
    return 2.0 * r * ${f(HULL_R * (1 - STERN_K))} * cos(x) * c;
  }
  return 0.0;
}
float hullHalf(float u) {
  if (u >= ${f(U_BOW)} || u <= ${f(U_STERN)}) return 0.0;
  return sqrt(hullR2(u));
}
float SA, SB;
void span(float a) {
  if (a >= HULL_R) {
    SA = 1.0;
    SB = 0.0;
    return;
  }
  float q = a / HULL_R;
  SB = ${f(BOW0)} + ${f(U_BOW - BOW0)} * pow(1.0 - q * q, ${f(1 / BOW_P)});
  SA = q <= ${f(STERN_K)} ? ${f(U_STERN)} : ${f(U_STERN)} + ${f((STERN0 - U_STERN) * (2 / Math.PI))} * asin((q - ${f(STERN_K)}) / ${f(1 - STERN_K)});
}

// 光線、最近的命中（sub.ts 的 RV、OU…、HZ、HP…）
float RV, OU, OW, DU, DW;
float HZ, HU, HW;
int HP;
vec3 HN;
float ZL;
int FACE;

const int P_HULL = 1;
const int P_DECK = 2;
const int P_HATCH = 3;
const int P_SAIL = 4;
const int P_FAIR = 5;
const int P_STERNP = 6;
const int P_RUD_U = 7;
const int P_RUD_L = 8;
const int P_STROBE = 9;
const int P_PERI = 10;
const int P_PHEAD = 11;
const int P_ANT = 12;
const int P_ANT_L = 13;
const int P_SNORK = 14;
const int P_SCAP = 15;
const int P_POD = 16;
const int P_HUB = 17;
const int P_BLADE = 18;

void at(float z, int part) {
  HZ = z;
  HP = part;
  HU = OU + z * DU;
  HW = OW + z * DW;
}
void boxNormal() {
  HN = FACE == 0 ? vec3(DU > 0.0 ? 1.0 : -1.0, 0.0, 0.0) : vec3(0.0, 0.0, DW > 0.0 ? 1.0 : -1.0);
}
float box(float u0, float u1, float w0, float w1) {
  float lo = NONE;
  float hi = -NONE;
  int face = 0;
  if (abs(DU) > 1e-9) {
    float a = (u0 - OU) / DU;
    float b = (u1 - OU) / DU;
    lo = min(a, b);
    hi = max(a, b);
  } else if (OU < u0 || OU > u1) return NONE;
  if (abs(DW) > 1e-9) {
    float a = (w0 - OW) / DW;
    float b = (w1 - OW) / DW;
    float l = min(a, b);
    float h = max(a, b);
    if (l > lo) lo = l;
    if (h < hi) {
      hi = h;
      face = 1;
    }
  } else if (OW < w0 || OW > w1) return NONE;
  if (lo > hi) return NONE;
  ZL = lo;
  FACE = face;
  return hi;
}
float circle(float cu, float cw, float r) {
  float ou = OU - cu;
  float ow = OW - cw;
  float b = ou * DU + ow * DW;
  float d = b * b - (ou * ou + ow * ow - r * r);
  return d < 0.0 ? NONE : -b + sqrt(d);
}
float ellipse(float cu, float a, float b) {
  float ou = (OU - cu) / a;
  float ow = OW / b;
  float du = DU / a;
  float dw = DW / b;
  float A = du * du + dw * dw;
  float B = ou * du + ow * dw;
  float d = B * B - A * (ou * ou + ow * ow - 1.0);
  return d < 0.0 ? NONE : (-B + sqrt(d)) / A;
}
float CL, CH;
vec2 CAB;
void half_(float a, float b, float c) {
  float f0 = a * OU + b * OW - c;
  float s = a * DU + b * DW;
  if (s > 1e-12) {
    float z = -f0 / s;
    if (z < CH) {
      CH = z;
      CAB = vec2(a, b);
    }
  } else if (s < -1e-12) {
    float z = -f0 / s;
    if (z > CL) CL = z;
  } else if (f0 > 0.0) CL = -NONE;
}
void wing(int part, float side, float le, float swl, float te, float swt, float S) {
  CL = NONE;
  CH = -NONE;
  half_(1.0, side * swl, le);
  half_(-1.0, -side * swt, -te);
  half_(0.0, side, S);
  half_(0.0, -side, 0.0);
  if (CL > CH || CH <= HZ) return;
  at(CH, part);
  HN = vec3(CAB.x, 0.0, CAB.y);
}

void hull() {
  float V = RV;
  if (V >= HULL_R || V <= -HULL_R) return;
  if (abs(DU) < 1e-9) {
    float u = OU;
    if (u <= ${f(U_STERN)} || u >= ${f(U_BOW)}) return;
    float q = hullR2(u) - V * V;
    if (q < 0.0) return;
    float w = DW > 0.0 ? sqrt(q) : -sqrt(q);
    float z = (w - OW) / DW;
    if (z <= HZ) return;
    at(z, P_HULL);
    HN = vec3(-0.5 * hullDR2(u), V, w);
    return;
  }
  span(abs(V));
  float hm = sqrt(HULL_R * HULL_R - V * V);
  float z = box(SA, SB, -hm, hm);
  if (z <= HZ) return;
  float zl = ZL;
  bool ok = false;
  for (int it = 0; it < 16; it++) {
    float u = OU + z * DU;
    float w = OW + z * DW;
    float q = hullR2(u) - V * V - w * w;
    if (q >= -1e-6) {
      ok = true;
      break;
    }
    float dq = hullDR2(u) * DU - 2.0 * w * DW;
    if (dq >= 0.0) return;
    float stp = q / dq;
    z -= stp;
    if (z < zl) return;
    if (stp < 1e-4) {
      ok = true;
      break;
    }
  }
  if (!ok || z <= HZ) return;
  at(z, P_HULL);
  HN = HU < ${f(U_STERN + 1e-6)} ? vec3(-1.0, 0.0, 0.0) : vec3(-0.5 * hullDR2(HU), V, HW);
}

void deck() {
  float V = RV;
  if (V > 2.4 && V < ${f(HULL_R + DECK_H)}) {
    span(V - ${f(DECK_H)});
    float u0 = max(SA, ${f(DECK_U0)});
    float u1 = min(SB, ${f(DECK_U1)});
    if (u0 < u1) {
      float z = box(u0, u1, ${f(-DECK_W)}, ${f(DECK_W)});
      if (z > HZ) {
        at(z, P_DECK);
        boxNormal();
      }
    }
  }
  if (V > ${f(HULL_R - 0.3)} && V < ${f(HULL_R + HATCH_H)}) {
    float z = circle(${f(HATCH_U)}, 0.0, ${f(HATCH_R)});
    if (z > HZ) {
      at(z, P_HATCH);
      HN = vec3(HU - ${f(HATCH_U)}, 0.0, HW);
    }
  }
}

float SAIL_BACK, SAIL_FRONT;
void sailSpan(float V) {
  float s = max(0.0, (V - HULL_R) / ${f(SAIL_TOP - HULL_R)});
  SAIL_BACK = ${f(SAIL_U0)} + ${f(SAIL_T0 - SAIL_U0)} * s;
  SAIL_FRONT = ${f(SAIL_U1)} + ${f(SAIL_T1 - SAIL_U1)} * s;
  float cv = ${f(SAIL_TOP - SAIL_ROUND)};
  if (V > cv) {
    float dv = V - cv;
    SAIL_FRONT = min(SAIL_FRONT, ${f(SAIL_T1 - SAIL_ROUND)} + sqrt(max(0.0, ${f(SAIL_ROUND * SAIL_ROUND)} - dv * dv)));
  }
}
void mast(int part, float cu, float r) {
  float z = circle(cu, 0.0, r);
  if (z > HZ) {
    at(z, part);
    HN = vec3(HU - cu, 0.0, HW);
  }
}
void sail() {
  float V = RV;
  if (V > ${f(HULL_R - 0.6)} && V < ${f(SAIL_TOP)}) {
    sailSpan(V);
    float a = (SAIL_FRONT - SAIL_BACK) * 0.5;
    float uc = (SAIL_FRONT + SAIL_BACK) * 0.5;
    float z = ellipse(uc, a, ${f(SAIL_B)});
    if (z > HZ) {
      at(z, P_SAIL);
      float du = HU - uc;
      HN = vec3(du / (a * a), (-du / (a * a)) * 0.136 + ((du * du) / (a * a * a)) * 0.318, HW / ${f(SAIL_B * SAIL_B)});
    }
  }
  float dp = V - ${f(PLANE_V)};
  if (dp > ${f(-PLANE_T)} && dp < ${f(PLANE_T)}) {
    float le = ${f(FAIR_LE)} - (${f(PLANE_T)} - sqrt(${f(PLANE_T * PLANE_T)} - dp * dp));
    wing(P_FAIR, 1.0, le, ${f(FAIR_SWL)}, ${f(FAIR_TE)}, ${f(FAIR_SWT)}, ${f(FAIR_S)});
    wing(P_FAIR, -1.0, le, ${f(FAIR_SWL)}, ${f(FAIR_TE)}, ${f(FAIR_SWT)}, ${f(FAIR_S)});
  }
  float h = V - ${f(SAIL_TOP)};
  if (h < -0.2 || h > 3.7) return;
  if (h < 2.5) mast(P_PERI, 2.46, 0.16);
  if (h > 2.15 && h < 2.7) {
    float z = box(2.3, 3.15, -0.2, 0.2);
    if (z > HZ) {
      at(z, P_PHEAD);
      boxNormal();
    }
  }
  if (h < 3.3) mast(P_ANT, 0.43, 0.1);
  float dl = h - 3.45;
  if (dl > -0.22 && dl < 0.22) {
    float z = circle(0.43, 0.0, sqrt(0.22 * 0.22 - dl * dl));
    if (z > HZ) {
      at(z, P_ANT_L);
      HN = vec3(HU - 0.43, dl, HW);
    }
  }
  if (h < 1.5) mast(P_SNORK, -0.725, 0.225);
  else if (h < 1.72) mast(P_SCAP, -0.725, 0.325);
}

void tail() {
  float V = RV;
  if (V > 0.0 && V < ${f(RUD_TOP)}) {
    float s = clamp((V - 2.0) / ${f(RUD_TOP - 2)}, 0.0, 1.0);
    float T = ${f(RUD_T)} - 0.07 * s;
    float z = box(${f(RUD_TE)}, -11.6 - 2.2 * s, -T, T);
    if (z > HZ) {
      at(z, P_RUD_U);
      boxNormal();
    }
  } else if (V < 0.0 && V > ${f(RUD_BOT)}) {
    float s = clamp((-V - 2.0) / ${f(-RUD_BOT - 2)}, 0.0, 1.0);
    float T = ${f(RUD_T)} - 0.07 * s;
    float z = box(${f(RUD_TE)}, -11.9 - 2.0 * s, -T, T);
    if (z > HZ) {
      at(z, P_RUD_L);
      boxNormal();
    }
  }
  float ds = V - ${f(STROBE_V)};
  if (ds > -0.24 && ds < 0.24) {
    float z = circle(${f(STROBE_U)}, 0.0, sqrt(0.24 * 0.24 - ds * ds));
    if (z > HZ) {
      at(z, P_STROBE);
      HN = vec3(HU - ${f(STROBE_U)}, ds, HW);
    }
  }
  if (V > ${f(-STERNP_T)} && V < ${f(STERNP_T)}) {
    float le = ${f(STERNP_LE)} - (${f(STERNP_T)} - sqrt(${f(STERNP_T * STERNP_T)} - V * V));
    wing(P_STERNP, 1.0, le, ${f(STERNP_SW)}, ${f(STERNP_TE)}, 0.0, ${f(STERNP_S)});
    wing(P_STERNP, -1.0, le, ${f(STERNP_SW)}, ${f(STERNP_TE)}, 0.0, ${f(STERNP_S)});
  }
}

void pod() {
  float dv = RV - ${f(LAMP_V)};
  if (dv >= ${f(POD_R)} || dv <= ${f(-POD_R)}) return;
  float h = sqrt(${f(POD_R * POD_R)} - dv * dv);
  float z = box(${f(POD_U0)}, ${f(POD_U1)}, -h, h);
  if (z > HZ) {
    at(z, P_POD);
    HN = FACE == 0 ? vec3(DU > 0.0 ? 1.0 : -1.0, 0.0, 0.0) : vec3(0.0, dv, HW);
  }
  z = ellipse(${f(POD_U0)}, ${f(POD_BACK / POD_R)} * h, h);
  if (z > HZ) {
    at(z, P_POD);
    HN = vec3((HU - ${f(POD_U0)}) / ${f(POD_BACK * POD_BACK)}, dv / ${f(POD_R * POD_R)}, HW / ${f(POD_R * POD_R)});
  }
}

void prop() {
  float V = RV;
  if (V <= ${f(-PROP_R)} || V >= ${f(PROP_R)}) return;
  if (V > ${f(-HUB_R0)} && V < ${f(HUB_R0)}) {
    float A = DW * DW - ${f(HUB_B * HUB_B)} * DU * DU;
    float a0 = ${f(HUB_A)} + ${f(HUB_B)} * OU;
    float B = OW * DW - ${f(HUB_B)} * DU * a0;
    float C = V * V + OW * OW - a0 * a0;
    float z = NONE;
    if (abs(A) > 1e-9) {
      float d = B * B - A * C;
      if (d >= 0.0) {
        float sq = sqrt(d);
        float z1 = (-B + sq) / A;
        float z2 = (-B - sq) / A;
        float hi = max(z1, z2);
        float lo = min(z1, z2);
        float uh = OU + hi * DU;
        if (uh >= ${f(HUB_U)} && uh <= ${f(U_STERN)}) z = hi;
        else {
          float ul = OU + lo * DU;
          if (ul >= ${f(HUB_U)} && ul <= ${f(U_STERN)}) z = lo;
        }
      }
    } else if (B != 0.0) {
      float z1 = -C / (2.0 * B);
      float u1 = OU + z1 * DU;
      if (u1 >= ${f(HUB_U)} && u1 <= ${f(U_STERN)}) z = z1;
    }
    if (z > HZ) {
      at(z, P_HUB);
      HN = vec3(${f(-HUB_B)} * (${f(HUB_A)} + ${f(HUB_B)} * HU), V, HW);
    }
    if (V > ${f(-HUB_R1)} && V < ${f(HUB_R1)}) {
      float zs = circle(${f(HUB_U)}, 0.0, sqrt(${f(HUB_R1 * HUB_R1)} - V * V));
      if (zs > HZ) {
        at(zs, P_HUB);
        HN = vec3(HU - ${f(HUB_U)}, V, HW);
      }
    }
  }
  for (int k = 0; k < ${BLADES}; k++) {
    float ph = u_prop + float(k) * ${f((Math.PI * 2) / BLADES)};
    float cr = cos(ph);
    float sr = sin(ph);
    float nu = ${f(BLADE_S)};
    float nv = sr * ${f(BLADE_C)};
    float nw = -cr * ${f(BLADE_C)};
    float den = nu * DU + nw * DW;
    if (abs(den) < 1e-6) continue;
    float z = -(nu * (OU - ${f(PROP_U)}) + nv * V + nw * OW) / den;
    if (z <= HZ) continue;
    float u = OU + z * DU;
    float w = OW + z * DW;
    float sp = (V * cr + w * sr) / ${f(PROP_R)};
    if (!(sp > 0.15 && sp < 1.0)) continue;
    float chord = (u - ${f(PROP_U)}) * ${f(BLADE_C)} + (w * cr - V * sr) * ${f(BLADE_S)};
    float hc = 0.36 * sin(PI * min(1.0, pow(sp, 0.8))) + 0.07;
    if (abs(chord - 0.08 * sp) > hc) continue;
    at(z, P_BLADE);
    float fl = nu * u_subK.y + nw * u_subK.x < 0.0 ? -1.0 : 1.0;
    HN = vec3(nu, nv, nw) * fl;
  }
}

float blurDisc() {
  float V = RV;
  if (V <= ${f(-PROP_R)} || V >= ${f(PROP_R)}) return NONE;
  float h = sqrt(${f(PROP_R * PROP_R)} - V * V);
  return box(${f(PROP_U - BLUR_D)}, ${f(PROP_U + BLUR_D)}, -h, h);
}

/** 命中點的亮度：法向量轉到畫面座標，照固定的光算（sub.ts 的 light） */
float light() {
  vec3 n = normalize(HN);
  float k = u_subK.x;
  float kz = u_subK.y;
  float sx = n.x * k - n.z * kz;
  float sy = n.y;
  float nx = sx * u_flipCS.x - sy * u_flipCS.y;
  float ny = sx * u_flipCS.y + sy * u_flipCS.x;
  float nz = clamp(n.x * kz + n.z * k, 0.0, 1.0);
  float diff = max(0.0, (nx * ${f(LX)} + ny * ${f(LY)} + nz * ${f(LZ)}) / ${f(LN)});
  float r1 = 1.0 - nz;
  float c = max(0.0, (nx * ${f(HX)} + ny * ${f(HY)} + nz * ${f(HZ0)}) / ${f(HN_)});
  c *= c;
  c *= c;
  c *= c;
  c *= c;
  c *= c;
  return 0.13 + 0.48 * diff + 0.3 * r1 * r1 + 0.42 * c;
}

void paintHull(float mps, float lineW, out float val, out int m) {
  float u = HU;
  float v = RV;
  val = light();
  m = M_HULL;
  float grime = 0.1 * clamp((0.2 - mps) / 0.1, 0.0, 1.0);
  if (grime > 0.0) val *= 1.0 - grime + 2.0 * grime * vnoise2(u * 1.4, v * 2.1, 7);
  if (u > ${f(DOME_U0)}) {
    m = M_DOME;
    if (u < ${f(DOME_U0)} + lineW) val *= 0.55;
    if (u_sonar < 1.0) val *= 0.06 + 0.3 * u_sonar;
    float fl = exp(-u_pingAge / 0.3);
    if (fl > 0.01) val += 1.1 * fl;
    return;
  }
  if (v < -1.7) {
    m = M_HULL_RUST;
    val *= 0.82;
    if (abs(v + 1.7) < lineW) val *= 0.6;
  }
  float fu = u - 0.4;
  float seam = fu - floor(fu / 2.6 + 0.5) * 2.6;
  float seamK = mps > 0.18 ? 0.84 : 0.7;
  if (abs(seam) < lineW * 0.5 && u > -14.5 && u < 12.8) val *= seamK;
  if (abs(v + 1.25) < lineW * 0.5 && u > -13.0 && u < 12.0) val *= seamK + 0.02;
  if (mps < 0.14 && abs(seam) < 0.5 && abs(seam) > 0.18) {
    float rv = v - floor(v / 0.55 + 0.5) * 0.55;
    float ru = abs(seam) - 0.32;
    if (ru * ru + rv * rv < 0.07 * 0.07) val += 0.25;
  }
  float dv = v - ${f(PORT_V)};
  if (dv > -2.95 && dv < ${f(RIM_R)}) {
    for (int k = 0; k < ${PORTS.length}; k++) {
      float du = u - PORTS[k];
      if (abs(du) < 0.22 && v < ${f(PORT_V - RIM_R)} && v > -2.4) val *= 0.78 + 0.1 * vnoise2(u * 6.0, v * 2.0, 3);
      float d2 = du * du + dv * dv;
      if (d2 < ${f(RIM_R * RIM_R)}) {
        if (d2 < ${f(PORT_R * PORT_R)}) {
          val = u_power ? portGlow(k, u_subT) * (1.02 + 0.14 * (1.0 - sqrt(d2) / ${f(PORT_R)})) + (dv > 0.15 && du * u_subK.x < 0.0 ? 0.1 : 0.0) : 0.12;
          m = M_PORT;
        } else {
          val = (0.3 + (dv > 0.0 ? 0.12 : 0.0)) * (0.6 + 0.4 * light() / ${f(FLAT)});
          m = M_PROP;
        }
        return;
      }
    }
  }
}

void paintSail(float mps, float lineW, out float val, out int m) {
  float u = HU;
  float v = RV;
  m = M_HULL;
  float nd = length(vec2(u - ${f(NAV_U)}, v - ${f(NAV_V)}));
  if (nd < 0.27) {
    val = u_power ? 1.1 : 0.2;
    m = HW >= 0.0 ? M_NAV_G : M_NAV_R;
    return;
  }
  float wv0 = ${f(SAIL_TOP - 1.5)};
  float wv1 = ${f(SAIL_TOP - 0.8)};
  float wu0 = ${f(SAIL_T0 + 1.1)};
  float wu1 = ${f(SAIL_T1 - 0.45)};
  if (v > wv0 && v < wv1 && u > wu0 && u < wu1) {
    float pw = (wu1 - wu0) / 3.0;
    float pane = (u - wu0) / pw;
    float mull = abs(pane - floor(pane + 0.5)) * pw;
    if (mull < max(0.09, 0.5 * mps) && pane > 0.5 && pane < 2.5) val = 0.22;
    else {
      val = u_power ? 0.82 + 0.12 * ((v - wv0) / (wv1 - wv0)) + 0.05 * sin(u_subT * 0.7 + pane) : 0.12;
      m = M_GLASS;
    }
    return;
  }
  float s = max(0.0, (v - HULL_R) / ${f(SAIL_TOP - HULL_R)});
  val = light() * (0.82 + 0.3 * s);
  float rimW = max(0.22, 1.2 * mps);
  if (${f(SAIL_TOP)} - v < rimW) val += 0.2 * (1.0 - (${f(SAIL_TOP)} - v) / rimW);
  if (v < ${f(HULL_R + 0.35)}) val *= 0.7;
  if (abs(v - ${f(SAIL_TOP - 2.2)}) < lineW * 0.5) val *= 0.72;
  val *= 0.92 + 0.16 * vnoise2(u * 1.2, v * 1.2, 11);
}

void paint(float mps, out float val, out int m) {
  float lineW = max(0.07, 0.55 * mps);
  float u = HU;
  float v = RV;
  float t = u_subT;
  m = M_HULL;
  val = 0.0;
  if (HP == P_HULL) paintHull(mps, lineW, val, m);
  else if (HP == P_DECK) val = light() * 0.92 + (v > hullHalf(u) + ${f(DECK_H)} - lineW ? 0.22 : 0.0);
  else if (HP == P_HATCH) val = light() * 0.8 + (v > ${f(HULL_R + HATCH_H)} - lineW ? 0.24 : 0.0);
  else if (HP == P_SAIL) paintSail(mps, lineW, val, m);
  else if (HP == P_FAIR || HP == P_STERNP) {
    float tt = HP == P_FAIR ? (v - ${f(PLANE_V)}) / ${f(PLANE_T)} : v / ${f(STERNP_T)};
    val = light() * (1.05 + 0.47 * tt);
  } else if (HP == P_RUD_U || HP == P_RUD_L) {
    bool up = HP == P_RUD_U;
    float s = up ? (v - 2.0) / ${f(RUD_TOP - 2)} : (-v - 2.0) / ${f(-RUD_BOT - 2)};
    float sc = clamp(s, 0.0, 1.0);
    float le = up ? -11.6 - 2.2 * sc : -11.9 - 2.0 * sc;
    float edge = min(min(le - u, u - ${f(RUD_TE)}), up ? ${f(RUD_TOP)} - v : v - ${f(RUD_BOT)});
    float rimW = max(0.22, 1.2 * mps);
    float base = 0.3 + 0.14 * (up ? sc : 0.2 - 0.6 * sc) + (edge < rimW ? 0.2 * (1.0 - edge / rimW) : 0.0);
    val = base * light() / ${f(FLAT)} * (up ? 1.0 : 0.85);
    m = up ? M_HULL : M_HULL_RUST;
  } else if (HP == P_STROBE) {
    float fl = u_power ? max(blink(t, 2.4, 0.07, 0.0), blink(t, 2.4, 0.07, -0.22)) : 0.0;
    val = 0.35 + fl;
    m = fl > 0.05 ? M_STROBE : M_HULL;
  } else if (HP == P_PERI) val = light() * 1.05;
  else if (HP == P_PHEAD) val = HN.x > 0.5 || u > 3.0 ? 0.15 : light() * 1.05 + (v > ${f(SAIL_TOP + 2.7)} - lineW ? 0.18 : 0.0);
  else if (HP == P_ANT || HP == P_SNORK) val = light() * 0.9;
  else if (HP == P_ANT_L) {
    val = 0.3 + 0.95 * (u_power ? blink(t, 1.6, 0.18, 0.0) : blink(t, 0.5, 0.12, 0.0));
    m = M_NAV_R;
  } else if (HP == P_SCAP) val = light() * 1.1 + 0.08;
  else if (HP == P_POD) {
    if (u > ${f(LAMP_U - 0.3)}) {
      val = u_lightOn ? 1.25 : 0.22;
      m = M_LAMP;
    } else val = light() * 0.85 + (u > ${f(LAMP_U - 0.3)} - lineW ? 0.15 : 0.0);
  } else if (HP == P_HUB) {
    val = light() * 1.05 + 0.05;
    m = M_PROP;
  } else if (HP == P_BLADE) {
    val = light() * 1.35;
    m = M_PROP;
  }
}

/** 畫面座標 (X, V) 是潛水艇的話回傳 true：每個取樣點現算（sub.ts 的 shadeSub） */
bool sub3(float X, float V, float mps, out float val, out int m) {
  val = 0.0;
  m = 0;
  if (V < ${f(BV0)} || V > ${f(BV1)}) return false;
  float k = u_subK.x;
  float kz = u_subK.y;
  RV = V;
  OU = X * k;
  OW = -X * kz;
  DU = kz;
  DW = k;
  // 整艘的範圍（u、w 的長方形）都沒碰到就不用一個一個零件看
  if (box(${f(BU0)}, ${f(BU1)}, ${f(-STERNP_S)}, ${f(STERNP_S)}) == NONE) return false;
  HZ = NONE;
  HP = 0;
  HU = OU;
  hull();
  deck();
  sail();
  tail();
  pod();
  prop();
  float blur = clamp((abs(u_propSpeed) - 5.0) / 10.0, 0.0, 1.0);
  float zb = blur > 0.05 ? blurDisc() : NONE;
  if (HP == 0) {
    if (zb == NONE) return false;
    val = 0.12 * blur;
    m = M_PROP;
    return true;
  }
  paint(mps, val, m);
  if (HP == P_BLADE) val = val * (1.0 - 0.55 * blur) + 0.08 * blur;
  else if (zb > HZ && HP != P_HUB) val = val * (1.0 - 0.3 * blur) + 0.12 * blur;
  return true;
}

/** 船身本身（SubSprite.shadeBody）：沒在轉身、翹起來的時候查表，會閃的、螺旋槳、轉身、翹起來的時候現算 */
bool subBody(float X, float V, float mps, out float val, out int m) {
  val = 0.0;
  m = 0;
  if (abs(u_subK.y) <= 1e-6 && !u_flipped) {
    bool left = u_subK.x < 0.0;
    float u = left ? -X : X;
    if (u >= ${f(TU0)}) {
      int a = int(floor((u - ${f(TU0)}) / u_tabRes));
      int b = int(floor((V - ${f(TV0)}) / u_tabRes));
      if (a < 0 || b < 0 || a >= u_tabN.x || b >= u_tabN.y) return false;
      vec2 e = texelFetch(u_tab, ivec2(a, b + (left ? u_tabN.y : 0)), 0).rg;
      m = int(e.y + 0.5);
      if (m == ${NOTHING}) return false;
      bool live = m == M_PORT || m == M_LAMP || m == M_NAV_R || m == M_NAV_G || m == M_STROBE || m == M_GLASS;
      if (!live && !(m == M_DOME && (u_pingAge < 1.6 || u_sonar < 1.0))) {
        val = e.x;
        return true;
      }
    }
  }
  return sub3(X, V, mps, val, m);
}

/** 破洞（sub.ts 的 hole）：洞裡黑的、外面一圈翻起來的亮鋼板、放射狀的裂縫 */
void subHole(float u, float v, float mps, inout float val, inout int m) {
  float R = u_subHole.x;
  float du = u - u_subHole.y;
  float dv = v - u_subHole.z;
  if (abs(du) > R * ${f(CRACK_R)} || abs(dv) > R * ${f(CRACK_R)}) return;
  if (u_subHole.w > 0.5) {
    // 補好了：一塊方的補丁，四邊一圈焊道
    float P = R * ${f(PATCH_K)};
    float mm = max(abs(du), abs(dv));
    if (mm > P) return;
    float lt = min(1.1, val);
    val = mm > P - 0.18 - 0.4 * mps ? 0.3 + 0.9 * lt : 0.06 + 0.8 * lt;
    m = M_HULL;
    return;
  }
  float d = sqrt(du * du + dv * dv);
  if (d > R * ${f(CRACK_R)}) return;
  float id = 1.0 / (d + 1e-6);
  float ex = du * id;
  float ey = dv * id;
  float rr = R * (0.7 + 0.6 * vnoise2(ex * 1.6 + 5.0, ey * 1.6, 47));
  if (d < rr) {
    val = 0.02;
    m = M_HULL;
    return;
  }
  float lit = min(1.1, val);
  if (d < rr + ${f(HOLE_EDGE)} + 0.5 * mps) {
    val = 0.15 + 1.1 * lit * (0.75 + 0.5 * vnoise2(ex * 4.3, ey * 4.3, 53));
    m = M_HULL;
    return;
  }
  float len = R * (1.2 + ${f(CRACK_R - 1.2)} * vnoise2(ex * 2.2 + 3.0, ey * 2.2, 51));
  if (d >= len) return;
  float c = vnoise2(ex * 3.1 + 11.0, ey * 3.1, 49);
  if (abs(c - 0.5) < (0.05 + 0.5 * mps) * id * (1.0 - d / len)) val = 0.25 * lit;
}

/** 越撞越破（sub.ts 的 wear）：刮痕、凹痕（上緣亮邊）、凹痕裡撕開的黑洞 */
void subWear(float u, float v, float w, float mps, inout float val, inout int m) {
  float lit = min(1.1, val);
  if (w > ${f(WEAR_DENT)}) {
    float thr = (w - ${f(WEAR_DENT)}) * 0.55;
    float n = vnoise2(u * 0.6, v * 1.1, 65);
    if (n < thr) {
      val = w > ${f(WEAR_TEAR)} && vnoise2(u * 1.3, v * 2.1, 67) < (w - ${f(WEAR_TEAR)}) * 0.6 ? 0.04 : 0.02 + 0.5 * lit;
      return;
    }
    if (n < thr + 0.035 + 0.12 * mps && vnoise2(u * 0.6, (v + 0.35) * 1.1, 65) >= thr) {
      val = 0.12 + 1.15 * lit;
      m = M_HULL;
      return;
    }
  }
  if (vnoise2(u * 0.22, v * 0.45, 63) >= (w - ${f(WEAR_SCR)}) * 1.4) return;
  float n2 = vnoise2(u * 0.45, v * 3.0, 61);
  if (abs(n2 - 0.5) < 0.02 + 0.25 * mps) {
    val = 0.15 + 1.15 * lit;
    m = M_HULL;
  }
}

/** 破洞的第 i 條裂縫（sub.ts 的 crack）：裂開的時候中間黑的、上緣亮的；焊好了一條焊道 */
void subCrack(int i, float u, float v, float mps, inout float val, inout int m) {
  vec4 c = u_subCrack[i];
  float hl = c.z;
  if (hl <= 0.0) return;
  float du = u - c.x;
  if (du >= hl || du <= -hl) return;
  float dv0 = v - c.y;
  if (dv0 > 1.0 || dv0 < -1.0) return;
  float e = du / hl;
  float taper = 1.0 - e * e;
  float fi = float(i) * 7.1;
  float dv = dv0 - 0.5 * (vnoise2(du * 1.4, fi, 57) - 0.5) - 0.14 * (vnoise2(du * 4.1, fi, 59) - 0.5);
  float a = abs(dv);
  float lit = min(1.1, val);
  if (c.w < 0.5) {
    float w = (0.05 + 0.12 * taper) + 0.4 * mps * taper;
    if (a < w) {
      val = 0.03;
      m = M_HULL;
    } else if (dv > 0.0 && a < w + 0.1 + 0.35 * mps) {
      val = 0.2 + 1.05 * lit;
      m = M_HULL;
    }
    return;
  }
  float w = (0.08 + 0.1 * taper) + 0.4 * mps * taper;
  if (a < w) {
    val = (0.35 + 0.6 * lit) * (0.85 + 0.15 * cos(du * 9.0));
    m = M_HULL;
  }
}

/** 冰殼、纏住的東西、破洞疊在船身上（sub.ts 的 overlay） */
bool subOverlay(bool hit, float u, float v, float mps, inout float val, inout int m) {
  if (u_subSnag > 0.0 && u > ${f(SNAG_U0)} && u < ${f(SNAG_U1)} && v > ${f(-SNAG_V)} && v < ${f(SNAG_V)}) {
    float fr = (${f(SNAG_U1)} - u) / ${f(SNAG_U1 - SNAG_U0)};
    float n1 = vnoise2(u * 1.1 + v * 0.4, v * 1.6, 41);
    float n2 = vnoise2(u * 2.3, v * 0.9 - u * 0.5, 43);
    float w = (0.035 + 0.05 * u_subSnag) * fr + 0.25 * mps * fr;
    float hv = min(1.0, abs(v) / (1.2 + 3.4 * fr));
    if (hv < 1.0 && (abs(n1 - 0.5) < w || abs(n2 - 0.5) < w * 0.7 * u_subSnag)) {
      val = 0.24 + 0.16 * n2;
      m = M_DEBRIS;
      return true;
    }
  }
  if (!hit) return false;
  if (u_subWear > ${f(WEAR_SCR)} && (m == M_HULL || m == M_HULL_RUST)) subWear(u, v, u_subWear, mps, val, m);
  if (u_subIce > 0.0) {
    float n = vnoise2(u * 0.45, v * 0.8, 31) * 0.75 + vnoise2(u * 1.7, v * 2.2, 33) * 0.25;
    if (n < u_subIce * 1.2 - 0.1) {
      float edge = u_subIce * 1.2 - 0.1 - n < 0.04 ? 0.18 : 0.0;
      val = 0.38 + 0.45 * min(1.2, val) + edge;
      m = M_ICE;
    }
  }
  subCrack(0, u, v, mps, val, m);
  subCrack(1, u, v, mps, val, m);
  if (u_subHole.x > 0.0) subHole(u, v, mps, val, m);
  if (u_subZap > 0.0) {
    // 電弧（sub.ts 的 zap）
    int sd = 601 + (u_zapK & 63);
    float n = vnoise2(u * 0.8, v * 1.9, sd);
    if (abs(n - 0.5) < 0.018 + 0.03 * u_subZap + 0.12 * mps && vnoise2(u * 0.3, v * 0.6, sd + 64) <= 0.25 + 0.75 * u_subZap) {
      val = 0.9 + 0.5 * u_subZap;
      m = M_ZAP;
    }
  }
  return true;
}

/** 畫面座標 (X, V) 是潛水艇的話回傳 true（SubSprite.shade）：船身 + 冰殼、纏住的東西 */
bool subShade(float X, float V, float mps, out float val, out int m) {
  bool hit = subBody(X, V, mps, val, m);
  if (u_subIce <= 0.0 && u_subSnag <= 0.0 && u_subHole.x <= 0.0 && u_subZap <= 0.0 && u_subCrack[0].z <= 0.0 && u_subCrack[1].z <= 0.0 && u_subWear <= ${f(WEAR_SCR)}) return hit;
  float u = hit && abs(u_subK.y) > 1e-6 ? HU : X * u_subK.x;
  return subOverlay(hit, u, V, mps, val, m);
}
`

/**
 * 海中斷崖的邊界被聲納掃到的回波（core/render.ts 的 cliffs、env.ts 的 cliffS）：邊界 bw 公尺以內，
 * 最近幾個 ping 掃過多久（blipDecay）、聲影裡的不算；一段一段的（cliffDash）
 */
const CLIFF = `
float cliffS(int c, float x, float y) {
  vec4 C = u_cliff[c];
  float ph = u_cliff2[c].x;
  float t = u_et;
  float v = y - C.z;
  float u = x - C.x;
  float xl = C.x + CLIFF_FRONT * sin(v * 0.19 + ph + 0.35 * t);
  float xr = C.y + CLIFF_FRONT * sin(v * 0.23 + 1.7 * ph - 0.3 * t);
  float b = C.z + CLIFF_WAVE * (0.65 * sin(u * 0.13 - 0.9 * t + ph) + 0.35 * sin(u * 0.31 + 1.4 * t + 2.3 * ph));
  float tp = C.w + CLIFF_WAVE * sin(u * 0.11 + 0.6 * t + 0.7 * ph);
  return min(min(x - xl, xr - x), min(y - b, tp - y));
}

float cliffEcho(float x, float y, float mps) {
  float bw = max(CLIFF_BAND, 0.7 * mps);
  float pad = CLIFF_FRONT + CLIFF_WAVE + bw;
  float cv = 0.0;
  for (int c = 0; c < NCLIFF; c++) {
    if (c >= u_nCliff) break;
    vec4 C = u_cliff[c];
    if (x < C.x - pad || x > C.y + pad || y < C.z - pad || y > C.w + pad) continue;
    float d = abs(cliffS(c, x, y));
    if (d >= bw) continue;
    float best = 0.0;
    for (int k = 0; k < NP; k++) {
      if (k >= u_np) break;
      vec4 P = u_ping[k];
      float dx = x - P.x;
      float dy = y - P.y;
      float r2 = dx * dx + dy * dy;
      if (r2 > RANGE * RANGE) continue;
      float r = sqrt(r2);
      float age = P.z - r / SPEED;
      if (age < 0.0 || age > CLIFF_KEEP) continue;
      float a = blipDecay(age) * exp(-r / ATTEN);
      if (a <= best || pshade(k, dx, dy, r) < 0.5) continue;
      best = a;
    }
    if (best <= 0.0) continue;
    float e = CLIFF_ECHO * (1.0 - d / bw) * (0.4 + 0.3 * (1.0 + sin((x - C.x + y) * 1.3 + u_cliff2[c].x))) * best;
    if (e >= 0.004) cv += e;
  }
  return cv;
}
`

export const FIELD_FRAG = HEAD + consts() + NOISE + PINGS + TERRAIN + SUB + ENV_U + ENV_FIELD + CLIFF + `
uniform float u_mps;
uniform float u_y0;
uniform sampler2D u_light; // 每一格的探照燈
uniform sampler2D u_echo;  // 每個地形格的回波：多強、打到以後幾秒
uniform ivec2 u_e0;
uniform ivec2 u_eN;
uniform int u_gBase;       // 第 kBase 塊第 0 欄是第幾個地形格（雜湊用）
uniform vec2 u_lampP;      // 燈頭（離畫面左邊幾公尺、y）
uniform vec2 u_nb11;       // 岩石紋理的雜訊座標（x × 1.1）：畫面左邊的整數、小數部分
uniform vec2 u_nb35;       // 岩層的雜訊座標（x × 0.035）
uniform vec2 u_nbChg;      // 帶電礦石的礦脈雜訊座標（x × CHG_VEIN）
uniform bool u_chg;        // 畫面附近有沒有帶電的礦石（沒有的話表面不用查是哪一種岩石）
uniform int u_chgK;        // 火花擲到第幾次（floor(t × CHG_HZ)，CPU 先算好）
uniform vec4 u_nbPl;       // 電漿的兩個雜訊的 x 座標（畫面左邊）：x × PL_K + t × PL_DRIFT、x × PL_K 的整數、小數部分（t 很大的時候 float 不夠準，CPU 先拆好）
uniform vec2 u_plY;        // 電漿第二個雜訊往上滑了多少（-t × PL_DRIFT）的整數、小數部分
uniform float u_wf;        // 波前多厚
uniform int u_nLume;
uniform vec4 u_lume[NLUME]; // 發光的路標：x（離畫面左邊幾公尺）、y、半徑
uniform float u_lumeK;      // 看得到幾成（render.ts 的 lumeK：眼睛適應黑暗了多少）
uniform vec2 u_nbLume;      // 路標雜訊的 x 座標（畫面左邊 × LUME_K）的整數、小數部分
out vec4 o; // 亮度、材質 + 32 × 是什麼東西

/** 岩石表面發光的路標（render.ts 的 lumeAt）：ca、cb 是地形格（雜湊用） */
float lumeAt(float x, float y, float ds, int ca, int cb) {
  float w = 0.0;
  for (int n = 0; n < NLUME; n++) {
    if (n >= u_nLume) break;
    vec4 L = u_lume[n];
    float dx = x - L.x;
    float dy = y - L.y;
    float q = dx * dx + dy * dy;
    if (q < L.z * L.z) w = max(w, sst(L.z, L.z * (1.0 - LUME_EDGE), sqrt(q)));
  }
  if (w <= 0.0) return 0.0;
  float a = u_nbLume.y + x * LUME_K;
  float af = floor(a);
  float yy = y * LUME_K;
  float yf = floor(yy);
  float pn = vnoiseI(int(u_nbLume.x) + int(af), a - af, int(yf), yy - yf, 93);
  float pt = sst(LUME_PATCH, LUME_PATCH + 0.15, pn);
  if (pt <= 0.0) return 0.0;
  uint h = hashU(ca, cb, 37) >> 22u;
  if (h >= LUME_DOT) return 0.0;
  float pulse = 0.7 + 0.3 * sin(u_subT * LUME_PULSE + pn * 13.0);
  return LUME_V * u_lumeK * w * pt * (1.0 + ds / LUME_SKIN) * (0.45 + 0.55 * float(h) / float(LUME_DOT)) * pulse;
}

/** 帶電的礦石離船身多近（render.ts 的 chgNear） */
float chgNear(float dx, float dy) {
  float u = dx * u_subCS.x + dy * u_subCS.y;
  float v = -dx * u_subCS.y + dy * u_subCS.x;
  float du = u - clamp(u, -CHG_HULL, CHG_HULL);
  float d = sqrt(du * du + v * v) - CHG_HULL_R;
  float n = 1.0 - max(0.0, d) / CHG_NEAR;
  return n > 0.0 ? n * n : 0.0;
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 c = ivec2(p.x / SX, p.y / SY);
  float mps = u_mps;
  float x = (float(p.x) + 0.5) * mps;
  float y = u_y0 - (float(p.y) + 0.5) * mps;
  vec4 L = texelFetch(u_light, c, 0);
  float wv = L.b * HAZE;
  float v;
  int m;
  int obj;
  float ds = sdfAt(x, y);
  if (ds >= 0.0) {
    v = wv;
    m = wv > 0.0 ? M_BEAM : M_WATER;
    obj = OBJ_WATER;
    // 電漿：帶電的礦石外面 PL_R 公尺以內的海水，這一格的岩石種類也是帶電的（render.ts 的 base）
    if (u_chg && ds < PL_R) {
      float xl = x + u_xoff;
      float kf = floor(xl / CHUNK_M);
      int kr = int(kf);
      if (slotOf(kr) >= 0) {
        int a = min(CHUNK - 1, int(floor((xl - kf * CHUNK_M) / TEX)));
        int b = clamp(int(floor((y - Y0) / TEX)), 0, ROWS - 1);
        float tm = terrAt(kr, a, b).a;
        if (tm > 2.5 && tm < 3.5) {
          float z = 1.0 - ds / PL_R;
          float yk = y * PL_K;
          float ykf = floor(yk);
          float t1 = u_nbPl.y + x * PL_K;
          float f1 = floor(t1);
          float n1 = vnoiseI(int(u_nbPl.x) + int(f1), t1 - f1, int(ykf), yk - ykf, 73);
          float t2 = u_nbPl.w + x * PL_K;
          float f2 = floor(t2);
          float y2 = u_plY.y + yk;
          float y2f = floor(y2);
          float n2 = vnoiseI(int(u_nbPl.z) + int(f2), t2 - f2, int(u_plY.x) + int(y2f), y2 - y2f, 79);
          float dv = abs(n1 + n2 - 1.0);
          float pw = PL_LINE + PL_FAT * mps;
          float fl = 0.6 + 0.4 * sin(u_subT * PL_FLICK + n1 * 11.0);
          float near = chgNear(x - u_sub.x, y - u_sub.y);
          float pv = ((dv < pw ? PL_V * (1.0 - dv / pw) : 0.0) * z + PL_BASE * z * z * z) * fl * (1.0 + CHG_NEAR_K * near);
          if (pv > 0.03) {
            v = wv + pv;
            if (pv > wv * 0.6) m = pv > PL_HOT ? M_ZAP : M_PLASMA;
          }
        }
      }
    }
  } else {
    // 岩石：回波記憶（最近的地形格）+ 探照燈照到的
    float rq = L.g;
    float xl = x + u_xoff;
    float kf = floor(xl / CHUNK_M);
    int kr = int(kf);
    int a = min(CHUNK - 1, int(floor((xl - kf * CHUNK_M) / TEX)));
    int b = clamp(int(floor((y - Y0) / TEX)), 0, ROWS - 1);
    int g = kr * CHUNK + a;
    float ev = 0.0;
    float age = 1e9;
    float face = 0.6;
    bool ice = false;
    bool ore = false;
    bool glint = false;
    bool chg = false;
    vec2 lav = vec2(0.0);
    if (slotOf(kr) >= 0) {
      ivec2 e = ivec2(g - u_e0.x, b - u_e0.y);
      if (e.x >= 0 && e.y >= 0 && e.x < u_eN.x && e.y < u_eN.y) {
        vec2 E = texelFetch(u_echo, e, 0).rg;
        if (E.x > 0.0) {
          age = E.y;
          if (age >= 0.0) {
            float z = 1.0 + ds / SKIN_FADE;
            if (z > 0.0) ev = ECHO_GAIN * E.x * echoDecay(age) * z * z * (0.4 + 0.9 * float(hashU(u_gBase + g, b, 29) >> 22u) / 1023.0);
          }
        }
      }
      bool hot = u_nVolc > 0 && ds > -SKIN_FADE;
      if (rq > 0.004 || hot || (u_chg && ds > -CHG_SKIN)) {
        vec4 T = terrAt(kr, a, b);
        ice = T.a > 0.5 && T.a < 1.5;
        ore = T.a > 1.5 && T.a < 2.5;
        chg = T.a > 2.5 && T.a < 3.5;
        if (ore) glint = (hashU(u_gBase + g, b, 31) >> 24u) < ORE_GLINT;
        if (hot) lav = lavaAt(x, y, ds, T.g, T.b);
        if (rq > 0.004) {
          float ex = x - u_lampP.x;
          float ey = y - u_lampP.y;
          float len = sqrt(ex * ex + ey * ey);
          face = max(0.0, -(T.g * ex + T.b * ey) / (len > 0.0 ? len : 1.0));
        }
      }
    }
    float lit = 0.0;
    bool layer = false;
    if (rq > 0.004) {
      float t35 = u_nb35.y + x * 0.035;
      float f35 = floor(t35);
      float yy = y * 0.03;
      float yf = floor(yy);
      float lv = y * 0.4 + 2.5 * vnoiseI(int(u_nb35.x) + int(f35), t35 - f35, int(yf), yy - yf, 57);
      layer = lv - floor(lv) < 0.3;
      float t11 = u_nb11.y + x * 1.1;
      float f11 = floor(t11);
      float y11 = y * 1.1;
      float y11f = floor(y11);
      float tex = vnoiseI(int(u_nb11.x) + int(f11), t11 - f11, int(y11f), y11 - y11f, 41);
      if (ice) {
        lit = rq * ROCK_LIT * (0.5 + 0.5 * face) * (0.75 + 0.3 * tex) * exp(ds / ICE_DEPTH);
        if (layer) lit *= 1.18;
      } else {
        lit = rq * ROCK_LIT * (0.4 + 0.6 * face) * (0.5 + 0.65 * tex) * exp(ds / BEAM_DEPTH);
        if (ore) {
          glint = glint && face > 0.4;
          lit *= glint ? 0.9 + 1.4 * face * face : 0.8;
        }
        else if (chg) {
          lit *= 0.75;
          layer = false;
        }
        else if (layer) lit *= 1.12;
      }
    }
    // 帶電的礦石自己發的光（render.ts 的 base）
    float cg = 0.0;
    bool spark = false;
    if (chg && ds > -CHG_SKIN) {
      float z = 1.0 + ds / CHG_SKIN;
      float tv = u_nbChg.y + x * CHG_VEIN;
      float fv = floor(tv);
      float yv = y * CHG_VEIN;
      float yvf = floor(yv);
      float vn = vnoiseI(int(u_nbChg.x) + int(fv), tv - fv, int(yvf), yv - yvf, 71);
      float dv = abs(vn - 0.5);
      float near = chgNear(x - u_sub.x, y - u_sub.y);
      float pulse = 0.65 + 0.35 * sin(u_subT * CHG_PULSE + vn * 12.0);
      float vw = CHG_LINE + 0.25 * mps;
      cg = ((dv < vw ? CHG_V * (1.0 - dv / vw) : 0.0) + CHG_BASE) * pulse * (1.0 + CHG_NEAR_K * near) * z * z;
      if (float(hashU(u_gBase + g, b, u_chgK + 7919) >> 22u) < CHG_SPARK * (1.0 + 4.0 * near)) {
        spark = true;
        cg = max(cg, 0.95 * z);
      }
    }
    // 發光的路標（render.ts 的 base）
    float lg = 0.0;
    if (u_nLume > 0 && ds > -LUME_SKIN && slotOf(kr) >= 0) lg = lumeAt(x, y, ds, u_gBase + g, b);
    v = ev + lit + lav.x + lav.y + cg + lg;
    if (lav.x > 0.05 && lav.x >= lav.y && lav.x > ev && lav.x > lit) m = M_LAVA;
    else if (lav.y > 0.04 && lav.y > ev && lav.y > lit) m = M_LAVA_LIT;
    else if (cg > 0.04 && (spark || (cg > ev && cg > lit * 0.6))) m = spark ? M_ZAP : M_CHARGE;
    else if (lg > 0.03 && lg > ev && lg > lit * 0.6) m = M_LUME;
    else m = lit * 2.0 >= ev ? (ice ? M_ICE : ore ? (glint ? M_ORE_GLINT : M_ORE) : layer ? M_ROCK_LAYER : M_ROCK) : age < 0.35 ? M_ECHO_HOT : M_ECHO;
    obj = OBJ_ROCK;
  }
  // 聲納的波前（只在海水裡）
  if (obj == OBJ_WATER) {
    for (int k = 0; k < NP; k++) {
      if (k >= u_np) break;
      vec4 P = u_ping[k];
      if (P.w < 0.5) continue;
      float R = max(0.0, P.z * SPEED);
      float A = ringAmp(R);
      if (A < 0.005 || R <= 0.0) continue;
      float dx = x - P.x;
      float dy = y - P.y;
      float r = sqrt(dx * dx + dy * dy);
      float u = r - R;
      if (u < -RING_TAIL || u > 3.0 * u_wf) continue;
      float fv = A * ringProfile(u, u_wf);
      if (fv < 0.004) continue;
      fv *= pshade(k, dx, dy, r);
      float before = v;
      v = before + fv;
      if (fv > 0.05 && fv > before * 0.6) m = u > -0.8 - u_wf ? M_RING : M_WAKE;
    }
    // 關卡：熱水柱、噴發柱（加上去）、信標（比較亮才蓋過去）
    if (u_envOn) {
      int jm;
      float jv = jetAt(x, y, jm);
      if (jv > 0.0) {
        float before = v;
        v = before + jv;
        if (jv > 0.05 && jv > before * 0.6) m = jm;
      }
      int bm;
      float bv = beaconAt(x, y, bm);
      if (bv > v) {
        v = bv;
        m = bm;
      }
      if (u_nSnag > 0) {
        int sm;
        float sv = snagAt(x, y, sm);
        if (sv > v) {
          v = sv;
          m = sm;
        }
      }
      // 海中斷崖的邊界（聲納掃到才亮）
      if (u_nCliff > 0) {
        float cv = cliffEcho(x, y, mps);
        if (cv > 0.0) {
          float before = v;
          v = before + cv;
          if (cv > 0.05 && cv > before * 0.6) m = M_CLIFF;
        }
      }
    }
  }
  // 潛水艇（蓋過前面的）；剛發出去的波前掃過船身亮一圈
  float dxs = x - u_sub.x;
  float dys = y - u_sub.y;
  float sX = dxs * u_subCS.x + dys * u_subCS.y;
  float sV = -dxs * u_subCS.y + dys * u_subCS.x;
  if (abs(sX) < 22.0 && sV > -6.0 && sV < 14.0) {
    float val;
    int mm;
    if (subShade(sX, sV, mps, val, mm)) {
      for (int k = 0; k < NP; k++) {
        if (k >= u_np) break;
        vec4 P = u_ping[k];
        if (P.w < 0.5) continue;
        float R = max(0.0, P.z * SPEED);
        if (R >= 45.0) continue;
        float dx = x - P.x;
        float dy = y - P.y;
        float z = (sqrt(dx * dx + dy * dy) - R) / 1.3;
        float gl = 0.55 * ringAmp(R) * exp(-z * z);
        if (gl > 0.01) {
          val += gl;
          if (gl > 0.18) mm = M_RING;
        }
      }
      v = val;
      m = mm;
      obj = OBJ_SUB;
    }
  }
  o = vec4(v, float(m + 64 * obj), 0.0, 0.0);
}`

// ── sprite / codes：疊上去的小東西 ───────────────────────────────────
/**
 * 一個 shader 畫四種東西（u_kind）：0 海雪（一個點）、1 魚的回波（一個圓）、2 魚（一個點）、3 氣泡（小的一個點、大的一圈）。
 * 位置、亮度在這裡（頂點）算；每個取樣點要看的條件（是不是海水、在不在圓裡）在 SPRITE_FRAG
 */
const SPRITE_COMMON = HEAD + consts() + NOISE + PINGS + ENV_U + `
uniform int u_kind;
uniform float u_mps;
uniform float u_y0;
uniform ivec2 u_sN;        // 取樣點那張圖多大
uniform sampler2D u_field; // 底下的取樣點（是不是海水）
uniform sampler2D u_light;
uniform sampler2D u_data;  // 魚的回波、魚、氣泡：每個一個像素
uniform int u_dataAt;      // 這一種從第幾個開始
// 海雪
uniform ivec2 u_tile0;     // 第一塊的編號
uniform int u_ntx;
uniform int u_maxPer;      // 一塊最多幾顆
uniform float u_per;       // 一塊平均幾顆
uniform int u_seed;
uniform vec2 u_snowOff;    // 第一塊的左下角 + 這一層的視差位移（x 離畫面左邊幾公尺）
uniform float u_bright;
uniform bool u_front;
uniform float u_t;

flat out float v_v;
flat out int v_m;
flat out vec4 v_s;  // 魚的回波、大氣泡：中心（離畫面左邊幾公尺、y）、半徑、種類
flat out int v_code;

int objAt(ivec2 k) { return int(texelFetch(u_field, k, 0).g + 0.5) >> 6; }
vec4 dataAt(int n) { int i = u_dataAt + n; return texelFetch(u_data, ivec2(i & 1023, i >> 10), 0); }
/** 世界座標（x 離畫面左邊幾公尺）→ 第幾個取樣點（超出畫面 = -1） */
ivec2 sampleOf(float x, float y) {
  int i = int(floor(x / u_mps));
  int j = int(floor((u_y0 - y) / u_mps));
  if (i < 0 || j < 0 || i >= u_sN.x || j >= u_sN.y) return ivec2(-1);
  return ivec2(i, j);
}
float beamAt(ivec2 k) { return texelFetch(u_light, ivec2(k.x / SX, k.y / SY), 0).r; }
bool solidAt(ivec2 c) {
  for (int s = 0; s < SX * SY; s++) if (objAt(ivec2(c.x * SX + (s & 1), c.y * SY + (s >> 1))) == OBJ_SUB) return true;
  return false;
}

/**
 * 第 id 個東西：中心在哪個取樣點、要畫幾個取樣點寬（半徑 n，0 = 一個點）、亮度、材質、指定的字。
 * 不畫的話回傳 false
 */
bool sprite(int id, out ivec2 k, out int n) {
  k = ivec2(-1);
  n = 0;
  v_v = 0.0;
  v_m = 0;
  v_s = vec4(0.0);
  v_code = 0;
  if (u_kind == 0) {
    // 海雪（ocean.ts 的 eachSnow）
    int kk = id % u_maxPer;
    int tile = id / u_maxPer;
    int dtx = tile % u_ntx;
    int dty = tile / u_ntx;
    int tx = u_tile0.x + dtx;
    int ty = u_tile0.y + dty;
    int sd = u_seed;
    int cnt = int(floor(u_per + hash2(tx, ty, sd)));
    if (kk >= cnt) return false;
    int a = tx * 64 + kk;
    int b = ty * 64;
    float t = u_t;
    float drift = -0.12 * t + 0.5 * sin(t * (0.2 + 0.2 * hash2(a, b + 3, sd)) + hash2(a, b + 4, sd) * 6.28);
    float sink = (0.05 + 0.12 * hash2(a, b + 5, sd)) * t;
    float x = float(dtx) * TILE + u_snowOff.x + mod(hash2(a, b + 1, sd) * TILE + drift, TILE);
    float y = float(dty) * TILE + u_snowOff.y + mod(hash2(a, b + 2, sd) * TILE - sink, TILE);
    float x1 = float(u_sN.x) * u_mps;
    float yb = u_y0 - float(u_sN.y) * u_mps;
    if (x < 0.0 || x > x1 || y < yb || y > u_y0) return false;
    k = sampleOf(x, y);
    if (k.x < 0) return false;
    if (!u_front && objAt(k) != OBJ_WATER) return false;
    float bio = hash2(a, b + 6, sd) < 0.045 ? pow(max(0.0, sin(t * (0.5 + hash2(a, b + 7, sd)) + hash2(a, b + 8, sd) * 6.28)), 10.0) : 0.0;
    float br = u_bright * (0.55 + 0.45 * hash2(a, b + 9, sd));
    float lit = beamAt(k) * 2.6;
    float flash = 0.0;
    for (int p = 0; p < NP; p++) {
      if (p >= u_np) break;
      vec4 P = u_ping[p];
      if (P.w < 0.5) continue;
      float dx = x - P.x;
      float dy = y - P.y;
      float r = sqrt(dx * dx + dy * dy);
      float age = P.z - r / SPEED;
      if (age < 0.0 || age > 1.4 || r > RANGE) continue;
      float fl = ringAmp(r) * 0.95 * exp(-age / 0.28) * (pshade(p, dx, dy, r) > 0.5 ? 1.0 : 0.15);
      if (fl > flash) flash = fl;
    }
    v_v = br + lit + flash + bio * 0.9;
    v_m = flash > lit && flash > br ? M_RING : lit > br ? M_SNOW_LIT : bio > 0.2 ? M_BIO : M_SNOW;
    return true;
  }
  if (u_kind == 4) {
    // 火山噴出來的熔岩碎塊（env.ts 的 eachEmber）：第 n 座火山的第 kk 顆
    int n = id / EMBERS;
    int kk = id - n * EMBERS;
    if (n >= u_nVolc) return false;
    vec4 C = u_volc[n];
    vec4 C2 = u_volc2[n];
    vec4 C4 = u_volc4[n];
    float sc = C4.x;
    float tau = C2.y - float(kk) / float(EMBERS) * C4.z * 0.85;
    if (tau < 0.0 || tau > 3.4 * sqrt(sc) || C4.z <= 0.0) return false;
    int cyc = int(C2.z);
    int sd = int(C2.w);
    float hx = hash2(kk, cyc, sd);
    float hy = hash2(kk, cyc, sd + 1);
    float x = C.x + (hx - 0.5) * 10.0 * pow(sc, 0.6) * (0.6 + 0.4 * C4.y) * tau;
    float y = C.y + 0.5 + (8.0 + 10.0 * hy) * sqrt(pow(sc, 0.6)) * (0.8 + 0.2 * C4.y) * tau - 3.4 * tau * tau;
    k = sampleOf(x, y);
    if (k.x < 0 || objAt(k) != OBJ_WATER) return false;
    v_v = 1.25 - 0.3 * tau / sqrt(sc);
    v_m = M_EMBER;
    return true;
  }
  if (u_kind == 5) {
    // 火山彈（env.ts 的 bombAt）：第 nv 座火山的第 kk 顆，一個圓
    int nv = id / ${BOMBS};
    int kk = id - nv * ${BOMBS};
    if (nv >= u_nVolc) return false;
    vec4 C = u_volc[nv];
    vec4 C2 = u_volc2[nv];
    vec4 C4 = u_volc4[nv];
    vec4 C5 = u_volc5[nv];
    int type = int(C4.w + 0.5);
    if (type != ${BURST} && type != ${DOUBLE}) return false;
    float sc = C4.x;
    bool second = C5.z > 0.0 && (kk & 1) == 1;
    float tau = C2.y - (second ? C5.z : 0.0) - float(kk) / ${f(BOMBS)} * 0.5;
    float sq = sqrt(pow(sc, 0.6));
    if (tau < 0.0 || tau > 5.0 * sq) return false;
    int cyc = int(C2.z);
    int sd = int(C2.w);
    float hx = hash2(kk + 100, cyc, sd);
    float hy = hash2(kk + 100, cyc, sd + 1);
    float hr = hash2(kk + 100, cyc, sd + 2);
    float vx0 = (hx - 0.5) * 12.0 * sq * (0.6 + 0.4 * C4.y);
    float vy0 = (9.0 + 8.0 * hy) * sq * (0.8 + 0.2 * C4.y);
    float x = C.x + vx0 * tau;
    float y = C.y + 0.5 + vy0 * tau - ${f(0.5 * BOMB_G)} * tau * tau;
    float r = (0.35 + 0.45 * hr) * sq;
    n = int(ceil(r / u_mps));
    k = ivec2(int(floor(x / u_mps)), int(floor((u_y0 - y) / u_mps)));
    v_v = 1.3 - 0.25 * tau / sq;
    v_m = M_EMBER;
    v_s = vec4(x, y, r, 3.0);
    return true;
  }
  vec4 d = dataAt(id);
  if (u_kind == 1) {
    // 魚的回波：一個小圓（亮度 CPU 算好，太暗的是 0）
    if (d.z < 0.02) return false;
    float rad = max(0.6, 1.2 * u_mps);
    n = int(ceil(rad / u_mps));
    k = ivec2(int(floor(d.x / u_mps)), int(floor((u_y0 - d.y) / u_mps)));
    v_v = d.z;
    v_m = M_BLIP;
    v_s = vec4(d.x, d.y, rad, 1.0);
    return true;
  }
  if (u_kind == 2) {
    // 魚：探照燈照到才看得見
    k = sampleOf(d.x, d.y);
    if (k.x < 0 || objAt(k) != OBJ_WATER) return false;
    float lit = beamAt(k);
    if (lit < 0.03) return false;
    v_v = min(1.1, 0.2 + lit * 3.2);
    v_m = M_FISH;
    v_code = d.z > 0.0 ? 4 : 3;
    return true;
  }
  // 氣泡：剛冒出來、還在螺旋槳後面的不畫
  k = sampleOf(d.x, d.y);
  if (k.x < 0 || objAt(k) != OBJ_WATER) return false;
  if (solidAt(ivec2(k.x / SX, k.y / SY))) return false;
  float flash = 0.0;
  for (int p = 0; p < NP; p++) {
    if (p >= u_np) break;
    vec4 P = u_ping[p];
    if (P.w < 0.5) continue;
    float dx = d.x - P.x;
    float dy = d.y - P.y;
    float r = sqrt(dx * dx + dy * dy);
    float age = P.z - r / SPEED;
    if (age >= 0.0 && age < 1.0) flash = max(flash, ringAmp(r) * 0.8 * exp(-age / 0.3));
  }
  v_v = (0.42 + beamAt(k) * 2.2 + flash) * d.w;
  v_m = M_BUBBLE;
  float rs = d.z / u_mps;
  if (rs < 1.1) {
    v_code = d.z > 0.13 ? 2 : 1;
  } else {
    n = int(ceil(rs + 1.0));
    v_s = vec4(d.x, d.y, rs, 2.0);
  }
  return true;
}
`

/** 疊到取樣點上：點（海雪、魚）、方塊（魚的回波、氣泡；6 個頂點一個方塊） */
export const SPRITE_VERT = SPRITE_COMMON + `
uniform bool u_quads;
void main() {
  gl_PointSize = 1.0;
  int id = u_quads ? gl_VertexID / 6 : gl_VertexID;
  ivec2 k;
  int n;
  if (!sprite(id, k, n)) {
    gl_Position = vec4(-2.0, -2.0, 0.0, 1.0);
    return;
  }
  vec2 sz = vec2(u_sN);
  if (!u_quads) {
    gl_Position = vec4((vec2(k) + 0.5) / sz * 2.0 - 1.0, 0.0, 1.0);
    return;
  }
  int corner = gl_VertexID % 6;
  vec2 q = vec2(corner == 1 || corner == 2 || corner == 4 ? 1.0 : 0.0, corner == 2 || corner == 4 || corner == 5 ? 1.0 : 0.0);
  vec2 lo = vec2(k - n);
  vec2 hi = vec2(k + n + 1);
  gl_Position = vec4(mix(lo, hi, q) / sz * 2.0 - 1.0, 0.0, 1.0);
}`

export const SPRITE_FRAG = HEAD + consts() + `
uniform float u_mps;
uniform float u_y0;
uniform sampler2D u_field;
flat in float v_v;
flat in int v_m;
flat in vec4 v_s;
flat in int v_code;
out vec4 o;

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float v = v_v;
  if (v_s.w > 0.0) {
    float x = (float(p.x) + 0.5) * u_mps;
    float y = u_y0 - (float(p.y) + 0.5) * u_mps;
    float d = length(vec2(x - v_s.x, y - v_s.y));
    if (v_s.w < 1.5 || v_s.w > 2.5) {
      // 魚的回波、火山彈：圓裡面、而且是海水（火山彈中間亮、邊上暗一點）
      if (d > v_s.z + 0.5 * u_mps) discard;
      if ((int(texelFetch(u_field, p, 0).g + 0.5) >> 6) != OBJ_WATER) discard;
      v = v_v * (d < v_s.z ? (v_s.w > 2.5 ? 1.0 - 0.35 * d / v_s.z : 1.0) : 0.5);
    } else {
      // 大氣泡：一圈亮邊
      float dd = d / u_mps - v_s.z;
      v = v_v * (exp(-dd * dd / 0.5) + (dd < 0.0 ? 0.15 : 0.0));
      if (v <= 0.05) discard;
    }
  }
  // 越亮的越近：深度測試留下最亮的（一樣亮的話先畫的留著，跟 CPU 版「比較亮才蓋過去」一樣）
  gl_FragDepth = 1.0 - clamp(v, 0.0, 15.99) / 16.0;
  o = vec4(v, float(v_m), 0.0, 0.0);
}`

/** 指定的字：每格一個點（1 = '.'、2 = 'o'、3 = '<'、4 = '>'，越大越優先） */
export const CODES_VERT = SPRITE_COMMON + `
uniform ivec2 u_cN;
void main() {
  gl_PointSize = 1.0;
  ivec2 k;
  int n;
  if (!sprite(gl_VertexID, k, n) || v_code == 0) {
    gl_Position = vec4(-2.0, -2.0, 0.0, 1.0);
    return;
  }
  vec2 c = vec2(k / ivec2(SX, SY)) + 0.5;
  gl_Position = vec4(c / vec2(u_cN) * 2.0 - 1.0, 0.0, 1.0);
}`

export const CODES_FRAG = HEAD + `
flat in float v_v;
flat in int v_m;
flat in vec4 v_s;
flat in int v_code;
out vec4 o;
void main() { o = vec4(float(v_code) / 255.0, 0.0, 0.0, 1.0); }`

// ── cell：每一格挑字、上色 ─────────────────────────────────────────
export const CELL_FRAG = HEAD + consts() + NOISE + ENV_U + ENV_CELL + `
uniform sampler2D u_field;
uniform sampler2D u_over;
uniform sampler2D u_codes;
uniform sampler2D u_ramp;  // RES + 1：亮度字、亮度、墨水量曲線
uniform sampler2D u_shape; // 形狀比對的字：第 0、1 列是 8 個區域的墨水，第 2 列是字的編號
uniform sampler2D u_ink;   // 每個字的墨水量
uniform sampler2D u_pat;   // 點字、方塊：圖樣 → 字；雙色字：哪幾個取樣點亮 → 字
uniform int u_nShape;
uniform bool u_pattern;
uniform bool u_duo;        // 雙色字：每格多一個背景色（oBg）
uniform int u_firstInk;
uniform int u_fixG[5];     // 指定的字（codes）→ 第幾個字
uniform int u_look;        // 0 彩色、1 灰階、2 單色
uniform vec3 u_pal[${MAT_COUNT}];
uniform sampler2D u_env;   // 關卡：每一格的霧（light 算的）
uniform float u_mps;
uniform float u_y0;
uniform float u_emi;       // 過載斷電的電波紋（World.emi；0 = 沒有）
uniform float u_emiT;      // 世界的時間（電波紋捲動）
uniform ivec2 u_emiN;      // 取樣點有幾欄、幾列（電波紋照畫面的比例畫）
uniform int u_emiK;        // 雪花擲到第幾次（floor(t × EMI_HZ)，CPU 先算好：float 的 t 剛好在整數邊上的時候兩邊才會一樣）
layout(location = 0) out vec4 oCell; // 字的編號（低、高 8 位元）、材質
layout(location = 1) out vec4 oRgb;
layout(location = 2) out vec4 oGlow; // 這一格發的光（還沒模糊）
layout(location = 3) out vec4 oBg;   // 雙色字的背景色（其他畫質不用）

const int BAYER[16] = int[16](${BAYER.join(', ')});
const float RES = ${f(RES)};
const float VMAX = ${f(VMAX)};

float edgeTone(float v) {
  float e = 0.35 + 0.65 * pow(clamp(v, 0.0, 1.0), 0.55);
  return v < 0.2 ? e * max(0.0, v) / 0.2 : e;
}
int rampIdx(float v) { return min(int(RES), max(0, int(v * (RES / VMAX)))); }

/** 過載斷電的電波紋（render.ts 的 emiLineY、Renderer.emi）：回傳加多少亮度，hit = 線、雪花（換成 M_ZAP） */
float emiAt(float X, float Y, int i, int jj, float t, int K, float e, float SH, out bool hit) {
  float h = max(0.006, 0.8 / SH);
  float a = 0.0;
  for (int k = 0; k < ${EMI_LINES}; k++) {
    float fk = float(k);
    if (k > 0 && e < 0.3 * fk) break;
    float yk = 0.17 + 0.37 * fk + t * (0.09 + 0.04 * fk);
    float yl = yk - floor(yk) + (0.012 + 0.025 * fk) * (0.5 + e) * sin(X * (14.0 + 9.0 * fk) + t * (6.0 + 3.0 * fk));
    float d = abs(Y - yl);
    if (d < h) a = max(a, (1.0 - d / h) * (0.4 + 0.7 * e));
  }
  if (float(hashU(i, jj, K) >> 22u) < 1024.0 * 0.012 * e) a = max(a, 0.35 + 0.4 * e);
  hit = a > 0.05;
  float yb = t * 0.23 - floor(t * 0.23);
  float db = min(abs(Y - yb), 1.0 - abs(Y - yb));
  return a + (db < 0.06 ? 0.12 * e * (1.0 - db / 0.06) : 0.0);
}

bool acoustic(int m) { return m == M_RING || m == M_WAKE || m == M_ECHO || m == M_ECHO_HOT || m == M_BLIP || m == M_BEACON || m == M_CLIFF; }

/** 畫面四周暗多少（render.ts 的 vignette） */
float vignette(ivec2 c, ivec2 N) {
  float nx = (float(c.x) + 0.5) / float(N.x) * 2.0 - 1.0;
  float ny = (float(c.y) + 0.5) / float(N.y) * 2.0 - 1.0;
  float r2 = (nx * nx + ny * ny) * 0.5;
  float t = clamp((r2 - 0.35) / 0.65, 0.0, 1.0);
  return 1.0 - VIGNETTE * t * t * (3.0 - 2.0 * t);
}

void put(int g, int mt, vec3 col, float k) {
  vec3 rgb;
  if (u_look == 2) {
    rgb = vec3(229.0);
    k = 0.9;
  } else if (u_look == 1) {
    rgb = vec3(min(255.0, 255.0 * k));
  } else {
    rgb = min(vec3(255.0), col * k);
  }
  float light = min(1.5, texelFetch(u_ink, ivec2(g, 0), 0).r * k);
  oCell = vec4(float(g & 255), float(g >> 8), float(mt), 0.0) / 255.0;
  oRgb = vec4(floor(rgb) / 255.0, 1.0);
  float L = (light - ${f(GLOW.threshold)}) / ${f(1 - GLOW.threshold)};
  oGlow = L <= 0.0 ? vec4(0.0) : vec4(u_look == 0 ? L * u_pal[mt] / 255.0 : vec3(L), 1.0);
}

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  oBg = vec4(0.0, 0.0, 0.0, 1.0);
  float sv[8];
  int sm[8];
  float sum = 0.0;
  float lo = 1e30;
  float hi = -1e30;
  int best = 0;
  bool mixed = false;
  bool solid = false;
  int o0 = 0;
  vec4 EV = vec4(0.0);
  float vig = 1.0;
  if (u_envOn) {
    EV = texelFetch(u_env, c, 0);
    vig = vignette(c, textureSize(u_env, 0));
  }
  for (int s = 0; s < 8; s++) {
    ivec2 p = ivec2(c.x * SX + (s & 1), c.y * SY + (s >> 1));
    vec2 F = texelFetch(u_field, p, 0).rg;
    vec2 O = texelFetch(u_over, p, 0).rg;
    int fm = int(F.y + 0.5);
    int ob = fm >> 6;
    float v = F.x;
    int m = fm & 63;
    if (O.x > v) {
      v = O.x;
      m = int(O.y + 0.5);
    }
    if (u_envOn) {
      // 關卡：冰縫的光（只加在海水上）、霧（聲納看到的東西擋得比較少）、前面的浮冰、四周暗一點（render.ts 的 overlay）
      bool ac = acoustic(m);
      if (EV.w > 0.0 && ob == OBJ_WATER) {
        float sh = EV.w * (1.0 - EV.x);
        if (sh > 0.04 && sh > v * 0.7) m = M_SHAFT;
        v += sh;
      }
      // 聲納看到的東西霧擋得比較少（envCell 的 a：平常 35%，濁水開燈的時候被反光蓋掉更多）
      int em = int(EV.z);
      float keep = 1.0 - (ac ? EV.z - float(em) : EV.x);
      if (EV.y > v * keep) m = em;
      v = v * keep + EV.y;
      if (u_nFloe > 0) {
        vec3 fh = floeAt((float(p.x) + 0.5) * u_mps, u_y0 - (float(p.y) + 0.5) * u_mps,
          (float(c.x * SX) + float(SX) * 0.5) * u_mps, u_y0 - (float(c.y * SY) + float(SY) * 0.5) * u_mps);
        if (fh.x > 0.0) {
          float kf = 1.0 - fh.x * (ac ? 0.55 : 1.0);
          if (fh.y > v * kf) m = int(fh.z + 0.5);
          v = v * kf + fh.y;
        }
      }
      v *= vig;
    }
    if (u_emi > 0.0) {
      vec2 SN = vec2(u_emiN);
      bool zh;
      float add = emiAt((float(p.x) + 0.5) / SN.x, (float(p.y) + 0.5) / SN.y, p.x, p.y, u_emiT, u_emiK, u_emi, SN.y, zh);
      if (zh && add > v * 0.8) m = M_ZAP;
      v += add;
    }
    sv[s] = v;
    sm[s] = m;
    sum += v;
    if (v < lo) lo = v;
    if (v > hi) {
      hi = v;
      best = s;
    }
    if (s == 0) o0 = ob;
    else if (ob != o0) mixed = true;
    if (ob == OBJ_SUB) solid = true;
  }
  float vq = sum / 8.0;
  int mt = sm[best];
  vec3 pc = u_pal[mt];
  bool edge = hi > 0.05 && (mixed || hi - lo > max(${f(EDGE_T)}, ${f(EDGE_REL)} * hi));
  int code = int(texelFetch(u_codes, c, 0).r * 255.0 + 0.5);
  if (u_duo) {
    // 雙色字（hifi.ts 的 paint，公式要一樣）：背景是暗的那群取樣點，字是亮的那群
    int bits = 0;
    float n = 0.0;
    float vs = 0.0;
    vec3 col = vec3(0.0);
    float bk;
    vec3 bc = pc;
    if (!edge) {
      // 整格差不多一樣：整格都是背景，顏色跟字一樣（最亮的取樣點的），亮度照平均
      bk = min(${f(DUO_BG_MAX)}, ${f(DUO_BG)} * max(0.0, vq));
    } else {
      // 細分的格子：照最亮、最暗的中間切成亮、暗兩群；背景的顏色是暗的那群照亮度加權的平均
      float th = 0.5 * (lo + hi);
      float dv = 0.0;
      float dn = 0.0;
      vec3 dc = vec3(0.0);
      for (int s = 0; s < 8; s++) {
        if (sv[s] > th) {
          bits |= 1 << s;
          n += 1.0;
          vs += sv[s];
          col += u_pal[sm[s]];
        } else {
          float x = max(0.0, sv[s]);
          dv += x;
          dn += 1.0;
          dc += u_pal[sm[s]] * x;
        }
      }
      bk = min(${f(DUO_BG_MAX)}, ${f(DUO_BG)} * dv / dn);
      bc = dv > 0.0 ? dc / dv : vec3(0.0);
    }
    vec3 bg = u_look == 2 ? vec3(229.0 * bk) : u_look == 1 ? vec3(255.0 * bk) : min(vec3(255.0), bc * bk);
    oBg = vec4(floor(bg) / 255.0, 1.0);
    if (code > 0) {
      put(u_fixG[code], mt, pc, edgeTone(max(vq, max(0.0, hi) * 0.8)));
      return;
    }
    // 亮的那群：哪幾個取樣點亮 → 查表挑字（墨水落在那幾個區域），顏色、亮度是那幾個的平均
    if (bits > 0) {
      put(int(texelFetch(u_pat, ivec2(bits, 0), 0).r + 0.5), mt, col / n, edgeTone(vs / n));
      return;
    }
    // 整格差不多一樣（或亮、暗分不出來）：照亮度挑，跟 ASCII 70 階一樣，下面鋪著背景
    vec4 R = texelFetch(u_ramp, ivec2(rampIdx(vq), 0), 0);
    int g = int(R.r + 0.5);
    float k = R.g;
    if (g == 0 && solid && vq > 0.0) {
      g = u_firstInk;
      k = 0.3;
    }
    put(g, mt, pc, k);
    return;
  }
  if (code > 0 && !u_pattern) {
    put(u_fixG[code], mt, pc, edgeTone(max(vq, max(0.0, hi) * 0.8)));
    return;
  }
  if (u_pattern) {
    int bits = 0;
    int on = 0;
    float vs = 0.0;
    vec3 col = vec3(0.0);
    for (int s = 0; s < 8; s++) {
      int x = c.x * SX + (s & 1);
      int y = c.y * SY + (s >> 1);
      float thr = (float(BAYER[(y & 3) * 4 + (x & 3)]) + 0.5) / 16.0;
      if (min(1.0, sv[s] * ${f(PATTERN_GAIN)}) <= thr) continue;
      bits |= 1 << s;
      on++;
      vs += sv[s];
      col += u_pal[sm[s]];
    }
    if (bits == 0) {
      if (solid && vq > 0.0) put(int(texelFetch(u_pat, ivec2(1 << best, 0), 0).r), mt, pc, 0.3);
      else put(0, mt, vec3(0.0), 0.0);
      return;
    }
    float vm = vs / float(on);
    put(int(texelFetch(u_pat, ivec2(bits, 0), 0).r), mt, col / float(on), 0.45 + 0.55 * pow(min(1.0, vm), 0.6));
    return;
  }
  if (!edge) {
    vec4 R = texelFetch(u_ramp, ivec2(rampIdx(vq), 0), 0);
    int g = int(R.r + 0.5);
    float k = R.g;
    if (g == 0 && solid && vq > 0.0) {
      g = u_firstInk;
      k = 0.3;
    }
    put(g, mt, pc, k);
    return;
  }
  // 細分的格子：2 × 4 個取樣點的形狀 → 最像的字
  float t[8];
  float M = 0.0;
  for (int s = 0; s < 8; s++) {
    t[s] = texelFetch(u_ramp, ivec2(rampIdx(sv[s]), 0), 0).b;
    M = max(M, t[s]);
  }
  if (M <= 0.0) {
    put(0, mt, vec3(0.0), 0.0);
    return;
  }
  for (int s = 0; s < 8; s++) t[s] = t[s] > 0.0 ? M * pow(t[s] / M, ${f(CONTRAST)}) : 0.0;
  vec4 t0 = vec4(t[0], t[1], t[2], t[3]);
  vec4 t1 = vec4(t[4], t[5], t[6], t[7]);
  int bk = 0;
  float bd = 1e30;
  for (int k = 0; k < 1024; k++) {
    if (k >= u_nShape) break;
    vec4 e0 = t0 - texelFetch(u_shape, ivec2(k, 0), 0);
    vec4 e1 = t1 - texelFetch(u_shape, ivec2(k, 1), 0);
    float d = dot(e0, e0) + dot(e1, e1);
    if (d < bd) {
      bd = d;
      bk = k;
    }
  }
  int g = int(texelFetch(u_shape, ivec2(bk, 2), 0).r + 0.5);
  if (g == 0) {
    if (solid && vq > 0.0) put(u_firstInk, mt, pc, 0.3);
    else put(0, mt, vec3(0.0), 0.0);
    return;
  }
  // 顏色、亮度：字的墨水落在哪幾個取樣點就用那幾個的；材質是墨水最多、最亮的那個取樣點的
  vec4 D0 = texelFetch(u_shape, ivec2(bk, 0), 0);
  vec4 D1 = texelFetch(u_shape, ivec2(bk, 1), 0);
  float D[8] = float[8](D0.x, D0.y, D0.z, D0.w, D1.x, D1.y, D1.z, D1.w);
  float ws = 0.0;
  float vs = 0.0;
  vec3 col = vec3(0.0);
  int bs = 0;
  float bw = -1.0;
  for (int s = 0; s < 8; s++) {
    float w = D[s] + 1e-3;
    ws += w;
    vs += w * sv[s];
    col += w * u_pal[sm[s]];
    if (w * sv[s] > bw) {
      bw = w * sv[s];
      bs = s;
    }
  }
  put(g, sm[bs], col / ws, edgeTone(vs / ws));
}`

// ── blur：光暈 ─────────────────────────────────────────────────────
export const BLUR_FRAG = HEAD + `
uniform sampler2D u_src;
uniform ivec2 u_dir;
uniform int u_r;
uniform ivec2 u_size;
uniform float u_gain; // 最後一次乘上光暈的強度（之後存成 8 位元，超過 1 的切掉）
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 s = vec3(0.0);
  for (int k = -8; k <= 8; k++) {
    if (k < -u_r || k > u_r) continue;
    ivec2 q = p + u_dir * k;
    if (q.x < 0 || q.y < 0 || q.x >= u_size.x || q.y >= u_size.y) continue;
    s += texelFetch(u_src, q, 0).rgb;
  }
  o = vec4(s / float(2 * u_r + 1) * u_gain, 1.0);
}`
