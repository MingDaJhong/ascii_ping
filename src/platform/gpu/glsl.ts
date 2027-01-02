/**
 * GPU 版的畫面（renderer.ts）用的 shader。每一段都是 core/ 裡 CPU 版的同一個公式改寫成 GLSL：
 *
 *   echo   每個地形格（25 公分）的回波記憶：從最近幾個 ping 直接算出來（core/sonar.ts 的 updateEcho，CPU 版是一格一格累積的）
 *   light  每一格的探照燈：照在水裡的東西、照在岩石上、水裡看得到的光柱（core/render.ts 的 lightBeam）
 *   field  每個取樣點：海水、岩石（回波 + 探照燈）、聲納的波前、潛水艇（render.ts 的 base、ring、sub；core/sub.ts）
 *   sprite 海雪、魚的回波、魚、氣泡疊上去：只有比底下亮才蓋過去（用深度測試留下最亮的那個）；千眼、異文最後，一定蓋過去
 *   codes  指定的字（魚 < >、小氣泡 o .）：每格一個，用 MAX 混色留下優先的那個
 *   cell   每一格：平均亮度、最亮的材質、要不要細分（core/field.ts 的 resolve），再挑字、上色（core/hifi.ts 的 paint）
 *   blur   光暈：每格發多少光，橫的、直的各模糊幾次（platform/calibrate.ts 的 boxBlur，邊緣外面當成 0）
 *
 * 關卡的環境（core/level/env.ts）分散在這幾步：light 同時算每一格的霧（ENV_CELL 的 envCell，第二個輸出）；
 * zone 算每一格的黑煙、離前景冰牆的洞緣幾公尺（ZONE_FRAG；畫面附近都沒有就跳過）；
 * field 畫冰、熔岩、熱水柱、噴發柱、信標（ENV_FIELD）、終點的閘門（HOME_AT）、夢沒有醒的時候燒著的假地形（CURSE_AT：蓋掉真的岩壁和回波）；sprite 畫熔岩碎塊；
 * cell 把霧、黑煙、冰縫的光、碎屑、前景的冰牆、四周的暗疊到每個取樣點
 *
 * 常數都從 core/ 拿（下面的 consts()），改 core/ 的常數兩邊一起變；公式改了要兩邊一起改。
 * 世界的 x 一直往右長（開一小時就幾萬公尺），float32 不夠準：所以 shader 裡的 x 一律是「離畫面左邊幾公尺」，
 * 要整數座標的地方（地形塊、雜湊）在 CPU 用 double 先算好整數的部分
 */
import { EDGE_REL, EDGE_T, OBJ, SX, SY } from '../../core/field'
import { MAT, MAT_COUNT } from '../../core/grid'
import { STREAK, TILE } from '../../core/ocean'
import { BAYER, CONTRAST, DOT_GAIN, DOT_ROUND, DOTS, DUO_BG, DUO_BG_MAX, PATTERN_GAIN, RES, RUNES, VMAX } from '../../core/hifi'
import {
  BEAM_DEPTH, BEAM_HALF, BEAM_I, BEAM_PEN, BEAM_PEN_E, BEAM_RANGE, BEAM_RAYS, CHG_BASE, CHG_HULL, CHG_HULL_R, CHG_HZ, CHG_LINE, CHG_NEAR, CHG_NEAR_K,
  CHG_PULSE, CHG_SKIN, CHG_SPARK, CHG_V, CHG_VEIN, ECHO_GAIN, EMI_LINES, HAZE, ICE_DEPTH, ORE_GLINT, PL_BASE, PL_FAT, PL_FLICK, PL_HOT, PL_K,
  PL_LINE, PL_R, PL_V, CRY, RELAY, ROCK_LIT, SKIN_FADE, VIGNETTE, LUME_DOT, LUME_EDGE, LUME_K, LUME_PATCH, LUME_PULSE, LUME_SKIN, LUME_V, NEST, NEST_K,
} from '../../core/render'
import { ATTEN, BINS, BLIP_TERMS, ECHO_TERMS, ORE_ECHO, ORE_FADE, RANGE, RING_TAIL, SHADOW, SPEED } from '../../core/sonar'
import {
  BLADE_C, BLADE_S, BLADES, BLUR_D, BOW0, BOW_P, BU0, BU1, BV0, BV1, DECK_H, DECK_U0, DECK_U1, DECK_W, DOME_U0, FAIR_LE, FAIR_S, FAIR_SWL, FAIR_SWT, FAIR_TE,
  FLAT, HATCH_H, HATCH_R, HATCH_U, HN as HN_, HUB_A, HUB_B, HUB_R0, HUB_R1, HUB_U, HULL_R, HX, HY, HZ0, LAMP_U, LAMP_V, LN, LX, LY, LZ, NAV_U, NAV_V,
  NOTHING, PLANE_T, PLANE_V, POD_BACK, POD_R, POD_U0, POD_U1, PORT_R, PORT_V, PORTS, PROP_R, PROP_U, RIM_R, RUD_BOT, RUD_T, RUD_TE, RUD_TOP,
  SAIL_B, SAIL_ROUND, SAIL_T0, SAIL_T1, SAIL_TOP, SAIL_U0, SAIL_U1, STERN0, STERN_K, STERNP_LE, STERNP_S, STERNP_SW, STERNP_T, STERNP_TE,
  SNAG_U0, SNAG_U1, SNAG_V, STROBE_U, STROBE_V, TU0, TV0, U_BOW, U_STERN, HOLE_EDGE, CRACK_R, CRACKS, PATCH_K, WEAR_SCR, WEAR_DENT, WEAR_TEAR, BELLY_V, BELLY_FADE,
} from '../../core/sub'
import { CHUNK, CHUNK_H, CHUNK_HM, CHUNK_M, DMAX, SKIN, STRIDE, TEX, VSTRIDE } from '../../core/terrain'
import {
  BOMB_G, BOMBS, BURST, CLIFF_BAND, CLIFF_ECHO, CLIFF_FRONT, CLIFF_KEEP, CLIFF_WAVE, DOUBLE, EMBERS, FLOE_A, FOG_F, JET_CORE, MURK, NCLIFF, NFLOE,
  CRATE_DIM, CRATE_FLASH, CRATE_H, CRATE_LAMP, CRATE_LIT, CRATE_R, CRATE_SIDE, CRATE_SKIN, CRATE_W, MARK_R, MARK_T, NCRATE, NVEIL, NVENT, NVOLC, NZONE, PLUME_W, SHAFT_F, SHAFT_ON, SHAFT_V, SOOT, STREAK_F, WHITEOUT,
  GLARE_HIDE, GLARE_R, GLARE_V, NLUME,
} from '../../core/level/env'
import { KIN_R, NBUB, NEYE } from '../../core/level/eyes'
import { EYES_ECHO, EYES_ECHO_MAX, EYES_ECHO_T, EYES_FRONT, EYES_GRAIN, EYES_MAT, EYES_REACH, EYES_SEED, EYES_SOFT, EYES_TEX, RIM_W } from '../../core/level/eyeskin'
import { FC, FOLD, FR, HC, HEM_S, HOOD0, HR, LIP, WARP } from '../../core/level/lordcloth'
import { CURL, DR, FIRE_HUE, HAIR, ROWS, SMOULDER, SPARK, TONGUES, WISP } from '../../core/level/dreamskin'
import { CK, LICKS, LUMP } from '../../core/level/curseskin'
import { CLOTH_SEED, DEPTH as LORD_Z, FIRE, FIRE_T, GAP, GLOW as LORD_GLOW, LID, LORD_AT as LD, NBACK, TRIM, Z_SHIP } from '../../core/level/lordskin'
import { CANNON, DASH, DUST, LH, LW, PART_Q, RUNE_ROW, RUNE_TEX, YW_AT } from '../../core/level/yiwenskin'
import { FROST_FLASH, FROST_GLARE, FROST_GLARE_R, FROST_LAMP, FROST_SEED, FROST_TILE, FROST_V, ICE_GLOW, ICE_Q, ICE_SKIN, ICE_TALL, ICED } from '../../core/level/ice'
import { RELIEF_M } from '../../core/level/relief'
import { ICE_THRU, ICICLE, SHEET_M, WALL, WALL_CAP } from '../../core/level/icewall'
import { NSITE, PUFF_BIG, PUFF_HOT, PUFF_T, ROCK, ROCK_REACH, ROCK_SEED, SPINDLE_LUMP, TWIST } from '../../core/level/rock'
import { CHIM_V, CLUMP_F, FLARE, FLOW_LEAN, FLOW_MAX, FLOW_Q, GLOW_R2, JET_CONE, LEAN_TOP, PHASE, SMOKE, SMOKE_SHAPE, SMOKE_THRU } from '../../core/level/smoke'
import { GOAL_R } from '../../core/level/plan'
import { GATE_IN, HOME, PATCHES } from '../../core/level/home'
import { GLOW } from '../screen'

/** 最多記幾個 ping（回波記憶留 ECHO_KEEP 秒；world.pastPings 最多 ECHO_PINGS 個，加上還在傳的） */
export const NP = 24
/** 地形塊的貼圖左右放幾塊（畫面最寬 132 公尺 ≈ 4 塊多，加上左右各一塊） */
export const NSLOT = 8
/** 上下放幾塊（一塊 64 公尺；直的手機畫面大約 120 公尺高 ≈ 2～3 塊，加上上下各一塊） */
export const NSLOT_J = 5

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
const int OBJ_BOMB = ${OBJ.BOMB};
const int OBJ_BEAST = ${OBJ.BEAST};
const int OBJ_ALIEN = ${OBJ.ALIEN};
const int OBJ_LORD = ${OBJ.LORD};
const int SX = ${SX};
const int SY = ${SY};
const float TEX = ${f(TEX)};
const int CHUNK = ${CHUNK};
const float CHUNK_M = ${f(CHUNK_M)};
const int CHUNK_H = ${CHUNK_H};
const float CHUNK_HM = ${f(CHUNK_HM)};
const int VSTRIDE = ${VSTRIDE};
const int STRIDE = ${STRIDE};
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
const int NSLOT_J = ${NSLOT_J};
const int NSLOTV = ${Math.ceil((NSLOT * NSLOT_J) / 4)};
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
const int NCRATE = ${NCRATE};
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
uniform vec4 u_ping[NP]; // x、y、發出去幾秒、1 = 還在 world.pings 裡（波前、閃光只看這些；2 = 千眼的小孩還幫忙傳出去）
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

/** 地形：地形塊排在一張貼圖上（NSLOT × NSLOT_J 格，每格 STRIDE 欄 × VSTRIDE 列：距離、法向量） */
const TERRAIN = `
uniform sampler2D u_terr;
// 第 kBase + n 欄、第 jBase + m 排的塊放在第幾格（第 m * NSLOT + n 個；-1 = 沒有或整塊是海水、-2 = 整塊是岩石）。
// 四個一組：陣列的每一個不管多小都佔一整個 vec4，int 一個一個放的話 40 個佔 40 格（uniform 一段最多 224 格）
uniform ivec4 u_slot[NSLOTV];
uniform float u_xoff;       // 畫面左邊 - 第 kBase 塊的左邊（公尺）
uniform float u_yBase;      // 第 jBase 排的最下面有多高（公尺）

// 欄（g、a）從第 kBase 塊的左邊數，列（b）從第 jBase 排的最下面數
int slotOf(int kr, int jr) {
  if (kr < 0 || kr >= NSLOT || jr < 0 || jr >= NSLOT_J) return -1;
  int n = jr * NSLOT + kr;
  return u_slot[n >> 2][n & 3];
}
/** 地形格 (kr 塊的第 a 欄, 第 b 列) 有沒有資料 */
bool terrOn(int kr, int b) { return b >= 0 && slotOf(kr, b / CHUNK_H) >= 0; }
/** 地形格的距離、法向量、種類（terrOn 的才能查） */
vec4 terrAt(int kr, int a, int b) {
  int jr = b / CHUNK_H;
  int s = slotOf(kr, jr);
  return texelFetch(u_terr, ivec2((s % NSLOT) * STRIDE + a, (s / NSLOT) * VSTRIDE + b - jr * CHUNK_H), 0);
}
/** 到岩壁的距離（Terrain.sdf：雙線性內插）。xr：離畫面左邊幾公尺 */
float sdfAt(float xr, float y) {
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
  float fy = (y - u_yBase) / TEX - 0.5;
  int b = int(floor(fy));
  float ty = fy - float(b);
  if (b < 0) return DMAX;
  int jr = b / CHUNK_H;
  int s = slotOf(kr, jr);
  if (s < 0) return s == -2 ? -DMAX : DMAX;
  ivec2 c = ivec2((s % NSLOT) * STRIDE + a, (s / NSLOT) * VSTRIDE + b - jr * CHUNK_H);
  float s00 = texelFetch(u_terr, c, 0).r;
  float s10 = texelFetch(u_terr, c + ivec2(1, 0), 0).r;
  float s01 = texelFetch(u_terr, c + ivec2(0, 1), 0).r;
  float s11 = texelFetch(u_terr, c + ivec2(1, 1), 0).r;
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
uniform vec4 u_zoneF[NZONE];  // 冰晶暴多濃（冰層的霧）、火山的煙塵多濃（只變暗）、盆地上面的豎井從多高開始有煙
uniform int u_nFloe;
uniform vec4 u_floe[NFLOE];   // x、y、hx、hy（已經照視差、海流算好在畫面上的位置）
uniform vec4 u_floe2[NFLOE];  // seed、fa（淡入淡出）
uniform int u_nVeil;
uniform vec4 u_veil[NVEIL];   // 一團團的泥沙：x、y、rx、ry
uniform vec4 u_veil2[NVEIL];  // 多濃
uniform int u_nCrate;
uniform vec4 u_crate[NCRATE];  // 打撈箱：x、y、seed
uniform int u_nCliff;
uniform vec4 u_cliff[NCLIFF];  // 海中斷崖：x0、x1（離畫面左邊幾公尺）、下緣 yb、上緣 yt
uniform vec4 u_cliff2[NCLIFF]; // 相位 ph
uniform vec4 u_beacon;        // 信標的燈 x、y、桿子插在哪裡、1 = 畫面附近有信標
uniform vec3 u_goal;          // 開進去就算到的那一圈的中心；幾秒以前記的（還沒記、終點是 -1）
uniform vec4 u_home;          // 終點的閘門：門檻中間 x、y、船從哪邊來 × 放大幾倍（0 = 不在畫面裡）、門開多少（home.ts 的 g）
uniform vec2 u_nbF;           // 霧的雜訊座標（(畫面左邊 - 海流帶走的距離) × FOG_F）的整數、小數部分
uniform vec2 u_nbS;           // 光束的雜訊座標（畫面左邊 × SHAFT_F）
uniform vec2 u_nbT;           // 泥沙紋路的雜訊座標（(畫面左邊 - 海流帶走的距離) × STREAK_F）

`

/** 黑煙（core/level/smoke.ts）：zone 算每一格蓋滿多少、往哪裡流（SMOKE_CELL），cell 算每個取樣點（SMOKE_AT） */
const SMOKE_U = `
uniform bool u_smoky;         // 畫面附近有沒有黑煙
uniform vec4 u_smkN[NVOLC];   // 火山的 x、y、s^0.6、種子
uniform vec4 u_smkP[NVOLC];   // 煙升到多高、流多快、噴多強、火山口到洞頂多高
uniform vec4 u_flow;          // 煙團現在是第幾代（小數、整數）：慢慢冒的煙、噴發柱
uniform vec4 u_flow2;         // 慢慢冒的煙的圖樣左右座標、出生時間差的兩個角度、一陣一陣往外冒的角度
`

/** 每一格的霧（light）、黑煙（zone）都要用的 */
const ZONE_W = `
/** 水域的權重（env.ts 的 zoneW）：Z = u_zone、Z2 = u_zone2 */
float zoneW(vec4 Z, vec4 Z2, float x, float y) {
  if (x < Z.x - 15.0 || x > Z.y + 15.0 || y < Z2.y - 10.0 || y > Z2.z + 10.0) return 0.0;
  return sst(Z.x - 15.0, Z.x + 15.0, x) * sst(Z.y + 15.0, Z.y - 15.0, x) * sst(Z2.y - 10.0, Z2.y + 10.0, y) * sst(Z2.z + 10.0, Z2.z - 10.0, y);
}
`

const ENV_CELL = `
/**
 * 每一格的霧（env.ts 的 envCell）：回傳 霧多濃、霧多亮、材質 + 聲納看到的東西被擋多少（a，0～0.95：整數是材質、小數是 a）、冰縫的光
 */
vec4 envCell(float x, float y, float haze) {
  if (!u_envOn) return vec4(0.0, 0.0, float(M_SILT), 0.0);
  float t = u_et;
  float fog = 0.0;
  float smoke = 0.0;
  float ice = 0.0;
  float frz = 0.0;
  float dim = 0.0;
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
    frz += w * u_zoneF[k].x;
    dim += w * u_zoneF[k].y;
    if (Z3.w > 0.0) smoke += w * Z3.w * (0.5 + 0.5 * sst(Z2.y + 50.0, Z2.y + 5.0, y));
    ice += w * Z.w;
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
  if (fog <= 0.0 && smoke <= 0.0 && ice <= 0.0 && frz <= 0.0 && ma <= 0.0 && mc <= 0.0 && veil <= 0.0 && surge <= 0.0) {
    return vec4(0.0, 0.0, float(M_SILT), 0.0);
  }
  float a = u_nbF.y + x * FOG_F;
  float af = floor(a);
  float yy = y * FOG_F;
  float yf = floor(yy);
  float n1 = vnoiseI(int(u_nbF.x) + int(af), a - af, int(yf), yy - yf, 61);
  float dens = ${f(MURK)} * ((fog + veil) * (0.6 + 0.8 * n1) + surge * 1.4);
  float soot = ${f(SOOT)} * smoke + ${f(MURK)} * dim;
  float snow = ${f(MURK)} * frz;
  float dt = dens + soot + snow;
  float mz = 0.0;
  float glr = 0.0;
  if (dt > 0.0) {
    float d = length(vec2(x - u_eye.x, y - u_eye.y));
    mz = min(0.985, 1.0 - exp(-dt * (0.35 + d / 12.0) * (1.0 + 0.4 * dt)));
    // 濁水、冰晶暴開燈的反光（env.ts 的 GLARE_V）
    if (u_glare > 0.0 && dens + snow > 0.0) glr = u_glare * GLARE_V * min(1.0, dens + 0.3 * snow) * exp(-d / GLARE_R) * sst(1.5, 6.0, d) * (0.55 + 0.9 * n1);
  }
  float shaft = 0.0;
  if (ice > 0.0) {
    float sa = u_nbS.y + (x + 0.45 * (top - y)) * SHAFT_F;
    float sf = floor(sa);
    float st = t * 0.05;
    float stf = floor(st);
    float ray = vnoiseI(int(u_nbS.x) + int(sf), sa - sf, int(stf), st - stf, 63) - ${f(SHAFT_ON)};
    if (ray > 0.0) shaft = ice * sst(top - 44.0, top - 6.0, y) * (${f(SHAFT_V)} + 0.4 * ray) * min(1.0, ray / 0.03);
  }
  float m = min(0.985, 1.0 - (1.0 - mz) * (1.0 - min(0.9, mc)) * (1.0 - ma));
  float own = dt > 0.0 ? mz * dens / dt : 0.0;
  float gs = dt > 0.0 ? mz * snow / dt : 0.0;
  float g = min(0.985, 1.0 - (1.0 - own) * (1.0 - min(0.9, mc)) * (1.0 - ma));
  int mat = mz >= mc && mz >= ma ? (snow > dens ? M_SHAFT : M_SILT) : mc >= ma ? M_BRINE : M_ASH;
  float streak = 0.0;
  if (dens > 0.05) {
    float a2 = u_nbT.y + x * STREAK_F;
    float a2f = floor(a2);
    float y2 = y * 0.45;
    float y2f = floor(y2);
    float n2 = vnoiseI(int(u_nbT.x) + int(a2f), a2 - a2f, int(y2f), y2 - y2f, 65);
    streak = min(1.0, dens) * sst(0.58, 0.9, n2) * (0.09 + 0.1 * surge);
  }
  float ac = min(0.95, 0.35 * m + (u_glare > 0.0 && dt > 0.0 ? GLARE_HIDE * u_glare * mz * ((dens + snow) / dt) : 0.0));
  return vec4(m, g * (0.035 + 0.07 * n1) + streak + (g + 0.5 * gs) * haze * (0.9 + 0.8 * min(1.0, dt)) + ${f(WHITEOUT)} * gs + glr, float(mat) + ac, shaft);
}
`

/** 每一格的黑煙蓋滿多少、往哪裡流（smoke.ts 的 spreadAt、smokeFlow、smokeCell；要先跑過 envCell） */
const SMOKE_CELL = SMOKE_U + `
/** 濃煙水域多濃、在盆地上面的豎井裡多濃（env.ts 的 envCell 順便算的 cellSmoke、cellChim） */
float cellSmoke = 0.0;
float cellChim = 0.0;
void zoneSmoke(float x, float y) {
  for (int k = 0; k < NZONE; k++) {
    if (k >= u_nZone) break;
    vec4 Z3 = u_zone3[k];
    if (Z3.w <= 0.0) continue;
    float w = zoneW(u_zone[k], u_zone2[k], x, y);
    if (w <= 0.0) continue;
    float ch = u_zoneF[k].z;
    cellSmoke += w * Z3.w;
    cellChim += w * min(0.8, 0.3 + 2.0 * Z3.w) * sst(ch - 14.0, ch + 4.0, y) * sst(ch + 130.0, ch + 40.0, y);
  }
}

uniform vec4 u_smkL[NVOLC];   // 被海流吹歪：每高 1 公尺往右幾公尺、海流、喇叭的左半邊、右半邊各幾倍寬
uniform vec2 u_nbK;           // 一團一團的雜訊的 x 座標（畫面左邊 × CLUMP_F）的整數、小數部分

float leanAt(int k, float h, float cap) { return u_smkL[k].x * min(max(h, 0.0), ${f(LEAN_TOP)} * cap); }
/** 一團一團的濃淡（EnvFrame.zSmoke） */
float clump(float x, float y) {
  float a = u_nbK.y + x * ${f(CLUMP_F)};
  float af = floor(a);
  float yy = y * ${f(CLUMP_F)};
  float yf = floor(yy);
  return vnoiseI(int(u_nbK.x) + int(af), a - af, int(yf), yy - yf, 61);
}
float fumeHalfW(float s6, float fume, float h, float g) {
  float u = max(0.0, (g - 0.62) / 0.38);
  return (1.4 + 0.26 * h) * s6 * (0.75 + 0.5 * fume) * (1.0 + 1.1 * u * u);
}
float jetHalfW(float s6, float h) { return (2.4 + 0.44 * min(h, ${f(PLUME_W)})) * s6; }
float flareW(float h, float cap, float s6) { return ${f(FLARE.W0)} * s6 + ${f(FLARE.W1)} * h + (${f(FLARE.W2)} * h * h) / cap; }

/** 從火山口散開來的煙蓋滿多少 */
float spreadAt(float x, float y) {
  float B = 0.0;
  float rw = 0.0;
  if (cellSmoke > 0.0) {
    for (int k = 0; k < NVOLC; k++) {
      if (k >= u_nVolc) break;
      vec4 N = u_smkN[k];
      vec4 P = u_smkP[k];
      float h = y - N.y;
      if (h < -2.0 || h > 1.5 * P.x) continue;
      float dx = x - N.x - leanAt(k, h, P.x);
      float l = dx / (flareW(min(max(h, 0.0), P.x), P.x, N.z) * (dx < 0.0 ? u_smkL[k].z : u_smkL[k].w));
      if (l > 1.0 || l < -1.0) continue;
      float a = (1.0 - l * l) * sst(1.5 * P.x, 1.1 * P.x, h) * sst(-2.0, 3.0, h) * (0.7 + 0.5 * min(1.0, 1.5 * max(u_volc6[k].w, P.z)));
      B += a;
      rw += a * sqrt(dx * dx + h * h);
    }
  }
  if (B <= 0.0 && cellChim <= 0.0) return 0.0;
  float n1 = clump(x, y);
  float e = -1.0;
  if (B > 0.0) {
    float pf = 0.6 * n1 + 0.2 + 0.2 * sin((${f(2 * Math.PI / FLARE.WAVE)} * rw) / B - u_flow2.w + 3.0 * n1);
    e = pf - 1.0 + min(1.2, B) * (${f(FLARE.AMP0)} + ${f(FLARE.AMP1)} * cellSmoke) * min(1.0, cellSmoke / 0.1);
  }
  if (cellChim > 0.0) e = max(e, 0.6 * n1 + 0.2 + 0.2 * sin(${f(2 * Math.PI / FLARE.WAVE)} * y - u_flow2.w + 3.0 * n1) - 1.0 + cellChim);
  return min(3.0 * e, 0.95);
}

/** 煙往哪裡流、多快（公尺／秒），兩個方向包成一個數字：各 12 位元（smoke.ts 的 quant） */
float smokeFlow(float x, float y) {
  vec2 S = vec2(0.0);
  float sw = 1e-9;
  for (int k = 0; k < NVOLC; k++) {
    if (k >= u_nVolc) break;
    vec4 N = u_smkN[k];
    vec4 P = u_smkP[k];
    float cap = P.x;
    float h = y - N.y;
    if (h < -14.0 || h > P.w + 25.0) continue;
    float dx = x - N.x - leanAt(k, h, cap);
    float q = dx / (10.0 * N.z);
    float q2 = 1.0 + q * q;
    float w = (N.z * N.z * sst(-14.0, -4.0, h) * sst(P.w + 25.0, P.w + 5.0, h) * (0.04 + 0.96 * sst(2.0 * cap, 1.2 * cap, h))) / (q2 * sqrt(q2));
    if (w <= 0.0) continue;
    float g = min(max(h, 0.0), cap);
    float l = (dx * (${f(FLARE.W1)} + (${f(2 * FLARE.W2)} * g) / cap)) / (flareW(g, cap, N.z) * (dx < 0.0 ? u_smkL[k].z : u_smkL[k].w));
    vec2 u = vec2(l / sqrt(1.0 + (l * l) / ${f(FLOW_LEAN * FLOW_LEAN)}), max(0.25, min(1.0, (1.35 * cap - h) / (0.4 * cap))));
    float d = dx / ${f(SMOKE.SLOW_R)};
    S += u * ((w * P.y * (${f(SMOKE.SLOW)} + ${f(1 - SMOKE.SLOW)} / (1.0 + d * d))) / sqrt(dot(u, u)));
    S.x += w * u_smkL[k].y;
    sw += w;
  }
  vec2 V = S / sw;
  if (cellChim > 0.0) {
    float z = min(1.0, 1.6 * cellChim);
    V.x *= 1.0 - z;
    V.y += (${f(CHIM_V)} - V.y) * z;
  }
  V = floor(clamp(V, ${f(-FLOW_MAX)}, ${f(FLOW_MAX)}) * ${f(FLOW_Q)} + 0.5) + 2048.0;
  return V.x + 4096.0 * V.y;
}

/** 回傳 慢慢冒的煙、噴發柱 + 2 × 第幾座火山、熔岩照上來多亮、煙的流速（都沒有煙的話是 0） */
vec4 smokeCell(float x, float y) {
  float s = cellSmoke > 0.0 ? max(0.0, spreadAt(x, y)) : 0.0;
  float jf = 0.0;
  float kf = 0.0;
  float n1 = -1.0;
  float t = u_et;
  for (int k = 0; k < NVOLC; k++) {
    if (k >= u_nVolc) break;
    vec4 C = u_volc[k];
    vec4 C3 = u_volc3[k];
    vec4 C5 = u_volc5[k];
    float s6 = u_smkN[k].z;
    float dx = x - C.x;
    float h = y - C.y;
    float hp = max(0.0, h);
    float T = ${f(SMOKE.EDGE_T)} * s6;
    float sw = sin(hp * 0.11 - t * 0.7 + u_volc2[k].w) * 0.12 * hp;
    float fume = u_volc6[k].w;
    if (fume > 0.02 && h > -1.5) {
      float H = u_smkP[k].x;
      if (h < H) {
        float w = fumeHalfW(s6, fume, hp, hp / H);
        float e = min(min((w - abs(dx - ${f(SMOKE_SHAPE.SWAY)} * sw - leanAt(k, h, H))) / min(T, 0.9 * w + 0.3), (H - h) / (1.6 * T)), 0.78 + 0.3 * fume);
        if (e > s) s = e;
      }
    }
    if (C.z > 0.0 && h > -1.5 && h < C3.w) {
      float w = jetHalfW(s6, hp);
      float e = min(min((w - abs(dx - sw)) / min(T, 0.7 * w), (C3.w - h) / T), 1.1) * min(1.0, C.z * 1.6);
      if (e > jf) {
        jf = e;
        kf = float(k);
      }
    }
    if (C3.x > ${f(SMOKE_SHAPE.ASH_MIN)}) {
      float dy = (h - C3.z) / ${f(SMOKE_SHAPE.ASH_FLAT)};
      float R = ${f(SMOKE_SHAPE.ASH_R)} * C3.y;
      float d = sqrt(dx * dx + dy * dy);
      if (d < R) {
        if (n1 < 0.0) n1 = clump(x, y);
        float e = min(min((R - d) / (1.5 * T), (n1 - 1.0 + 1.35 * C3.x) * 3.0), 0.84);
        if (e > s) s = e;
      }
    }
    if (C5.y > 0.0) {
      float q = (sqrt(dx * dx + h * h) - C5.x) / ${f(SMOKE_SHAPE.RING_W)};
      float e = min(1.0, 1.4 * C5.y) * (1.0 - q * q);
      if (e > s) s = e;
    }
  }
  if (s <= 0.0 && jf <= 0.0) return vec4(0.0);
  float g = 0.0;
  for (int k = 0; k < NVOLC; k++) {
    if (k >= u_nVolc) break;
    vec4 C = u_volc[k];
    float s6 = u_smkN[k].z;
    vec2 D = vec2(x - C.x, y - C.y);
    float d2 = dot(D, D);
    if (d2 < ${f(GLOW_R2)} * s6) g += u_volc2[k].x * 0.85 * exp(-sqrt(d2 / s6) / 10.0);
  }
  return vec4(s, jf + 2.0 * kf, g, s > 0.0 ? smokeFlow(x, y) : 0.0);
}
`

/** 前景的冰牆（core/level/icewall.ts）：zone 算每一格離前層、後層的洞緣幾公尺（wallAt） */
const WALL_CELL = `
uniform bool u_walled;       // 畫面附近有沒有冰牆
uniform sampler2D u_wallM;   // 這一關的格子：前層、後層離洞緣幾公尺
uniform vec3 u_wallG[2];     // 前層、後層：畫面左邊、y = 0 是第幾格，1 公尺幾格

float wallAt(int k, float px, float y) {
  vec3 G = u_wallG[k];
  float u = G.x + px * G.z;
  float v = G.y + y * G.z;
  ivec2 N = textureSize(u_wallM, 0);
  int i = int(floor(u));
  int j = int(floor(v));
  if (i < 0 || j < 0 || i >= N.x - 1 || j >= N.y - 1) return ${f(-WALL_CAP)};
  float fx = u - floor(u);
  float a = texelFetch(u_wallM, ivec2(i, j), 0)[k];
  float b = texelFetch(u_wallM, ivec2(i + 1, j), 0)[k];
  float c = texelFetch(u_wallM, ivec2(i, j + 1), 0)[k];
  float d = texelFetch(u_wallM, ivec2(i + 1, j + 1), 0)[k];
  float p = a + (b - a) * fx;
  return p + (c + (d - c) * fx - p) * (v - floor(v));
}
`

/** cell 每個取樣點都要用的 */
const CELL_U = `
uniform float u_mps;
uniform float u_y0;
`

/** 前景的冰牆：cell 算每個取樣點（icewall.ts 的 wallOver，公式一行一行對應） */
const WALL_AT = `
uniform bool u_walled;
uniform sampler2D u_ice;     // 每一格離前層、後層的洞緣幾公尺（zone 算的）
uniform sampler2D u_iceTab;  // 冰面的花紋：前層的明暗、亮線和霜，後層的明暗、亮線和霜
uniform vec4 u_wallT;        // 花紋的座標（畫面左邊、y = 0）：前層、後層
uniform vec3 u_wallX;        // 水光的左右座標；冰柱：畫面左邊是第幾根（整數、小數）

float iceThru(int m) {
  uint b = 1u << uint(m & 31);
${thruCode(ICE_THRU)}
  return 1.0;
}
float hashX(int x, int seed) { return float(hashU(x, 0x5bd1e995, seed) >> 8u) / 16777216.0; }

vec2 wD;   // 這一格中心離洞緣幾公尺（前層、後層），左右、上下的斜率
vec2 wX;
vec2 wY;
float wUpF;
float wUpB;
float wBg;
float wLw;
float wLum;
float wFront;
float wHang;
float wLamp;
vec2 wC;   // 格子的中心：離畫面左邊幾公尺、y

/** 這一格要不要畫冰牆；要的話先把整格共用的算好 */
bool wallSetup(ivec2 c) {
  wD = texelFetch(u_ice, c, 0).rg;
  if (wD.x < -3.0 && wD.y < -5.5) return false;
  ivec2 a = max(c - 1, ivec2(0));
  ivec2 b = min(c + 1, textureSize(u_ice, 0) - 1);
  wX = (texelFetch(u_ice, ivec2(b.x, c.y), 0).rg - texelFetch(u_ice, ivec2(a.x, c.y), 0).rg) / (float((b.x - a.x) * SX) * u_mps);
  wY = (texelFetch(u_ice, ivec2(c.x, a.y), 0).rg - texelFetch(u_ice, ivec2(c.x, b.y), 0).rg) / (float((b.y - a.y) * SY) * u_mps);
  float fg = sqrt(wX.x * wX.x + wY.x * wY.x) + 1e-6;
  wBg = sqrt(wX.y * wX.y + wY.y * wY.y) + 1e-6;
  wUpF = 0.3 + 0.7 * clamp(0.5 - (0.45 * wY.x - 0.25 * wX.x) / fg, 0.0, 1.0);
  wUpB = 0.3 + 0.7 * clamp(0.5 - (0.45 * wY.y - 0.25 * wX.y) / wBg, 0.0, 1.0);
  wLw = max(0.34, 1.3 * u_mps);
  wC = vec2((float(c.x * SX) + float(SX) * 0.5) * u_mps, u_y0 - (float(c.y * SY) + float(SY) * 0.5) * u_mps);
  wLum = 1.0 + 0.14 * sin((u_wallX.x + wC.x) * 0.19 + 1.7 * sin(wC.y * 0.12 + u_et * 0.31) + u_et * 0.45);
  wFront = wLum * (0.78 + 0.22 * clamp(0.5 + 0.25 * wD.y, 0.0, 1.0));
  wHang = wY.y > 0.0 ? sst(0.35, 0.8, wY.y / wBg) : 0.0;
  wLamp = texelFetch(u_light, c, 0).r * ${f(WALL.LAMP)};
  return true;
}

vec4 iceTex(vec2 at) { return texelFetch(u_iceTab, ivec2(int(floor(at.x)) & ${SHEET_M}, int(floor(at.y)) & ${SHEET_M}), 0); }

/** 離格子中心 (ox, oy) 的取樣點：冰多亮、擋住後面多少、材質、1 = 有東西要畫 */
vec4 wallOver(float ox, float oy, bool water) {
  float a = wD.x + wX.x * ox + wY.x * oy;
  vec2 P = wC + vec2(ox, oy);
  if (a > 0.0) {
    vec4 T = iceTex(u_wallT.xy + P / ${f(WALL.QF)});
    float e = a < ${f(WALL.FE)} ? (1.0 - a / ${f(WALL.FE)}) * (1.0 - a / ${f(WALL.FE)}) : 0.0;
    float rim = max(0.0, 1.0 - a / wLw);
    float v = (${f(WALL.F0)} + ${f(WALL.F1)} * T.r) * wFront + ${f(WALL.FEDGE)} * e + ${f(WALL.RIMF)} * rim * wUpF + wLamp * (0.35 + 0.65 * T.r) + ${f(WALL.FROSTF)} * T.g * wLum;
    int m = v > ${f(WALL.WHITE)} ? M_ICE : rim > 0.0 || T.g > 0.25 || T.r > 0.6 ? M_ICE_FG : M_ICE_DEEP;
    return vec4(v, ${f(WALL.FA1)} + ${f(WALL.FA0 - WALL.FA1)} * e, float(m), 1.0);
  }
  float b = wD.y + wX.y * ox + wY.y * oy;
  if (b <= 0.0 && wHang > 0.0 && b > -5.0) {
    // 冰柱：從洞頂往下垂，越往下越細
    float X = u_wallX.z + P.x / ${f(ICICLE.P)};
    float n = floor(X);
    int c = int(u_wallX.y) + int(n);
    if (hashX(c, ${ICICLE.SEED}) < ${f(ICICLE.ON)}) {
      float h = hashX(c, ${ICICLE.SEED + 1});
      float z = -b / (wBg * (${f(ICICLE.L0)} + ${f(ICICLE.L1)} * h * h) * wHang);
      if (z < 1.0 && abs(X - n - 0.5 - 0.4 * (hashX(c, ${ICICLE.SEED + 2}) - 0.5)) * ${f(ICICLE.P)} < max(0.5 * u_mps, ${f(ICICLE.W)} * (1.0 - z)))
        return vec4(0.34 + 0.3 * (1.0 - z) + wLamp, ${f(WALL.BA)}, float(M_ICE), 1.0);
    }
  }
  if (b > 0.0) {
    vec4 T = iceTex(u_wallT.zw + P / ${f(WALL.QB)});
    float e = b < ${f(WALL.BE)} ? (1.0 - b / ${f(WALL.BE)}) * (1.0 - b / ${f(WALL.BE)}) : 0.0;
    float rim = max(0.0, 1.0 - b / wLw);
    float s = a > -${f(WALL.SHADE_R)} ? 1.0 + a / ${f(WALL.SHADE_R)} : 0.0;
    float v = ((${f(WALL.B0)} + ${f(WALL.B1)} * T.b) * wLum + ${f(WALL.BEDGE)} * e) * (1.0 - ${f(WALL.SHADE)} * s * s) + ${f(WALL.RIMB)} * rim * wUpB + wLamp * (0.4 + 0.6 * T.b) + ${f(WALL.FROSTB)} * T.a * wLum;
    return vec4(v, ${f(WALL.BA)}, float(v > ${f(WALL.WHITE)} ? M_ICE : M_ICE_SEA), 1.0);
  }
  if (!water || b < -${f(WALL.HALO_R)}) return vec4(0.0);
  float z = 1.0 + b / ${f(WALL.HALO_R)};
  return vec4(${f(WALL.HALO)} * z * z, 0.0, float(M_ICE_SEA), 1.0);
}
`

const FLOE_CELL = `
/** 前面的碎屑（env.ts 的 floeAt）：擋住多少、自己多亮。厚薄照格子的中心 (xc, yc) 算（跟 CPU 版一樣一格一個） */
vec2 floeAt(float x, float y, float xc, float yc) {
  vec2 o = vec2(0.0);
  for (int k = 0; k < NFLOE; k++) {
    if (k >= u_nFloe) break;
    vec4 F = u_floe[k];
    vec4 F2 = u_floe2[k];
    int seed = int(F2.x);
    float lx = x - F.x;
    float ly = y - F.y;
    float fa = F2.y;
    if (abs(lx) > F.z + 3.0 || abs(ly) > F.w + 3.0) continue;
    float r = min(F.z, F.w) * 0.55;
    float qx = abs(lx) - (F.z - r);
    float qy = abs(ly) - (F.w - r);
    float d = length(max(vec2(qx, qy), 0.0)) + min(max(qx, qy), 0.0) - r;
    d += 2.6 * (vnoise2(lx * 0.16, ly * 0.16, 67 + seed) - 0.5);
    if (d > 0.0) continue;
    float rim = -d < 0.7 ? 1.0 + d / 0.7 : 0.0;
    float thick = sst(0.2, 0.8, vnoise2((xc - F.x) * 0.07, (yc - F.y) * 0.07, 71 + seed));
    float a = (${f(FLOE_A.DEBRIS)} + ${f(FLOE_A.DEBRIS_THICK)} * thick) * fa;
    if (a > o.x) o = vec2(a, (0.02 + 0.03 * thick + 0.06 * rim) * fa);
  }
  return o;
}
`

/** SMOKE_THRU 換成 shader 的判斷：同一個數字的材質收在一起，一個材質一個位元 */
function thruCode(tab: Float32Array): string {
  const by = new Map<number, [number, number]>()
  for (let m = 0; m < MAT_COUNT; m++) {
    const v = Math.round(tab[m] * 100) / 100
    if (v === 1) continue
    const b = by.get(v) ?? [0, 0]
    b[m >> 5] |= 1 << (m & 31)
    by.set(v, b)
  }
  const u = (x: number): string => `0x${(x >>> 0).toString(16)}u`
  return [...by].map(([v, b]) => `  if (((m < 32 ? ${u(b[0])} : ${u(b[1])}) & b) != 0u) return ${f(v)};`).join('\n')
}

/** 取樣點上的黑煙（smoke.ts 的 smokeOver）。S：這一格的 smokeCell */
const SMOKE_AT = SMOKE_U + `
uniform sampler2D u_smk;      // 每一格的 smokeCell（zone 算的）
uniform sampler2D u_light;    // 探照燈（照得到的煙看得出一球一球的表面）
uniform sampler2D u_relief;   // 煙團、冰的切面的圖樣（core/level/relief.ts）
// 這一格的煙（smokeSetup 填）：三代煙團各從圖樣的哪裡查、扣掉多少高度（噴發柱多一個縮放）；噴發柱往旁邊擺多少、多燙、左右的明暗
vec3 smkS[3];
vec4 smkJ[3];
float smkSw = 0.0;
float smkHot = 0.0;
float smkVol = 1.0;

/** 圖樣上的一點：高度、照到光多少、朝下多少 */
vec3 puffAt(float u, float v) { return texelFetch(u_relief, ivec2(int(floor(u)) & ${RELIEF_M}, int(floor(v)) & ${RELIEF_M}), 0).rgb; }
/** 第 n 代（三代輪流的第 i 個）從圖樣的哪裡開始查 */
vec2 smkGen(int n, int i) { return vec2(float((n * 193 + i * 67) & ${RELIEF_M}), float((n * 317 + i * 139) & ${RELIEF_M})); }

/** 擋住後面多少（0 = 沒有煙）、多亮、材質 */
vec3 smokeAt(float x, float y, vec4 S, float beam) {
  float lamp = beam * ${f(SMOKE.LAMP)};
  int kf = int(S.y * 0.5);
  float jf = S.y - 2.0 * float(kf);
  if (jf > 0.0) {
    vec4 N = u_smkN[kf];
    float X = x - N.x - smkSw;
    float Y = (y - N.y) / (${f(SMOKE.JQ)} * N.z);
    vec3 R = vec3(0.0);
    float top = -1e3;
    for (int i = 0; i < 3; i++) {
      vec4 J = smkJ[i];
      vec3 r = puffAt(X * J.x + J.y, Y + J.z);
      float z = r.r - J.w;
      if (z > top) {
        top = z;
        R = r;
      }
    }
    float H = max(0.0, top);
    float d = jf - ${f(SMOKE.K)} * (1.0 - H);
    if (d > 0.0) {
      float lit = (${f(SMOKE.V0)} + ${f(SMOKE.V1)} * R.g) * (0.3 + 0.7 * min(1.0, 2.0 * H)) * smkVol + lamp * (0.2 + 0.8 * R.g);
      float z = 1.0 - H;
      float red = smkHot * (0.12 + 1.25 * z * z) + 0.6 * S.z * R.b * R.b;
      int m = red > lit ? (red > 0.42 ? M_EMBER : M_LAVA_LIT) : lamp > 0.25 ? M_ASH : M_SMOKE;
      return vec3(${f(SMOKE.A)} * min(1.0, d / ${f(SMOKE.EDGE)}), max(lit, red) + 0.4 * min(lit, red), float(m));
    }
  }
  if (S.x <= 0.0) return vec3(0.0);
  vec2 p = vec2(x, y) / ${f(SMOKE.Q)};
  vec3 R = vec3(0.0);
  float top = -1e3;
  for (int i = 0; i < 3; i++) {
    vec3 L = smkS[i];
    vec3 r = puffAt(p.x + L.x, p.y + L.y);
    float z = r.r - L.z;
    if (z > top) {
      top = z;
      R = r;
    }
  }
  float H = max(0.0, top);
  float d = S.x - ${f(SMOKE.K)} * (1.0 - H);
  if (d <= 0.0) return vec3(0.0);
  float lit = (${f(SMOKE.V0)} + ${f(SMOKE.V1)} * R.g) * (0.3 + 0.7 * min(1.0, 2.0 * H)) + lamp * (0.2 + 0.8 * R.g);
  float red = S.z * (0.08 + 0.92 * R.b * R.b);
  int m = red > lit ? (red > 0.42 ? M_EMBER : M_LAVA_LIT) : lamp > 0.25 ? M_ASH : M_SMOKE;
  return vec3(${f(SMOKE.A)} * min(1.0, d / ${f(SMOKE.EDGE)}), max(lit, red) + 0.4 * min(lit, red), float(m));
}

/** 煙擋得住原本的東西幾成（smoke.ts 的 SMOKE_THRU）。用位元查：陣列在有些 Android 上會佔掉 48 個 uniform */
float smkThru(int m) {
  uint b = 1u << uint(m & 31);
${thruCode(SMOKE_THRU)}
  return 1.0;
}

/** 這一格（中心 x、y）的三代煙團各走到哪裡、噴發柱多燙、左右的明暗（smoke.ts 的 smokeCell 最後那一段） */
void smokeSetup(float x, float y, vec4 S) {
  if (S.x > 0.0) {
    float qy = floor(S.w / 4096.0);
    vec2 V = (vec2(S.w - 4096.0 * qy, qy) - 2048.0) / ${f(FLOW_Q)};
    float ph = u_flow.x + ${f(PHASE.W1)} * sin(u_flow2.y + x * ${f(PHASE.X1)} + y * ${f(PHASE.Y1)}) + ${f(PHASE.W2)} * sin(u_flow2.z + x * ${f(PHASE.X2)} + y * ${f(PHASE.Y2)});
    for (int i = 0; i < 3; i++) {
      float q = ph + float(i) / 3.0;
      float n = floor(q);
      float age = (q - n - 0.5) * ${f(SMOKE.T)};
      float r = abs(2.0 * (q - n) - 1.0);
      vec2 g = smkGen(int(n) + int(u_flow.y), i);
      smkS[i] = vec3(u_flow2.x + g.x - (V.x * age) / ${f(SMOKE.Q)}, g.y - (V.y * age) / ${f(SMOKE.Q)}, r * r * r);
    }
  }
  int kf = int(S.y * 0.5);
  if (S.y - 2.0 * float(kf) > 0.0) {
    vec4 N = u_smkN[kf];
    float hp = max(0.0, y - N.y);
    smkSw = sin(hp * 0.11 - u_et * 0.7 + N.w) * 0.12 * hp;
    smkHot = min(1.3, u_smkP[kf].z) * (0.26 + 0.95 * exp(-hp / (9.0 * N.z)));
    smkVol = 1.0 - 0.32 * (x - N.x - smkSw) / ((2.4 + 0.44 * min(hp, ${f(PLUME_W)})) * N.z);
    float iq = 1.0 / (${f(SMOKE.JQ)} * N.z);
    float R = hp + ${f(JET_CONE)} * N.z;
    float u = ${f(SMOKE.JET)} * sqrt(N.z);
    float ph = u_flow.z + 0.37 * float(kf) + 0.4 * sin((y - N.y) * 0.09 + N.w);
    for (int i = 0; i < 3; i++) {
      float q = ph + float(i) / 3.0;
      float n = floor(q);
      float age = (q - n - 0.5) * ${f(SMOKE.JT)};
      float r = abs(2.0 * (q - n) - 1.0);
      vec2 g = smkGen(int(n) + int(u_flow.w), i);
      smkJ[i] = vec4(max(0.12, 1.0 - (u * age) / R) * iq, g.x + 57.0 * float(kf), g.y - u * age * iq, r * r * r);
    }
  }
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
    float s6 = pow(sc, 0.6);
    float up = 1.0 - max(h, 0.0) / (${f(JET_CORE)} * s6);
    if (h < -1.0 || h > H || up <= 0.0) continue;
    float hp = max(h, 0.0);
    float w = (1.6 + 0.42 * min(hp, ${f(PLUME_W)})) * s6;
    // 同上：先用左右擺的上限（0.12 × hp）篩，結果一樣
    if (abs(x - C.x) > w + 0.12 * hp) continue;
    float seed = u_volc2[k].w;
    float dx = x - C.x - sin(hp * 0.11 - t * 0.7 + seed) * 0.12 * hp;
    if (abs(dx) > w) continue;
    float core = 1.0 - abs(dx) / w;
    // 底下燒紅的那一段（env.ts 的 jetAt）；上面的黑煙在 smokeAt
    float n = vnoise2(dx * 0.45 / pow(sc, 0.5), (h - t * 9.0) * 0.22, 79 + int(seed));
    float val = C.z * core * sqrt(core) * up * up * (0.35 + 1.1 * n) * 1.5;
    sum += val;
    if (val > best) {
      best = val;
      m = M_EMBER;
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

/** 打撈箱（env.ts 的 crateAt）：每一個的樣子，取最亮的 */
float crateAt(float x, float y, out int m) {
  m = 0;
  float best = 0.0;
  for (int k = 0; k < NCRATE; k++) {
    if (k >= u_nCrate) break;
    float dx = x - u_crate[k].x;
    float dy = y - u_crate[k].y;
    float ax = abs(dx);
    if (ax > ${f(CRATE_R - CRATE_LAMP)} || dy > ${f(CRATE_R)} || dy < ${f(-CRATE_H)}) continue;
    float v = 0.0;
    int mm = 0;
    float ay = abs(dy);
    float ly = dy - ${f(CRATE_LAMP)};
    float d = sqrt(dx * dx + ly * ly);
    float bl = blink(u_et, 1.8, 0.25, u_crate[k].z);
    if (ax < ${f(CRATE_W)} && ay < ${f(CRATE_H)}) {
      float e = max(0.16, 0.7 * u_emps);
      bool rim = ax > ${f(CRATE_W)} - e || ay > ${f(CRATE_H)} - e || abs(ay * ${f(CRATE_W / CRATE_H)} - ax) < 0.8 * e;
      v = rim ? 0.55 : 0.2;
      mm = rim ? M_LOOT : M_HULL_RUST;
    } else if (d < 0.3 + 0.4 * u_emps) {
      v = 0.3 + 0.9 * bl;
      mm = M_LOOT;
    } else if (ax < max(0.06, 0.5 * u_emps) && dy > 0.0 && dy < ${f(CRATE_LAMP)}) {
      v = 0.35;
      mm = M_HULL;
    } else if (d < ${f(CRATE_R - CRATE_LAMP)}) {
      float q = 1.0 - d / ${f(CRATE_R - CRATE_LAMP)};
      v = 0.5 * bl * q * q;
      mm = M_LOOT;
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
  float age = u_goal.z;
  float bl = age < 0.0 ? blink(t, 1.4, 0.3, 0.0) : 0.3;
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
  if (age >= ${f(MARK_T)}) return v;
  float ph = age < 0.0 ? fract(t / 2.8) : age / ${f(MARK_T)};
  float R = 2.0 + (age < 0.0 ? 26.0 : ${f(MARK_R)}) * ph;
  if (abs(d - R) < (age < 0.0 ? 0.45 : 1.0) + 0.6 * mps) {
    float pv = (age < 0.0 ? 0.45 : 1.1) * (1.0 - ph);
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
    float gv = age < 0.0 ? 0.26 : 1.0 - ph;
    if ((age >= 0.0 || fract(ang * (12.0 / TAU) + t * 0.05) < 0.55) && v < gv) {
      v = gv;
      m = M_BEACON;
    }
  }
  return v;
}
`

/** 終點的船塢閘門（level/home.ts 的 bare、age、homeAt、gateLeaf，公式要一樣）：回傳亮度、材質（0 = 什麼都沒有） */
const HOME_AT = (() => {
  const H = HOME
  return `
float gateSeam(float v) { return ${f(H.TOOTH)} * clamp(2.6 * (4.0 * abs(fract(v / ${f(H.PITCH)}) - 0.5) - 1.0), -1.0, 1.0); }
float gateHole(float v) { return ${f(H.OW1)} + ${f(H.OW - H.OW1)} * clamp((v - ${f(H.KINK)}) / 2.0, 0.0, 1.0) - max(0.0, v - ${f(H.OH - H.OCUT)}); }
bool gateLeaf(float u, float v, float g) {
  return v >= 0.0 && v < ${f(H.OH)} && abs(u) < gateHole(v) && abs(u - gateSeam(v)) > ${f(H.SLIDE)} * mod(g, ${f(GATE_IN)});
}
float gateTube(float q) { return 0.2 + 0.42 * max(0.0, 1.0 - (q - 0.35) * (q - 0.35) * 1.6); }
float gateDrip(float u) { return 3.4 * max(0.0, vnoise2(u * 1.7, 7.5, 177) - 0.5); }
float gateMud(float u) { return 1.1 * vnoise2(u * 0.45, 0.5, 176) - 0.25; }
float gateBulb(int k, int side, float t) {
  float h = hash2(k, side, 174);
  return h < 0.4 ? 0.0 : h > 0.88 && hash2(k + 31 * side, int(floor(2.5 * t)), 175) < 0.4 ? 0.25 : 1.0;
}
// 剛做好的樣子
float homeBare(float u, float v, float t, float mps, float gate, out int m) {
  m = 0;
  if (abs(u) > ${f(H.RX)} || v < ${f(H.Y0)} || v > ${f(H.Y1)}) return 0.0;
  float e = 0.55 * mps;
  float a = abs(u);
  float g = mod(gate, ${f(GATE_IN)});
  bool moving = g > 0.0 && g < 1.0;
  int sig = moving ? M_EMBER : g > 0.0 || gate >= ${f(GATE_IN)} ? M_NAV_G : M_NAV_R;
  float sigV = moving ? 0.25 + 0.75 * blink(t, 0.7, 0.35, 0.0) : 0.8;
  float hw = gateHole(v);
  m = M_HULL;
  if (v >= 0.0 && v < ${f(H.OH)} && a < hw) {
    // 門洞裡面
    if (min(hw - a, ${f(H.OH)} - v) < 0.35) return 0.07;
    if (v < gateMud(u)) { m = M_DEBRIS; return 0.24; }
    // 門栓
    float bl = ${f(H.BOLT_L)} * (1.0 - min(1.0, 7.0 * g));
    if (bl > 0.05 && a < bl) {
      float k = floor((v - ${f(H.BOLT_V)}) / ${f(H.BOLT_D)} + 0.5);
      float dv = abs(v - ${f(H.BOLT_V)} - ${f(H.BOLT_D)} * k);
      if (k >= 0.0 && k < 3.0 && dv < ${f(H.BOLT_R + 0.2)}) {
        if (dv > ${f(H.BOLT_R)} || a > bl - 0.2) return 0.06;
        return a > bl - 0.75 ? 0.85 : 0.35 + 0.4 * (1.0 - dv / ${f(H.BOLT_R)});
      }
    }
    float s = u - gateSeam(v);
    float ds = abs(s) - ${f(H.SLIDE)} * g;
    if (ds > 0.0) {
      // 門板（前面掛著門楣上垂下來的鏽）
      if (${f(H.OH)} - v < gateDrip(u)) { m = M_HULL_RUST; return 0.3; }
      if (ds < max(0.2, 1.5 * e)) return g > 0.0 ? 0.85 : 0.05;
      if (ds < ${f(H.HAZ)}) {
        if (fract((v + ds) / 1.6) < 0.5) { m = M_LOOT; return 0.52; }
        return 0.06;
      }
      if (ds < ${f(H.HAZ + 0.28)}) return 0.62;
      float q = fract(v / ${f(H.RIB)}) * ${f(H.RIB)};
      if (q < 0.4) return 0.6;
      if (q < 0.75) return 0.07;
      float c = ds - ${f(H.HAZ)};
      if (abs(fract(c / 2.6) - 0.5) * 2.6 < max(0.09, 0.8 * e)) return 0.1;
      if (q > 3.5 && q < 3.9 && abs(fract(c / 0.65) - 0.5) < 0.22 && hash2(int(floor(c / 0.65)), int(floor(v / ${f(H.RIB)})) + (s > 0.0 ? 9 : 0), 179) > 0.35) return 0.55;
      return 0.26 + 0.05 * q;
    }
    // 船塢裡面
    float L = min(1.0, 3.0 * g);
    float pv = (v - ${f(H.VP)}) / (v > ${f(H.VP)} ? ${f(H.OH - H.VP)} : ${f(H.VP)});
    float pu = a / ${f(H.OW)};
    float r = max(pu, abs(pv));
    if (r < 0.2) { m = M_PORT; return L * (abs(fract(v / 0.8) - 0.5) < 0.12 ? 0.28 : 0.56); }
    float z = 1.0 / r;
    if (pv > pu && pu < 0.16 * r) {
      float b = fract(1.5 * z) < 0.7 ? gateBulb(int(floor(1.5 * z)), 5, t) : 0.0;
      if (b <= 0.0) return L * 0.12;
      m = M_LAMP;
      return L * 0.7 * b;
    }
    if (fract(1.5 * z + 0.2) < 0.26) return L * (0.24 + 0.2 * (1.0 - r));
    if (-pv > pu && abs(pu / r - 0.5) < 0.07) return L * 0.32;
    if (abs(pv) <= pu) m = M_PORT;
    return L * (0.09 + 0.21 * (1.0 - r));
  }
  // 門框
  float outw = v < 2.2 ? ${f(H.FOOT)} : max(${f(H.W)}, ${f(H.FOOT)} - 1.2 * (v - 2.2));
  float D = min(outw - max(0.0, v - ${f(H.TOP - H.CUT)}) * 0.9 - a, ${f(H.TOP)} - v) - 2.4 * max(0.0, vnoise2(u * 0.8, v * 0.8, 178) - 0.62);
  if (v >= 0.0 && D > 0.0) {
    float di = max(a - hw, v - ${f(H.OH)});
    if (di < 0.32) return 0.72;
    if (di < 0.95) return 0.09;
    if (di < 1.2) return 0.5;
    if (di < 1.75 && v > 1.2) {
      float p = (v > ${f(H.OH)} ? u : v) / 1.5;
      float k = di > 1.32 && di < 1.68 && fract(p) < 0.62 ? gateBulb(int(floor(p)), v > ${f(H.OH)} ? 2 : u > 0.0 ? 1 : 0, t) : 0.0;
      if (k > 0.0) { m = sig; return sigV * k; }
      return 0.12;
    }
    if (D < max(0.26, 2.0 * e)) return 0.7;
    // 柱子上的百葉、圓燈、檢修的蓋子
    float c = a - 12.7;
    if (u < 0.0 && abs(c) < 1.2 && v > 9.4 && v < 13.4) return fract(v / 0.66) < 0.5 ? 0.55 : 0.05;
    if (u > 0.0 && v > 9.0 && v < 13.6) {
      float dv = v < 11.3 ? v - 10.1 : v - 12.5;
      float q = sqrt(c * c + dv * dv);
      if (q < 0.6 && v >= 11.3) return 0.08;
      if (q < 0.6) { m = sig; return sigV; }
      if (q < 0.9) return 0.6;
    }
    if (abs(c) < 1.3 && v > 3.2 && v < 7.0) {
      if (abs(c) > 1.3 - max(0.12, e) || v < 3.35 || v > 6.85) return 0.52;
      return abs(c + 0.7) < 0.14 && v > 4.4 && v < 5.8 ? 0.75 : 0.2;
    }
    // 接縫、鏽
    if (v < ${f(H.OH)} && abs(a - 11.0) < max(0.1, 0.8 * e)) return 0.08;
    float j = v - (v > 14.6 ? (v > 18.6 ? 18.6 : 14.6) : v > 8.2 ? 8.2 : 2.6);
    if (j >= 0.0 && j < 0.24) return 0.08;
    if (j < 0.0 && j > -0.24) return 0.5;
    float rust = sin(5.3 * u) + sin(2.1 * u + 1.0);
    if (rust > 1.2 && fract((v + 1.1) / 5.2) > 0.75 - 0.25 * (rust - 1.2)) { m = M_HULL_RUST; return 0.26; }
    return 0.3 + 0.006 * v + (D < 1.0 ? 0.12 : 0.0);
  }
  // 門檻、引導燈
  if (v < 0.0 && v > -1.3 && a < ${f(H.FOOT + 0.6)}) {
    if (v > -0.3) return 0.66;
    float k = floor(a / 2.2);
    if (v < -0.5 && v > -1.0 && abs(a - 2.2 * k - 1.1) < 0.4) {
      float b = gateBulb(int(k), u > 0.0 ? 4 : 3, t);
      if (b <= 0.0) return 0.06;
      m = M_LAMP;
      return (0.25 + 0.75 * blink(t, 1.8, 0.2, 0.2 * k)) * b;
    }
    return 0.22;
  }
  // 地基
  if (v <= -1.3) {
    if (-1.3 - v < gateDrip(u) && a < ${f(H.FOOT)}) { m = M_HULL_RUST; return 0.26; }
    float p = abs(a - 9.0);
    if (p > 3.4 && p < 5.2) return p < 3.65 || p > 4.95 ? 0.42 : 0.24;
    if (p <= 3.4 && abs(fract((v + p) / 6.0) - 0.5) * 6.0 < 0.3) { m = M_HULL_RUST; return 0.24; }
    m = 0;
    return 0.0;
  }
  // 油壓桿
  float cv = (v - ${f(H.CYL_V)}) / ${f(H.CYL_R)};
  if (v > ${f(H.TOP)} && abs(cv) < 1.0) {
    if (a > ${f(H.CYL0)} && a < ${f(H.CYL1)}) return min(a - ${f(H.CYL0)}, ${f(H.CYL1)} - a) < 0.5 || abs(a - 8.8) < 0.3 ? 0.7 : gateTube(cv);
    float q = a - ${f(H.CYL0)} + ${f(H.ROD)} * (1.0 - 0.8 * g);
    if (q > 0.0 && a < ${f(H.CYL0)} && abs(cv) < (q < 0.6 ? 0.8 : 0.4)) return q < 0.6 ? 0.5 : 0.8;
  }
  // 兩邊的管子、電纜
  if (a > ${f(H.W - 0.2)}) {
    float p = v > 10.0 ? (v - 15.6) / 0.6 : (v - 5.0) / 0.95;
    if (abs(p) < 1.35) {
      if (fract(a / 2.8) < 0.16) return 0.6;
      if (abs(p) < 1.0) { m = v > 10.0 ? M_HULL_RUST : M_HULL; return gateTube(p); }
    }
    if (v > 2.0 && v < 18.6 && a < ${f(H.W + 1.1)}) {
      if (abs(fract(v / 5.0) - 0.5) < 0.12) return 0.5;
      if (abs(a - ${f(H.W + 0.55)}) < max(0.2, e)) return 0.32;
    }
  }
  // 管子底下垂下來的鏽、門框頂上積的泥
  if (a > ${f(H.W)} && ((v < 3.75 && 3.75 - v < gateDrip(u)) || (v > 10.0 && v < 14.8 && 14.8 - v < gateDrip(u)))) { m = M_HULL_RUST; return 0.26; }
  if (v >= ${f(H.TOP)} && a < 10.3 && v - ${f(H.TOP)} < gateMud(u)) { m = M_DEBRIS; return 0.26; }
  // 警示燈
  float du = a - ${f(H.WARN_U)};
  float dv = v - ${f(H.WARN_V)};
  float q = sqrt(du * du + dv * dv);
  if (q < 0.65 && u < 0.0) return 0.16;
  m = M_EMBER;
  if (q < 0.65) return moving ? 1.0 : 0.3;
  if (moving && u > 0.0 && q < 8.0 && abs(du * sin(5.0 * t) - dv * cos(5.0 * t)) < 0.3 + 0.16 * q && 0.42 * (1.0 - q / 8.0) > 0.02) return 0.42 * (1.0 - q / 8.0);
  // 光映在水裡
  float gx = max(0.0, a - 13.0);
  float gy = max(0.0, max(v - 22.0, -v));
  float k = 1.0 - sqrt(gx * gx + gy * gy) / 7.0;
  m = k > 0.0 ? M_BEAM : 0;
  return k > 0.0 ? (0.02 + 0.06 * g) * k * k : 0.0;
}
// 變舊：鏽、剝落的警示漆、補過的鋼板
float gateAge(float u, float v, float b, inout int m) {
  float pit = vnoise2(u * 1.1, v * 1.1, 173);
  float w = 0.5 * vnoise2(u * 0.2, v * 0.15, 171) + 0.3 * vnoise2(u * 1.9, v * 0.14, 172) + 0.2 * pit + 0.1 * clamp(1.0 - v / 7.0, 0.0, 1.0);
  float d = 9.0;
${PATCHES.map(([x, y, hx, hy]) => `  d = min(d, max(abs(u - ${f(x)}) - ${f(hx)}, abs(v - ${f(y)}) - ${f(hy)}));`).join('\n')}
  if (d <= 0.2) {
    m = M_HULL;
    if (d > -0.12) return fract((u + v) / 0.55) < 0.6 ? 0.5 : 0.16;
    if (w > 0.58) m = M_HULL_RUST;
    return w > 0.58 ? 0.2 : 0.33;
  }
  if (m == M_LOOT) {
    if (w <= 0.56 && pit <= 0.74) return 0.72 * b;
    m = M_HULL_RUST;
    return 0.12 + 0.14 * pit;
  }
  float r = clamp((w - 0.515) / 0.16, 0.0, 1.0);
  if (r > 0.3) m = M_HULL_RUST;
  return (b * (0.82 - 0.3 * r) + 0.05 * r) * (w > 0.7 ? 0.55 : 1.0);
}
float homeAt(float u, float v, float t, float mps, float gate, out int m) {
  float b = homeBare(u, v, t, mps, gate, m);
  if (m != M_HULL && m != M_HULL_RUST && m != M_LOOT) return b;
  if (v < 0.0 || v >= ${f(H.OH)} || abs(u) >= gateHole(v)) return gateAge(u, v, b, m);
  float g = mod(gate, ${f(GATE_IN)});
  float s = u - gateSeam(v);
  if (abs(s) > ${f(H.SLIDE)} * g) return gateAge(u - (s > 0.0 ? ${f(H.SLIDE)} : ${f(-H.SLIDE)}) * g, v, b, m);
  return g < 0.15 ? gateAge(u, v, b, m) : b;
}
`
})()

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
uniform ivec2 u_e0; // 第 0 欄、第 0 列是哪個地形格（從第 kBase 欄的左邊、第 jBase 排的下面算）
out vec4 o;

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int g = u_e0.x + p.x;
  int b = u_e0.y + p.y;
  o = vec4(0.0, 1e9, 0.0, 0.0);
  if (g < 0) return;
  int kr = g / CHUNK;
  int a = g - kr * CHUNK;
  if (!terrOn(kr, b)) return;
  vec4 T = terrAt(kr, a, b);
  // 岩壁表面（SKIN 以內）才記回波
  if (T.r > 0.35 || T.r < -SKIN) return;
  // 礦石：回波只有一半、消散得非常快（照 ORE_FADE 倍的時間褪：誰比較亮、輸出的「過了幾秒」都照這個算）
  bool ore = T.a > 1.5 && T.a < 2.5;
  float fade = ore ? ORE_FADE : 1.0;
  float xr = (float(g) + 0.5) * TEX - u_xoff;
  float y = u_yBase + (float(b) + 0.5) * TEX;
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
export const LIGHT_FRAG = HEAD + consts() + NOISE + ENV_U + ZONE_W + ENV_CELL + `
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

/**
 * zone：每一格的黑煙、離前景冰牆的洞緣幾公尺。畫面附近沒有煙也沒有冰牆的時候整步跳過。
 * 不跟 light 一起輸出：A10 以前的 iPhone、iPad 一次最多輸出 256 位元（兩張 RGBA32F），超過就畫不出來
 */
export const ZONE_FRAG = HEAD + consts() + NOISE + ENV_U + ZONE_W + SMOKE_CELL + WALL_CELL + `
uniform float u_mps;
uniform float u_y0;
layout(location = 0) out vec4 oSmk; // 這一格的黑煙（smokeCell）
layout(location = 1) out vec2 oIce; // 這一格離前層、後層的洞緣幾公尺（wallAt）

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  float x = (float(c.x * SX) + float(SX) * 0.5) * u_mps;
  float y = u_y0 - (float(c.y * SY) + float(SY) * 0.5) * u_mps;
  if (u_smoky) zoneSmoke(x, y);
  oSmk = u_smoky ? smokeCell(x, y) : vec4(0.0);
  oIce = u_walled ? vec2(wallAt(0, x, y), wallAt(1, x, y)) : vec2(0.0);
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
uniform vec4 u_subCrack[${CRACKS}]; // 破洞、船底的裂縫：u、v、半長（0 = 沒有）、焊好了沒（1 = 焊道）
uniform float u_subZap;  // 船殼上的電弧（0～1）
uniform vec2 u_subWear;  // 船殼、船底多爛（0～1，World.dent、World.belly）
uniform int u_zapK;      // 電弧換到第幾個形狀（floor(t × ZAP_HZ)，CPU 先算好：float 的 t 剛好在整數邊上的時候兩邊才會一樣）
uniform sampler2D u_tab; // SubSprite 的表：亮度、材質（朝右、朝左、翻過去朝右、翻過去朝左各 nv 列）
uniform ivec2 u_tabN;    // 一張表幾格（nu、nv）
uniform float u_tabRes;
uniform float u_subT;    // 世界的時間（燈閃爍）
uniform float u_pingAge; // 最近一次 ping 過了多久
uniform float u_sonar;   // 聲納能不能發（SubPose.sonar：1 可以、0 發不出去，聲納罩暗掉）
uniform bool u_auto;     // 自動聲納開著沒有（SubPose.auto：指揮塔上的聲納燈自動綠、手動紅）
uniform bool u_lightOn;
uniform bool u_power;    // 有沒有電（過熱停機的時候沒有：艙裡的燈、聲納燈、閃光燈全暗，天線頂的紅燈快閃求救）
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
    m = u_auto ? M_NAV_G : M_NAV_R;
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

/** 第 i 條裂縫（sub.ts 的 crack）：裂開的時候中間黑的、上緣亮的；焊好了一條焊道 */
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
  if (m == M_HULL || m == M_HULL_RUST) {
    // sub.ts 的 wearAt：船底的損傷只在下緣
    float w = u_subWear.x;
    if (v < ${f(BELLY_V)}) w = max(w, u_subWear.y * min(1.0, (${f(BELLY_V)} - v) / ${f(BELLY_FADE)}));
    if (w > ${f(WEAR_SCR)}) subWear(u, v, w, mps, val, m);
  }
  if (u_subIce > 0.0) {
    float n = vnoise2(u * 0.45, v * 0.8, 31) * 0.75 + vnoise2(u * 1.7, v * 2.2, 33) * 0.25;
    if (n < u_subIce * 1.2 - 0.1) {
      float edge = u_subIce * 1.2 - 0.1 - n < 0.04 ? 0.18 : 0.0;
      val = 0.38 + 0.45 * min(1.2, val) + edge;
      m = M_ICE;
    }
  }
  for (int i = 0; i < ${CRACKS}; i++) subCrack(i, u, v, mps, val, m);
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
  if (u_subIce <= 0.0 && u_subSnag <= 0.0 && u_subHole.x <= 0.0 && u_subZap <= 0.0 && u_subCrack[0].z <= 0.0 && u_subCrack[1].z <= 0.0 && u_subCrack[2].z <= 0.0 && max(u_subWear.x, u_subWear.y) <= ${f(WEAR_SCR)}) return hit;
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

/** 夢沒有醒：燒著的假地形（level/curseskin.ts 的 CurseSkin，公式要一樣）。X、Y 離這一段的中間幾公尺 */
const CURSE_AT = `
uniform vec4 u_cu[3]; // curseskin.ts 的 curseOf
/** 在假的岩石裡多深（負的是水裡） */
float curseDeep(float X, float Y) {
  int S = int(u_cu[0].w);
  float n = ${f(LUMP[0][2])} * vnoise2(X / ${f(LUMP[0][0])}, Y / ${f(LUMP[0][1])}, S) + ${f(LUMP[1][2])} * vnoise2(X / ${f(LUMP[1][0])}, Y / ${f(LUMP[1][1])}, S + 1) +
    ${f(LUMP[2][2])} * (1.0 - abs(2.0 * vnoise2(X / ${f(LUMP[2][0])}, Y / ${f(LUMP[2][1])}, S + 2) - 1.0)) + ${f(LUMP[3][2])} * vnoise2(X / ${f(LUMP[3][0])}, Y / ${f(LUMP[3][1])}, S + 1);
  vec2 a = vec2(X / ${f(CK.ROOM[0])}, Y / ${f(CK.ROOM[1])});
  vec2 b = vec2((X - u_cu[2].x) / ${f(CK.SPOT[0])}, (Y - u_cu[2].y) / ${f(CK.SPOT[1])});
  float o = min((sqrt(dot(a, a)) - 1.0) * ${f(CK.ROOM[1])}, (sqrt(dot(b, b)) - 1.0) * ${f(CK.SPOT[0])});
  if (X * u_cu[1].x + Y * u_cu[1].y > 0.0) o = min(o, abs(X * u_cu[1].y - Y * u_cu[1].x) - ${f(CK.ROAD)});
  return min(${f(CK.M)} * (n - ${f(CK.CUT)}), o + ${f(CK.ROUGH)} * (n - ${f(CK.MEAN)})) + u_cu[1].z;
}
/** 一絲一絲往上竄 */
float curseHair(float x, float Y, float c, float flow, int S) {
  return 0.42 + sst(0.12, 0.85, 0.55 * vnoise2(x / 0.5 + 1.2 * c, Y / 3.2 - 2.6 * flow, S + 9) + 0.45 * c);
}
/** 岩壁上的火 */
float curseWall(float X, float Y, float d, float down, float flow, int S) {
  float e = vnoise2(X / 7.0, Y / 9.0 - 1.1 * flow, S + 7) - 0.5;
  float x = X + 3.0 * e + 0.3 * sin(0.8 * Y - 5.0 * flow + 0.3 * X);
  float c = vnoise2(x / 1.9, Y / 4.2 - 1.9 * flow, S + 8);
  float b = vnoise2(x / 4.6, Y / 11.0 - 1.1 * flow, S + 4);
  float near = exp(-d / 4.0) * (1.0 - 0.75 * sst(-0.2, 0.4, down));
  float heat = sst(0.57 - 0.34 * near, 1.0 - 0.36 * near, 0.6 * b + 0.4 * c) * (0.4 + 0.46 * near);
  return heat <= 0.0 ? 0.0 : heat * curseHair(x, Y, c, flow, S);
}
/** 一層火舌：多寬、最高幾公尺，長短換得多快，邊上多燙、中間再燙多少、多深到中間的溫度 */
float curseLick(int l, float wide, float tall, float rate, float cool, float hot, float deep, float x, float h, float cut, float flow, int S, float heat) {
  if (heat >= cool + hot) return heat;
  float a = x / wide + 0.37 * float(l + 1);
  float n = floor(a);
  float s = rate * flow + 9.0 * hash2(int(n), 5, S + 10 + l);
  float i = floor(s);
  float q0 = hash2(int(n), int(i), S + 20 + l);
  float w = s - i;
  float q = q0 + (hash2(int(n), int(i) + 1, S + 20 + l) - q0) * w * w * (3.0 - 2.0 * w);
  float y = h / (tall * (0.25 + 0.2 * q + 0.95 * q * q));
  float z = (y < 1.0 ? (1.0 - y) * (1.2 + 0.3 * y - 0.9 * y * y) : 1.0 - y) - abs(2.0 * (a - n) - 1.0) - (l == 0 ? 0.5 : 1.0) * cut;
  float from = l == 0 ? -0.15 : 0.0;
  return z > from ? max(heat, cool + hot * sst(from, deep, z)) : heat;
}
/** 水裡的火：d1、d2 是往下 span、2 span 公尺的地方多深 */
float curseFire(float X, float Y, float d, float d1, float d2, float span, float flow, int S) {
  float h = -1.0;
  if (d1 > 0.0) h = (span * -d) / (d1 - d);
  else if (d2 > 0.0) h = span * (1.0 - d1 / (d2 - d1));
  if (h < 0.0 && d < ${f(-CK.RIM[0] - CK.RIM[1])}) return 0.0;
  float e = vnoise2(X / 7.0, Y / 9.0 - 1.1 * flow, S + 7) - 0.5;
  float up = h < 0.0 ? 0.0 : min(h, 9.0);
  float x = X + up * 0.9 * e + 0.3 * sin(0.8 * Y - 5.0 * flow + 0.3 * X) * min(1.0, up / 3.0);
  float c = vnoise2(x / 1.9, Y / 4.2 - 1.9 * flow, S + 8);
  float heat = max(0.0, 0.7 * (1.0 + d / (${f(CK.RIM[0])} + ${f(CK.RIM[1])} * c)));
  if (h >= 0.0) {
    heat = max(heat, 0.85 - h);
    float g = min(1.0, h / 8.0);
    float cut = 0.5 * (c - 0.3) * sst(0.1, 0.8, g) + 0.5 * e * g;
${LICKS.map((L, l) => `    heat = curseLick(${l}, ${L.map(f).join(', ')}, x, h, cut, flow, S, heat);`).reverse().join('\n')}
  }
  return heat <= 0.0 ? 0.0 : heat * curseHair(x, Y, c, flow, S);
}
/** 火星 */
float curseSpark(float X, float Y, float flow, int S, float mps) {
  float a = (X + 1.2 * sin(0.35 * Y + 0.9 * flow)) / ${f(CK.SPARK[0])};
  float b = (Y - ${f(CK.RISE)} * flow) / ${f(CK.SPARK[1])};
  int i = int(floor(a));
  int j = int(floor(b));
  float h = hash2(i, j, S + 30);
  if (h >= ${f(CK.P)}) return 0.0;
  float dx = (fract(a) - 0.2 - 0.6 * hash2(i, j, S + 31)) * ${f(CK.SPARK[0])};
  float dy = (fract(b) - 0.2 - 0.6 * hash2(i, j, S + 32)) * ${f(CK.SPARK[1])};
  float q = 1.0 - sqrt(dx * dx + 0.4 * dy * dy) / max(1.2 * mps, ${f(CK.DOT)} * (0.6 + h / ${f(CK.P)}));
  return q > 0.0 ? 0.35 + 0.8 * q : 0.0;
}
/** 蓋掉真的岩壁、波前（這個取樣點還沒燒開的話不動） */
void curseAt(float x, float y, float mps, inout float v, inout int m, inout int obj) {
  float X = x + u_cu[0].x;
  float Y = y - u_cu[0].y;
  int S = int(u_cu[0].w);
  float flow = u_cu[1].w;
  float e = 1.0;
  if (u_cu[0].z < ${f(1 + CK.EDGE)}) {
    float r = min(1.0, sqrt(X * X + Y * Y) / ${f(CK.FAR)});
    e = u_cu[0].z - (${f(CK.TORN)} * vnoise2(X / ${f(CK.BURN[0])}, Y / ${f(CK.BURN[1])}, S + 3) + ${f(1 - CK.TORN)} * (1.0 - r));
    if (e <= 0.0) return;
  }
  float span = max(1.0, floor(${f(0.5 * CK.TALL)} / mps + 0.5)) * mps;
  float d = curseDeep(X, Y);
  float d1 = curseDeep(X, Y - span);
  float heat;
  if (obj != OBJ_WATER) {
    v = 0.0;
    m = M_WATER;
  }
  if (d > 0.0) {
    heat = max(0.8 - 1.9 * d, curseWall(X, Y, d, (d1 - d) / span, flow, S));
    v = 0.03 + 0.09 * vnoise2(X / 1.2, Y / 0.9, S + 6);
    m = M_BASALT;
  } else {
    // 往下找得到岩壁才要看更下面那一截
    heat = curseFire(X, Y, d, d1, d1 > 0.0 ? 0.0 : curseDeep(X, Y - 2.0 * span), span, flow, S);
  }
  if (d > -0.6 && d < ${f(CK.SKIN)}) {
    for (int k = 0; k < NP; k++) {
      if (k >= u_np) break;
      vec4 P = u_ping[k];
      if (P.w < 0.5) continue;
      float dx = x - P.x;
      float dy = y - P.y;
      float age = P.z - sqrt(dx * dx + dy * dy) / SPEED;
      if (age >= 0.0) heat += 0.8 * exp(-age / ${f(CK.FLARE)}) * (1.0 - max(0.0, d) / ${f(CK.SKIN)});
    }
  }
  if (d <= 0.0) heat = max(heat, curseSpark(X, Y, flow, S, mps));
  if (e < ${f(CK.EDGE)}) heat = max(heat, 1.3 * (1.0 - e / ${f(CK.EDGE)}));
  if (heat > 0.04) {
    float g = 0.05 + 1.15 * heat;
    if (g > v) {
      v = g;
      m = ${FIRE_HUE.slice(0, -1).map(([to, mat]) => `heat < ${f(to)} ? ${mat} : `).join('')}${FIRE_HUE[FIRE_HUE.length - 1][1]};
    }
  }
  obj = OBJ_WATER;
}
`

export const FIELD_FRAG = HEAD + consts() + NOISE + PINGS + TERRAIN + SUB + ENV_U + ENV_FIELD + HOME_AT + CLIFF + CURSE_AT + `
uniform float u_mps;
uniform float u_y0;
uniform sampler2D u_light; // 每一格的探照燈
uniform sampler2D u_echo;  // 每個地形格的回波：多強、打到以後幾秒
uniform ivec2 u_e0;
uniform ivec2 u_eN;
uniform ivec2 u_gBase;     // 第 kBase 塊第 0 欄、第 jBase 排第 0 列是第幾個地形格（雜湊用）
uniform vec2 u_lampP;      // 燈頭（離畫面左邊幾公尺、y）
uniform vec2 u_nb11;       // 岩石紋理的雜訊座標（x × 1.1）：畫面左邊的整數、小數部分
uniform vec2 u_nb35;       // 岩層的雜訊座標（x × 0.035）
uniform vec2 u_nbChg;      // 帶電礦石的礦脈雜訊座標（x × CHG_VEIN）
uniform bool u_chg;        // 畫面附近有沒有帶電的礦石（沒有的話表面不用查是哪一種岩石）
uniform int u_chgK;        // 火花擲到第幾次（floor(t × CHG_HZ)，CPU 先算好）
uniform vec4 u_nbPl;       // 電漿的兩個雜訊的 x 座標（畫面左邊）：x × PL_K + t × PL_DRIFT、x × PL_K 的整數、小數部分（t 很大的時候 float 不夠準，CPU 先拆好）
uniform vec2 u_plY;        // 電漿第二個雜訊往上滑了多少（-t × PL_DRIFT）的整數、小數部分
uniform float u_wf;        // 波前多厚
uniform vec4 u_cry;        // 千眼的小孩叫了一聲：x（離畫面左邊幾公尺）、y、傳到幾公尺、多亮（0 = 沒有）
uniform bool u_kin;        // 有小孩幫忙傳出去的聲納（沒有的話不用一個一個 ping 看）
uniform int u_nLume;
uniform vec4 u_lume[NLUME]; // 發光的路標：x（離畫面左邊幾公尺）、y、半徑、是千眼的育嬰房的話有多濃（不是的話 0）
uniform bool u_nest;        // 其中有育嬰房：海水裡還有光暈、觸鬚
uniform float u_lumeK;      // 看得到幾成（render.ts 的 lumeK：眼睛適應黑暗了多少）
uniform vec2 u_nbLume;      // 路標雜訊的 x 座標（畫面左邊 × LUME_K）的整數、小數部分
uniform bool u_icy;         // 畫面附近有沒有冰
uniform float u_iceU;       // 畫面左邊在冰的切面圖樣的第幾欄（對圖樣的寬取餘數）
uniform sampler2D u_relief; // 煙團、冰的切面的圖樣（core/level/relief.ts）
uniform bool u_dark;        // 解夢：外面的世界全黑了，只畫船（level/dreamskin.ts 的 DreamFrame.dark）
out vec4 o; // 亮度、材質 + 32 × 是什麼東西

/** 打撈箱的燈照到的岩石多亮（env.ts 的 crateLit）：n 是往外的法向量，ca、cb 是地形格（顆粒用） */
float crateLit(float x, float y, float ds, vec2 n, int ca, int cb) {
  float best = 0.0;
  for (int k = 0; k < NCRATE; k++) {
    if (k >= u_nCrate) break;
    float dx = u_crate[k].x - x;
    float dy = u_crate[k].y + ${f(CRATE_LAMP)} - y;
    float d2 = dx * dx + dy * dy;
    if (d2 >= ${f(CRATE_LIT * CRATE_LIT)}) continue;
    float q = 1.0 - d2 / ${f(CRATE_LIT * CRATE_LIT)};
    float face = ${f(CRATE_SIDE)} + (${f(1 - CRATE_SIDE)} * (n.x * dx + n.y * dy)) / max(0.1, sqrt(d2));
    best = max(best, (${f(CRATE_DIM)} + ${f(CRATE_FLASH)} * blink(u_et, 1.8, 0.25, u_crate[k].z)) * q * q * face);
  }
  if (best <= 0.0) return 0.0;
  return best * (1.0 + ds / ${f(CRATE_SKIN)}) * (0.5 + float(hashU(ca, cb, 29) >> 22u) / 1023.0);
}

/** 在第 n 圈裡面幾成（render.ts 的 lumeIn） */
/** 千眼的小孩的聲音（render.ts 的 kinRing）：離圓心 d 公尺的地方，圈傳到 R 公尺、多亮、後面那圈剩幾成 */
void kinRing(float d, float R, float A, float two, inout float v, inout int m) {
  float u = (d - R) / u_wf;
  float q = u + ${f(CRY.GAP)} / u_wf;
  float fv = A * (exp(-u * u) + two * exp(-q * q));
  if (fv < 0.004) return;
  float before = v;
  v = before + fv;
  if (fv > 0.05 && fv > before * 0.6) m = M_BEAST_GLOW;
}
/** 牠撞到岩壁叫的、幫忙傳出去的聲納（render.ts 的 RELAY）：k 是海水 1、岩石暗一點 */
void cryAt(float x, float y, float k, inout float v, inout int m) {
  if (u_cry.w >= 0.005) {
    float dx = x - u_cry.x;
    float dy = y - u_cry.y;
    kinRing(sqrt(dx * dx + dy * dy), u_cry.z, k * u_cry.w, ${f(CRY.SECOND)}, v, m);
  }
  if (!u_kin) return;
  for (int p = 0; p < NP; p++) {
    if (p >= u_np) break;
    vec4 P = u_ping[p];
    float R = P.z * SPEED;
    if (P.w < 1.5 || R <= ${f(RELAY.GAP)} || R >= ${f(KIN_R)}) continue;
    float dx = x - P.x;
    float dy = y - P.y;
    kinRing(sqrt(dx * dx + dy * dy), R - ${f(RELAY.GAP)}, k * ${f(RELAY.V)} * min(1.0, (${f(KIN_R)} - R) / ${f(RELAY.FADE)}), 0.0, v, m);
  }
}

float lumeIn(vec4 L, float x, float y) {
  float dx = x - L.x;
  float dy = y - L.y;
  float q = dx * dx + dy * dy;
  return q < L.z * L.z ? sst(L.z, L.z * (1.0 - LUME_EDGE), sqrt(q)) : 0.0;
}

/** 育嬰房整條一起呼吸：現在多亮（render.ts 的 nestK） */
float nestK() {
  return ${f(NEST.V)} * (${f(NEST_K[0])} + ${f(NEST_K[1])} * u_lumeK) * (${f(1 - NEST.BREATH[1])} + ${f(NEST.BREATH[1])} * sin(${f(NEST.BREATH[0])} * u_subT));
}

/** 岩石表面發光的路標（render.ts 的 lumeAt；負的是育嬰房的黏液）：ca、cb 是地形格（雜湊用） */
float lumeAt(float x, float y, float ds, int ca, int cb) {
  float w = 0.0;
  float kin = 0.0;
  for (int n = 0; n < NLUME; n++) {
    if (n >= u_nLume) break;
    vec4 L = u_lume[n];
    float q = lumeIn(L, x, y);
    if (L.w > 0.0) kin = max(kin, q * L.w);
    else w = max(w, q);
  }
  if (ds <= -LUME_SKIN) w = 0.0;
  if (w <= 0.0 && kin <= 0.0) return 0.0;
  uint h = hashU(ca, cb, 37) >> 22u;
  if (h >= ${NEST.DOT}u) return 0.0;
  float a = u_nbLume.y + x * LUME_K;
  float af = floor(a);
  float yy = y * LUME_K;
  float yf = floor(yy);
  float pn = vnoiseI(int(u_nbLume.x) + int(af), a - af, int(yf), yy - yf, 93);
  float pulse = 0.7 + 0.3 * sin(u_subT * LUME_PULSE + pn * 13.0);
  float v = 0.0;
  if (w > 0.0 && h < LUME_DOT) {
    v = LUME_V * u_lumeK * w * sst(LUME_PATCH, LUME_PATCH + 0.15, pn) * (1.0 + ds / LUME_SKIN) * (0.45 + 0.55 * float(h) / float(LUME_DOT)) * pulse;
  }
  if (kin > 0.0) {
    float p = ${f(NEST.PATCH[0])} - ${f(NEST.PATCH[0] - NEST.PATCH[1])} * kin;
    float g = nestK() * (0.4 + 0.6 * kin) * sst(p, p + 0.2, pn) * (1.0 + ds / ${f(NEST.SKIN)}) * (0.4 + 0.6 * float(h) / ${f(NEST.DOT)});
    if (g > v) return -g;
  }
  return v;
}

/** 育嬰房的海水多亮：光暈、岩壁上長出來的觸鬚（render.ts 的 kelpAt）；N 是最近的岩壁朝哪裡 */
float kelpAt(float x, float y, float ds, vec2 N) {
  float kin = 0.0;
  for (int n = 0; n < NLUME; n++) {
    if (n >= u_nLume) break;
    if (u_lume[n].w > 0.0) kin = max(kin, lumeIn(u_lume[n], x, y) * u_lume[n].w);
  }
  if (kin <= 0.0) return 0.0;
  float z = 1.0 - ds / ${f(NEST.HALO)};
  int side = N.y < -${f(NEST.FLAT)} ? 0 : N.y > ${f(NEST.FLAT)} ? 1 : 2;
  float h = ds / (side == 2 ? abs(N.x) : abs(N.y));
  float a = side == 2 ? (y + ${f(NEST.DROOP)} * h * h) * LUME_K : u_nbLume.y + x * LUME_K;
  float af = floor(a);
  int c = int(af) + (side == 2 ? 0 : int(u_nbLume.x));
  float top = side == 0 ? ${f(NEST.LEN[0])} : side == 1 ? ${f(NEST.LEN[1])} : ${f(NEST.LEN[2])};
  float R = ${f(NEST.R)} + 0.3 * u_mps;
  float v = 0.0;
  for (int i = 0; i < 2; i++) {
    uint H = hashU(c, i, 43 + side + (N.x > 0.0 ? 3 : 0));
    float r1 = float((H >> 12u) & 1023u) / 1023.0;
    float ph = float((H >> 2u) & 1023u) / 1023.0;
    float len = top * kin * (${f(NEST.SHORT)} + ${f(1 - NEST.SHORT)} * r1 * r1);
    if (h > len + ${f(NEST.TIP)} * R) continue;
    float dx = abs((a - af - 0.5 * float(i) - 0.1 - 0.3 * float(H >> 22u) / 1023.0) / LUME_K - ${f(NEST.SWAY)} * h * sin(0.7 * u_subT + 6.283 * ph + 0.3 * h));
    if (dx > ${f(NEST.TIP)} * R) continue;
    if (h < len && dx < 0.03 + 0.5 * u_mps) v = max(v, ${f(NEST.LINE)});
    float p = h / ${f(NEST.STEP)} + ph;
    float b = floor(p);
    float dy = (p - b - 0.5) * ${f(NEST.STEP)};
    float d = (dx * dx + dy * dy) / (R * R);
    if (d < 1.0 && h < len) v = max(v, (1.0 - d) * (0.5 + 0.45 * sin(1.9 * u_subT - 1.1 * b + 6.283 * ph)));
    float e = (dx * dx + (h - len) * (h - len)) / (${f(NEST.TIP * NEST.TIP)} * R * R);
    if (e < 1.0) v = max(v, (1.0 - e) * (0.95 + 0.15 * sin(1.3 * u_subT + 6.283 * ph)));
  }
  return nestK() * (${f(NEST.HALO_V)} * kin * z * z + (0.45 + 0.55 * kin) * v);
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
  float ds = u_dark ? 0.0 : sdfAt(x, y);
  if (u_dark) {
    v = 0.0;
    m = M_WATER;
    obj = OBJ_WATER;
  } else if (ds >= 0.0) {
    v = wv;
    m = wv > 0.0 ? M_BEAM : M_WATER;
    obj = OBJ_WATER;
    // 育嬰房的光暈、觸鬚（render.ts 的 base）
    if (u_nest && ds < ${f(NEST.HALO)}) {
      float xl = x + u_xoff;
      float kf = floor(xl / CHUNK_M);
      int kr = int(kf);
      int b = int(floor((y - u_yBase) / TEX));
      if (terrOn(kr, b)) {
        float g = kelpAt(x, y, ds, terrAt(kr, min(CHUNK - 1, int(floor((xl - kf * CHUNK_M) / TEX))), b).gb);
        if (g > 0.01) {
          v = wv + g;
          if (g > wv * 0.6) m = M_BEAST_GLOW;
        }
      }
    }
    // 電漿：帶電的礦石外面 PL_R 公尺以內的海水，這一格的岩石種類也是帶電的（render.ts 的 base）
    if (u_chg && ds < PL_R) {
      float xl = x + u_xoff;
      float kf = floor(xl / CHUNK_M);
      int kr = int(kf);
      int b = int(floor((y - u_yBase) / TEX));
      if (terrOn(kr, b)) {
        int a = min(CHUNK - 1, int(floor((xl - kf * CHUNK_M) / TEX)));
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
    int b = int(floor((y - u_yBase) / TEX));
    int g = kr * CHUNK + a;
    bool on = terrOn(kr, b); // 沒有資料（還沒傳上來）、整塊都是岩石深處的：沒有法向量、回波
    float ev = 0.0;
    float age = 1e9;
    float face = 0.6;
    bool ice = false;
    bool ore = false;
    bool glint = false;
    bool chg = false;
    bool iced = false;
    vec2 lav = vec2(0.0);
    float crate = 0.0; // 打撈箱的燈照到的（env.ts 的 crateLit）
    if (on) {
      ivec2 e = ivec2(g - u_e0.x, b - u_e0.y);
      if (e.x >= 0 && e.y >= 0 && e.x < u_eN.x && e.y < u_eN.y) {
        vec2 E = texelFetch(u_echo, e, 0).rg;
        if (E.x > 0.0) {
          age = E.y;
          if (age >= 0.0) {
            float z = 1.0 + ds / SKIN_FADE;
            if (z > 0.0) ev = ECHO_GAIN * E.x * echoDecay(age) * z * z * (0.4 + 0.9 * float(hashU(u_gBase.x + g, u_gBase.y + b, 29) >> 22u) / 1023.0);
          }
        }
      }
      // 夢沒有醒：假的地形剛燒掉，真的岩壁自己亮一下
      if (u_cu[2].z > 0.0 && ds > -SKIN_FADE) {
        float z = 1.0 + ds / SKIN_FADE;
        float bv = ECHO_GAIN * u_cu[2].z * z * z * (0.4 + 0.9 * float(hashU(u_gBase.x + g, u_gBase.y + b, 29) >> 22u) / 1023.0);
        if (bv > ev) {
          ev = bv;
          age = u_cu[2].w > 0.0 ? 0.0 : 1.0;
        }
      }
      bool hot = u_nVolc > 0 && ds > -SKIN_FADE;
      if (rq > 0.004 || hot || (u_chg && ds > -CHG_SKIN) || (u_icy && ds > -${f(ICE_SKIN)}) || (u_nCrate > 0 && ds > -${f(CRATE_SKIN)})) {
        vec4 T = terrAt(kr, a, b);
        ice = T.a > 0.5 && T.a < 1.5;
        ore = T.a > 1.5 && T.a < 2.5;
        chg = T.a > 2.5 && T.a < 3.5;
        iced = T.a > 3.5;
        if (ore || iced) glint = (hashU(u_gBase.x + g, u_gBase.y + b, 31) >> 24u) < (ore ? ORE_GLINT : ${ICED.GLINT}u);
        if (hot) lav = lavaAt(x, y, ds, T.g, T.b);
        if (u_nCrate > 0 && ds > -${f(CRATE_SKIN)}) crate = crateLit(x, y, ds, T.gb, u_gBase.x + g, u_gBase.y + b);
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
    // 冰：一片一片的切面多亮、自己透出來的藍光（render.ts 的 base）
    float ig = 0.0;
    float fc = 0.0;
    if (ice && u_icy && (rq > 0.004 || ds > -${f(ICE_SKIN)})) {
      fc = texelFetch(u_relief, ivec2(int(floor(u_iceU + x / ${f(ICE_Q)})) & ${RELIEF_M}, int(floor(y / ${f(ICE_Q * ICE_TALL)})) & ${RELIEF_M}), 0).a;
      if (ds > -${f(ICE_SKIN)}) ig = ${f(ICE_GLOW)} * (0.2 + 0.8 * fc) * (1.0 + ds / ${f(ICE_SKIN)});
    }
    // 結冰的岩石（render.ts 的 base、level/ice.ts 的 ICED）：在外面那層冰裡多深、是不是亮的那一面
    float crust = -1.0;
    bool white = false;
    if (iced && (rq > 0.004 || (u_icy && ds > -${f(ICE_SKIN)}))) {
      fc = u_icy ? texelFetch(u_relief, ivec2(int(floor(${f(ICED.FINE)} * (u_iceU + x / ${f(ICE_Q)}))) & ${RELIEF_M}, int(floor(${f(ICED.FINE)} * y / ${f(ICE_Q)})) & ${RELIEF_M}), 0).a : 0.5;
      float tv = u_nbChg.y + x * CHG_VEIN;
      float fv = floor(tv);
      float yv = y * CHG_VEIN;
      float yvf = floor(yv);
      crust = ds + ${f(ICED.T)} * (vnoiseI(int(u_nbChg.x) + int(fv), tv - fv, int(yvf), yv - yvf, ${ICED.SEED}) - ${f(ICED.BARE)}) + ${f(ICED.PLATE)} * (fc - 0.5);
      if (crust > 0.0 && ds > -${f(ICE_SKIN)}) ig = ${f(ICED.GLOW * ICE_GLOW)} * (0.2 + 0.8 * fc) * (1.0 + ds / ${f(ICE_SKIN)});
    }
    if (rq > 0.004 && ice) {
      lit = rq * ROCK_LIT * (0.4 + 0.6 * face) * (0.3 + fc) * exp(ds / ICE_DEPTH);
    } else if (rq > 0.004 && crust > 0.0) {
      bool rim = ds > -max(${f(ICED.RIM)}, 0.9 * mps);
      float seam = mps < ${f(ICED.SEAM)} ? ${f(ICED.SEAM)} : 0.0;
      glint = glint && face > 0.4;
      white = rim || glint || fc > ${f(ICED.DARK)};
      lit = rq * ROCK_LIT * (0.4 + 0.6 * face) * exp(ds / ${f(ICED.DEPTH)}) *
        (glint ? ${f(ICED.GLINT_V)} : rim ? ${f(ICED.RIM_V)} : (${f(ICED.F0)} + ${f(ICED.F1)} * fc) * (crust < seam ? ${f(ICED.SEAM_V)} : 1.0));
    } else if (rq > 0.004) {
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
      lit = rq * ROCK_LIT * (0.4 + 0.6 * face) * (0.5 + 0.65 * tex) * exp(ds / BEAM_DEPTH);
      if (ore) {
        glint = glint && face > 0.4;
        lit *= glint ? 0.9 + 1.4 * face * face : 0.8;
      }
      else if (chg) {
        lit *= 0.75;
        layer = false;
      }
      else if (iced) {
        layer = lv - floor(lv) < ${f(ICED.VEIN)};
        lit *= layer ? ${f(ICED.VEIN_V)} : ${f(ICED.ROCK_V)};
      }
      else if (layer) lit *= 1.12;
    }
    lit += crate;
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
      if (float(hashU(u_gBase.x + g, u_gBase.y + b, u_chgK + 7919) >> 22u) < CHG_SPARK * (1.0 + 4.0 * near)) {
        spark = true;
        cg = max(cg, 0.95 * z);
      }
    }
    // 發光的路標（render.ts 的 base）
    float lw = 0.0;
    if (u_nLume > 0 && ds > -${f(NEST.SKIN)} && on) lw = lumeAt(x, y, ds, u_gBase.x + g, u_gBase.y + b);
    float lg = abs(lw);
    v = ev + lit + lav.x + lav.y + cg + lg + ig;
    if (lav.x > 0.05 && lav.x >= lav.y && lav.x > ev && lav.x > lit) m = M_LAVA;
    else if (lav.y > 0.04 && lav.y > ev && lav.y > lit) m = M_LAVA_LIT;
    else if (cg > 0.04 && (spark || (cg > ev && cg > lit * 0.6))) m = spark ? M_ZAP : M_CHARGE;
    else if (lg > 0.03 && lg > ev && lg > lit * 0.6) m = lw < 0.0 ? M_BEAST_GLOW : M_LUME;
    else if (ig > 0.02 && ig > ev && ig > lit) m = M_ICE_FG;
    else m = lit * 2.0 >= ev ? (ice ? M_ICE : iced ? (crust > 0.0 ? (white ? M_ICE : M_ICE_FG) : layer ? M_ICE : M_ROCK_ICED)
      : ore ? (glint ? M_ORE_GLINT : M_ORE) : layer ? M_ROCK_LAYER : M_ROCK) : age < 0.35 ? M_ECHO_HOT : M_ECHO;
    obj = OBJ_ROCK;
  }
  if (obj == OBJ_ROCK && !u_dark) cryAt(x, y, ${f(CRY.ROCK)}, v, m);
  // 聲納的波前（只在海水裡）
  if (obj == OBJ_WATER && !u_dark) {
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
    cryAt(x, y, 1.0, v, m);
  }
  // 夢沒有醒：燒著的假地形蓋掉真的岩壁、波前；底下這些都還在它前面（危險要看得到）
  if (u_cu[0].z > 0.0 && !u_dark) curseAt(x, y, mps, v, m, obj);
  if (obj == OBJ_WATER && !u_dark) {
    // 關卡：熱水柱、噴發柱（加上去）、終點的閘門、信標（比較亮才蓋過去）
    if (u_envOn) {
      int jm;
      float jv = jetAt(x, y, jm);
      if (jv > 0.0) {
        float before = v;
        v = before + jv;
        if (jv > 0.05 && jv > before * 0.6) m = jm;
      }
      int bm;
      if (u_home.z != 0.0) {
        float hv = homeAt((x - u_home.x) / u_home.z, (y - u_home.y) / abs(u_home.z), u_et, mps / abs(u_home.z), u_home.w, bm);
        if (hv > v) {
          v = hv;
          m = bm;
        }
      }
      float bv = beaconAt(x, y, bm);
      if (bv > v) {
        v = bv;
        m = bm;
      }
      if (u_nCrate > 0) {
        int sm;
        float sv = crateAt(x, y, sm);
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
    // 船進了船塢，關上的門板蓋住船
    bool shut = u_envOn && u_home.z != 0.0 && u_home.w >= ${f(GATE_IN)} && gateLeaf((x - u_home.x) / u_home.z, (y - u_home.y) / abs(u_home.z), u_home.w);
    if (!shut && subShade(sX, sV, mps, val, mm)) {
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
/** 火山彈的表面（level/rock.ts 的 rockAt，公式要一樣）：回傳亮度（負的 = 不在石頭上）、材質 */
const ROCK_AT = `
uniform vec4 u_site[${NSITE}]; // 每一片殼的中心：方向、第幾秒結殼
flat in vec4 v_r0;
flat in vec4 v_r1;
flat in vec4 v_r2;
flat in vec4 v_r3;
flat in int v_rn;

/** 像 sin 的波（週期 1、-1～1；用拋物線接的） */
vec3 wave3(vec3 x) {
  vec3 f = fract(x);
  return mix(16.0 * f * (0.5 - f), -16.0 * (f - 0.5) * (1.0 - f), step(0.5, f));
}
/** 最近的一片殼、第二近的（第幾秒結殼）、離裂縫多遠 */
float w1;
float w2;
float gap;
void plate(vec3 n, int N, float spin) {
  float tw = spin * ${f(TWIST)} * n.x;
  float y0 = n.y + tw * n.z;
  float z0 = n.z - tw * n.y;
  float y1 = y0 * v_r0.z + z0 * v_r0.w;
  float z1 = z0 * v_r0.z - y0 * v_r0.w;
  vec3 q = vec3(n.x, y1, z1) + ${f(ROCK.WARP)} * wave3(vec3(0.84 * y1 + 0.11, 0.75 * z1 + 0.33, 0.94 * n.x + 0.67));
  float d1 = -9.0;
  float d2 = -9.0;
  vec4 a = vec4(0.0);
  vec4 b = vec4(0.0);
  for (int k = 0; k < ${NSITE}; k++) {
    if (k >= N) break;
    vec4 S = u_site[k];
    float d = dot(q, S.xyz);
    if (d > d1) {
      d2 = d1;
      b = a;
      d1 = d;
      a = S;
    } else if (d > d2) {
      d2 = d;
      b = S;
    }
  }
  vec3 D = a.xyz - b.xyz;
  gap = (d1 - d2) / sqrt(dot(D, D) + 1e-6);
  w1 = a.w;
  w2 = b.w;
}
float rockTone(float w) { return fract(w * 37.7); }
float rockOpen() { return fract((w1 + w2) * 23.3); }

vec2 rockAt(vec2 P, float mps, float beam) {
  const vec2 NO = vec2(-1.0, 0.0);
  float a = v_r1.x;
  float b = v_r1.y;
  float t = v_r1.z;
  float heat = v_r1.w;
  float fade = v_r2.w;
  int N = abs(v_rn);
  float spin = v_rn < 0 ? 1.0 : 0.0;
  float u = dot(P, v_r0.xy) / a;
  float v = (P.y * v_r0.x - P.x * v_r0.y) / b;
  float tail = -1.0;
  if (v_rn < 0) {
    float au = abs(u);
    if (au > 1.25) return NO;
    v -= 0.2 * u * u * u;
    tail = 0.5 * (1.25 - au) - abs(v);
    v /= max(0.2, 1.0 - 0.24 * u * u);
  }
  float r = sqrt(u * u + v * v) + 1e-6;
  float cx = u / r;
  float cy = v / r;
  float c2 = cx * cx - cy * cy;
  float q2 = 2.0 * cx * cy;
  float big = 1.0 + dot(v_r3, vec4(c2, q2, cx * c2 - cy * q2, cy * c2 + cx * q2));
  float rim = ${f(ROCK.RIM)} * mps / b;
  float q = 0.0;
  if (r > big - 0.19) {
    if (r > (big + 0.07) * (1.0 + rim)) q = 9.0;
    else {
      plate(vec3(cx, cy, 0.0), N, spin);
      q = r / (big + ${f(ROCK.STEP)} * (rockTone(w1) - 0.6) - 0.09 * max(0.0, 1.0 - gap / 0.1) * rockOpen());
    }
  }
  if (q > 1.0 + 0.5 * mps / b) {
    if (fade < 1.0) return NO;
    if (tail >= 0.0) return vec2(0.3 + 0.55 * heat, float(heat > 0.6 ? M_LAVA : M_LAVA_LIT));
    return q < 1.0 + rim ? vec2(0.01, float(M_BASALT)) : NO;
  }
  float e = min(1.0, r / big);
  float nx = cx * e;
  float ny = cy * e;
  float nz = sqrt(max(0.0, 1.0 - e * e));
  plate(vec3(nx, ny, nz), N, spin);
  float tone = rockTone(w1);
  if (tone > fade) return NO;
  float melt = clamp(1.0 - (t - w1) / ${f(ROCK.CRUST)}, 0.0, 1.0);
  float wide = ${f(ROCK.CRACK)} * (0.3 + 1.2 * rockOpen()) * (0.55 + 0.75 * heat) * (0.45 + 0.55 * nz);
  float px = mps / sqrt(a * b);
  float w = max(wide, ${f(ROCK.THIN)} * px);
  float crack = clamp((w + 0.5 * px - gap) / px, 0.0, 1.0) * min(1.0, max(wide / (0.4 * px), 3.0 * px));
  float fx = 0.55 * nx;
  float fy = 0.55 * ny + 0.45 * (tone - 0.5) * 1.6;
  vec2 fn = vec2(fx * v_r0.x - fy * v_r0.y, fx * v_r0.y + fy * v_r0.x);
  float lam = max(0.0, 0.25 + 1.3 * dot(fn, v_r2.xy));
  float dark = ${f(ROCK.DARK)} * (0.65 + 0.7 * tone) * (0.25 + 0.75 * nz) + beam * ${f(ROCK.LAMP)} * (0.35 + 0.65 * nz) * (0.6 + 0.6 * tone);
  float red = ${f(ROCK.RED)} * v_r2.z * lam * (0.6 + 0.6 * tone);
  float near = max(0.0, 1.0 - gap / ${f(ROCK.BAKE_R)});
  float bake = ${f(ROCK.BAKE)} * heat * near * near;
  float val = dark + red + bake;
  int mat = red + bake > dark ? M_LAVA_LIT : beam > 0.2 ? M_ROCK : M_BASALT;
  float k = max(crack, melt);
  if (k > 0.0) {
    float skin = melt > crack ? 0.45 * (1.0 - nz) + 1.4 * min(0.45, gap) : 0.0;
    float lava = (${f(ROCK.COOL)} + ${f(ROCK.HOT - ROCK.COOL)} * heat) * (0.85 + 0.15 * nz) * (1.0 - 0.35 * skin);
    val += (lava - val) * k;
    if (k > 0.4) {
      float hot = heat - 0.35 * (1.0 - k) - skin;
      mat = hot > ${f(ROCK.WHITE)} ? M_MAGMA : hot > ${f(ROCK.ORANGE)} ? M_EMBER : M_LAVA;
    }
  }
  return vec2(val * (q > 1.0 ? 0.6 : 1.0), float(mat));
}
`
/**
 * 一個 shader 畫好幾種東西（u_kind）：0 海雪（一個點）、1 魚的回波（一個圓）、2 魚（一個點）、3 氣泡（小的一個點、大的一圈）、
 * 4 熔岩碎塊（一個點）、5 火山彈（一塊石頭）、6 冰晶（一個點）、7 火山彈後面的氣泡（一個點，或 2 × 2）、
 * 8 千眼的身體（一隻一塊）、9 千眼的眼睛（一隻眼睛一塊）、10～16 異文、17～20 井主（ALIEN_QUAD）。
 * 位置、亮度在這裡（頂點）算；每個取樣點要看的條件（是不是海水、在不在圓裡）、石頭的表面在 SPRITE_FRAG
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
uniform int u_tailN;       // 拉成線（ocean.ts 的 STREAK）：一條幾個取樣點（1 = 不拉長）
uniform vec3 u_tail;       // 一個點隔多遠、頭多亮
uniform float u_t;

flat out float v_v;
flat out int v_m;
flat out vec4 v_s;  // 魚的回波、大氣泡、火山彈：中心（離畫面左邊幾公尺、y）、半徑、種類
flat out int v_code;
// 火山彈（level/rock.ts 的 Rock）
flat out vec4 v_r0; // 長軸往哪個方向（cos、sin）、繞長軸轉到哪裡（cos、sin）
flat out vec4 v_r1; // 長的、短的一半多長，噴出來幾秒、還燙幾成
flat out vec4 v_r2; // 火山口在哪個方向、紅光多強、還剩幾成沒碎掉
flat out vec4 v_r3; // 大的凹凸（兩瓣、三瓣的 cos、sin）
flat out int v_rn;  // 幾片殼（負的 = 紡錘形）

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

/** 第 n 座火山的第 k 顆火山彈噴出來幾秒了（env.ts 的 bombAge；沒有的話 -1） */
float bombAge(int n, int k) {
  int type = int(u_volc4[n].w + 0.5);
  if (type != ${BURST} && type != ${DOUBLE}) return -1.0;
  float t2 = u_volc5[n].z;
  float tau = u_volc2[n].y - (t2 > 0.0 && (k & 1) == 1 ? t2 : 0.0) - float(k) / ${f(BOMBS)} * 0.5;
  return tau < 0.0 || tau > 5.0 * sqrt(pow(u_volc4[n].x, 0.6)) ? -1.0 : tau;
}
/** 它噴出來 at 秒的時候在哪裡、往哪裡飛、多大（env.ts 的 bombAt） */
vec4 bombAt(int n, int k, float at, out float r) {
  vec4 C4 = u_volc4[n];
  float sq = sqrt(pow(C4.x, 0.6));
  int cyc = int(u_volc2[n].z);
  int sd = int(u_volc2[n].w);
  float vx0 = (hash2(k + 100, cyc, sd) - 0.5) * 12.0 * sq * (0.6 + 0.4 * C4.y);
  float vy0 = (9.0 + 8.0 * hash2(k + 100, cyc, sd + 1)) * sq * (0.8 + 0.2 * C4.y);
  r = (0.35 + 0.45 * hash2(k + 100, cyc, sd + 2)) * sq;
  return vec4(u_volc[n].x + vx0 * at, u_volc[n].y + 0.5 + vy0 * at - ${f(0.5 * BOMB_G)} * at * at, vx0, vy0 - ${f(BOMB_G)} * at);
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
  v_r0 = v_r1 = v_r2 = v_r3 = vec4(0.0);
  v_rn = 0;
  if (u_kind == 0) {
    // 海雪（ocean.ts 的 eachSnow）：拉成線的時候一顆畫 u_tailN 個點（render.ts 的 comet）
    float tj = float(id % u_tailN);
    float tk = 1.0 - ${f(STREAK.FADE)} * tj / float(u_tailN);
    id /= u_tailN;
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
    float x = float(dtx) * TILE + u_snowOff.x + mod(hash2(a, b + 1, sd) * TILE + drift, TILE) + u_tail.x * tj;
    float y = float(dty) * TILE + u_snowOff.y + mod(hash2(a, b + 2, sd) * TILE - sink, TILE) + u_tail.y * tj;
    float x1 = float(u_sN.x) * u_mps;
    float yb = u_y0 - float(u_sN.y) * u_mps;
    if (x < 0.0 || x > x1 || y < yb || y > u_y0) return false;
    k = sampleOf(x, y);
    if (k.x < 0) return false;
    if (!u_front && objAt(k) != OBJ_WATER) return false;
    float bio = hash2(a, b + 6, sd) < 0.045 ? pow(max(0.0, sin(t * (0.5 + hash2(a, b + 7, sd)) + hash2(a, b + 8, sd) * 6.28)), 10.0) : 0.0;
    bio *= tk;
    float br = u_bright * (0.55 + 0.45 * hash2(a, b + 9, sd)) * u_tail.z * tk;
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
  if (u_kind == 6) {
    // 冰晶（level/ice.ts 的 eachFrost）：u_per 是一塊幾顆，u_snowOff 是第一塊的左下角（x 離畫面左邊幾公尺）、u_bright 是海流帶走多遠（對一塊取餘數）
    int kk = id % u_maxPer;
    int tile = id / u_maxPer;
    int dtx = tile % u_ntx;
    int dty = tile / u_ntx;
    int a = (u_tile0.x + dtx) * 64 + kk;
    int b = (u_tile0.y + dty) * 64;
    float t = u_t;
    float rise = (0.14 + 0.24 * hash2(a, b + 5, ${FROST_SEED})) * t;
    float x = float(dtx) * ${f(FROST_TILE)} + u_snowOff.x +
      mod(hash2(a, b + 1, ${FROST_SEED}) * ${f(FROST_TILE)} + u_bright + 0.5 * sin(t * 0.4 + hash2(a, b + 4, ${FROST_SEED}) * 6.28), ${f(FROST_TILE)});
    float y = float(dty) * ${f(FROST_TILE)} + u_snowOff.y + mod(hash2(a, b + 2, ${FROST_SEED}) * ${f(FROST_TILE)} + rise, ${f(FROST_TILE)});
    k = sampleOf(x, y);
    if (k.x < 0 || objAt(k) != OBJ_WATER) return false;
    float ice = 0.0;
    float frz = 0.0;
    for (int z = 0; z < NZONE; z++) {
      if (z >= u_nZone) break;
      vec4 Z = u_zone[z];
      vec4 Z2 = u_zone2[z];
      float cd = max(Z.w, min(1.0, 1.5 * Z2.w));
      float fz = u_zoneF[z].x;
      if (cd <= 0.0 && fz <= 0.0) continue;
      float w = sst(Z.x - 15.0, Z.x + 15.0, x) * sst(Z.y + 15.0, Z.y - 15.0, x) * sst(Z2.y - 10.0, Z2.y + 10.0, y) * sst(Z2.z + 10.0, Z2.z - 10.0, y);
      ice += w * cd;
      frz += w * fz;
    }
    if ((float(kk) + hash2(a, b + 3, ${FROST_SEED})) / u_per >= min(1.0, 0.2 * min(1.0, ice) + 1.1 * frz)) return false;
    float s1 = max(0.0, sin(t * (0.7 + 1.5 * hash2(a, b + 6, ${FROST_SEED})) + hash2(a, b + 7, ${FROST_SEED}) * 6.28));
    float s2 = s1 * s1;
    float s4 = s2 * s2;
    float fl = s4 * s4;
    float lamp = beamAt(k);
    if (u_glare > 0.0) lamp += u_glare * ${f(FROST_GLARE)} * exp(-length(vec2(x, y) - u_eye) / ${f(FROST_GLARE_R)});
    v_v = ${f(FROST_V)} + ${f(FROST_FLASH)} * fl + lamp * (0.4 + ${f(FROST_LAMP)} * fl);
    v_m = M_SHAFT;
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
    // 火山彈（level/rock.ts 的 rockOf）：第 nv 座火山的第 kk 顆。這裡算它現在的樣子，每個取樣點的顏色在 SPRITE_FRAG 的 rockAt
    int nv = id / ${BOMBS};
    int kk = id - nv * ${BOMBS};
    if (nv >= u_nVolc) return false;
    float t = bombAge(nv, kk);
    if (t < 0.0) return false;
    float r;
    vec4 B = bombAt(nv, kk, t, r);
    if (B.y < u_volc7[nv].x) return false; // 掉到山腳就沒了
    float s6 = pow(u_volc4[nv].x, 0.6);
    float life = 5.0 * sqrt(s6);
    int cyc = int(u_volc2[nv].z);
    int sd = int(u_volc2[nv].w) + ${ROCK_SEED};
    kk += 100;
    bool spin = hash2(kk, cyc, sd) < ${f(ROCK.SPINDLE)};
    float h1 = hash2(kk, cyc, sd + 1);
    float e = spin ? ${f(ROCK.LONG0)} + ${f(ROCK.LONG1)} * h1 : 1.0 + ${f(ROCK.OVAL)} * h1;
    float w = pow(e, -1.0 / 3.0);
    float a = ${f(ROCK.SIZE)} * r * w * e;
    float b = ${f(ROCK.SIZE)} * r * w;
    float roll = (hash2(kk, cyc, sd + 2) < 0.5 ? -1.0 : 1.0) * (1.2 + 2.2 * hash2(kk, cyc, sd + 3));
    float h4 = 6.28 * hash2(kk, cyc, sd + 4);
    float an = spin ? atan(B.w, (B.z < 0.0 ? -1.0 : 1.0) * max(3.0, abs(B.z))) + 0.16 * sin(2.6 * t + h4) : h4 + roll * t;
    float ph = 6.28 * hash2(kk, cyc, sd + 5) + (spin ? 1.7 : 0.8) * roll * t;
    v_r0 = vec4(cos(an), sin(an), cos(ph), sin(ph));
    v_r1 = vec4(a, b, t, max(0.0, 1.0 - t / life));
    vec2 L = u_volc[nv].xy - B.xy;
    float d = length(L) + 0.5;
    v_r2 = vec4(L / d, u_volc2[nv].x * 1.5 / (1.0 + d * d / (900.0 * s6)), min(1.0, (life - t) / 0.7));
    float p2 = 6.28 * hash2(kk, cyc, sd + 6);
    float p3 = 6.28 * hash2(kk, cyc, sd + 7);
    v_r3 = (spin ? ${f(SPINDLE_LUMP)} : 1.0) * vec4(${f(ROCK.LUMP2)} * vec2(cos(p2), sin(p2)), ${f(ROCK.LUMP3)} * vec2(cos(p3), sin(p3)));
    float px = sqrt(a * b) / u_mps;
    int sites = px < 5.0 ? 4 : px < 8.0 ? 5 : px < 12.0 ? 7 : px < 17.0 ? 9 : ${NSITE};
    v_rn = spin ? -sites : sites;
    n = int(ceil(${f(ROCK_REACH)} * a / u_mps));
    k = ivec2(int(floor(B.x / u_mps)), int(floor((u_y0 - B.y) / u_mps)));
    // 疊在一起的話號碼大的在前面（render.ts 的 embers 照順序畫）
    v_v = float(id + 1) / float(NVOLC * ${BOMBS});
    v_s = vec4(B.xy, 0.0, 3.0);
    return true;
  }
  if (u_kind == 7) {
    // 火山彈後面拖的氣泡、碎屑（level/rock.ts 的 puffAt）：u_maxPer 是一顆石頭幾個
    int per = ${BOMBS} * u_maxPer;
    int nv = id / per;
    if (nv >= u_nVolc) return false;
    int kk = (id - nv * per) / u_maxPer;
    float t = bombAge(nv, kk);
    if (t < 0.0) return false;
    float dt = ${f(PUFF_T)} / float(u_maxPer);
    int i = int(floor(t / dt)) - id % u_maxPer;
    float born = float(i) * dt;
    if (born < 0.1) return false;
    int sd = int(u_volc2[nv].w) + 7 * int(u_volc2[nv].z);
    float age = t - born;
    float l = hash2(i, 8 * kk + 3, sd);
    float fade = 1.0 - age / (${f(PUFF_T)} * (0.25 + 0.75 * l * l));
    if (fade <= 0.0) return false;
    float r;
    vec4 B = bombAt(nv, kk, born, r);
    if (B.y < u_volc7[nv].x) return false;
    float an = 6.28 * hash2(i, 8 * kk, sd);
    float d = sqrt(hash2(i, 8 * kk + 1, sd)) * (0.8 * r + 0.7 * age);
    k = sampleOf(B.x + B.z * 0.1 * age + cos(an) * d, B.y + B.w * 0.1 * age + sin(an) * d + 0.9 * age);
    if (k.x < 0) return false;
    bool hot = age < ${f(PUFF_HOT)} * hash2(i, 8 * kk + 2, sd) * 1.5;
    v_v = hot ? 0.55 + 0.6 * fade : 0.25 + 0.5 * fade;
    v_m = hot ? (fade > 0.75 ? M_EMBER : M_LAVA) : M_BUBBLE;
    // 畫幾個取樣點寬
    n = u_mps < ${f(PUFF_BIG)} && hash2(i, 8 * kk + 4, sd) < 0.45 ? 2 : 1;
    v_s = vec4(0.0, 0.0, 0.0, 4.0);
    return true;
  }
  if (u_kind == 8) {
    // 千眼的身體（level/eyeskin.ts 的 packEyes：標頭 2 個像素、泡泡一顆 1 個、眼睛一隻 2 個）：每個取樣點的顏色在 SPRITE_FRAG 的 eyesBody
    int at = id * ${EYES_TEX};
    vec4 A = dataAt(at);
    vec4 B = dataAt(at + 1);
    n = int(ceil(A.z / u_mps)) + 1;
    k = ivec2(int(floor(A.x / u_mps)), int(floor((u_y0 - A.y) / u_mps)));
    v_v = 0.0;
    v_s = vec4(B.xyz, 5.0);
    // 哪一層（layerOf）：圍著井主轉、在牠前面的比牠近（DEPTH），圍著船的（2）連船也蓋住
    v_m = int(dataAt(at + 2).w + 0.5);
    v_r0 = vec4(B.w, A.w, float(u_dataAt + at + 2), float(id) + ${f(EYES_FRONT)} * float(min(v_m, 1)));
    return true;
  }
  if (u_kind == 9) {
    int c = id / ${NEYE};
    int e = id - c * ${NEYE};
    int at = c * ${EYES_TEX};
    vec4 E = dataAt(at + ${2 + NBUB} + 2 * e);
    if (E.w <= 0.0) return false;
    vec4 P = dataAt(at + ${3 + NBUB} + 2 * e);
    // 至少一個取樣點大：小的眼睛不會不見
    float ax = max(E.z, 0.6 * u_mps);
    float ay = max(E.z * E.w, 0.6 * u_mps);
    n = int(ceil(ax / u_mps)) + 1;
    k = ivec2(int(floor(E.x / u_mps)), int(floor((u_y0 - E.y) / u_mps)));
    v_v = float(e + 1) / ${f(NEYE + 1)}; // 編號大的在前面
    v_s = vec4(E.xy, ax, 6.0);
    v_m = int(dataAt(at + 2).w + 0.5);
    v_r0 = vec4(dataAt(at + 1).w, dataAt(at).w, 0.0, float(c) + ${f(EYES_FRONT)} * float(min(v_m, 1)));
    v_r1 = vec4(ay, P.xyz);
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

/**
 * 千眼的一個取樣點（level/eyeskin.ts 的 body、eye、put，公式要一樣）：回傳亮度、材質（亮度是負的 = 這裡沒有）。
 * v_r0：自己發的光多亮、心情、泡泡從 u_data 的第幾個開始、第幾隻
 */
const EYES_AT = `
/** 聲納掃過去的回波 */
float eyesEcho(float x, float y) {
  float v = 0.0;
  for (int p = 0; p < NP; p++) {
    if (p >= u_np) break;
    vec4 P = u_ping[p];
    if (P.w < 0.5) continue;
    float dx = x - P.x;
    float dy = y - P.y;
    float r = sqrt(dx * dx + dy * dy);
    float age = P.z - r / SPEED;
    if (age < 0.0 || age > ${f(EYES_ECHO_MAX)}) continue;
    v = max(v, ${f(EYES_ECHO)} * ringAmp(r) * exp(-age / ${f(EYES_ECHO_T)}) * pshade(p, dx, dy, r));
  }
  return v;
}
/** 探照燈照到的 a（材質 m）、自己發的光 g（材質 gm）、回波 e，哪個亮就用哪個的顏色 */
vec2 eyesPut(float x, float y, float lit, float a, int m, float g, int gm, float e) {
  float v = a * lit;
  g *= v_r0.x;
  if (g > v) m = gm;
  v += g;
  float ec = e * eyesEcho(x, y);
  if (ec > v) {
    v = ec;
    m = M_BLIP;
  }
  return vec2(v, float(m));
}
vec2 eyesBody(float x, float y, float lit) {
  int at = int(v_r0.z + 0.5);
  float s = 0.0;
  int on = -1;
  int nk = 0;
  float od = 0.0;
  float nd = 1e9;
  vec3 N = vec3(0.0); // 看得到的那一顆（都沒有碰到的話是最近的）
  for (int k = 0; k < ${NBUB}; k++) {
    int i = at + k;
    vec3 B = texelFetch(u_data, ivec2(i & 1023, i >> 10), 0).xyz;
    float dx = x - B.x;
    float dy = y - B.y;
    float far = B.z + ${f(EYES_REACH)};
    float D2 = dx * dx + dy * dy;
    if (D2 > far * far) continue;
    float d = sqrt(D2) - B.z;
    s += exp(-d / ${f(EYES_SOFT)});
    if (on < 0 && d < nd) {
      nd = d;
      nk = k;
      N = B;
    }
    if (d < 0.0) {
      on = k;
      od = d;
      nk = k;
      N = B;
    }
  }
  if (s < 1.0) return vec2(-1.0, 0.0);
  float D = -${f(EYES_SOFT)} * log(s);
  float rim = clamp(1.0 + D / ${f(RIM_W)}, 0.0, 1.0);
  float nz = 0.25;
  float mem = 0.0;
  float shine = 0.0;
  if (on >= 0) {
    float r = 1.0 + od / N.z;
    nz = sqrt(max(0.0, 1.0 - r * r));
    mem = clamp(1.0 + od / max(0.3, 0.9 * u_mps), 0.0, 1.0);
    float hx = (x - N.x) / N.z + 0.42;
    float hy = (y - N.y) / N.z - 0.45;
    shine = sst(0.34, 0.12, sqrt(hx * hx * 1.6 + hy * hy * 1.6));
  }
  float ph = v_s.z;
  float fk = float(nk);
  float gr = vnoise2((x - N.x) * ${f(EYES_GRAIN)} + ph * 0.2 + 13.7 * fk, (y - N.y) * ${f(EYES_GRAIN)} + 5.3 * fk, ${EYES_SEED});
  float u = x - v_s.x;
  float v = y - v_s.y;
  float h = sin(u * 0.17 + v * 0.11 + ph * 0.3) + 0.6 * sin(v * 0.23 - u * 0.07 - ph * 0.21);
  return eyesPut(x, y, lit,
    0.05 + 0.5 * nz * nz * (0.55 + 0.45 * gr) + 0.3 * mem + 0.55 * rim + 0.8 * shine,
    shine > 0.3 ? M_LUME : M_BEAST,
    0.015 + 0.07 * nz + 0.26 * mem + 0.62 * rim * rim + 0.2 * shine,
    h > 0.55 ? (v_r0.y > 1.5 ? M_BEAST_IRIS : M_PLASMA) : h > -0.35 ? M_BEAST_GLOW : M_LUME,
    0.15 + 0.8 * rim + 0.35 * mem);
}
/** v_s：中心、半徑；v_r1：上下的半徑、瞳孔偏到哪裡、是不是直的瞳孔 */
vec2 eyesEye(float x, float y, float lit) {
  float u = (x - v_s.x) / v_s.z;
  float v = (y - v_s.y) / v_r1.x;
  float r = sqrt(u * u + v * v);
  if (r >= 1.0) return vec2(-1.0, 0.0);
  float eu = u - v_r1.y;
  float ev = v - v_r1.z;
  int m = v_r0.y < 0.5 ? ${EYES_MAT[0]} : v_r0.y < 1.5 ? ${EYES_MAT[1]} : ${EYES_MAT[2]};
  bool pupil = v_r1.w > 0.5 ? abs(eu) / 0.2 + abs(ev) / 0.8 < 1.0 : eu * eu + ev * ev < 0.11;
  return pupil ? eyesPut(x, y, lit, 0.03, m, 0.0, m, 0.5) : eyesPut(x, y, lit, 1.0, m, 1.0 - 0.45 * r, m, 0.5);
}
`

/**
 * 異文（level/yiwenskin.ts 的 packYiwen）的第 id 塊：中間在哪裡、往兩個方向各伸出多遠（公尺，x 離畫面左邊；邊、激光是斜的長方形）。
 * u_kind：10 念力那一圈、11 壞掉的畫面、12 邊（一條一塊）、13 頂點（一顆一塊）、14 字（身體中間的大字、三件遺物）、15 激光和能量球、16 岩石的粉塵。
 * 井主（level/lordskin.ts 的 packLord）：17 一截觸手、19 一隻眼睛；18 斗篷、20 兜帽是一片一片的三角形（lordMesh）。
 * v_v 是深度：CPU 版後畫的蓋住先畫的，這裡照那個順序一個比一個近，全部都比千眼以外的小東西近
 */
const ALIEN_QUAD = `
out vec4 v_a; // 井主的網子：往外的方向、z
out vec3 v_b; // 第幾欄、第幾排、皺摺扭多少
/** 井主的網子的第 vid 個頂點：一格兩個三角形，順序跟 lordskin.ts 的 mesh 一樣 */
void lordMesh(int vid) {
  bool hood = u_kind == 20;
  int cols = hood ? ${HC} : ${FC};
  int cell = vid / 6;
  int cn = vid % 6;
  int c = cell % cols + (cn & 1);
  int m = cell / cols + (cn > 1 && cn < 5 ? 1 : 0);
  int at = ${LD.MESH} + 2 * ((hood ? ${HOOD0} : 0) + m * cols + c % cols);
  vec4 P = dataAt(at);
  vec4 B = dataAt(${LD.BODY});
  v_a = vec4(dataAt(at + 1).xyz, P.z);
  v_b = vec3(float(c), float(m), P.w);
  v_v = 0.0;
  v_m = v_rn = 0;
  v_code = u_dataAt;
  v_s = vec4(0.0, 0.0, 0.0, float(u_kind));
  v_r0 = vec4(B.zw, 0.0, 0.0);
  v_r1 = v_r2 = v_r3 = vec4(0.0);
  gl_Position = B.w < 0.0 ? vec4(-2.0, -2.0, 0.0, 1.0) : vec4(vec2(P.x, u_y0 - P.y) / u_mps / vec2(u_sN) * 2.0 - 1.0, 0.0, 1.0);
}
bool alienQuad(int id, out vec2 C, out vec2 A, out vec2 B) {
  v_v = 0.0;
  v_m = 0;
  v_s = vec4(0.0, 0.0, 0.0, float(u_kind));
  v_code = 0;
  v_r0 = v_r1 = v_r2 = v_r3 = vec4(0.0);
  v_rn = 0;
  C = A = B = vec2(0.0);
  float pad = 0.5 * u_mps;
  vec4 T = dataAt(${YW_AT.HEAD + 1}); // 光多亮、t × 1.4、t × 0.35、出現了幾成
  if (u_kind == 10) {
    vec4 G = dataAt(${YW_AT.RING});
    v_r0 = G;
    v_r1 = T;
    v_r2 = dataAt(${YW_AT.RING + 1}); // 左右、上下幾公尺，底下一直有多亮
    v_v = 0.499; // 壞掉的畫面上面、邊的下面
    C = G.xy;
    A.x = v_r2.x;
    B.y = v_r2.y;
    return true;
  }
  if (u_kind == 11) {
    vec4 H = dataAt(${YW_AT.HEAD});
    v_r0 = H;
    v_r1 = T;
    v_v = 0.5;
    C = H.xy;
    A.x = B.y = H.z;
    return true;
  }
  if (u_kind == 12) {
    vec4 E = dataAt(${YW_AT.EDGE} + 2 * id);
    vec4 Q = dataAt(${YW_AT.EDGE + 1} + 2 * id);
    int iq = int(Q.w);
    vec2 d = E.zw - E.xy;
    float L2 = max(1e-6, dot(d, d));
    float len = sqrt(L2);
    v_m = iq & 63;
    v_s.xyz = Q.yzx;
    v_r0 = vec4(E.xy, d);
    v_r1 = vec4(L2, float(id) * 0.381, fract(Q.w) / ${f(PART_Q)}, 0.0);
    v_v = 0.498 - 0.0005 * float(iq >> 6);
    C = 0.5 * (E.xy + E.zw);
    A = d / len * (0.5 * len + Q.x + pad);
    B = vec2(-d.y, d.x) / len * (Q.x + pad);
    return true;
  }
  if (u_kind == 13) {
    vec4 P = dataAt(${YW_AT.VERT} + id);
    v_r0 = P;
    v_s.x = 0.8 * T.w;
    v_v = 0.44 - 0.0002 * float(id);
    C = P.xy;
    A.x = B.y = P.z + pad;
    return true;
  }
  if (u_kind == 14) {
    vec4 R = dataAt(${YW_AT.RUNE} + 2 * id);
    vec4 Q = dataAt(${YW_AT.RUNE + 1} + 2 * id);
    if (R.w < 0.0 || (Q.x <= 0.01 && Q.y <= 0.01)) return false;
    v_r0 = R;
    v_r1 = Q;
    v_v = 0.42 - 0.002 * float(id);
    C = R.xy;
    A.x = 0.5 * R.z + pad;
    B.y = R.z + pad;
    return true;
  }
  if (u_kind == 16) {
    v_r0 = dataAt(${YW_AT.DUST});
    v_r1 = dataAt(${YW_AT.DUST + 1}); // 到幾公尺深、打穿以後幾秒、雜訊多少以上才有、自己多亮
    v_r2 = dataAt(${YW_AT.DUST + 2}); // 洞口、盡頭那兩團多大、多濃、往外滾了幾公尺
    v_v = 0.507;
    float a0 = -1.4 * v_r2.x;
    float a1 = v_r1.x + v_r2.y;
    float r = max(${f(DUST.HALF)}, max(1.4 * v_r2.x, v_r2.y));
    C = v_r0.xy + v_r0.zw * 0.5 * (a0 + a1);
    A = v_r0.zw * (0.5 * (a1 - a0) + pad);
    B = vec2(-v_r0.w, v_r0.z) * (r + pad);
    return true;
  }
  if (u_kind == 17) {
    vec4 P = dataAt(${LD.SEG} + 4 * id);
    vec4 Q = dataAt(${LD.SEG + 1} + 4 * id);
    vec4 S = dataAt(${LD.SEG + 3} + 4 * id);
    if (S.y < 0.0) return false;
    float mn = 0.55 * u_mps;
    v_code = u_dataAt;
    v_s.x = S.x;
    // 夢裡的四條：岩石擋不住（lordskin.ts 的 front）
    v_s.y = id >= ${NBACK} ? dataAt(${LD.BODY + 3}).y : 0.0;
    v_r0 = vec4(dataAt(${LD.BODY}).z, S.y, P.xy);
    v_r1 = vec4(Q.xy - P.xy, max(P.w, mn), max(Q.w, mn));
    v_r2 = dataAt(${LD.SEG + 2} + 4 * id);
    v_r3 = vec4(P.z, Q.z - P.z, S.zw);
    float L = length(v_r1.xy);
    vec2 e = L > 1e-3 ? v_r1.xy / L : vec2(1.0, 0.0);
    float r = max(v_r1.z, v_r1.w) + pad;
    C = P.xy + 0.5 * v_r1.xy;
    A = e * (0.5 * L + r);
    B = vec2(-e.y, e.x) * r;
    return true;
  }
  if (u_kind == 19) {
    vec4 P = dataAt(${LD.LOOK} + 3 * id);
    vec4 Q = dataAt(${LD.LOOK + 1} + 3 * id);
    vec4 R = dataAt(${LD.LOOK + 2} + 3 * id);
    if (R.y < 0.0) return false;
    bool fire = (int(R.x + 0.5) & 3) == ${LID.FIRE};
    v_code = u_dataAt;
    v_r0 = vec4(dataAt(${LD.BODY}).z, R.y, P.xy);
    v_r1 = vec4(max(P.w, 0.6 * u_mps), fire ? max(Q.x, 0.9 * u_mps / P.w) : max(0.02, 0.66 * Q.x), Q.yz);
    v_r2 = vec4(Q.w, R.x, R.zw);
    v_r3.x = P.z;
    C = P.xy;
    A.x = B.y = (fire ? ${f(1 + FIRE.OUT)} : 1.0) * v_r1.x + pad;
    return true;
  }
  v_r0 = dataAt(${YW_AT.BEAM});
  v_r1 = dataAt(${YW_AT.BEAM + 1}); // 光束多亮、根部一半多寬、流到哪裡、多長
  v_r2 = dataAt(${YW_AT.BEAM + 2}); // 能量球多亮、半徑、t（一圈）、吸多少光進來
  v_r3 = dataAt(${YW_AT.BEAM + 3}); // 火舌、吸進來的光走到哪裡，光束、球最外面離中間多遠
  v_v = 0.4;
  float a0 = -v_r3.w;
  float a1 = max(v_r1.w, v_r3.w);
  C = v_r0.xy + v_r0.zw * 0.5 * (a0 + a1);
  A = v_r0.zw * (0.5 * (a1 - a0) + pad);
  B = vec2(-v_r0.w, v_r0.z) * (max(v_r3.z, v_r3.w) + pad);
  return true;
}
`

/** 異文的一個取樣點（level/yiwenskin.ts 的 ring、tear、edges、verts、letter、cannonAt、dustAt，公式要一樣）：回傳亮度、材質 + 64 × 是什麼（亮度是負的 = 這裡沒有） */
const ALIEN_AT = `
vec2 alienPut(float lit, float a, int m, float g, int gm, int o) {
  float v = a * lit;
  return vec2(v + g, float((g > v ? gm : m) + 64 * o));
}
vec2 alienAt(vec2 P, float lit) {
  const vec2 NO = vec2(-1.0, 0.0);
  int kind = int(v_s.w + 0.5);
  vec2 d = P - v_r0.xy;
  if (kind == 12) {
    // 邊：缺的那一份斷成一截一截
    float h = clamp(dot(d, v_r0.zw) / v_r1.x, 0.0, 1.0);
    vec2 e = d - v_r0.zw * h;
    if (dot(e, e) >= v_s.z * v_s.z) return NO;
    float p = v_r1.z;
    if (p < 0.99 && fract(h * ${f(DASH)} + v_r1.y) > 0.4 + 0.6 * p) return NO;
    return alienPut(lit, v_s.x, M_ZAP, v_s.y, v_m, OBJ_ALIEN);
  }
  if (kind == 13) {
    float q = length(d) / v_r0.z;
    return q < 1.0 ? alienPut(lit, v_s.x, M_BEACON, v_r0.w * (1.0 - 0.4 * q), M_BEACON, OBJ_ALIEN) : NO;
  }
  if (kind == 11) {
    float R = v_r0.z;
    if (R * R - d.y * d.y <= 0.0) return NO;
    int step = int(v_r0.w + 0.5);
    float h = hash2(int(floor(d.y / (6.0 * u_mps))), step, 104);
    float off = h > 0.8 ? (h - 0.9) * 60.0 * u_mps : 0.0;
    float D = length(d);
    float k = 1.0;
    if (D > 0.72 * R - 5.0) {
      if (D > R) return NO;
      float edge = R * (0.72 + 0.28 * vnoise2(atan(d.y, d.x) * 2.4 + 9.0, v_r1.z, 103));
      if (D > edge) return NO;
      k = min(1.0, (edge - D) / 5.0);
    }
    float n = vnoise2((d.x + off) * 0.55, d.y * 0.55 - v_r1.y, 105);
    bool spark = hash2(int(floor((d.x + off) / (2.0 * u_mps))), int(floor(d.y / (4.0 * u_mps))) * 31 + step, 106) > 0.99;
    return alienPut(lit, k * 0.05 * n, M_PLASMA, k * (0.09 * n * n * n + (spark ? 0.4 : 0.0) + (h > 0.8 ? 0.05 : 0.0)) * v_r1.x,
      spark ? M_BEACON : h > 0.8 ? M_LUME : M_PLASMA, OBJ_ALIEN);
  }
  if (kind == 10) {
    float e = 1.0 - abs(length(d / v_r2.xy) - 0.82) / 0.18;
    if (e <= 0.0) return NO;
    float g = v_r0.z * e * (v_r2.z + 0.9 * max(0.0, vnoise2(d.x * 0.3 - v_r0.w, d.y * 0.45, 311) - 0.55));
    return g < 0.03 ? NO : alienPut(lit, 0.0, M_PLASMA, g * v_r1.x, M_PLASMA, OBJ_ALIEN);
  }
  if (kind == 14) {
    // 字的小圖（packRune）：一格 2 位元，一個 float 12 格、一個像素 48 格
    int b = int(floor((0.5 - d.y / (2.0 * v_r0.z)) * ${f(LH)}));
    int c = int(floor((d.x / v_r0.z + 0.5) * ${f(LW)}));
    if (b < 0 || b >= ${LH} || c < 0 || c >= ${LW}) return NO;
    int n = int(v_r0.w + 0.5);
    int q = (b * ${LW} + c) / 12;
    int bits = int(texelFetch(u_data, ivec2((n % ${RUNE_ROW}) * ${RUNE_TEX} + q / 4, textureSize(u_data, 0).y - 1 - n / ${RUNE_ROW}), 0)[q % 4]);
    int v = (bits >> (2 * ((b * ${LW} + c) % 12))) & 3;
    if (v == 0) return NO;
    float k = v == 2 ? 1.0 : v_r1.w > 0.5 ? 0.7 : 0.0;
    return alienPut(lit, v_r1.x * k, M_BEACON, v_r1.y * k, M_BEACON, int(v_r1.z + 0.5));
  }
  float u = dot(d, v_r0.zw);
  float s = d.y * v_r0.z - d.x * v_r0.w;
  if (kind == 16) {
    // 岩石的粉塵：洞裡一條、洞口和盡頭各一團，裡面有小石頭掉下來
    float e = u >= 0.0 && u <= v_r1.x ? 1.0 - abs(s) / ${f(DUST.HALF)} : 0.0;
    e = max(e, 1.0 - length(vec2(u + 0.4 * v_r2.x, s)) / v_r2.x);
    if (v_r2.y > 0.0) e = max(e, 1.0 - length(vec2(u - v_r1.x, s)) / v_r2.y);
    if (e <= 0.0) return NO;
    vec2 q = d + v_r0.zw * v_r2.w + vec2(0.0, 0.9 * v_r1.y);
    float n = 0.62 * vnoise2(q.x * 0.15, q.y * 0.15, 151) + 0.38 * vnoise2(q.x * 0.45, q.y * 0.45, 152);
    float g = v_r2.z * min(1.0, 2.4 * e) * (n - v_r1.z) / (1.0 - v_r1.z);
    int m = n > 0.58 ? M_ROCK : M_DEBRIS;
    for (int l = 0; l < 2; l++) {
      vec2 c = vec2(d.x, d.y + (l == 0 ? ${f(DUST.FALL0)} : ${f(DUST.FALL1)}) * v_r1.y) / max(l == 0 ? ${f(DUST.BIT0)} : ${f(DUST.BIT1)}, 2.5 * u_mps);
      vec2 i = floor(c);
      vec2 o = c - i - 0.5;
      if (hash2(int(i.x), int(i.y), 153 + l) <= 1.0 - ${f(DUST.BITS)} * v_r2.z * min(1.0, 3.0 * e) || dot(o, o) > 0.16) continue;
      g = max(g, 0.9);
      m = M_ROCK;
    }
    return g < 0.05 ? NO : alienPut(lit, 1.1 * g, m, g * v_r1.w, m, OBJ_WATER);
  }
  // 激光：越遠越寬的一道光，兩邊是往前削的火舌
  float g = 0.0;
  int m = M_PLASMA;
  if (v_r1.x > 0.0 && u > 0.0 && u < v_r1.w && abs(s) < v_r3.z) {
    float hw = v_r1.y * (1.0 + ${f(CANNON.OPEN - 1)} * min(1.0, u / ${f(CANNON.SPREAD)}));
    float c = 1.0 - (v_r1.w - u) / (1.6 * hw);
    if (c > 0.0) hw *= sqrt(max(0.0, 1.0 - c * c));
    if (hw > 0.05) {
      float n = vnoise2(u * 0.13 - v_r1.z, s * 0.5 + 40.0, 131);
      float e = abs(s) / hw;
      float q = u / ${f(CANNON.TONGUE)} - v_r3.x + (s > 0.0 ? 0.5 : 0.0);
      float h = q - floor(q);
      float edge = 1.0 + ${f(CANNON.LICK)} * h * sqrt(h) * (0.35 + 0.65 * hash2(int(floor(q)), s > 0.0 ? 1 : 0, 133));
      if (e < 0.5 + 0.3 * n) {
        g = 1.7 + 0.5 * n;
        m = M_BEACON;
      } else if (e < 1.0) {
        g = 1.0 + 0.7 * n;
        m = n > 0.5 ? M_ZAP : M_BEACON;
      } else if (e < edge) {
        g = 0.6 + 0.6 * n;
        m = n > 0.55 ? M_ZAP : M_PLASMA;
      } else g = 0.5 * exp(-(e - edge) * hw / ${f(CANNON.HALO)});
      g *= v_r1.x;
    }
  }
  // 根部的能量球：四周一根一根的尖刺，蓄力的時候一道一道的光往裡面縮
  float D = length(d);
  if (v_r2.x > 0.0 && D < v_r3.w) {
    float r = v_r2.y;
    float th = atan(d.y, d.x) / 6.283185307 + 0.5;
    float q = th * ${f(CANNON.SPIKES)};
    float i = min(${f(CANNON.SPIKES - 1)}, floor(q));
    float h = hash2(int(i), 0, 134);
    float k = 1.0 - abs(2.0 * (q - i) - 1.0);
    float edge = r * (1.0 + ${f(CANNON.SPIKE)} * k * k * (0.6 + 0.4 * sin(v_r2.z * (3.0 + floor(4.0 * h)) + 40.0 * h)));
    float v = v_r2.x * (D < 0.7 * r ? 2.0 : D < r ? 1.5 : D < edge ? 1.0 : 0.6 * exp((edge - D) / ${f(CANNON.HALO)}));
    if (v > g) {
      g = v;
      m = D < 0.7 * r ? M_BEACON : D < r ? M_ZAP : M_PLASMA;
    }
    if (v_r2.w > 0.0 && D > r) {
      q = th * ${f(CANNON.RAYS)};
      i = min(${f(CANNON.RAYS - 1)}, floor(q));
      h = v_r3.y + hash2(int(i), 0, 135);
      int j = int(floor(h));
      h = fract(h);
      float head = r + ${f(CANNON.PULL)} * (1.0 - h);
      float p = v_r2.w * (0.25 + 0.85 * h);
      if (p > g && D > head && D < head + 1.0 + 3.0 * h && abs(q - i - 0.2 - 0.6 * hash2(int(i), j, 136)) * ${f((2 * Math.PI) / CANNON.RAYS)} * D < max(0.3, 0.55 * u_mps)) {
        g = p;
        m = M_BEACON;
      }
    }
  }
  return g < 0.05 ? NO : alienPut(lit, 0.0, m, g, m, OBJ_ALIEN);
}
`

/**
 * 井主的一個取樣點（level/lordskin.ts 的 seg、clothAt、hoodAt、eye、fireball，公式要一樣）：回傳亮度、材質、z（亮度是負的 = 這裡沒有）。
 * v_r0：自己發的光多亮、出現幾成、從哪裡算起；v_code：井主的資料從 u_data 的第幾個開始
 */
const LORD_AT = `
in vec4 v_a;
in vec3 v_b;
vec4 lordData(int n) { int i = v_code + n; return texelFetch(u_data, ivec2(i & 1023, i >> 10), 0); }
/** 這一面對著船（探照燈）多少 */
float lordFace(vec2 P, vec3 n) {
  vec2 l = lordData(${LD.BODY}).xy - P;
  float d = length(l);
  float lz = 6.0 + 0.5 * d;
  return max(0.0, dot(n, vec3(l, lz)) / sqrt(d * d + lz * lz));
}
/** 布自己發的光是什麼顏色（hue） */
int lordHue(float tone, float rim, vec2 q) {
  if (rim > tone) return M_GILT;
  return tone * ${f(1 / TRIM.SHADE)} > 0.5 + vnoise2(q.x, q.y, ${CLOTH_SEED[0]}) ? M_CLOAK : M_CLOAK_FOLD;
}
/** 金邊多亮（gilt） */
float lordGilt(float k, float ao, float dirt) {
  return (0.34 + 0.7 * k * k + 0.5 * pow(k, 10.0)) * (0.5 + 0.5 * ao) * dirt;
}
/** 眼球的火照到這一面多少；soft：背對著的也照得到幾成 */
float lordGlow(vec2 P, float z, vec3 n, float soft) {
  vec4 F = lordData(${LD.BODY + 2});
  vec3 d = vec3(F.yz - P, F.w - z);
  float l = length(d) + 1e-6;
  float k = clamp((${f(LORD_GLOW[1])} - l) / ${f(LORD_GLOW[1] - LORD_GLOW[0])}, 0.0, 1.0);
  return lordData(${LD.BODY + 1}).w * k * k * max(0.0, soft + (1.0 - soft) * dot(n, d) / l);
}
/** 眼球：一顆球加上外面的火苗（fireball）。q 離中間多遠（除以半徑）；回傳亮度、材質、z */
vec3 lordFire(vec2 P, vec2 q, float lit) {
  const vec3 NO = vec3(-1.0, 0.0, 0.0);
  float D2 = dot(q, q);
  if (D2 >= ${f((1 + FIRE.OUT) * (1 + FIRE.OUT))}) return NO;
  float T = v_r2.z;
  float pw = v_r1.y;
  float o = lordData(${LD.BODY + 3}).x;
  float z = v_r3.x;
  float I;
  if (D2 < 1.0) {
    vec3 n = vec3(q, sqrt(1.0 - D2));
    z += v_r1.x * n.z;
    vec3 G = vec3(v_r1.zw, 1.0) / sqrt(dot(v_r1.zw, v_r1.zw) + 1.0);
    vec3 S = vec3(G.z, 0.0, -G.x) / sqrt(G.x * G.x + G.z * G.z);
    float p = dot(n, S);
    float s = dot(n, cross(G, S));
    float w = dot(n, G);
    float ap = abs(p);
    if (w > 0.0 && ap / pw + s * s / ${f(FIRE.PH * FIRE.PH)} < 1.0) {
      vec2 R = eyesPut(P.x, P.y, lit, 0.0, M_BEAST_IRIS, 0.01, M_BEAST_IRIS, 0.0);
      return vec3(R, z);
    }
    float l = sqrt(p * p + s * s);
    float rho = w > 0.0 ? l : 2.0 - l;
    float phi = atan(s, ap);
    float side = p < 0.0 ? 37.0 : 0.0;
    float a = vnoise2(phi * 4.6 + side, rho * 1.7 - T * 0.8, ${FIRE.SEED});
    float b = vnoise2(phi * 10.5 + side, rho * 2.9 - T * 1.5, ${FIRE.SEED + 1});
    float as = abs(s);
    float eh = max(0.0, ap - pw * max(0.0, 1.0 - as * as / ${f(FIRE.PH * FIRE.PH)}));
    float ev = max(0.0, as - ${f(FIRE.PH)});
    float e = sqrt(eh * eh + 4.0 * ev * ev);
    float k = 0.55 * a + 0.45 * b;
    I = 0.26 + 0.8 * sst(0.22, 0.78, k) + 0.75 * exp(-e * 11.0) + 0.36 * sst(0.62, 1.0, rho) * b - 0.42 * sst(0.55, 0.2, a) * sst(0.06, 0.22, e);
    I = max(0.1, I) * (1.0 - sst(0.7, 1.0, ap / (4.0 * o * o) + s * s / ((${f(FIRE.PH)} + 2.0 * o) * (${f(FIRE.PH)} + 2.0 * o))));
  } else {
    float k = 0.6 * vnoise2(q.x * 3.1, q.y * 1.7 - T * 1.7, ${FIRE.SEED + 2}) + 0.4 * vnoise2(q.x * 7.3, q.y * 3.7 - T * 3.1, ${FIRE.SEED + 3});
    I = (1.0 - (sqrt(D2) - 1.0) / (${f(FIRE.OUT)} * (1.0 - 0.6 * sst(0.0, 0.6, q.y)))) * (0.35 + 1.9 * k) - 0.2 - 2.0 * (1.0 - o);
    if (I < 0.05) return NO;
    z += ${f(FIRE.FRONT)} * v_r1.x;
  }
  float hue = I * v_r2.w;
  int m = hue < ${f(FIRE_T[0])} ? M_BEAST_IRIS : hue < ${f(FIRE_T[1])} ? M_LAVA : hue < ${f(FIRE_T[2])} ? M_EMBER : M_MAGMA;
  vec2 R = eyesPut(P.x, P.y, lit, 0.0, m, min(1.25, I) * v_r2.x, m, 0.5);
  return vec3(R, z);
}
vec3 lordAt(vec2 P, float lit) {
  const vec3 NO = vec3(-1.0, 0.0, 0.0);
  int kind = int(v_s.w + 0.5);
  vec2 d = P - v_r0.zw;
  vec2 R;
  float z;
  vec4 K = lordData(${LD.BODY + 1});
  if (kind == 17) {
    vec2 D = v_r1.xy;
    float L2 = max(1e-6, dot(D, D));
    float L = sqrt(L2);
    float h0 = dot(d, D) / L2;
    float h = clamp(h0, 0.0, 1.0);
    vec2 q = d - D * h;
    float r = v_r1.z + (v_r1.w - v_r1.z) * h;
    if (dot(q, q) >= r * r) return NO;
    float u = clamp((d.y * D.x - d.x * D.y) / L / r, -1.0, 1.0);
    float nz = sqrt(1.0 - u * u);
    z = v_r3.x + v_r3.y * h + r * nz;
    float arc = v_r2.x + clamp(h0, -v_r2.z, 1.0 + v_r2.z) * v_r2.y;
    vec3 n = vec3(vec2(-D.y, D.x) / L * u, nz);
    float rim = sst(0.6, 1.0, abs(u));
    float key = max(0.0, dot(n, K.xyz));
    float face = lordFace(P, n);
    float wet = pow(key, 14.0);
    float a = 0.04 + 0.45 * face + 0.35 * wet;
    float g = 0.015 + 0.34 * key * key + 0.35 * wet + 0.14 * rim;
    int m = M_MIRE;
    if (r > 1.6 * u_mps) {
      float da = (fract(arc) - 0.5) * ${f(GAP)} * r;
      float ds = sqrt(da * da + 2.0 * max(0.0, 1.0 - u * v_r3.z - nz * v_r3.w) * r * r) / (0.42 * r);
      if (ds < 1.0) {
        bool ring = ds > 0.45;
        a = ring ? 0.2 + 0.6 * face : 0.06;
        g = ring ? 0.1 + 0.16 * key + 0.34 * sst(0.2, 1.0, sin(arc * 0.55 - lordData(${LD.BODY + 2}).x + v_r2.w)) : 0.015;
        m = M_GILT;
      }
    }
    R = eyesPut(P.x, P.y, lit, v_s.x * a, m, v_s.x * g, m, 0.35 + 0.65 * rim);
  } else if (kind == 18 || kind == 20) {
    // 畫面的 y 往下：背對鏡頭的那一面在這裡是正面
    bool inner = gl_FrontFacing;
    bool hood = kind == 20;
    if (hood && inner) return NO;
    vec3 n = normalize(v_a.xyz) * (inner ? -1.0 : 1.0);
    z = v_a.w;
    float key = max(0.0, dot(n, K.xyz));
    float rim = 1.0 - abs(n.z);
    rim = rim * rim * rim;
    float a;
    float g;
    float e;
    int m = M_CLOAK;
    int gm = M_CLOAK;
    if (hood) {
      // v_b.z 是摺痕多深（0 凹、1 凸）
      float c = abs(v_b.x * ${f((2 * Math.PI) / HC)} - PI);
      float q = v_b.y;
      float hem = sst(${f(HR - 4.5)}, ${f(HR - 1)}, q);
      if (hem > 0.0 && vnoise2(c * 11.0, 3.5, ${CLOTH_SEED[0]}) > 1.55 - 0.85 * hem) return NO;
      float lip = sst(${f(LIP - 0.5)}, ${f(LIP + 0.2)}, q) * (1.0 - sst(${f(LIP + 0.6)}, ${f(LIP + 1.8)}, q));
      float heat = lordGlow(P, z, n, q < ${f(LIP - 0.5)} ? 0.15 : 0.75 * lip);
      float dirt = 0.72 + 0.4 * vnoise2(c * 5.0, q * 0.55, ${CLOTH_SEED[1]});
      if (q < ${f(LIP - 0.5)}) {
        a = 0.02;
        g = (0.4 + 0.8 * sst(-0.1, -0.8, cos(c))) * heat * dirt;
        m = gm = g > 0.4 ? M_BEAST_IRIS : M_LAVA_LIT;
        e = 0.05;
      } else {
        float face = lordFace(P, n);
        float low = ${f(HR - 1)} - q;
        bool trim = q < ${f(LIP + TRIM.LIP)} || low < ${f(TRIM.CAPE)} || (low > ${f(TRIM.CAPE_LINE[0])} && low < ${f(TRIM.CAPE_LINE[1])});
        float tone = (${f(TRIM.KEY)} * key * key * v_b.z + ${f(TRIM.FILL)} * (0.4 + 0.6 * v_b.z)) * dirt;
        a = trim ? lordGilt(face, v_b.z, dirt) : (0.03 + 0.72 * face) * v_b.z * dirt;
        g = trim ? lordGilt(key, v_b.z, dirt) + 0.16 * lip + 0.1 * hem : tone + ${f(TRIM.RIM)} * rim * v_b.z;
        m = trim ? M_GILT : v_b.z < ${f(TRIM.PIT)} ? M_CLOAK_FOLD : M_CLOAK;
        float r = 1.3 * heat;
        gm = r > 1.2 * g ? M_BEAST_IRIS : r > 0.5 * g ? M_LAVA : trim ? M_GILT : lordHue(tone, ${f(TRIM.RIM)} * rim * v_b.z, vec2(c * 22.0, q * 1.9));
        g += r;
        e = 0.2 + 0.5 * rim + 0.3 * lip;
      }
    } else {
      float c = v_b.x * ${f((2 * Math.PI) / FC)};
      float s = v_b.y / ${f(FR - 1)};
      if (s > 0.9 && vnoise2(c * 9.0, s * 7.0, ${CLOTH_SEED[0]}) > 1.5 - 0.7 * s) return NO;
      float fold = 0.5 * abs(cos(0.5 * (${f(FOLD[0])} * c + ${f(WARP[0])} * v_b.z))) + 0.38 * abs(cos(0.5 * (${f(FOLD[1])} * c + ${f(WARP[1])} * v_b.z))) +
        0.12 * abs(cos(0.5 * (${f(FOLD[2])} * c + ${f(WARP[2])} * v_b.z)));
      float deep = 0.55 + 0.45 * sst(0.05, 0.4, s);
      float ao = (1.0 - deep * (1.0 - sst(0.22, 0.95, fold))) * (0.12 + 0.88 * sst(${f(HEM_S - 0.03)}, ${f(HEM_S + 0.13)}, s)) * (inner ? 0.35 : 1.0);
      float dirt = 0.72 + 0.4 * vnoise2(c * 6.0, s * 24.0, ${CLOTH_SEED[1]});
      if (inner) rim = 0.0;
      float hem = sst(0.955, 1.0, s);
      float face = lordFace(P, n);
      e = 0.2 + 0.5 * rim;
      if (s > ${f(TRIM.HEM)} || (s > ${f(TRIM.HEM_LINE[0])} && s < ${f(TRIM.HEM_LINE[1])})) {
        a = lordGilt(face, ao, dirt);
        g = lordGilt(key, ao, dirt) + 0.14 * hem;
        m = gm = M_GILT;
        e += 0.3 * hem;
      } else {
        float tone = (${f(TRIM.KEY)} * key * key * ao + ${f(TRIM.FILL)} * (0.4 + 0.6 * ao)) * dirt;
        a = (0.03 + 0.72 * face) * ao * dirt;
        g = tone + ${f(TRIM.RIM)} * rim * ao;
        m = ao < ${f(TRIM.PIT)} ? M_CLOAK_FOLD : M_CLOAK;
        gm = lordHue(tone, ${f(TRIM.RIM)} * rim * ao, vec2(c * 22.0, s * 60.0));
      }
    }
    R = eyesPut(P.x, P.y, lit, a, m, g, gm, e);
  } else {
    z = v_r3.x;
    int fl = int(v_r2.y + 0.5);
    int lid = fl & 3;
    int iris = fl > 7 ? M_BEAST_GLOW : fl > 3 ? M_BEAST_IRIS : M_BEAST_EYE;
    vec2 q = d / v_r1.x;
    if (lid == ${LID.FIRE}) {
      vec3 F = lordFire(P, q, lit);
      return vec3(F.x < 0.0 ? F.x : F.x * v_r0.y, F.yz);
    }
    q.x /= v_r2.w;
    if (lid == ${LID.BUBBLE} || lid == ${LID.GEM}) {
      float D = length(q);
      if (D >= 1.0) return NO;
      vec2 ev = q / vec2(0.7, 1.06 * v_r1.y);
      float er = length(ev);
      if (er < 1.0) {
        bool hole = abs(ev.x - v_r1.z) / 0.24 + abs(ev.y - v_r1.w) / 0.8 < 1.0;
        R = eyesPut(P.x, P.y, lit, hole ? 0.03 : 1.0, iris, hole ? 0.0 : (1.0 - 0.45 * er) * v_r2.x, iris, 0.5);
      } else {
        float ring = sst(0.7, 1.0, D);
        int em = lid == ${LID.GEM} ? M_GILT : M_PLASMA;
        R = eyesPut(P.x, P.y, lit, 0.12 + 0.45 * ring, em, 0.06 + 0.5 * ring, em, 0.6);
      }
      return vec3(R.x * v_r0.y, R.y, z);
    }
    float vt = q.y - v_r2.z * q.x;
    float h = v_r1.y * (1.0 - q.x * q.x);
    if (abs(vt) >= h) return NO;
    bool hole = abs(q.x - v_r1.z) / 0.16 + abs(vt - v_r1.w) / (0.95 * v_r1.y) < 1.0;
    R = eyesPut(P.x, P.y, lit, hole ? 0.02 : 1.0, iris, hole ? 0.0 : (1.1 - 0.5 * abs(vt) / h - 0.3 * q.x * q.x) * v_r2.x, iris, 0.8);
  }
  return vec3(R.x * v_r0.y, R.y, z);
}
`

/** 疊到取樣點上：點（海雪、魚）、方塊（魚的回波、氣泡；6 個頂點一個方塊） */
export const SPRITE_VERT = SPRITE_COMMON + ALIEN_QUAD + `
uniform bool u_quads;
void main() {
  gl_PointSize = 1.0;
  if (u_kind == 18 || u_kind == 20) {
    lordMesh(gl_VertexID);
    return;
  }
  v_a = vec4(0.0);
  v_b = vec3(0.0);
  if (u_kind >= 10) {
    int cn = gl_VertexID % 6;
    vec2 C, A, B;
    if (!alienQuad(gl_VertexID / 6, C, A, B)) {
      gl_Position = vec4(-2.0, -2.0, 0.0, 1.0);
      return;
    }
    vec2 at = C + A * (cn == 1 || cn == 2 || cn == 4 ? 1.0 : -1.0) + B * (cn == 2 || cn == 4 || cn == 5 ? 1.0 : -1.0);
    gl_Position = vec4(vec2(at.x, u_y0 - at.y) / u_mps / vec2(u_sN) * 2.0 - 1.0, 0.0, 1.0);
    return;
  }
  int id = u_quads ? gl_VertexID / 6 : gl_VertexID;
  ivec2 k;
  int n;
  if (!sprite(id, k, n)) {
    gl_Position = vec4(-2.0, -2.0, 0.0, 1.0);
    return;
  }
  vec2 sz = vec2(u_sN);
  if (!u_quads) {
    // 大的氣泡 2 × 2：從第 k 個取樣點往右、往下
    float z = u_kind == 7 ? float(n) : 1.0;
    gl_PointSize = z;
    gl_Position = vec4((vec2(k) + 0.5 * z) / sz * 2.0 - 1.0, 0.0, 1.0);
    return;
  }
  int corner = gl_VertexID % 6;
  vec2 q = vec2(corner == 1 || corner == 2 || corner == 4 ? 1.0 : 0.0, corner == 2 || corner == 4 || corner == 5 ? 1.0 : 0.0);
  vec2 lo = vec2(k - n);
  vec2 hi = vec2(k + n + 1);
  gl_Position = vec4(mix(lo, hi, q) / sz * 2.0 - 1.0, 0.0, 1.0);
}`

export const SPRITE_FRAG = HEAD + consts() + NOISE + PINGS + `
uniform float u_mps;
uniform float u_y0;
uniform sampler2D u_field;
uniform sampler2D u_light;
uniform sampler2D u_data;
flat in float v_v;
flat in int v_m;
flat in vec4 v_s;
flat in int v_code;
out vec4 o;
` + ROCK_AT + EYES_AT + ALIEN_AT + LORD_AT + `
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float v = v_v;
  if (v_s.w > 2.5) {
    int under = int(texelFetch(u_field, p, 0).g + 0.5) >> 6;
    bool over = v_s.w > 16.5 || (v_s.w > 4.5 && v_s.w < 6.5 && v_m > 1);
    if (under != OBJ_WATER && !(under == OBJ_SUB && over) && !(v_s.w > 16.5 && v_s.w < 17.5 && v_s.y > 0.5)) discard;
    if (v_s.w > 9.5) {
      vec2 at = vec2((float(p.x) + 0.5) * u_mps, u_y0 - (float(p.y) + 0.5) * u_mps);
      float lit = min(1.1, texelFetch(u_light, ivec2(p.x / SX, p.y / SY), 0).r * 3.2);
      if (v_s.w > 16.5) {
        // 井主：誰在前面看 z；船在中間，抓船的觸手繞到前面的那一段才蓋得住船
        vec3 L = lordAt(at, lit);
        if (L.x < 0.0 || (under == OBJ_SUB && L.z <= ${f(Z_SHIP)})) discard;
        gl_FragDepth = ${f(LORD_Z[0])} - ${f(LORD_Z[1])} * clamp(L.z, -${f(LORD_Z[2])}, ${f(LORD_Z[2])});
        o = vec4(L.x, L.y + 64.0 * float(OBJ_LORD), 0.0, 0.0);
        return;
      }
      vec2 R = alienAt(at, lit);
      if (R.x < 0.0) discard;
      gl_FragDepth = v_v;
      o = vec4(R, 0.0, 0.0);
      return;
    }
    if (v_s.w < 3.5) {
      // 火山彈：實心的，再暗也蓋住後面的東西（材質多記一個 OBJ_BOMB）；比所有小東西都近，兩顆疊在一起的話號碼大的在前面
      vec2 at = vec2((float(p.x) + 0.5) * u_mps - v_s.x, u_y0 - (float(p.y) + 0.5) * u_mps - v_s.y);
      vec2 R = rockAt(at, u_mps, texelFetch(u_light, ivec2(p.x / SX, p.y / SY), 0).r);
      if (R.x < 0.0) discard;
      gl_FragDepth = 1.0 - (8.0 + 7.0 * v_v) / 16.0;
      o = vec4(R.x, R.y + 64.0 * float(OBJ_BOMB), 0.0, 0.0);
      return;
    }
    if (v_s.w > 4.5) {
      // 千眼：蓋住所有的小東西（火山彈在牠前面）；眼睛在身體前面，第二隻在第一隻前面
      float x = (float(p.x) + 0.5) * u_mps;
      float y = u_y0 - (float(p.y) + 0.5) * u_mps;
      float lit = min(1.1, texelFetch(u_light, ivec2(p.x / SX, p.y / SY), 0).r * 3.2);
      vec2 R = v_s.w < 5.5 ? eyesBody(x, y, lit) : eyesEye(x, y, lit);
      if (R.x < 0.0) discard;
      gl_FragDepth = 0.52 - 0.008 * v_r0.w - 0.006 * v_v;
      o = vec4(R.x, R.y + 64.0 * float(OBJ_BEAST), 0.0, 0.0);
      return;
    }
  } else if (v_s.w > 0.0) {
    float x = (float(p.x) + 0.5) * u_mps;
    float y = u_y0 - (float(p.y) + 0.5) * u_mps;
    float d = length(vec2(x - v_s.x, y - v_s.y));
    if (v_s.w < 1.5) {
      // 魚的回波：圓裡面、而且是海水
      if (d > v_s.z + 0.5 * u_mps) discard;
      if ((int(texelFetch(u_field, p, 0).g + 0.5) >> 6) != OBJ_WATER) discard;
      v = v_v * (d < v_s.z ? 1.0 : 0.5);
    } else {
      // 大氣泡：一圈亮邊
      float dd = d / u_mps - v_s.z;
      v = v_v * (exp(-dd * dd / 0.5) + (dd < 0.0 ? 0.15 : 0.0));
      if (v <= 0.05) discard;
    }
  }
  // 越亮的越近：深度測試留下最亮的（一樣亮的話先畫的留著，跟 CPU 版「比較亮才蓋過去」一樣）
  gl_FragDepth = 1.0 - clamp(v, 0.0, 7.99) / 16.0;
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

/** 解夢的畫面（level/dreamskin.ts 的 DreamSkin，公式要一樣）：每個取樣點自己算，只看在畫面的哪裡 */
const DREAM_AT = `
uniform vec4 u_dr[4]; // 中間在第幾個取樣點（左右、上下）、1 有幾個取樣點、1 = 有夢；眼皮多高、往兩邊收多快、外面剩多亮、瞳孔；流到哪裡、多紅、眼皮的邊參差多少、1 = 外面全黑了；整顆放大幾倍、火燒多大
/** 在眼皮裡面多深（負的 = 外面）：像紙燒開的邊；P 是離畫面中間多遠 */
float dreamLid(vec2 P) {
  float h = u_dr[1].x * (1.0 - u_dr[1].y * P.x * P.x) - abs(P.y);
  float c = u_dr[2].z;
  if (abs(h) > c) return h;
  return h + c * (vnoise2(8.0 * P.x + 5.0 * P.y, 8.0 * P.y - 5.0 * P.x - 3.0 * u_dr[2].x, ${DR.SEED + 6}) + vnoise2(18.0 * P.x - 15.0 * P.y, 18.0 * P.y + 15.0 * P.x, ${DR.SEED + 7}) - 1.0);
}
/** 一圈的值雜訊：左右 px 格接成一圈，往外的方向每 ${ROWS} 格重複 */
float ringNoise(float x, float y, int px, int seed) {
  float xf = floor(x);
  float yf = floor(y);
  int x0 = int(xf - float(px) * floor(xf / float(px)));
  int x1 = x0 + 1 == px ? 0 : x0 + 1;
  int y0 = int(yf) & ${ROWS - 1};
  int y1 = (y0 + 1) & ${ROWS - 1};
  float fx = x - xf;
  float fy = y - yf;
  float u = fx * fx * (3.0 - 2.0 * fx);
  float a = hash2(x0, y0, seed);
  float b = hash2(x1, y0, seed);
  float c = hash2(x0, y1, seed);
  float d = hash2(x1, y1, seed);
  float top = a + (b - a) * u;
  return top + (c + (d - c) * u - top) * fy * fy * (3.0 - 2.0 * fy);
}
/** 在火舌裡面多深（1 = 正中間、0 = 邊）：這一層 n 條，最長 len；g 是離根多遠 */
float dreamTongue(float x, float g, int n, float len, float rate, float flow, int seed) {
  float k = floor(x);
  int ix = int(k - float(n) * floor(k / float(n)));
  float s = flow * rate + 9.0 * hash2(ix, 5, seed);
  float i = floor(s);
  float u = s - i;
  float h0 = hash2(ix, int(i), seed + 1);
  float q = h0 + (hash2(ix, int(i) + 1, seed + 1) - h0) * u * u * (3.0 - 2.0 * u);
  float y = g / (len * (0.25 + 0.2 * q + 0.95 * q * q));
  return (y < 1.0 ? (1.0 - y) * (1.2 + 0.3 * y - 0.9 * y * y) : 1.0 - y) - abs(2.0 * (x - k) - 1.0);
}
/** 回傳亮度，m 是材質；P 已經除掉整顆放大的倍數 */
float dreamAt(vec2 P, float inside, out int m) {
  float pupil = u_dr[1].w;
  float flow = ${f(DR.FLOW)} * u_dr[2].x;
  float rage = u_dr[2].y;
  float r = length(P);
  float glow = 0.16 + 0.5 * rage;
  float v;
  m = M_BEAST_IRIS;
  if (r < pupil - ${f(0.5 * DR.RIM)}) v = glow * exp(9.0 * (r - pupil));
  else {
    float a = atan(P.x, P.y);
    float lr = log(r);
    float root = max(pupil, ${f(DR.ROOT)});
    float g = (r - root) / (${f(DR.OUT)} - root);
    float gg = max(0.0, g);
    float th = a + ${f(DR.RISE)} * gg * sin(a) + 0.09 * sin(2.0 * a + 1.1 + 0.3 * flow) + 0.05 * sin(5.0 * a - 0.4 * flow);
    float e = ringNoise(th * ${f(CURL[0] / (2 * Math.PI))}, ${f(CURL[1])} * lr - ${f(CURL[2])} * flow, ${CURL[0]}, ${DR.SEED});
    th += gg * (0.1 * sin(3.0 * th + 7.0 * lr - 4.0 * flow) + 0.05 * sin(8.0 * th - 13.0 * lr + 7.0 * flow + 1.7) + 0.35 * (e - 0.5));
    float c = ringNoise(th * ${f(WISP[0] / (2 * Math.PI))}, ${f(WISP[1])} * lr - ${f(WISP[2])} * flow, ${WISP[0]}, ${DR.SEED + 2});
    float n = 0.55 * ringNoise(th * ${f(HAIR[0] / (2 * Math.PI))} + 1.2 * c, ${f(HAIR[1])} * lr - ${f(HAIR[2])} * flow, ${HAIR[0]}, ${DR.SEED + 1}) + 0.45 * c;
    float edge = r - pupil + ${f(DR.RIM)} * (0.5 - n);
    if (edge < 0.0) v = glow * exp(9.0 * min(0.0, r - pupil));
    else {
      float cut = 0.55 * (c - 0.3) * sst(${f(DR.TORN[0])}, ${f(DR.TORN[1])}, g) + 0.35 * (e - 0.5) * gg;
      float up = gg * (1.0 - 0.23 * cos(a)) / ((1.0 + ${f(DR.WILD)} * rage) * u_dr[3].y);
      float heat = 1.0 - 7.0 * gg;
      float d;
      ${TONGUES.map(([n, len, rate, cool, hot, deep], l) => {
        const at = `dreamTongue(th * ${f(n / (2 * Math.PI))} + ${f(0.37 * (l + 1))}, up, ${n}, ${f(len)}, ${f(rate)}, flow, ${DR.SEED + 10 + 2 * l})`
        return l === 0
          ? `heat = max(heat, ${f(hot)} * sst(${f(-SMOULDER)}, ${f(deep)}, ${at} - 0.5 * cut));`
          : `d = ${at} - cut;\n      if (d > 0.0) heat = max(heat, ${f(cool)} + ${f(hot)} * sst(0.0, ${f(deep)}, d));`
      }).join('\n      ')}
      heat *= max(${f(DR.DIM)} + ${f(1 - DR.DIM)} * sst(${f(DR.SHADE[0])}, ${f(DR.SHADE[1])}, r), 1.0 - 14.0 * edge);
      heat *= 0.42 + sst(${f(DR.LIT[0])}, ${f(DR.LIT[1])}, n);
      v = 0.05 + 1.15 * heat;
      heat -= 0.5 * rage;
      m = ${FIRE_HUE.map(([to, mat], k) => (k < FIRE_HUE.length - 1 ? `heat < ${f(to)} ? ${mat} : ` : String(mat))).join('')};
    }
    if (g > 0.05) {
      vec2 q = vec2(th * ${f(SPARK.N / (2 * Math.PI))}, ${f(SPARK.LEN)} * lr - ${f(SPARK.V)} * flow);
      vec2 k = floor(q);
      int ix = int(k.x - ${f(SPARK.N)} * floor(k.x / ${f(SPARK.N)}));
      int iy = int(k.y);
      float h1 = hash2(ix, iy, ${DR.SEED + 30});
      if (h1 < ${f(SPARK.P)}) {
        q -= k + 0.25 + 0.5 * vec2(hash2(ix, iy, ${DR.SEED + 31}), hash2(ix, iy, ${DR.SEED + 32}));
        float s = 1.0 - length(q * vec2(${f((2 * Math.PI) / SPARK.N)}, ${f(SPARK.THIN / SPARK.LEN)}) * r) / max(1.2 / u_dr[0].z, ${f(SPARK.R[0])} + ${f(SPARK.R[1] / SPARK.P)} * r * h1);
        if (s > 0.0 && 0.4 + s > v) {
          v = 0.4 + s;
          m = s > 0.45 ? M_MAGMA : M_LAVA;
        }
      }
    }
  }
  if (inside < 0.3) {
    v *= sst(0.0, 0.3, inside);
    if (inside < 0.05) {
      m = inside < 0.02 ? M_LAVA : M_BEAST_IRIS;
      v = 0.95 * (1.0 - inside / 0.05);
    }
  }
  return v;
}
`

// ── cell：每一格挑字、上色 ─────────────────────────────────────────
export const CELL_FRAG = HEAD + consts() + NOISE + ENV_U + FLOE_CELL + SMOKE_AT + CELL_U + WALL_AT + DREAM_AT + `
uniform sampler2D u_field;
uniform sampler2D u_over;
uniform sampler2D u_codes;
uniform sampler2D u_ramp;  // RES + 1：亮度字、亮度、墨水量曲線
uniform sampler2D u_shape; // 形狀比對的字：第 0、1 列是 8 個區域的墨水，第 2 列是字的編號
uniform sampler2D u_ink;   // 每個字的墨水量
uniform sampler2D u_pat;   // 第 0 列：點字、方塊是圖樣 → 字，雙色字是哪幾個取樣點亮 → 字；第 1 列：外星字從淡到濃
uniform int u_nShape;
uniform bool u_pattern;
uniform bool u_duo;        // 雙色字：每格多一個背景色（oBg）
uniform int u_firstInk;
uniform int u_fixG[5];     // 指定的字（codes）→ 第幾個字
uniform int u_look;        // 0 彩色、1 灰階、2 單色
uniform vec3 u_pal[${MAT_COUNT}];
uniform sampler2D u_env;   // 關卡：每一格的霧（light 算的）
uniform float u_emi;       // 過載斷電的電波紋（World.emi；0 = 沒有）
uniform float u_emiT;      // 世界的時間（電波紋捲動）
uniform ivec2 u_emiN;      // 取樣點有幾欄、幾列（電波紋照畫面的比例畫）
uniform int u_dots;        // 圓點（千眼）的第一個字（core/hifi.ts 的 DOTS0）；0 = 畫面上沒有千眼
uniform bool u_runes;      // 畫面上有異文（外星字）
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

int dotSize(float v) { return min(${DOTS - 1}, int(sqrt(min(1.0, v * ${f(DOT_GAIN)})) * ${f(DOTS - 1)} + ${f(DOT_ROUND)})); }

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
  int nBeast = 0; // 幾個取樣點是千眼、異文、岩石
  int nAlien = 0;
  int nRock = 0;
  vec4 EV = vec4(0.0);
  vec4 SK = vec4(0.0);
  float smkCov = 0.0;
  float smkBeam = 0.0;
  float vig = 1.0;
  // 解夢：外面全黑了，煙、霧、冰牆都不算（船在牠的眼睛前面，清清楚楚的）
  bool dreamt = u_dr[0].w > 0.0;
  bool dark = dreamt && u_dr[2].w > 0.0;
  bool envOn = u_envOn && !dark;
  bool wall = u_walled && !dark && wallSetup(c);
  int covered = 0;
  if (envOn) {
    EV = texelFetch(u_env, c, 0);
    vig = vignette(c, textureSize(u_env, 0));
    if (u_smoky) {
      // 黑煙（render.ts 的 smoke）：這一格蓋滿多少
      SK = texelFetch(u_smk, c, 0);
      smkCov = 0.7 * min(1.0, max(SK.x, SK.y - 2.0 * floor(SK.y * 0.5)));
      if (smkCov > 0.0) {
        smkBeam = texelFetch(u_light, c, 0).r;
        smokeSetup((float(c.x * SX) + float(SX) * 0.5) * u_mps, u_y0 - (float(c.y * SY) + float(SY) * 0.5) * u_mps, SK);
      }
    }
  }
  for (int s = 0; s < 8; s++) {
    ivec2 p = ivec2(c.x * SX + (s & 1), c.y * SY + (s >> 1));
    vec2 F = texelFetch(u_field, p, 0).rg;
    vec2 O = texelFetch(u_over, p, 0).rg;
    int fm = int(F.y + 0.5);
    int ob = fm >> 6;
    float v = F.x;
    int m = fm & 63;
    int om = int(O.y + 0.5);
    if (om > 63) {
      // 火山彈、千眼：實心的，再暗也蓋過去
      v = O.x;
      m = om & 63;
      ob = om >> 6;
    } else if (O.x > v) {
      v = O.x;
      m = om;
    }
    if (smkCov > 0.0) {
      // 黑煙：在潛水艇後面、岩石擋得住（後面的岩壁只暗一點）
      float thru = smkThru(m);
      if (ob == OBJ_ROCK) v *= 1.0 - smkCov * thru;
      else {
        vec3 sh = smokeAt((float(p.x) + 0.5) * u_mps, u_y0 - (float(p.y) + 0.5) * u_mps, SK, smkBeam);
        if (sh.x > 0.0) {
          float sa = ob == OBJ_SUB ? sh.x * ${f(SMOKE.SUB)} : ob == OBJ_BOMB ? sh.x * ${f(SMOKE.BOMB)} : sh.x;
          float vs = sh.y * sa;
          v *= 1.0 - sa * thru;
          if (vs > v) m = int(sh.z + 0.5);
          v += vs;
        }
      }
    }
    if (envOn) {
      // 關卡：冰縫的光（只加在海水上）、霧（聲納看到的東西擋得比較少）、前面的碎屑、四周暗一點（render.ts 的 overlay）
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
        vec2 fh = floeAt((float(p.x) + 0.5) * u_mps, u_y0 - (float(p.y) + 0.5) * u_mps,
          (float(c.x * SX) + float(SX) * 0.5) * u_mps, u_y0 - (float(c.y * SY) + float(SY) * 0.5) * u_mps);
        if (fh.x > 0.0) {
          float kf = 1.0 - fh.x * (ac ? 0.55 : 1.0);
          if (fh.y > v * kf) m = M_DEBRIS;
          v = v * kf + fh.y;
        }
      }
      if (wall) {
        // 前景的冰牆：船、岩壁都在冰後面，洞裡才看得清楚（icewall.ts 的 wallOver）
        vec4 I = wallOver((float(s & 1) + 0.5 - float(SX) * 0.5) * u_mps, (float(SY) * 0.5 - 0.5 - float(s >> 1)) * u_mps, ob == OBJ_WATER);
        if (I.w > 0.0) {
          if (I.y > 0.0) covered++;
          float thru = iceThru(m);
          if (ob == OBJ_SUB) {
            v *= 1.0 - I.y * thru * ${f(WALL.SUB)};
            I.x *= ${f(WALL.SUBV)};
            if (I.x > v) m = int(I.z + 0.5);
            else if (thru == 1.0 && I.y > 0.0) m = M_ICE;
          } else {
            v *= 1.0 - I.y * thru;
            if (I.x > v) m = int(I.z + 0.5);
          }
          v += I.x;
        }
      }
      v *= vig;
    }
    if (dreamt && ob != OBJ_SUB && ob != OBJ_LORD) {
      // 解夢：眼睛在船、觸手後面，蓋住別的東西；氣泡也在前面（全黑以後 u_over 裡只剩氣泡和觸手）
      vec2 dp = vec2(float(p.x) + 0.5 - u_dr[0].x, u_dr[0].y - float(p.y) - 0.5) / u_dr[0].z;
      float in_ = dreamLid(dp);
      if (in_ <= 0.0) v *= u_dr[1].z;
      else {
        v = dreamAt(dp / u_dr[3].x, in_, m);
        ob = OBJ_WATER;
      }
      if (dark && om < 64 && O.x > v) {
        v = O.x;
        m = om;
      }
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
    else if (ob == OBJ_BEAST) nBeast++;
    else if (ob == OBJ_ALIEN) nAlien++;
    else if (ob == OBJ_ROCK) nRock++;
  }
  float vq = sum / 8.0;
  int mt = sm[best];
  vec3 pc = u_pal[mt];
  bool edge = hi > 0.05 && (mixed || hi - lo > max(${f(EDGE_T)}, ${f(EDGE_REL)} * hi));
  bool runes = u_runes && nAlien > 0 && nAlien >= nRock && !solid;
  if (runes || (u_dots > 0 && nBeast > 0 && nBeast >= nRock && !solid)) {
    float top = 0.0;
    float bot = 0.0;
    float ws = 0.0;
    vec3 col = vec3(0.0);
    for (int s = 0; s < 8; s++) {
      float x = max(0.0, sv[s]);
      float w = x * x + 1e-6;
      col += w * u_pal[sm[s]];
      ws += w;
      if (s < 4) top += x * 0.25;
      else bot += x * 0.25;
    }
    if (runes) {
      // 異文：照亮度挑差不多濃的外星字，每一格各自慢慢換字（level/yiwenskin.ts 的 mark、hifi.ts 的 paintAlt，公式要一樣）
      float v = 0.5 * (max(0.0, hi) + 0.5 * (top + bot));
      if (v < 0.035) {
        put(0, mt, vec3(0.0), 0.0);
        return;
      }
      float h = hash2(c.x, c.y, 911);
      int slot = int(floor(u_emiT * (0.35 + 0.9 * h) + 17.0 * h));
      float r = pow(min(1.0, v), 0.8) * ${f(RUNES - 1)} + (hash2(c.x + 977 * slot, c.y, 912) - 0.5) * 11.0;
      int g = clamp(int(floor(r + 0.5)), 0, ${RUNES - 1});
      put(int(texelFetch(u_pat, ivec2(g, 1), 0).r + 0.5), mt, col / ws, edgeTone(min(1.1, v * 1.25)));
      return;
    }
    // 千眼：上下兩個圓點，大小照亮度（level/eyeskin.ts 的 mark、hifi.ts 的 paintAlt，公式要一樣）
    int g = dotSize(top) * ${DOTS} + dotSize(bot);
    put(g == 0 ? 0 : u_dots + g, mt, col / ws, g == 0 ? 0.0 : 0.42 + 0.58 * pow(clamp(hi, 0.0, 1.0), 0.6));
    return;
  }
  // 冰後面的小東西（魚、氣泡）不要另外畫成一個字
  int code = covered > 4 ? 0 : int(texelFetch(u_codes, c, 0).r * 255.0 + 0.5);
  if (dreamt && !dark && dreamLid(vec2(float(c.x * SX) + ${f(SX / 2)} - u_dr[0].x, u_dr[0].y - float(c.y * SY) - ${f(SY / 2)}) / u_dr[0].z) > 0.0) code = 0;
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
