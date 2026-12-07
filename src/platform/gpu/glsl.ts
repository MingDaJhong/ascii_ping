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
import { MAT } from '../../core/grid'
import { TILE } from '../../core/ocean'
import { BAYER, CONTRAST, PATTERN_GAIN, RES, VMAX } from '../../core/hifi'
import { BEAM_DEPTH, BEAM_HALF, BEAM_I, BEAM_PEN, BEAM_PEN_E, BEAM_RANGE, BEAM_RAYS, HAZE, ICE_DEPTH, ROCK_LIT, SKIN_FADE, VIGNETTE } from '../../core/render'
import { ATTEN, BINS, BLIP_TERMS, ECHO_TERMS, RANGE, RING_TAIL, SHADOW, SPEED } from '../../core/sonar'
import { BLADES, NOTHING, PORT_R, PORT_V, PORTS, PROP_R, PROP_U, RIM_R, SAIL_T0, SAIL_T1, SAIL_TOP, TU0, TV0, U_STERN } from '../../core/sub'
import { CHUNK, CHUNK_M, DMAX, ROWS, SKIN, STRIDE, TEX, Y0, Y1 } from '../../core/terrain'
import { EMBERS, FOG_F, NFLOE, NVEIL, NVENT, NVOLC, NZONE, SHAFT_F, STREAK_F } from '../../core/level/env'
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
const float VIGNETTE = ${f(VIGNETTE)};
const int NVENT = ${NVENT};
const int NVOLC = ${NVOLC};
const int NZONE = ${NZONE};
const int NFLOE = ${NFLOE};
const int NVEIL = ${NVEIL};
const int EMBERS = ${EMBERS};
const float FOG_F = ${f(FOG_F)};
const float SHAFT_F = ${f(SHAFT_F)};
const float STREAK_F = ${f(STREAK_F)};
const float GOAL_R = ${f(GOAL_R)};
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
uniform int u_nVent;
uniform vec4 u_vent[NVENT];   // x、y、a（噴多強）、pre（快要噴了）
uniform vec4 u_vent2[NVENT];  // smoke（黑煙、冷霧）、seed、h（噴多遠）、dir × w（正的往上噴，絕對值是噴口多寬）
uniform int u_nVolc;
uniform vec4 u_volc[NVOLC];   // x、y、erupt、warn
uniform vec4 u_volc2[NVOLC];  // glow、te（噴發開始以後幾秒）、cycle、seed
uniform vec4 u_volc3[NVOLC];  // 火山灰：ashD、ashR、rise；噴發柱多高 H
uniform vec4 u_volc4[NVOLC];  // 大小 s、強度 I、噴多久 D
uniform vec4 u_volc5[NVOLC];  // 衝擊波：跑到多遠、多強
uniform int u_nZone;
uniform vec4 u_zone[NZONE];   // x0、x1、fog、ice
uniform vec4 u_zone2[NZONE];  // top（冰層的底）、y0、y1、cold
uniform vec4 u_zone3[NZONE];  // 濁流的前緣 x、寬、多強
uniform int u_nFloe;
uniform vec4 u_floe[NFLOE];   // x、y、hx、hy（已經照視差、海流算好在畫面上的位置）
uniform vec4 u_floe2[NFLOE];  // seed、kind（0 浮冰、1 泥沙碎屑）、fa（淡入淡出）
uniform int u_nVeil;
uniform vec4 u_veil[NVEIL];   // 一團團的泥沙：x、y、rx、ry
uniform vec4 u_veil2[NVEIL];  // 多濃
uniform vec4 u_beacon;        // 燈的 x、y、桿子插在哪裡、1 = 畫面附近有信標
uniform vec2 u_goal;          // 目的地那一圈的中心
uniform vec2 u_nbF;           // 霧的雜訊座標（畫面左邊 × FOG_F + 時間 × 0.05）的整數、小數部分
uniform vec2 u_nbS;           // 光束的雜訊座標（畫面左邊 × SHAFT_F）
uniform vec2 u_nbT;           // 泥沙紋路的雜訊座標（(畫面左邊 - 海流 × 時間) × STREAK_F）

`

const ENV_CELL = `
/** 水域的權重（env.ts 的 zoneW）：Z = u_zone、Z2 = u_zone2 */
float zoneW(vec4 Z, vec4 Z2, float x, float y) {
  if (x < Z.x - 15.0 || x > Z.y + 15.0 || y < Z2.y - 10.0 || y > Z2.z + 10.0) return 0.0;
  return sst(Z.x - 15.0, Z.x + 15.0, x) * sst(Z.y + 15.0, Z.y - 15.0, x) * sst(Z2.y - 10.0, Z2.y + 10.0, y) * sst(Z2.z + 10.0, Z2.z - 10.0, y);
}

/** 每一格的霧（env.ts 的 envCell）：回傳 霧多濃、霧多亮、材質、冰縫的光 */
vec4 envCell(float x, float y, float haze) {
  if (!u_envOn) return vec4(0.0, 0.0, float(M_SILT), 0.0);
  float t = u_et;
  float fog = 0.0;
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
    fog += w * Z.z;
    ice += w * Z.w;
    cold += w * Z2.w;
    if (w * Z.w > wTop) {
      wTop = w * Z.w;
      top = Z2.x;
    }
    vec4 Z3 = u_zone3[k];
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
    if (C3.x > 0.0) {
      float dy = y - (C.y + C3.z);
      float q = (dx * dx + dy * dy * 1.8) / (C3.y * C3.y);
      if (q < 12.0) ash = max(ash, C3.x * 0.8 * exp(-q));
    }
    if (C5.y > 0.0) {
      float q = (length(vec2(dx, y - C.y)) - C5.x) / 2.2;
      if (q * q < 9.0) ring = max(ring, C5.y * 0.7 * exp(-q * q));
    }
  }
  if (fog <= 0.0 && ice <= 0.0 && cold <= 0.0 && ma <= 0.0 && mc <= 0.0 && veil <= 0.0 && surge <= 0.0 && ash <= 0.0 && ring <= 0.0) {
    return vec4(0.0, 0.0, float(M_SILT), 0.0);
  }
  float a = u_nbF.y + x * FOG_F;
  float af = floor(a);
  float yy = y * FOG_F;
  float yf = floor(yy);
  float n1 = vnoiseI(int(u_nbF.x) + int(af), a - af, int(yf), yy - yf, 61);
  float dens = (fog + veil) * (0.6 + 0.8 * n1) + surge * 1.4;
  float mz = 0.0;
  if (dens > 0.0) {
    float d = length(vec2(x - u_eye.x, y - u_eye.y));
    mz = min(0.985, 1.0 - exp(-dens * (0.35 + d / 12.0) * (1.0 + 0.4 * dens)));
  }
  float mi = 0.0;
  float shaft = 0.0;
  if (ice > 0.0 || cold > 0.0 || mc > 0.0) {
    mi = (ice * 0.3 * sst(top - 26.0, top - 6.0, y) + cold * 0.18) * (0.5 + n1) + mc;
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
  if (ma > 0.0) {
    for (int k = 0; k < NVOLC; k++) {
      if (k >= u_nVolc) break;
      vec4 C = u_volc[k];
      lava += u_volc2[k].x * 0.45 * exp(-length(vec2(x - C.x, y - C.y)) / (14.0 * pow(u_volc4[k].x, 0.6)));
    }
  }
  float m = min(0.985, 1.0 - (1.0 - mz) * (1.0 - min(0.9, mi)) * (1.0 - min(0.95, ma)));
  int mat = mz >= mi && mz >= ma ? M_SILT : mi >= ma ? (mc > mi * 0.5 ? M_BRINE : M_ICE_FG) : M_ASH;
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
  float lit = m * haze * (0.9 + 0.8 * min(1.0, dens));
  float glow = ma * lava * 0.9;
  if (glow > 0.03 && glow > grain + lit) mat = M_EMBER;
  return vec4(m, grain + lit + glow, float(mat), shaft);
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
    float a = ice ? max(0.62 + 0.33 * thick, rim * 0.9) * fa : (0.45 + 0.4 * thick) * fa;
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
    float seed = V2.y;
    float dx = x - V.x - sin(hp * 0.17 - t * 1.1 + seed) * 0.1 * hp;
    float w = (0.9 + 0.3 * hp) * (abs(V2.w) / 1.6);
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
    float seed = u_volc2[k].w;
    float dx = x - C.x - sin(hp * 0.11 - t * 0.7 + seed) * 0.12 * hp;
    float w = (1.6 + 0.42 * hp) * pow(sc, 0.7);
    if (abs(dx) > w) continue;
    float core = 1.0 - abs(dx) / w;
    float n = vnoise2(dx * 0.45 / pow(sc, 0.5), (h - t * 6.0) * 0.22, 79 + int(seed));
    float val = C.z * core * sqrt(core) * sst(0.0, 0.6, 1.0 - hp / H) * (0.25 + 0.85 * n) * 0.8;
    sum += val;
    if (val > best) {
      best = val;
      m = hp < 10.0 * sc ? M_EMBER : M_ASH;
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
  }
  return o;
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
    float An = (0.3 + 0.7 * max(0.0, face)) * exp(-r / ATTEN);
    float an = P.z - r / SPEED; // 打到以後過了幾秒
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
/** 潛水艇（core/sub.ts）：不會動的部分查 SubSprite 的表，會動、會閃的現算 */
const SUB = `
uniform vec2 u_sub;      // 位置（離畫面左邊幾公尺、y）
uniform vec2 u_subCS;    // 俯仰角的 cos、sin
uniform float u_subIK;   // 1 / 船身左右的比例（朝左是負的；轉身轉到一半的時候很大，見 sub.ts 的 kDiv）
uniform sampler2D u_tab; // SubSprite 的表：亮度、材質
uniform ivec2 u_tabN;
uniform float u_tabRes;
uniform float u_subT;    // 世界的時間（燈閃爍）
uniform float u_pingAge; // 最近一次 ping 過了多久
uniform bool u_lightOn;
uniform float u_prop;    // 螺旋槳轉到哪裡（已經除掉整圈）
uniform float u_propSpeed;
uniform float u_portBurst; // 接觸不良的那個舷窗現在暗掉了沒（CPU 算好：1 = 暗掉）

const float PORTS[${PORTS.length}] = float[${PORTS.length}](${PORTS.map(f).join(', ')});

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

/** 螺旋槳：轂、五片葉（sub.ts 的 prop） */
bool propShade(float u, float v, float mps, out float val, out int m) {
  if (u > -17.5) {
    float t = (${f(U_STERN)} - u) / 1.5;
    float r = 0.56 - 0.32 * t;
    if (abs(v) < r) {
      val = 0.42 + (v > 0.0 ? 0.18 * (v / r) : -0.12) + (abs(v) > r - max(0.08, mps) ? 0.12 : 0.0);
      m = M_PROP;
      return true;
    }
  }
  float du = u - ${f(PROP_U)};
  if (abs(du) > 0.75 || abs(v) > ${f(PROP_R)}) return false;
  float blur = clamp((abs(u_propSpeed) - 5.0) / 10.0, 0.0, 1.0);
  float hit = 0.0;
  for (int k = 0; k < ${BLADES}; k++) {
    float ph = u_prop + float(k) * TAU / ${f(BLADES)};
    float c = cos(ph);
    float s = sin(ph);
    float span = v / (${f(PROP_R)} * c);
    if (!(span > 0.15 && span < 1.0)) continue;
    float w = (0.18 + 0.55 * abs(s)) * sin(PI * min(1.0, pow(span, 0.8))) + 0.06;
    if (abs(du + 0.1 * c) > w) continue;
    float vv = s > 0.0 ? 0.62 + 0.15 * (1.0 - span) : 0.3;
    if (vv > hit) hit = vv;
  }
  if (hit > 0.0) {
    val = hit * (1.0 - 0.55 * blur) + 0.08 * blur;
    m = M_PROP;
    return true;
  }
  if (blur > 0.05 && abs(du) < 0.55) {
    val = 0.12 * blur;
    m = M_PROP;
    return true;
  }
  return false;
}

/** 局部座標 (u, v) 是潛水艇的話回傳 true（SubSprite.shade） */
bool subShade(float u, float v, float mps, out float val, out int m) {
  val = 0.0;
  m = 0;
  if (u < ${f(TU0)}) return propShade(u, v, mps, val, m);
  int a = int(floor((u - ${f(TU0)}) / u_tabRes));
  int b = int(floor((v - ${f(TV0)}) / u_tabRes));
  if (a < 0 || b < 0 || a >= u_tabN.x || b >= u_tabN.y) return false;
  vec2 e = texelFetch(u_tab, ivec2(a, b), 0).rg;
  m = int(e.y + 0.5);
  if (m == ${NOTHING}) return false;
  val = e.x;
  float t = u_subT;
  if (m == M_PORT) {
    // 舷窗：最近的那個，玻璃（燈會變）或銅框
    int k = 0;
    float bd = 1e9;
    for (int n = 0; n < ${PORTS.length}; n++) {
      float d = abs(u - PORTS[n]);
      if (d < bd) {
        bd = d;
        k = n;
      }
    }
    float du = u - PORTS[k];
    float dv = v - ${f(PORT_V)};
    float d2 = du * du + dv * dv;
    if (d2 < ${f(PORT_R * PORT_R)}) {
      val = portGlow(k, t) * (1.02 + 0.14 * (1.0 - sqrt(d2) / ${f(PORT_R)})) + (dv > 0.15 && du < 0.0 ? 0.1 : 0.0);
    } else if (d2 < ${f(RIM_R * RIM_R)}) {
      val = 0.3 + (dv > 0.0 ? 0.12 : 0.0);
      m = M_PROP;
    }
  } else if (m == M_LAMP) {
    val = u_lightOn ? 1.25 : 0.22;
  } else if (m == M_NAV_R) {
    val = 0.3 + 0.95 * blink(t, 1.6, 0.18, 0.0);
  } else if (m == M_STROBE) {
    float fl = max(blink(t, 2.4, 0.07, 0.0), blink(t, 2.4, 0.07, -0.22));
    val = 0.35 + fl;
    m = fl > 0.05 ? M_STROBE : M_HULL;
  } else if (m == M_GLASS) {
    // 指揮塔的窗：三片，中間有窗框
    float wv0 = ${f(SAIL_TOP - 1.5)};
    float wv1 = ${f(SAIL_TOP - 0.8)};
    float wu0 = ${f(SAIL_T0 + 1.1)};
    float wu1 = ${f(SAIL_T1 - 0.45)};
    float pw = (wu1 - wu0) / 3.0;
    float pane = (u - wu0) / pw;
    float mull = abs(pane - floor(pane + 0.5)) * pw;
    if (mull < max(0.09, 0.5 * mps) && pane > 0.5 && pane < 2.5) {
      val = 0.22;
      m = M_HULL;
    } else val = 0.82 + 0.12 * ((v - wv0) / (wv1 - wv0)) + 0.05 * sin(t * 0.7 + pane);
  } else if (m == M_DOME && u_pingAge < 1.6) {
    float fl = exp(-u_pingAge / 0.3);
    if (fl > 0.01) val += 1.1 * fl;
  }
  return true;
}
`

export const FIELD_FRAG = HEAD + consts() + NOISE + PINGS + TERRAIN + SUB + ENV_U + ENV_FIELD + `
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
uniform float u_wf;        // 波前多厚
out vec4 o; // 亮度、材質 + 32 × 是什麼東西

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
    vec2 lav = vec2(0.0);
    if (slotOf(kr) >= 0) {
      ivec2 e = ivec2(g - u_e0.x, b - u_e0.y);
      if (e.x >= 0 && e.y >= 0 && e.x < u_eN.x && e.y < u_eN.y) {
        vec2 E = texelFetch(u_echo, e, 0).rg;
        if (E.x > 0.0) {
          age = E.y;
          if (age >= 0.0) {
            float z = 1.0 + ds / SKIN_FADE;
            if (z > 0.0) ev = E.x * echoDecay(age) * z * z * (0.4 + 0.9 * float(hashU(u_gBase + g, b, 29) >> 22u) / 1023.0);
          }
        }
      }
      bool hot = u_nVolc > 0 && ds > -SKIN_FADE;
      if (rq > 0.004 || hot) {
        vec4 T = terrAt(kr, a, b);
        ice = T.a > 0.5;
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
        if (layer) lit *= 1.12;
      }
    }
    v = ev + lit + lav.x + lav.y;
    if (lav.x > 0.05 && lav.x >= lav.y && lav.x > ev && lav.x > lit) m = M_LAVA;
    else if (lav.y > 0.04 && lav.y > ev && lav.y > lit) m = M_LAVA_LIT;
    else m = lit * 2.0 >= ev ? (ice ? M_ICE : layer ? M_ROCK_LAYER : M_ROCK) : age < 0.35 ? M_ECHO_HOT : M_ECHO;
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
    }
  }
  // 潛水艇（蓋過前面的）；剛發出去的波前掃過船身亮一圈
  float dxs = x - u_sub.x;
  float dys = y - u_sub.y;
  float su = (dxs * u_subCS.x + dys * u_subCS.y) * u_subIK;
  float svv = -dxs * u_subCS.y + dys * u_subCS.x;
  if (abs(su) < 22.0 && svv > -6.0 && svv < 14.0) {
    float val;
    int mm;
    if (subShade(su, svv, mps, val, mm)) {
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
    float y = C.y + 0.5 + (8.0 + 10.0 * hy) * sqrt(sc) * (0.8 + 0.2 * C4.y) * tau - 3.4 * tau * tau;
    k = sampleOf(x, y);
    if (k.x < 0 || objAt(k) != OBJ_WATER) return false;
    v_v = 1.25 - 0.3 * tau / sqrt(sc);
    v_m = M_EMBER;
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
uniform sampler2D u_pat;   // 點字、方塊：圖樣 → 字
uniform int u_nShape;
uniform bool u_pattern;
uniform int u_firstInk;
uniform int u_fixG[5];     // 指定的字（codes）→ 第幾個字
uniform int u_look;        // 0 彩色、1 灰階、2 單色
uniform vec3 u_pal[40];
uniform sampler2D u_env;   // 關卡：每一格的霧（light 算的）
uniform float u_mps;
uniform float u_y0;
layout(location = 0) out vec4 oCell; // 字的編號（低、高 8 位元）、材質
layout(location = 1) out vec4 oRgb;
layout(location = 2) out vec4 oGlow; // 這一格發的光（還沒模糊）

const int BAYER[16] = int[16](${BAYER.join(', ')});
const float RES = ${f(RES)};
const float VMAX = ${f(VMAX)};

float edgeTone(float v) {
  float e = 0.35 + 0.65 * pow(clamp(v, 0.0, 1.0), 0.55);
  return v < 0.2 ? e * max(0.0, v) / 0.2 : e;
}
int rampIdx(float v) { return min(int(RES), max(0, int(v * (RES / VMAX)))); }

bool acoustic(int m) { return m == M_RING || m == M_WAKE || m == M_ECHO || m == M_ECHO_HOT || m == M_BLIP || m == M_BEACON; }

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
      float keep = 1.0 - EV.x * (ac ? 0.35 : 1.0);
      if (EV.y > v * keep) m = int(EV.z + 0.5);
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
