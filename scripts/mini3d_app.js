/* GPX -> 交互式 3D 微缩徒步地图（纯本地数据可视化，非测绘地图） */
(function () {
'use strict';

// ---------- 默认示例 GPX（演示数据，非真实路线） ----------
function makeSampleGPX() {
  const pts = [], N = 420, cx = 112.4180, cy = 37.8510;
  let t = Date.parse('2026-12-01T09:30:00+08:00') / 1000;
  for (let i = 0; i <= N; i++) {
    const a = -Math.PI * 0.75 + (i / N) * Math.PI * 1.85;
    const r = 0.022 + 0.006 * Math.sin(3 * a) + 0.003 * Math.cos(5 * a);
    const lon = cx + r * Math.cos(a) * 1.18;
    const lat = cy + r * Math.sin(a);
    const ele = 1040 + 240 * (0.5 + 0.5 * Math.sin(2 * a - 0.6)) + 35 * Math.sin(9 * a) + 12 * Math.cos(17 * a);
    // 制造停留与快慢变化（真实徒步速度区间）
    const stay = (i > 92 && i < 108) || (i > 220 && i < 242) || (i > 340 && i < 352);
    const fast = (i > 150 && i < 195) || (i > 270 && i < 310);
    const slow = (i > 40 && i < 75) || (i > 360 && i < 395);
    t += stay ? 260 : (fast ? 32 : (slow ? 72 : 46));
    const d = new Date(t * 1000);
    const iso = d.toISOString().replace('Z', '+08:00');
    pts.push(`    <trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${ele.toFixed(1)}</ele><time>${iso}</time></trkpt>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="demo"><trk><name>示例徒步纪行</name><trkseg>\n${pts.join('\n')}\n</trkseg></trk></gpx>`;
}

// ---------- WGS84 -> GCJ-02（腾讯地图官方底图坐标系） ----------
function wgs84ToGcj02(lat, lon) {
  const a = 6378245.0, ee = 0.00669342162296594323;
  function tLat(x, y) {
    let r = -100 + 2*x + 3*y + 0.2*y*y + 0.1*x*y + 0.2*Math.sqrt(Math.abs(x));
    r += (20*Math.sin(6*x*Math.PI) + 20*Math.sin(2*x*Math.PI)) * 2/3;
    r += (20*Math.sin(y*Math.PI) + 40*Math.sin(y/3*Math.PI)) * 2/3;
    r += (160*Math.sin(y/12*Math.PI) + 320*Math.sin(y/30*Math.PI)) * 2/3;
    return r;
  }
  function tLon(x, y) {
    let r = 300 + x + 2*y + 0.1*x*x + 0.1*x*y + 0.1*Math.sqrt(Math.abs(x));
    r += (20*Math.sin(6*x*Math.PI) + 20*Math.sin(2*x*Math.PI)) * 2/3;
    r += (20*Math.sin(x*Math.PI) + 40*Math.sin(x/3*Math.PI)) * 2/3;
    r += (150*Math.sin(x/12*Math.PI) + 300*Math.sin(x/30*Math.PI)) * 2/3;
    return r;
  }
  let dLat = tLat(lon - 105.0, lat - 35.0), dLon = tLon(lon - 105.0, lat - 35.0);
  const rl = lat / 180 * Math.PI;
  let magic = 1 - ee * Math.sin(rl) ** 2; const sm = Math.sqrt(magic);
  dLat = (dLat * 180) / ((a * (1 - ee)) / (magic * sm) * Math.PI);
  dLon = (dLon * 180) / (a / sm * Math.cos(rl) * Math.PI);
  return { lat: lat + dLat, lon: lon + dLon };
}

// ---------- 地名规则 ----------
// 只标注与本次徒步路线直接相关的地点名称。周边景区、集合点、邻峰等一律不标。
// 点位坐标来自本次 GPX（WGS84→GCJ-02）；唯一采用外部权威坐标的是「庙前山」（腾讯地图公开标注点）。
const PLACE_RULE_NOTE = '只标本次走到的地点；不标周边景区与邻峰';

// ---------- GPX 解析 ----------
function parseGPX(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const nodes = Array.from(doc.querySelectorAll('trkpt, rtept'));
  const pts = [];
  for (const n of nodes) {
    const lat = parseFloat(n.getAttribute('lat')), lon = parseFloat(n.getAttribute('lon'));
    if (!isFinite(lat) || !isFinite(lon)) continue;
    const el = n.querySelector('ele'), tm = n.querySelector('time');
    pts.push({ lat, lon, ele: el ? parseFloat(el.textContent) : 0, t: tm ? Date.parse(tm.textContent) / 1000 : null });
  }
  return pts;
}

function analyzeTrack(raw) {
  const n = raw.length;
  const dist = [0], gain = [0], descent = [0], speed = [0], slope = [0];
  let total = 0, up = 0, down = 0, t0 = null, t1 = null;
  for (let i = 1; i < n; i++) {
    const p = raw[i], q = raw[i - 1];
    const R = 6371000, r1 = q.lat * Math.PI / 180, r2 = p.lat * Math.PI / 180;
    const dphi = (p.lat - q.lat) * Math.PI / 180, dl = (p.lon - q.lon) * Math.PI / 180;
    const x = Math.sin(dphi / 2) ** 2 + Math.cos(r1) * Math.cos(r2) * Math.sin(dl / 2) ** 2;
    const step = 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
    total += step; dist.push(total);
    const de = (isFinite(p.ele) && isFinite(q.ele)) ? p.ele - q.ele : 0;
    if (de > 0) up += de; else down -= de;
    gain.push(up); descent.push(down);
    const dt = (p.t !== null && q.t !== null) ? Math.max(0.5, p.t - q.t) : 10;
    speed.push(step / dt * 3.6);
    slope.push((step > 0.5 && isFinite(p.ele) && isFinite(q.ele)) ? (p.ele - q.ele) / step : 0);
    if (q.t !== null) { if (t0 === null) t0 = q.t; t1 = q.t; }
  }
  if (raw[n - 1].t !== null) t1 = raw[n - 1].t;
  const eles = raw.map(p => isFinite(p.ele) ? p.ele : 0);
  const minEle = Math.min(...eles), maxEle = Math.max(...eles);
  // 平滑速度，减少 GPS 抖动
  const sm = speed.map((v, i) => {
    let s = 0, c = 0;
    for (let k = Math.max(0, i - 2); k <= Math.min(n - 1, i + 2); k++) { s += speed[k]; c++; }
    return s / c;
  });
  // 坡度平滑（GPS 高程抖动大），用于识别爬升吃力段
  const smSlope = slope.map((_, i) => {
    let s = 0, c = 0;
    for (let k = Math.max(0, i - 5); k <= Math.min(n - 1, i + 5); k++) { s += slope[k]; c++; }
    return s / c;
  });
  // 步速分档：0停留 1吃力 2步行 3轻快；持续爬坡的中速段归入「吃力」
  const bands = sm.map((v, i) => {
    let b = v < 0.9 ? 0 : (v < 2.2 ? 1 : (v < 4.2 ? 2 : 3));
    if (smSlope[i] > 0.045 && v < 3.8) b = Math.min(b, 1);
    return b;
  });
  const bandNames = ['停歇', '慢走', '步行', '快走'];
  const bandColors = ['#e0573f', '#efa640', '#4ec39a', '#4a8fe0'];
  const bandTime = [0, 0, 0, 0];
  for (let i = 1; i < n; i++) {
    const dt = (raw[i].t !== null && raw[i - 1].t !== null) ? Math.max(0.5, raw[i].t - raw[i - 1].t) : 10;
    bandTime[bands[i]] += dt;
  }
  // 按里程取前后各 70 m 的平均坡度：用于上坡/下坡着色与「当前坡度」，不被 GPS 高程抖动带得一闪一闪
  const grade = new Array(n).fill(0);
  let gl = 0, gh = 0;
  for (let i = 0; i < n; i++) {
    while (gl < i && dist[i] - dist[gl] > 70) gl++;
    while (gh < n - 1 && dist[gh + 1] - dist[i] < 70) gh++;
    const dd = dist[gh] - dist[gl];
    grade[i] = dd > 1 ? (raw[gh].ele - raw[gl].ele) / dd : 0;
  }
  // 停留聚类
  const stops = [];
  let cur = null;
  for (let i = 1; i < n; i++) {
    if (bands[i] === 0) {
      const dt = (raw[i].t !== null && raw[i - 1].t !== null) ? Math.max(0.5, raw[i].t - raw[i - 1].t) : 10;
      if (!cur) cur = { start: i - 1, end: i, dur: dt, idx: i };
      else { cur.end = i; cur.dur += dt; cur.idx = i; }
    } else if (cur) { stops.push(cur); cur = null; }
  }
  if (cur) stops.push(cur);
  stops.sort((a, b) => b.dur - a.dur);
  return { raw, dist, gain, descent, slope: smSlope, grade, speed: sm, bands, bandNames, bandColors, bandTime, stops,
    total, up, down, minEle, maxEle, t0, t1, duration: (t1 !== null && t0 !== null) ? Math.max(1, t1 - t0) : n * 10 };
}

// ---------- 场景 ----------
const scene = new THREE.Scene();
scene.background = null;
scene.fog = new THREE.FogExp2(0xf1eadc, 0.0035);
// VW/VH = 当前画幅（取景框）的实际尺寸；透明画布透出浅暖渐变背景
let VW = innerWidth, VH = innerHeight;
let RATIO = 'wide';
const camera = new THREE.PerspectiveCamera(44, VW / VH, 0.1, 300);
camera.position.set(0, 18, 23);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(VW, VH);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputEncoding = THREE.sRGBEncoding;
document.getElementById('scene').appendChild(renderer.domElement);
const controls = new THREE.OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.maxPolarAngle = Math.PI * 0.44;
// 最小距离必须大于沙盘半径，滚轮再放大也不会钻进地形和方块里
controls.minDistance = 12;
controls.maxDistance = 55;
controls.target.set(0, 1.0, 0);

// ---------- 画幅取景：竖版 9:16 / 宽屏 16:9 / 自适应 ----------
function camScale() { return VW / VH < 0.9 ? 1.32 : 1.0; }
function recCamScale() { return VW / VH < 0.9 ? 1.74 : 1.0; }
function applyLayout() {
  const app = document.getElementById('app');
  app.classList.remove('ratio-vertical', 'ratio-wide');
  if (RATIO === 'vertical') {
    const h = Math.min(innerHeight, innerWidth * 16 / 9);
    VH = Math.round(h); VW = Math.round(h * 9 / 16);
    app.classList.add('ratio-vertical');
  } else if (RATIO === 'wide') {
    const w = Math.min(innerWidth, innerHeight * 16 / 9);
    VW = Math.round(w); VH = Math.round(w * 9 / 16);
    app.classList.add('ratio-wide');
  } else { VW = innerWidth; VH = innerHeight; }
  for (const id of ['place-panel', 'pace-panel']) {
    const el = document.getElementById(id);
    // 竖版与宽屏都默认收起侧栏：中间留给徒步路线，需要时再展开
    if (el && RATIO !== 'full') el.classList.add('collapsed');
    if (el) el.classList.remove('ratio-show');
  }
  // 竖版与横版都按参考横版布局：默认展开右侧「步速分段」磨砂卡，沙盘放大居中
  if (RATIO === 'vertical' || RATIO === 'wide') {
    const pp = document.getElementById('pace-panel');
    pp.classList.remove('collapsed');
    pp.classList.add('ratio-show');
  }
  if (RATIO === 'full') {
    document.getElementById('hud-right').classList.remove('tools-open');
    document.getElementById('app').classList.remove('wide-tools-open');
    document.querySelectorAll('#cornerChips button').forEach(b => b.classList.remove('active'));
  } else syncChips();
  app.style.width = (RATIO === 'full') ? '100%' : VW + 'px';
  app.style.height = (RATIO === 'full') ? '100%' : VH + 'px';
  // HUD 统一缩放系数：取景框比基准小时整套界面等比缩小，元素不会挤叠
  const BASE = RATIO === 'vertical' ? [720, 1280] : [1280, 720];
  const uiScale = Math.min(1, VW / BASE[0], VH / BASE[1]);
  app.style.setProperty('--ui-scale', uiScale.toFixed(4));
  // 特写窗不进缩放层，直接按同一系数缩放，保证 JS 第二视口与边框一致
  const B = RATIO === 'vertical' ? { w: 150, h: 180, right: 12, bottom: 190 }
          : (RATIO === 'wide' ? { w: 220, h: 260, right: 18, bottom: 250 }
                              : { w: 220, h: 260, right: 22, bottom: 250 });
  const P = { w: Math.round(B.w * uiScale), h: Math.round(B.h * uiScale),
              right: Math.round(B.right * uiScale), bottom: Math.round(B.bottom * uiScale) };
  PORTRAIT.w = P.w; PORTRAIT.h = P.h; PORTRAIT.right = P.right; PORTRAIT.bottom = P.bottom;
  app.style.setProperty('--pb-w', P.w + 'px');
  app.style.setProperty('--pb-h', P.h + 'px');
  app.style.setProperty('--pb-right', P.right + 'px');
  app.style.setProperty('--pb-bottom', P.bottom + 'px');
  camera.aspect = VW / VH; camera.updateProjectionMatrix();
  renderer.setSize(VW, VH);
  ui.camKey = '';
  // 画幅变化后标签字号随之缩放，清掉缓存尺寸重新量
  for (const it of placeItems.concat(waterLabels)) { it.w = 0; it.h = 0; }
}
function setRatio(r) {
  RATIO = r;
  document.querySelectorAll('.ratio-btn').forEach(b => b.classList.toggle('active', b.dataset.ratio === r));
  applyLayout();
  if (state.view === 'follow') snapFollowCamera();
  else if (state.view !== 'real') setView(state.view);
}

scene.add(new THREE.HemisphereLight(0xd4e6d8, 0x2c2a1f, 0.42));
const sun = new THREE.DirectionalLight(0xffe4bc, 1.30);
sun.position.set(16, 17, 9);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -16; sun.shadow.camera.right = 16;
sun.shadow.camera.top = 16; sun.shadow.camera.bottom = -16;
sun.shadow.bias = -0.0006;
scene.add(sun);
const fill = new THREE.DirectionalLight(0x88b8c8, 0.35);
fill.position.set(-12, 8, -10);
scene.add(fill);

const world = new THREE.Group();
scene.add(world);

// ---------- 地形 ----------
const SIZE = 20, GRID = 240;
// 真实高程网格（公开 DEM 数值，非地图瓦片）：沙盘形态完全由它决定，而不是拿轨迹凑出来的假山
let TERRAIN = (typeof DEFAULT_TERRAIN !== 'undefined') ? DEFAULT_TERRAIN : null;
// 真实地表覆盖（林地 / 开阔地 / 路网建筑），与 DEM 同一套网格；缺数据时退回原来的通用做法
let LANDCOVER = (typeof DEFAULT_LANDCOVER !== 'undefined') ? DEFAULT_LANDCOVER : null;
let heightGrid = null;
let DATA = null;
let path2D = [];
let terrainPath = [];   // 降采样轨迹（无 DEM 时兜底用）
let camPath2D = [];     // 跟随相机大致经过的位置，用来清出视线通道
let streamPoints = [], streamRow = [];
let waterMeshes = [], waterLabels = [];   // 据实水系线（按真实地图水系拟合）
function demAtScene(x, z) {
  if (!TERRAIN || !TERRAIN.ele) return null;
  const n = TERRAIN.n, e = TERRAIN.ele;
  const u = Math.max(0, Math.min(n - 1.001, (x / SIZE + 0.5) * (n - 1)));
  const v = Math.max(0, Math.min(n - 1.001, (z / SIZE + 0.5) * (n - 1)));
  const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
  const a = e[j * n + i], b = e[j * n + i + 1], c = e[(j + 1) * n + i], d = e[(j + 1) * n + i + 1];
  return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv;
}
function elevationAtScene(x, z) { return demAtScene(x, z); }
// 地表覆盖双线性取值：forest 林地占比 0~1，built 路网/房前硬地占比 0~1
function landAt(x, z) {
  if (!LANDCOVER || !LANDCOVER.forest) return null;
  const n = LANDCOVER.n, f = LANDCOVER.forest, b = LANDCOVER.built;
  const u = Math.max(0, Math.min(n - 1.001, (x / SIZE + 0.5) * (n - 1)));
  const v = Math.max(0, Math.min(n - 1.001, (z / SIZE + 0.5) * (n - 1)));
  const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
  const k = j * n + i;
  const p = (arr) => ((arr[k] * (1 - fu) + arr[k + 1] * fu) * (1 - fv)
                    + (arr[k + n] * (1 - fu) + arr[k + n + 1] * fu) * fv) / 100;
  return { forest: p(f), built: p(b) };
}
// 谷底中心线也按真实高程算：每一行在中部取最低点，再平滑成汇水线
function buildStreamRow() {
  streamRow = [];
  if (!TERRAIN || !TERRAIN.ele) return;
  const n = TERRAIN.n, e = TERRAIN.ele, raw = [];
  for (let j = 0; j < n; j++) {
    let bi = Math.floor(n / 2), bv = 1e9;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1) - 0.5) * SIZE;
      if (Math.abs(x) > 6.2) continue;
      const v = e[j * n + i];
      if (v < bv) { bv = v; bi = i; }
    }
    raw.push((bi / (n - 1) - 0.5) * SIZE);
  }
  streamRow = raw.map((_, k) => {
    let s = 0, c = 0;
    for (let d = -3; d <= 3; d++) { const t = Math.max(0, Math.min(n - 1, k + d)); s += raw[t]; c++; }
    return s / c;
  });
}
function streamCenterX(z) {
  if (!streamRow.length) return -2.2 + 0.28 * z + 1.3 * Math.sin(z * 0.34);
  const v = Math.max(0, Math.min(streamRow.length - 1.001, (z / SIZE + 0.5) * (streamRow.length - 1)));
  const i = Math.floor(v), f = v - i;
  return streamRow[i] * (1 - f) + streamRow[i + 1] * f;
}
function streamDist(x, z) { return Math.abs(x - streamCenterX(z)); }
function noise(x, z) {
  return 0.46 * Math.sin(x * 0.37 + 0.6) * Math.cos(z * 0.31 - 0.4)
       + 0.27 * Math.sin(x * 0.81 - z * 0.63 + 1.1)
       + 0.16 * Math.cos(x * 1.47 + z * 1.23 - 0.7)
       + 0.07 * Math.sin(x * 2.69 - z * 2.11 + 0.3)
       + 0.035 * Math.cos(x * 5.13 + z * 4.37 + 1.9)
       + 0.018 * Math.sin(x * 9.41 - z * 8.23)
       + 0.011 * Math.cos(x * 15.7 + z * 12.9 - 0.8)
       + 0.006 * Math.sin(x * 23.3 - z * 19.1 + 2.2);
}
function gridHeightRaw(x, z) {
  const dem = demAtScene(x, z);
  let h;
  if (dem !== null) {
    // 真实海拔 → 沙盘高度，只做线性缩放，不改变山脊/沟谷/高点的相对形态
    const t = (dem - TERRAIN.minEle) / Math.max(1, TERRAIN.maxEle - TERRAIN.minEle);
    h = 0.20 + t * 3.90;
    // 轻微台阶化，保留像素微缩沙盘的分层感（不改变地形走势）
    h = Math.round(h / 0.045) * 0.045;
    h += 0.010 * Math.sin(x * 11.3 + z * 7.7);
  } else {
    // 没有 DEM 数据时才退回旧的轨迹插值地形
    let bestD2 = 1e9, bestH = 0, wsum = 0, hsum = 0;
    for (let i = 0; i < terrainPath.length; i++) {
      const q = terrainPath[i];
      const d2 = (q.x - x) ** 2 + (q.z - z) ** 2;
      if (d2 < bestD2) { bestD2 = d2; bestH = q.h; }
      const w = Math.exp(-d2 / 4.2);
      wsum += w; hsum += w * q.h;
    }
    const trackH = wsum > 1e-4 ? hsum / wsum : bestH;
    const farFade = Math.exp(-bestD2 / 26);
    h = 0.35 + 1.95 * trackH * (0.45 + 0.55 * farFade) + 0.95 * noise(x, z) * (1 - 0.25 * farFade);
    if (streamDist(x, z) < 2.4) h -= 1.25 * Math.exp(-(streamDist(x, z) ** 2) / 1.55);
  }
  // 沙盘边缘缓慢收低（造型处理，不是地形数据）
  const edge = Math.max(Math.abs(x), Math.abs(z)) / (SIZE / 2);
  if (edge > 0.88) h -= (edge - 0.88) * 2.2;
  return Math.max(0.05, h);
}
function buildHeightGrid() {
  heightGrid = new Float32Array((GRID + 1) * (GRID + 1));
  let mn = 1e9, mx = -1e9;
  for (let j = 0; j <= GRID; j++) for (let i = 0; i <= GRID; i++) {
    const x = (i / GRID - 0.5) * SIZE, z = (j / GRID - 0.5) * SIZE;
    const h = gridHeightRaw(x, z);
    heightGrid[j * (GRID + 1) + i] = h;
    if (h < mn) mn = h; if (h > mx) mx = h;
  }
  const span = Math.max(0.1, mx - mn);
  // 归一化到 0.2 ~ 6.2：垂直夸张 1.5 倍，山脊更高、沟谷更深，地貌起伏一眼可辨
  for (let k = 0; k < heightGrid.length; k++) heightGrid[k] = 0.2 + (heightGrid[k] - mn) / span * 6.0;
}
function hAt(x, z) {
  const u = Math.max(0, Math.min(GRID - 0.001, (x / SIZE + 0.5) * GRID));
  const v = Math.max(0, Math.min(GRID - 0.001, (z / SIZE + 0.5) * GRID));
  const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
  const w = GRID + 1;
  const a = heightGrid[j * w + i], b = heightGrid[j * w + i + 1];
  const c = heightGrid[(j + 1) * w + i], d = heightGrid[(j + 1) * w + i + 1];
  return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv;
}
function slopeAt(x, z) {
  const e = 0.25;
  return Math.hypot(hAt(x + e, z) - hAt(x - e, z), hAt(x, z + e) - hAt(x, z - e)) / (2 * e);
}

function makeTerrainMesh() {
  const seg = GRID, w = seg + 1;
  const pos = new Float32Array(w * w * 3), col = new Float32Array(w * w * 3);
  const idx = [];
  const cLow = new THREE.Color(0x2b462d), cGrass = new THREE.Color(0x486238),
        cHigh = new THREE.Color(0x667049), cRock = new THREE.Color(0x646458),
        cBank = new THREE.Color(0x34503b), cTea = new THREE.Color(0x3f6234), cTea2 = new THREE.Color(0x58783c),
        cSoil = new THREE.Color(0x79684a), cMoss = new THREE.Color(0x3e5b3b),
        cAlpine = new THREE.Color(0x8d8a72), cFrost = new THREE.Color(0xc9cbbb),
        cField = new THREE.Color(0x8a7c4e), cField2 = new THREE.Color(0x9c8d59),
        cForestDeep = new THREE.Color(0x1b2d1d), cOpen = new THREE.Color(0xa3ad66),
        cYard = new THREE.Color(0xa4947c), cCliff = new THREE.Color(0x9a9482);
  const cTrail = new THREE.Color(0xb8a47c);
  const tmp = new THREE.Color();
  // 沿轨迹的踩踏土路：直接染在地形顶点色上，比贴在坡上的带状面更稳，近景也不会穿模
  const trailPts = [];
  { const st = Math.max(1, Math.floor(path2D.length / 700)); for (let k = 0; k < path2D.length; k += st) trailPts.push(path2D[k]); }
  for (let j = 0; j <= seg; j++) for (let i = 0; i <= seg; i++) {
    const x = (i / seg - 0.5) * SIZE, z = (j / seg - 0.5) * SIZE;
    const y = hAt(x, z);
    const k = j * w + i;
    pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
    const sl = slopeAt(x, z), sd = streamDist(x, z);
    const H = y / 1.5;   // 还原到归一化海拔基准，色带不随垂直夸张错位
    const t = Math.max(0, Math.min(1, (H - 0.35) / 2.7));
    tmp.copy(cLow).lerp(cGrass, Math.min(1, t * 1.6));
    if (t > 0.55) tmp.lerp(cHigh, (t - 0.55) / 0.45 * 0.85);
    // 陡坡露岩：更早出现、更明显的岩色，再叠一层斜向岩纹，山体不像一层绒面
    if (sl > 0.52) {
      tmp.lerp(cRock, Math.min(0.86, (sl - 0.52) * 1.02));
      const rk = 0.94 + 0.06 * Math.sin(x * 5.7 + z * 8.3) * Math.cos(x * 2.9 - z * 4.1);
      tmp.multiplyScalar(rk);
    }
    if (sd < 1.5) tmp.lerp(cBank, Math.max(0, 1 - sd / 1.5) * 0.55);
    // 高频草甸斑块 / 土色碎斑，远景纹理更细
    const patch = Math.sin(x * 3.11 + z * 2.37) * Math.cos(x * 2.63 - z * 3.71);
    if (patch > 0.55) tmp.lerp(cMoss, 0.16);
    if (patch < -0.72 && sl > 0.35) tmp.lerp(cSoil, 0.22);
    const patch2 = Math.sin(x * 8.7 - z * 6.3) * Math.cos(x * 6.1 + z * 9.4);
    if (patch2 > 0.72) tmp.lerp(cMoss, 0.13);
    if (patch2 < -0.78) tmp.lerp(cSoil, 0.14);
    // 高海拔草甸 / 残霜色带
    if (H > 3.30) tmp.lerp(cAlpine, Math.min(0.7, (H - 3.30) * 0.75));
    if (H > 3.85 && patch2 > 0.1) tmp.lerp(cFrost, Math.min(0.45, (H - 3.85) * 0.9));
    // 真实地表覆盖：林子压深绿、空地提成草黄、路网房前转灰褐（数据来自实际影像，不是拍脑袋画的色块）
    const lc = landAt(x, z);
    if (lc) {
      tmp.lerp(cForestDeep, lc.forest * 0.80);
      if (lc.forest < 0.62) tmp.lerp(cOpen, (0.62 - lc.forest) / 0.62 * 0.62);
      if (lc.built > 0.14) tmp.lerp(cYard, Math.min(0.78, lc.built * 1.5));
    }
    // 土路面：离轨迹越近越像走出来的浅土色，外缘自然过渡回草地
    let td2 = 1e9;
    for (let k = 0; k < trailPts.length; k++) {
      const q = trailPts[k], ddx = q.x - x, ddz = q.z - z, dd = ddx * ddx + ddz * ddz;
      if (dd < td2) td2 = dd;
    }
    const tdist = Math.sqrt(td2);
    if (tdist < 0.36) { const tt = 1 - tdist / 0.36; tmp.lerp(cTrail, tt * tt * 0.80); }
    // 曲率明暗：低于四周的沟底压暗、高于四周的梁脊提亮，山是山、沟是沟
    const nb = (hAt(x + 0.30, z) + hAt(x - 0.30, z) + hAt(x, z + 0.30) + hAt(x, z - 0.30)) / 4;
    const curv = Math.max(-0.16, Math.min(0.16, y - nb));
    const ao = 1 + curv * 1.75;
    // 等高线色阶：每 0.26 归一化高度一档，档间深浅分明、档界压一道细暗线
    const bandF = H / 0.26, band = Math.floor(bandF);
    const bandShade = (band % 2) ? 1.062 : 0.952;
    const edge = Math.abs(bandF - Math.round(bandF));
    const bandLine = (edge < 0.055 && sl < 0.95) ? 0.90 : 1;
    const grain = (0.94 + 0.10 * Math.sin(x * 11.3 + z * 7.7)
                  + 0.035 * Math.sin(x * 27.1 + z * 19.3) * Math.cos(x * 13.7 - z * 23.9)
                  + 0.018 * Math.sin(x * 48.7 + z * 41.3)) * bandShade * bandLine * ao;
    col[k * 3] = tmp.r * grain; col[k * 3 + 1] = tmp.g * grain; col[k * 3 + 2] = tmp.b * grain;
  }
  for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) {
    const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, metalness: 0.02 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true; mesh.castShadow = true;
  world.add(mesh);

  // 沙盘侧壁与底座：侧壁做成三层地层剖面（表土 / 土层 / 岩层 / 深岩），微缩模型更有厚度
  const baseY = -0.35, sidePos = [], sideCol = [], sideIdx = [];
  const strata = [new THREE.Color(0x46362a), new THREE.Color(0x3a2d21),
                  new THREE.Color(0x2f251b), new THREE.Color(0x241d15)];
  const STRATA_N = strata.length - 1;
  function addEdge(getter, count) {
    const start = sidePos.length / 3, rows = STRATA_N + 1;
    for (let i = 0; i < count; i++) {
      const p = getter(i);
      for (let l = 0; l <= STRATA_N; l++) {
        const t = l / STRATA_N;
        sidePos.push(p[0], p[1] + (baseY - p[1]) * t, p[2]);
        const c = strata[l];
        sideCol.push(c.r, c.g, c.b);
      }
    }
    for (let i = 0; i < count - 1; i++) {
      for (let l = 0; l < STRATA_N; l++) {
        const a = start + i * rows + l, b = a + 1, c = a + rows, d = c + 1;
        sideIdx.push(a, b, c, b, d, c);
      }
    }
  }
  addEdge(i => { const x = -SIZE / 2 + SIZE * i / seg; return [x, hAt(x, -SIZE / 2), -SIZE / 2]; }, w);
  addEdge(i => { const z = -SIZE / 2 + SIZE * i / seg; return [SIZE / 2, hAt(SIZE / 2, z), z]; }, w);
  addEdge(i => { const x = SIZE / 2 - SIZE * i / seg; return [x, hAt(x, SIZE / 2), SIZE / 2]; }, w);
  addEdge(i => { const z = SIZE / 2 - SIZE * i / seg; return [-SIZE / 2, hAt(-SIZE / 2, z), z]; }, w);
  const sgeo = new THREE.BufferGeometry();
  sgeo.setAttribute('position', new THREE.Float32BufferAttribute(sidePos, 3));
  sgeo.setAttribute('color', new THREE.Float32BufferAttribute(sideCol, 3));
  sgeo.setIndex(sideIdx); sgeo.computeVertexNormals();
  const smesh = new THREE.Mesh(sgeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide }));
  smesh.receiveShadow = true; world.add(smesh);
  const bottom = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE),
    new THREE.MeshStandardMaterial({ color: 0x2b231a, roughness: 1 }));
  bottom.rotation.x = Math.PI / 2; bottom.position.y = baseY; world.add(bottom);
  makeContours();
}

// 等高线：按 heightGrid 做 marching-squares，沿沙盘表面叠细线，远景更接近真实地形图
function makeContours() {
  const w = GRID + 1, step = SIZE / GRID, lines = [];
  const lerpPoint = (ax, az, ay, bx, bz, by, lv) => {
    const t = (lv - ay) / (by - ay || 1e-6);
    return [ax + (bx - ax) * t, lv + 0.014, az + (bz - az) * t];
  };
  for (let lv = 0.36; lv < 6.30; lv += 0.30) {
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
      const x = (i / GRID - 0.5) * SIZE, z = (j / GRID - 0.5) * SIZE;
      const a = heightGrid[j * w + i], b = heightGrid[j * w + i + 1];
      const c = heightGrid[(j + 1) * w + i], d = heightGrid[(j + 1) * w + i + 1];
      const lo = Math.min(a, b, c, d), hi = Math.max(a, b, c, d);
      if (lv < lo || lv > hi) continue;
      const p = [];
      if ((a - lv) * (b - lv) < 0) p.push(lerpPoint(x, z, a, x + step, z, b, lv));
      if ((b - lv) * (d - lv) < 0) p.push(lerpPoint(x + step, z, b, x + step, z + step, d, lv));
      if ((d - lv) * (c - lv) < 0) p.push(lerpPoint(x + step, z + step, d, x, z + step, c, lv));
      if ((c - lv) * (a - lv) < 0) p.push(lerpPoint(x, z + step, c, x, z, a, lv));
      for (let k = 0; k + 1 < p.length; k += 2) lines.push(...p[k], ...p[k + 1]);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
  const mesh = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
    color: 0xd8c795, transparent: true, opacity: 0.26, depthWrite: false
  }));
  world.add(mesh);
}

function makeStream() {
  // 不再按谷底推演「假溪流」：河流/小溪一律按真实地图水系数据画（makeWaterLines）
  return;
  const v = [], idx = [];
  const N = 120, half = 0.62;
  for (let i = 0; i <= N; i++) {
    const z = -SIZE / 2 + SIZE * i / N;
    const cx = streamCenterX(z);
    const halfW = half * (0.75 + 0.35 * Math.sin(z * 0.6));
    const wy = hAt(cx, z) + 0.14;
    for (const s of [-1, 1]) {
      const x = cx + s * halfW;
      v.push(x, wy, z);
    }
    if (i < N) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  geo.setIndex(idx); geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: 0x3d8f9b, roughness: 0.18, metalness: 0.28,
    transparent: true, opacity: 0.88, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true; world.add(mesh);
  // 踏石
  const stoneGeo = new THREE.DodecahedronGeometry(0.24, 0);
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x8b8d7d, roughness: 0.95 });
  for (let i = 0; i < 11; i++) {
    const z = -3.8 + i * 0.62;
    const s = new THREE.Mesh(stoneGeo, stoneMat);
    const sz = -3.8 + i * 0.62;
    s.position.set(streamCenterX(sz) + 0.18 * Math.sin(i * 2.1), hAt(streamCenterX(sz), sz) + 0.22, sz);
    s.scale.set(1.1, 0.42, 0.9); s.rotation.y = i * 0.7;
    s.castShadow = true; world.add(s);
  }
  // 过溪小木桥：一排像素木块 + 两侧栏杆立柱
  const plankMat = new THREE.MeshStandardMaterial({ color: 0x9a7448, roughness: 0.95 });
  const railMat = new THREE.MeshStandardMaterial({ color: 0x6d5336, roughness: 1 });
  const bz = -0.8, bcx = streamCenterX(bz), by = hAt(bcx, bz) + 0.32;
  for (let k = 0; k < 8; k++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.06, 0.72), plankMat);
    m.position.set(bcx - 1.12 + k * 0.32, by + (k % 2) * 0.008, bz);
    m.castShadow = true; m.receiveShadow = true; world.add(m);
  }
  for (const sx of [-1.05, 1.05]) for (const sz of [-0.34, 0.34]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.34, 0.055), railMat);
    post.position.set(bcx + sx, by + 0.17, bz + sz); post.castShadow = true; world.add(post);
  }
  for (const sz of [-0.34, 0.34]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.05, 0.05), railMat);
    rail.position.set(bcx, by + 0.32, bz + sz); world.add(rail);
  }
  // 岸边芦苇 / 碎石：像素小方块，增加近景颗粒
  const reedGeo = new THREE.BoxGeometry(0.055, 0.26, 0.055);
  const reedMat = new THREE.MeshStandardMaterial({ color: 0x7b9450, roughness: 1 });
  const pebbleGeo = new THREE.BoxGeometry(0.11, 0.07, 0.10);
  const pebbleMat = new THREE.MeshStandardMaterial({ color: 0x8d8b7c, roughness: 1 });
  const reeds = [], pebbles = [];
  const rr = randSeed(90210);
  for (let k = 0; k < 260; k++) {
    const z = (rr() - 0.5) * (SIZE - 1), sd = 0.75 + rr() * 1.1;
    const x = streamCenterX(z) + (rr() < 0.5 ? -sd : sd);
    const y = hAt(x, z);
    const d = { x, y, z, s: 0.6 + rr() * 0.9 };
    (rr() < 0.62 ? reeds : pebbles).push(d);
  }
  const dummy = new THREE.Object3D();
  function put(geo, mat, list, yo) {
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((it, i) => { dummy.position.set(it.x, it.y + yo * it.s, it.z);
      dummy.rotation.set(0, rr() * 6.28, 0); dummy.scale.setScalar(it.s);
      dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
    im.instanceMatrix.needsUpdate = true; world.add(im);
  }
  put(reedGeo, reedMat, reeds, 0.13);
  put(pebbleGeo, pebbleMat, pebbles, 0.035);
}

// ---------- 据实水系：把真实地图里这条走廊的河流/沟谷画进沙盘 ----------
function makeWaterLines() {
  waterMeshes = [];
  const sys = (typeof WATER_SYSTEM !== 'undefined') ? WATER_SYSTEM : null;
  if (!sys) return;
  for (const w of (sys.onTrack || [])) {
    if (!w.pts || w.pts.length < 2) continue;
    const pts = w.pts.map(([x, z]) => new THREE.Vector3(x, 0, z));
    const curve = new THREE.CatmullRomCurve3(pts);
    // 贴地：每段采样 14 个点取两侧高程中点，水线不悬空也不钻地
    const v = [], idx = [], SEG = w.pts.length - 1, STEPS = 14;
    for (let i = 0; i <= SEG * STEPS; i++) {
      const t = i / (SEG * STEPS);
      const p = curve.getPoint(t);
      const y = hAt(p.x, p.z) + 0.10 + 0.05 * Math.sin(t * Math.PI);
      const dir = curve.getTangent(t);
      const nx = -dir.z, nz = dir.x;
      const halfW = (w.width || 0.4) * 0.5;
      v.push(p.x + nx * halfW, y, p.z + nz * halfW, p.x - nx * halfW, y, p.z - nz * halfW);
      if (i < SEG * STEPS) {
        const a = i * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    geo.setIndex(idx);
    const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(w.color || '#4d99ab'),
      roughness: 0.2, metalness: 0.25, transparent: true, opacity: 0.8, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    world.add(mesh);
    waterMeshes.push(mesh);
  }
  // 地名系统会渲染水系标签（见 buildPlaceSystem），此处不重复加
}

function randSeed(seed) { let s = seed; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function makeVegetation() {
  const rnd = randSeed(20261201);
  const G = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const mat = c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.95 });
  const M = {
    trunk: mat(0x5a4330), pine1: mat(0x274b32), pine2: mat(0x305a3a), pine3: mat(0x3d6b45),
    pine4: mat(0x4c7c52), pineShade: mat(0x223f2e),
    maple: mat(0xc75232), mapleHi: mat(0xe2723c), maple2: mat(0xdc903f), maple2Hi: mat(0xf0ae55),
    mapleLo: mat(0xa83f2a),
    bush: mat(0x5a7b3d), grass: mat(0x6d9350), rock: mat(0x7a7b70), rockHi: mat(0x96978a),
    tea: mat(0x3c6734), teaHi: mat(0x5b8342),
    shrub: mat(0x41653a), shrubHi: mat(0x6b8e4d), fern: mat(0x537e45),
    flower: mat(0xd6b455), flower2: mat(0xd46b45), stump: mat(0x6b5036),
    snow: mat(0xd2d5ca)
  };
  const pines = [], maples = [], maples2 = [], bushes = [], grasses = [], rocks = [], teas = [],
        shrubs = [], flowers = [], stumps = [], snow = [], ferns = [], boulders = [];
  const dummy = new THREE.Object3D();
  function inst(geo, material, list, yOff, sx, sy, sz, shadow) {
    if (!list.length) return;
    const im = new THREE.InstancedMesh(geo, material, list.length);
    im.castShadow = !!shadow; im.receiveShadow = !!shadow;
    list.forEach((it, i) => {
      dummy.position.set(it.x, it.y + yOff * it.s, it.z);
      dummy.rotation.set(0, it.ry || 0, 0);
      dummy.scale.set(it.s * sx, it.s * sy, it.s * sz);
      dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix);
    });
    im.instanceMatrix.needsUpdate = true; world.add(im);
  }
  for (let k = 0; k < 6800; k++) {
    const x = (rnd() - 0.5) * (SIZE - 1.6), z = (rnd() - 0.5) * (SIZE - 1.6);
    if (streamDist(x, z) < 0.95) continue;
    // 轨迹两侧留出开阔带，让路线一眼可见
    let nearPath = 9e9;
    for (let i = 0; i < path2D.length; i += 3) {
      const d2 = (path2D[i].x - x) ** 2 + (path2D[i].z - z) ** 2;
      if (d2 < nearPath) nearPath = d2;
    }
    // 沿轨迹 + 跟随相机通道留开阔带，人物不被树挡
    if (nearPath < 0.55) continue;
    let nearCam = 9e9;
    for (let t = 0; t < camPath2D.length; t++) {
      const q = camPath2D[t], d2 = (q.x - x) ** 2 + (q.z - z) ** 2;
      if (d2 < nearCam) nearCam = d2;
    }
    if (nearCam < 0.85) continue;
    const y = hAt(x, z), sl = slopeAt(x, z);
    if (sl > 1.7) continue;
    const item = { x, y, z, s: 0.44 + rnd() * 0.46, ry: rnd() * 6.28 };
    const type = rnd();
    // 实际地图上的空地 / 路边 / 房前硬地不长树，只留矮草、碎石、野花和蕨叶
    const lc = landAt(x, z);
    if (lc && (lc.forest < 0.34 || lc.built > 0.34)) {
      if (type < 0.46) grasses.push(item);
      else if (type < 0.76) rocks.push(item);
      else if (type < 0.90) flowers.push(item);
      else ferns.push(item);
      continue;
    }
    // 高海拔残雪斑，远景多一层色块
    if (y > 3.45 && type < 0.20) { snow.push(item); continue; }
    // 开阔带里只留矮草、碎石、野花和蕨叶，树退到更远处
    if (nearPath < 1.5) {
      if (type < 0.40) grasses.push(item);
      else if (type < 0.66) rocks.push(item);
      else if (type < 0.84) flowers.push(item);
      else ferns.push(item);
      continue;
    }
    if (sl > 1.25 && type < 0.11) boulders.push(item);
    else if (sl > 1.0 && type < 0.48) rocks.push(item);
    else if (type < 0.58) pines.push(item);
    else if (type < 0.67) maples.push(item);
    else if (type < 0.73) maples2.push(item);
    else if (type < 0.81) shrubs.push(item);
    else if (type < 0.89) bushes.push(item);
    else if (type < 0.94) grasses.push(item);
    else if (type < 0.975) flowers.push(item);
    else if (type < 0.992) ferns.push(item);
    else stumps.push(item);
  }
  inst(G(0.075, 0.36, 0.075), M.trunk, [...pines, ...maples, ...maples2], 0.18, 1, 1, 1, false);
  inst(G(0.62, 0.26, 0.62), M.pine1, pines, 0.43, 1, 1, 1, true);
  inst(G(0.52, 0.22, 0.52), M.pine2, pines, 0.62, 1, 1, 1, false);
  inst(G(0.40, 0.20, 0.40), M.pine3, pines, 0.80, 1, 1, 1, false);
  inst(G(0.26, 0.18, 0.26), M.pine4, pines, 0.96, 1, 1, 1, false);
  inst(G(0.14, 0.10, 0.14), M.pineShade, pines, 1.08, 1, 1, 1, false);
  inst(G(0.60, 0.26, 0.60), M.mapleLo, maples, 0.45, 1, 1, 1, true);
  inst(G(0.60, 0.30, 0.60), M.maple, maples, 0.64, 1, 1, 1, false);
  inst(G(0.40, 0.24, 0.40), M.mapleHi, maples, 0.86, 1, 1, 1, false);
  inst(G(0.60, 0.26, 0.60), M.mapleLo, maples2, 0.45, 1, 1, 1, true);
  inst(G(0.60, 0.30, 0.60), M.maple2, maples2, 0.64, 1, 1, 1, false);
  inst(G(0.40, 0.24, 0.40), M.maple2Hi, maples2, 0.86, 1, 1, 1, false);
  // 树冠顶簇：在平顶再叠一小块亮色，阔叶树从方块团变成有轮廓的树冠
  inst(G(0.26, 0.17, 0.26), M.mapleHi, maples, 1.02, 1, 1, 1, false);
  inst(G(0.26, 0.17, 0.26), M.maple2Hi, maples2, 1.02, 1, 1, 1, false);
  // 分层灌木 / 蕨叶 / 野花 / 树桩 / 残雪
  inst(G(0.34, 0.18, 0.34), M.shrub, shrubs, 0.10, 1, 1, 1, false);
  inst(G(0.22, 0.14, 0.22), M.shrubHi, shrubs, 0.26, 1, 1, 1, false);
  inst(G(0.07, 0.20, 0.14), M.fern, ferns, 0.10, 1, 1, 1, false);
  inst(G(0.065, 0.055, 0.065), M.flower, flowers, 0.14, 1, 1, 1, false);
  inst(G(0.05, 0.05, 0.05), M.flower2, flowers, 0.20, 1, 1, 1, false);
  inst(G(0.20, 0.14, 0.20), M.stump, stumps, 0.07, 1, 1, 1, false);
  inst(G(0.30, 0.06, 0.28), M.snow, snow, 0.03, 1, 1, 1, false);
  inst(G(0.28, 0.20, 0.28), M.bush, bushes, 0.12, 1.2, 0.8, 1.2, false);
  inst(G(0.09, 0.16, 0.09), M.grass, grasses, 0.08, 1, 1, 1, false);
  inst(G(0.48, 0.30, 0.42), M.rock, boulders, 0.13, 1, 1, 1, true);
  inst(G(0.30, 0.18, 0.27), M.rockHi, boulders, 0.33, 1, 1, 1, false);
  inst(G(0.26, 0.16, 0.22), M.rock, rocks, 0.07, 1, 1, 1, false);
  inst(G(0.13, 0.07, 0.12), M.rockHi, rocks, 0.17, 1, 1, 1, false);
  inst(G(0.24, 0.17, 0.30), M.tea, teas, 0.10, 1, 1, 1, false);
  inst(G(0.14, 0.08, 0.18), M.teaHi, teas, 0.23, 1, 1, 1, false);
}

function makeVillage() {
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xe8e2d2, roughness: 0.9 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x3d3a36, roughness: 0.85 });
  const tileMat = new THREE.MeshStandardMaterial({ color: 0x59534c, roughness: 0.9 });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x6f5338, roughness: 0.95 });
  const yardMat = new THREE.MeshStandardMaterial({ color: 0xa8977a, roughness: 1 });
  const shadeMat = new THREE.MeshStandardMaterial({ color: 0x2f2b27, roughness: 0.95 });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0xdcd6c4, roughness: 0.85 });
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x9a978b, roughness: 0.95 });
  // 房子只盖在实际地图有建筑/硬地簇的位置（真实地表覆盖数据给的坐标），不再按固定坐标乱放
  let houses = [[-6.6, 5.6, 0.3], [-5.3, 6.4, -0.5], [-6.8, 4.2, 0.8], [5.6, 5.2, 0.4], [6.8, 3.9, -0.3]];
  if (LANDCOVER && LANDCOVER.villages && LANDCOVER.villages.length) {
    houses = [];
    const offs = [[-0.55, -0.42, 0.35], [0.62, 0.30, -0.42], [0.10, 0.92, 0.72], [-0.86, 0.46, -0.68], [0.92, -0.58, 0.18]];
    LANDCOVER.villages.filter(v => v.cells >= 8 && Math.abs(v.x) < 7.4 && Math.abs(v.z) < 7.4).slice(0, 3).forEach((v, k) => {
      const cnt = k === 0 ? 3 : 2;
      for (let i = 0; i < cnt; i++) {
        const o = offs[(k * 2 + i) % offs.length];
        houses.push([v.x + o[0], v.z + o[1], o[2]]);
      }
    });
    if (!houses.length) houses = [[-6.6, 5.6, 0.3], [-5.3, 6.4, -0.5], [5.6, 5.2, 0.4]];
  }
  if (!houses.length) houses = [[-6.6, 5.6, 0.3], [-5.3, 6.4, -0.5], [5.6, 5.2, 0.4]];
  for (const [x, z, ry] of houses) {
    const y = hAt(x, z);
    const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry;
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.62, 0.72), wallMat);
    body.position.y = 0.31; body.castShadow = true; body.receiveShadow = true; g.add(body);
    // 屋顶改成一排排像素瓦块
    for (let r = 0; r < 3; r++) for (let c2 = -2; c2 <= 2; c2++) {
      const t = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.055, 0.20), (r + c2) % 2 ? roofMat : tileMat);
      t.position.set(c2 * 0.20, 0.66 + r * 0.10, -0.20 + r * 0.20);
      t.rotation.x = -0.36; t.castShadow = true; g.add(t);
    }
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.34, 0.02), woodMat);
    door.position.set(0, 0.17, 0.37); g.add(door);
    for (const wx of [-0.30, 0.30]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.13, 0.02), woodMat);
      win.position.set(wx, 0.40, 0.37); g.add(win);
      const sill = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.03, 0.045), frameMat);
      sill.position.set(wx, 0.322, 0.378); g.add(sill);
    }
    // 屋檐阴影线、烟囱、门前石阶：近看是一栋小房子，不是白方块
    const eave = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.05, 0.78), shadeMat);
    eave.position.set(0, 0.60, 0); g.add(eave);
    const chim = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.34, 0.13), stoneMat);
    chim.position.set(0.28, 0.88, -0.12); chim.castShadow = true; g.add(chim);
    const step = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.05, 0.14), stoneMat);
    step.position.set(0, 0.026, 0.44); step.receiveShadow = true; g.add(step);
    // 院坝（不再排白色院墙，避免远景看成多余的三排长条）
    const yard = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.05, 0.42), yardMat);
    yard.position.set(0, 0.025, 0.62); yard.receiveShadow = true; g.add(yard);
    world.add(g);
  }
  // 村口两棵像素树 + 一根路灯杆
  const treeTrunk = new THREE.MeshStandardMaterial({ color: 0x5a4330, roughness: 1 });
  const treeLeaf = new THREE.MeshStandardMaterial({ color: 0x3c6a42, roughness: 0.95 });
  const [hx0, hz0] = houses[0];
  for (const [tx, tz] of [[hx0 - 1.15, hz0 + 0.75], [hx0 + 1.35, hz0 - 0.65]]) {
    const ty = hAt(tx, tz);
    const tr = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.55, 0.10), treeTrunk);
    tr.position.set(tx, ty + 0.28, tz); world.add(tr);
    for (let l = 0; l < 3; l++) {
      const s = 0.72 - l * 0.16;
      const b = new THREE.Mesh(new THREE.BoxGeometry(s, 0.22, s), treeLeaf);
      b.position.set(tx, ty + 0.62 + l * 0.20, tz); b.castShadow = true; world.add(b);
    }
  }
  const pole = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.9, 0.05), woodMat);
  pole.position.set(hx0 + 1.55, hAt(hx0 + 1.55, hz0 + 0.85) + 0.45, hz0 + 0.85); world.add(pole);
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.12, 0.20),
    new THREE.MeshStandardMaterial({ color: 0xffe1a0, emissive: 0xffc46a, emissiveIntensity: 0.6 }));
  lamp.position.set(hx0 + 1.55, hAt(hx0 + 1.55, hz0 + 0.85) + 0.95, hz0 + 0.85); world.add(lamp);
}

// ---------- 远景微缩地标：塔架 / 亭子 / 经幡 / 电杆 / 里程碑 / 跌水 / 底座刻度 ----------
// 全部合并成一个 InstancedMesh，模块再多也只占一次绘制
function makeLandmarks() {
  const items = [];
  // 沿轨迹与跟随相机通道清出开阔带：模块再多，也不能挡住近景里的小人
  const nearList = (arr, x, z, r2) => {
    for (let i = 0; i < arr.length; i += 3) {
      const q = arr[i];
      if ((q.x - x) ** 2 + (q.z - z) ** 2 < r2) return true;
    }
    return false;
  };
  const blocked = (x, y, z) => y > -0.2 &&
    (nearList(path2D, x, z, 0.62) || nearList(camPath2D, x, z, 1.15));
  const A = (x, y, z, sx, sy, sz, c, ry, keep) => {
    if (!keep && blocked(x, y, z)) return;
    items.push({ x, y, z, sx, sy, sz, c, ry: ry || 0 });
  };
  const C = { steel: '#8d9499', steelHi: '#b5bbbe', red: '#cf4a3c', white: '#e6e2d6',
              wood: '#6f5338', roof: '#3d3a36', gold: '#d8b46a', stone: '#9a978b',
              hill1: '#40584a', hill2: '#4c6654', hill3: '#5a7560', straw: '#c4a566' };
  // 高点用真实 DEM 的峰值坐标（已与腾讯地图「庙前山」公开标注、GPX 最高点核对）
  let peak;
  if (TERRAIN && TERRAIN.peaks && TERRAIN.peaks.length) {
    const p0 = TERRAIN.peaks[0];
    peak = { x: p0.x, z: p0.z, y: hAt(p0.x, p0.z), ele: p0.ele };
  } else {
    peak = { x: 0, z: 0, y: -1 };
    const w = GRID + 1;
    for (let j = 4; j < GRID - 4; j += 4) for (let i = 4; i < GRID - 4; i += 4) {
      const y = heightGrid[j * w + i];
      if (y > peak.y) peak = { x: (i / GRID - 0.5) * SIZE, z: (j / GRID - 0.5) * SIZE, y };
    }
  }
  // 真实高点用小金标标出（不写地名，只标数值位置）
  if (TERRAIN && TERRAIN.peaks) {
    TERRAIN.peaks.slice(0, 5).forEach((p, k) => {
      const py = hAt(p.x, p.z);
      A(p.x, py + 0.06, p.z, 0.28, 0.05, 0.28, C.gold, 0, k === 0);
      if (k === 0) {
        A(p.x, py + 0.24, p.z, 0.045, 0.36, 0.045, C.steelHi, 0, true);
        A(p.x, py + 0.44, p.z, 0.13, 0.09, 0.13, C.gold, 0, true);
      }
    });
  }
  // 山脊通信塔：四根斜收的柱 + 三层横撑 + 顶天线 + 红色航障灯
  const tx = peak.x + 1.15, tz = peak.z - 0.85, ty = hAt(tx, tz);
  for (let l = 0; l < 6; l++) {
    const q = 0.30 - l * 0.035, hy = ty + 0.09 + l * 0.22;
    for (const [ox, oz] of [[-q, -q], [q, -q], [-q, q], [q, q]]) {
      A(tx + ox, hy, tz + oz, 0.055, 0.24, 0.055, l % 2 ? C.steel : C.steelHi);
    }
    if (l % 2 === 0) {
      A(tx, hy + 0.10, tz - q, q * 2, 0.035, 0.035, C.steel);
      A(tx, hy + 0.10, tz + q, q * 2, 0.035, 0.035, C.steel);
    }
  }
  A(tx, ty + 1.48, tz, 0.035, 0.42, 0.035, C.steelHi);
  A(tx, ty + 1.72, tz, 0.10, 0.09, 0.10, C.red);
  // 山顶经幡：一排杆 + 彩色小旗
  for (let k = 0; k < 7; k++) {
    const fx = peak.x - 0.9 + k * 0.30, fz = peak.z + 0.30 + 0.12 * Math.sin(k * 1.3);
    const fy = hAt(fx, fz);
    A(fx, fy + 0.30, fz, 0.035, 0.60, 0.035, C.wood);
    A(fx + 0.09, fy + 0.55 - k * 0.02, fz, 0.18, 0.09, 0.025,
      ['#d8493a', '#e8c25c', '#4f8fb0', '#e8e2d2', '#cf4a3c'][k % 5]);
  }
  // 车道旁电线杆 + 横担 + 一段段电线
  let poleAcc = 0, lastPole = -9;
  for (let i = 1; i < path2D.length; i++) {
    const p = path2D[i], q = path2D[i - 1];
    const dx = p.x - q.x, dz = p.z - q.z, len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    poleAcc += len;
    if (DATA.surface[i] !== 1 || poleAcc - lastPole < 1.05) continue;
    lastPole = poleAcc;
    const nx = -dz / len, nz = dx / len;
    const ox = nx * 0.85, oz = nz * 0.85, py = hAt(p.x + ox, p.z + oz);
    A(p.x + ox, py + 0.42, p.z + oz, 0.065, 0.84, 0.065, C.wood);
    A(p.x + ox, py + 0.80, p.z + oz, 0.42, 0.05, 0.05, C.wood);
    for (const s of [-0.17, 0.17]) A(p.x + ox + nx * s, py + 0.86, p.z + oz + nz * s,
      0.07, 0.08, 0.07, C.white);
  }
  // 里程碑（每约 1km 一块）
  for (let km = 1; km * 1000 < DATA.total; km += 1) {
    const idx = Math.min(path2D.length - 1, Math.round(km * 1000 / DATA.total * (path2D.length - 1)));
    const p = path2D[idx], py = hAt(p.x, p.z);
    const nx = path2D[Math.min(path2D.length - 1, idx + 5)].x - p.x;
    const nz = path2D[Math.min(path2D.length - 1, idx + 5)].z - p.z;
    const L = Math.hypot(nx, nz) || 1;
    A(p.x - nz / L * 0.32, py + 0.16, p.z + nx / L * 0.32, 0.13, 0.32, 0.10, C.white);
    A(p.x - nz / L * 0.32, py + 0.30, p.z + nx / L * 0.32, 0.15, 0.05, 0.12, C.gold);
  }
  // 底座刻度与指南针（微缩沙盘的仪器感）
  const baseY = -0.34;
  for (let k = 0; k <= 20; k++) {
    const v = -SIZE / 2 + k;
    const long = k % 5 === 0;
    A(v, baseY + 0.008, -SIZE / 2 + 0.12, long ? 0.045 : 0.025, 0.012, long ? 0.20 : 0.11, C.gold);
    A(v, baseY + 0.008, SIZE / 2 - 0.12, long ? 0.045 : 0.025, 0.012, long ? 0.20 : 0.11, C.gold);
    A(-SIZE / 2 + 0.12, baseY + 0.008, v, long ? 0.20 : 0.11, 0.012, long ? 0.045 : 0.025, C.gold);
    A(SIZE / 2 - 0.12, baseY + 0.008, v, long ? 0.20 : 0.11, 0.012, long ? 0.045 : 0.025, C.gold);
  }
  const cx0 = -8.6, cz0 = -8.6;
  A(cx0, baseY + 0.012, cz0, 0.62, 0.012, 0.62, '#3a3225');
  A(cx0, baseY + 0.018, cz0 - 0.20, 0.10, 0.02, 0.30, C.red);
  A(cx0, baseY + 0.018, cz0 + 0.20, 0.10, 0.02, 0.30, C.white);
  A(cx0 - 0.20, baseY + 0.018, cz0, 0.30, 0.02, 0.10, C.gold);
  A(cx0 + 0.20, baseY + 0.018, cz0, 0.30, 0.02, 0.10, C.gold);
  // 一次性合并成单个 InstancedMesh
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94 });
  const im = new THREE.InstancedMesh(geo, mat, items.length);
  const dummy = new THREE.Object3D();
  items.forEach((it, i) => {
    dummy.position.set(it.x, it.y, it.z);
    dummy.rotation.set(0, it.ry, 0);
    dummy.scale.set(it.sx, it.sy, it.sz);
    dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix);
    im.setColorAt(i, new THREE.Color(it.c));
  });
  im.instanceMatrix.needsUpdate = true;
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  im.castShadow = false; im.receiveShadow = true;
  world.add(im);
}

// ---------- 路面判别：真实底图上有车道的段 vs 山路 ----------
// 腾讯地图底图上 S104/X253 与通村铺装路只落在轨迹两端低海拔缓坡处；
// 再用 GPX 的平滑坡度、相对高度、行进速度把两端接公路段判成「车道」，其余判成「山路」。
function classifySurface() {
  const raw = DATA.raw, n = raw.length, dist = DATA.dist;
  const eleSpan = Math.max(1, DATA.maxEle - DATA.minEle);
  const slope = [0];
  for (let i = 1; i < n; i++) {
    const d = dist[i] - dist[i - 1];
    slope.push(d > 0.5 && isFinite(raw[i].ele) ? (raw[i].ele - raw[i - 1].ele) / d : 0);
  }
  const smSlope = slope.map((_, i) => {
    let s = 0, c = 0;
    for (let k = Math.max(0, i - 12); k <= Math.min(n - 1, i + 12); k++) { s += slope[k]; c++; }
    return s / c;
  });
  const score = raw.map((p, i) => {
    const e = (p.ele - DATA.minEle) / eleSpan;
    const sl = Math.abs(smSlope[i]), sp = DATA.speed[i];
    const edge = Math.min(i, n - 1 - i) / (n * 0.5);
    let s = 0;
    s += e < 0.22 ? 2 : (e < 0.40 ? 1 : -1);
    s += sl < 0.055 ? 1.5 : (sl < 0.12 ? 0 : -1.6);
    s += sp > 3.0 ? 0.7 : 0;
    s += edge < 0.14 ? 1.3 : 0;
    return s;
  });
  const sm = score.map((_, i) => {
    let s = 0, c = 0;
    for (let k = Math.max(0, i - 25); k <= Math.min(n - 1, i + 25); k++) { s += score[k]; c++; }
    return s / c;
  });
  const out = sm.map(v => v >= 2.05 ? 1 : 0);
  // 过短碎片并入邻段，避免路面样式来回闪
  let st = 0;
  for (let i = 1; i <= n; i++) {
    if (i === n || out[i] !== out[st]) {
      if (i - st < 18) {
        const v = i < n ? out[i] : (st > 0 ? out[st - 1] : 0);
        for (let k = st; k < i; k++) out[k] = v;
      }
      st = i;
    }
  }
  return out; // 1 车道 / 0 山路
}
function surfaceStats() {
  const s = DATA.surface || [], d = DATA.dist, n = s.length;
  let road = 0, trail = 0;
  for (let i = 1; i < n; i++) { const step = d[i] - d[i - 1]; if (s[i]) road += step; else trail += step; }
  return { road, trail };
}
function surfaceSegments(type) {
  const segs = [], s = DATA.surface || [];
  let st = -1;
  for (let i = 0; i <= s.length; i++) {
    const v = i < s.length ? s[i] : -1;
    if (v === type && st < 0) st = i;
    if (v !== type && st >= 0) { if (i - st > 3) segs.push(path2D.slice(st, i)); st = -1; }
  }
  return segs;
}
// 在 3D 沙盘上把两种路面真正做出来：柏油车道 + 中心虚线 + 路肩；土径山路 + 碎石 + 台阶 + 路标
let surfaceGroup = null;
function makeSurfaceRoads() {
  const g = new THREE.Group(); world.add(g); surfaceGroup = g;
  for (const pts of surfaceSegments(1)) {
    g.add(makeRibbon(pts, null, 0.205, 0.070, ['#4e4d49'], 0.98));
    g.add(makeRibbon(pts, null, 0.155, 0.076, ['#63615b'], 0.55));
  }
  for (const pts of surfaceSegments(0)) {
    g.add(makeRibbon(pts, null, 0.125, 0.070, ['#8a6a45'], 0.95));
    g.add(makeRibbon(pts, null, 0.052, 0.078, ['#b39a72'], 0.45));
  }
  const line = [], shoulder = [], pebble = [], step = [], post = [], flag = [],
        edge = [], cairn = [], marker = [];
  const rnd = randSeed(42317);
  let acc = 0, lastLine = -9, lastSh = -9, lastPeb = -9, lastStep = -9, lastPost = -9,
      lastEdge = -9, lastCairn = -9, lastMarker = -9;
  const slope = DATA.raw.map((p, i) => i > 0 ? (p.ele - DATA.raw[i - 1].ele) / Math.max(0.6, DATA.dist[i] - DATA.dist[i - 1]) : 0);
  for (let i = 1; i < path2D.length; i++) {
    const p = path2D[i], q = path2D[i - 1];
    const dx = p.x - q.x, dz = p.z - q.z, len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    acc += len;
    const nx = -dz / len, nz = dx / len, ang = Math.atan2(dx, dz), y = hAt(p.x, p.z);
    if (DATA.surface[i] === 1) {
      if (acc - lastLine > 0.52) { lastLine = acc; line.push({ x: p.x, z: p.z, y: y + 0.092, sx: 0.055, sy: 0.014, sz: 0.24, ry: ang }); }
      if (acc - lastSh > 0.62) {
        lastSh = acc;
        for (const s of [-1, 1]) shoulder.push({ x: p.x + nx * 0.235 * s, z: p.z + nz * 0.235 * s,
          y: y + 0.095, sx: 0.10, sy: 0.055, sz: 0.25, ry: ang });
      }
      // 车道两侧白色边线（细砖连成实线）
      if (acc - lastEdge > 0.20) {
        lastEdge = acc;
        for (const s of [-1, 1]) edge.push({ x: p.x + nx * 0.175 * s, z: p.z + nz * 0.175 * s,
          y: y + 0.094, sx: 0.026, sy: 0.012, sz: 0.20, ry: ang });
      }
      if (acc - lastMarker > 2.6) {
        lastMarker = acc;
        const s = 1, ox = nx * 0.42 * s, oz = nz * 0.42 * s;
        marker.push({ x: p.x + ox, z: p.z + oz, y: y + 0.15, sx: 0.075, sy: 0.30, sz: 0.075, ry: 0 });
        marker.push({ x: p.x + ox, z: p.z + oz, y: y + 0.31, sx: 0.10, sy: 0.045, sz: 0.10, ry: 0 });
      }
    } else {
      if (acc - lastPeb > 0.06) {
        lastPeb = acc;
        const off = (rnd() - 0.5) * 0.24, sz = 0.05 + rnd() * 0.07;
        pebble.push({ x: p.x + nx * off, z: p.z + nz * off, y: y + 0.09,
          sx: sz, sy: 0.035 + rnd() * 0.045, sz: sz * (0.7 + rnd() * 0.7), ry: ang + rnd() });
      }
      if (slope[i] > 0.13 && acc - lastStep > 0.11) {
        lastStep = acc;
        step.push({ x: p.x, z: p.z, y: y + 0.09, sx: 0.34, sy: 0.045, sz: 0.075, ry: ang });
      }
      if (acc - lastPost > 0.95) {
        lastPost = acc;
        const s = rnd() < 0.5 ? -1 : 1, ox = nx * 0.30 * s, oz = nz * 0.30 * s;
        post.push({ x: p.x + ox, z: p.z + oz, y: y + 0.22, sx: 0.05, sy: 0.44, sz: 0.05, ry: 0 });
        flag.push({ x: p.x + ox, z: p.z + oz, y: y + 0.44, sx: 0.13, sy: 0.09, sz: 0.045, ry: ang });
      }
      // 山路边上的玛尼石堆：三四个小方块叠起来
      if (acc - lastCairn > 1.9) {
        lastCairn = acc;
        const s = rnd() < 0.5 ? -1 : 1, ox = nx * 0.38 * s, oz = nz * 0.38 * s;
        for (let l = 0; l < 3; l++) cairn.push({ x: p.x + ox + (rnd() - 0.5) * 0.05,
          z: p.z + oz + (rnd() - 0.5) * 0.05, y: y + 0.06 + l * 0.075,
          sx: 0.16 - l * 0.035, sy: 0.07, sz: 0.15 - l * 0.03, ry: rnd() * 0.6 });
      }
    }
  }
  const geo = new THREE.BoxGeometry(1, 1, 1), dummy = new THREE.Object3D();
  function vox(material, list, shadow) {
    if (!list.length) return;
    const im = new THREE.InstancedMesh(geo, material, list.length);
    list.forEach((it, i) => {
      dummy.position.set(it.x, it.y, it.z); dummy.rotation.set(0, it.ry || 0, 0);
      dummy.scale.set(it.sx, it.sy, it.sz); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix);
    });
    im.instanceMatrix.needsUpdate = true; im.castShadow = !!shadow; g.add(im);
  }
  const M = c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.95 });
  vox(M(0xf0dfa4), line, false);
  vox(M(0xbdb9ac), shoulder, false);
  vox(M(0x9a927e), pebble, false);
  vox(M(0x7a5c3a), step, false);
  vox(M(0x6f5338), post, false);
  vox(M(0xd8493a), flag, false);
  vox(M(0xe4e0d2), edge, false);
  vox(M(0x8e8b7c), cairn, false);
  vox(M(0xf0ece0), marker, false);
}

// ---------- 轨迹（分段着色 ribbon + 浅色描边） ----------
let routeGroup = null, photoGroup = null, avatarGroup = null;
let photoMarkers = [];
function makeRibbon(points, bands, halfWidth, yOff, colors, opacity) {
  const pos = [], col = [], idx = [];
  const N = points.length;
  for (let i = 0; i < N; i++) {
    const p = points[i], q = points[Math.min(N - 1, i + 1)], r = points[Math.max(0, i - 1)];
    const dx = q.x - r.x, dz = q.z - r.z;
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len, nz = dx / len;
    // 两侧边线各自按所在地面的真实高程落点，横坡上也不会被山体顶穿、半边悬空
    const lx = p.x + nx * halfWidth, lz = p.z + nz * halfWidth;
    const rx = p.x - nx * halfWidth, rz = p.z - nz * halfWidth;
    const c = new THREE.Color(colors[bands ? bands[i] : 0]);
    pos.push(lx, hAt(lx, lz) + yOff, lz);
    pos.push(rx, hAt(rx, rz) + yOff, rz);
    col.push(c.r, c.g, c.b, c.r, c.g, c.b);
    if (i < N - 1) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx); geo.computeVertexNormals();
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: opacity < 1, opacity });
  return new THREE.Mesh(geo, mat);
}
// 坡度着色：素材模式下路线按上坡 / 下坡 / 平路分色，爬升和下降在沙盘上一眼看得出来
const SLOPE_COLORS = ['#1f8a6d', '#4fae8e', '#f0e2b8', '#f4a25f', '#e8683a', '#cf3f22'];
function slopeColorIndex(v) {
  if (v <= -0.095) return 0;
  if (v <= -0.04) return 1;
  if (v < 0.04) return 2;
  if (v < 0.075) return 3;
  if (v < 0.11) return 4;
  return 5;
}
function rebuildRoute() {
  if (routeGroup) world.remove(routeGroup);
  routeGroup = new THREE.Group(); world.add(routeGroup);
  const bySlope = state.rec && DATA.grade;
  const bands = bySlope ? DATA.grade.map(slopeColorIndex)
    : (state.view === 'pace' ? DATA.bands : DATA.bands.map(() => 1));
  const colors = bySlope ? SLOPE_COLORS
    : (state.view === 'pace' ? DATA.bandColors : ['#f4d9a0', '#f4d9a0', '#f4d9a0', '#f4d9a0']);
  // 近景小人视图里两条带状路线都收起（贴地土路已经染在地形上，带状面贴坡会撕边、压脚）
  for (const rb of [makeRibbon(path2D, bands, 0.135, 0.12, ['#ffffff'], 0.28),
                    makeRibbon(path2D, bands, 0.112, 0.16, colors, 1)]) {
    rb.userData.nearHide = true;
    routeGroup.add(rb);
  }
  // 当前位置光环
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.15, 0.24, 32),
    new THREE.MeshBasicMaterial({ color: 0xffe6a8, side: THREE.DoubleSide, transparent: true, opacity: 0.9 }));
  ring.rotation.x = -Math.PI / 2;
  routeGroup.add(ring); state.ring = ring;
}
let lastRouteKey = '';
function currentRouteKey() {
  return state.view + '|' + (state.rec ? 'r' + state.recCam : '') + '|' + (DATA ? DATA.raw.length + ':' + Math.round(DATA.total) : '');
}

// ---------- 像素小人（按真人穿着：紫色冲锋衣 / 黑毛线帽 / 深灰裤 / 灰黑背包 / 红保温杯） ----------
function makeAvatar() {
  const g = new THREE.Group();
  // 体素化：每个部件拆成更多小方块，形成明显的像素模块感
  const M = {
    skin: 0xd9ad86, hat: 0x1d1f24, hatBand: 0x30333a,
    jacket: 0x8b4bd8, jacketHi: 0xa869ee, zip: 0xd6d0da, collar: 0x25262c,
    patch: 0x15161a, patchMark: 0xeceae4, pants: 0x34373d,
    pack: 0x4b4e55, packTop: 0x62666e, strap: 0x23252a,
    glove: 0x1b1d21, shoe: 0x25272c, sole: 0x9ba0a6,
    cup: 0xe0392c, cupLid: 0x2b2d31, dark: 0x141519,
    skinHi: 0xe8bd95, rib: 0x282a30, goggle: 0x2c3138, glass: 0x7fb6c9,
    scarf: 0x3b3d45, pocket: 0x7a3fc4, reflect: 0xd8d2e4, lace: 0xb9b3a6,
    buckle: 0xa9adb3, bottle: 0x4a7fa0, pole: 0x9aa0a6, mist: 0xe8f0f2
  };
  const VOX = 0.028;
  const cube = new THREE.BoxGeometry(VOX * 0.94, VOX * 0.94, VOX * 0.94);
  const voxMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
  const dummy = new THREE.Object3D();
  function box(w, h, d, color, x, y, z, parent) {
    const nx = Math.max(1, Math.round(w / VOX)), ny = Math.max(1, Math.round(h / VOX)), nz = Math.max(1, Math.round(d / VOX));
    const im = new THREE.InstancedMesh(cube, voxMat, nx * ny * nz);
    const base = new THREE.Color(color);
    let k = 0;
    for (let a = 0; a < nx; a++) for (let b = 0; b < ny; b++) for (let c = 0; c < nz; c++) {
      dummy.position.set(x + (a + 0.5) * (w / nx) - w / 2,
                         y + (b + 0.5) * (h / ny) - h / 2,
                         z + (c + 0.5) * (d / nz) - d / 2);
      dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1);
      dummy.updateMatrix(); im.setMatrixAt(k, dummy.matrix);
      const top = b === ny - 1 ? 1.16 : 1;
      const face = c === nz - 1 ? 1.05 : (c === 0 ? 0.86 : 1);
      const side = a === nx - 1 ? 0.93 : (a === 0 ? 1.04 : 1);
      const jitter = 0.95 + 0.09 * ((a * 7 + b * 13 + c * 19) % 6) / 5;
      im.setColorAt(k, base.clone().multiplyScalar(Math.min(1.4, top * face * side * jitter)));
      k++;
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.castShadow = true;
    (parent || g).add(im); return im;
  }
  const body = new THREE.Group(); g.add(body);
  // 紫色冲锋衣：肩拼、胸袋、拉链、下摆束带、反光条
  box(0.32, 0.34, 0.20, M.jacket, 0, 0.47, 0, body);
  box(0.34, 0.055, 0.21, M.jacketHi, 0, 0.63, 0, body);
  box(0.025, 0.30, 0.012, M.zip, 0, 0.47, 0.106, body);
  box(0.030, 0.035, 0.020, M.buckle, 0, 0.615, 0.112, body);
  box(0.34, 0.07, 0.21, M.collar, 0, 0.665, 0, body);
  box(0.33, 0.030, 0.205, M.pocket, 0, 0.305, 0, body);
  box(0.085, 0.075, 0.012, M.pocket, -0.095, 0.525, 0.107, body);
  box(0.090, 0.014, 0.015, M.zip, -0.095, 0.565, 0.113, body);
  box(0.26, 0.014, 0.012, M.reflect, 0, 0.405, 0.109, body);
  box(0.30, 0.020, 0.012, M.reflect, 0, 0.335, -0.105, body);
  // 灰黑双肩包：顶盖、扣带、压缩带、侧网袋 + 水壶
  box(0.26, 0.34, 0.16, M.pack, 0, 0.49, -0.17, body);
  box(0.27, 0.09, 0.17, M.packTop, 0, 0.65, -0.17, body);
  box(0.055, 0.29, 0.03, M.strap, -0.10, 0.48, 0.103, body);
  box(0.055, 0.29, 0.03, M.strap, 0.10, 0.48, 0.103, body);
  box(0.07, 0.11, 0.06, M.packTop, 0.155, 0.42, -0.19, body);
  box(0.27, 0.022, 0.175, M.strap, 0, 0.56, -0.175, body);
  box(0.27, 0.022, 0.175, M.strap, 0, 0.40, -0.175, body);
  box(0.035, 0.045, 0.03, M.buckle, 0, 0.56, -0.085, body);
  box(0.055, 0.11, 0.055, M.bottle, -0.155, 0.46, -0.19, body);
  box(0.060, 0.025, 0.060, M.cupLid, -0.155, 0.525, -0.19, body);
  // 头 + 黑色毛线帽（罗纹分层、护耳、雪镜、五官）
  const head = new THREE.Group(); head.position.set(0, 0.81, 0); body.add(head);
  box(0.27, 0.25, 0.25, M.skin, 0, 0, 0, head);
  box(0.30, 0.095, 0.28, M.hat, 0, 0.145, 0, head);
  box(0.32, 0.05, 0.30, M.hatBand, 0, 0.085, 0, head);
  for (let r = 0; r < 3; r++) box(0.315, 0.012, 0.295, M.rib, 0, 0.070 + r * 0.022, 0, head);
  box(0.10, 0.035, 0.08, M.hat, 0, 0.205, 0, head);
  for (const s of [-1, 1]) box(0.045, 0.085, 0.06, M.hat, 0.135 * s, 0.055, 0, head);
  box(0.28, 0.028, 0.02, M.hat, 0, 0.045, 0.136, head);
  box(0.26, 0.048, 0.02, M.goggle, 0, 0.038, 0.132, head);
  box(0.105, 0.032, 0.022, M.glass, -0.062, 0.038, 0.146, head);
  box(0.105, 0.032, 0.022, M.glass, 0.062, 0.038, 0.146, head);
  box(0.035, 0.030, 0.024, M.skinHi, 0, -0.025, 0.137, head);
  const eyeL = box(0.034, 0.038, 0.02, M.dark, -0.06, 0.008, 0.136, head);
  const eyeR = box(0.034, 0.038, 0.02, M.dark, 0.06, 0.008, 0.136, head);
  box(0.055, 0.014, 0.02, M.dark, 0, -0.065, 0.136, head);
  box(0.28, 0.055, 0.26, M.scarf, 0, -0.125, 0, head);
  // 手臂（黑手套 + 左臂黑色臂章 + 登山杖）
  const armL = new THREE.Group(); armL.position.set(-0.21, 0.60, 0); body.add(armL);
  box(0.10, 0.28, 0.11, M.jacket, 0, -0.13, 0, armL);
  box(0.105, 0.025, 0.115, M.reflect, 0, -0.255, 0, armL);
  box(0.012, 0.075, 0.075, M.patch, -0.056, -0.09, 0, armL);
  box(0.008, 0.035, 0.035, M.patchMark, -0.064, -0.09, 0, armL);
  box(0.008, 0.012, 0.050, M.patchMark, -0.066, -0.09, 0.006, armL);
  box(0.09, 0.08, 0.10, M.glove, 0, -0.30, 0, armL);
  for (let f = -1; f <= 1; f++) box(0.022, 0.035, 0.022, M.glove, f * 0.028, -0.355, 0.045, armL);
  box(0.020, 0.52, 0.020, M.pole, -0.055, -0.52, 0.075, armL);
  box(0.045, 0.075, 0.035, M.glove, -0.055, -0.28, 0.075, armL);
  box(0.030, 0.025, 0.030, M.buckle, -0.055, -0.79, 0.075, armL);
  const armR = new THREE.Group(); armR.position.set(0.21, 0.60, 0); body.add(armR);
  box(0.10, 0.28, 0.11, M.jacket, 0, -0.13, 0, armR);
  box(0.105, 0.025, 0.115, M.reflect, 0, -0.255, 0, armR);
  box(0.09, 0.08, 0.10, M.glove, 0, -0.30, 0, armR);
  for (let f = -1; f <= 1; f++) box(0.022, 0.035, 0.022, M.glove, f * 0.028, -0.355, 0.045, armR);
  // 红色保温杯：固定拿在右手里，任何时刻都能看清这个穿着特征
  const cup = new THREE.Group(); cup.position.set(0, -0.34, 0.05); armR.add(cup);
  box(0.078, 0.13, 0.078, M.cup, 0, 0, 0, cup);
  box(0.082, 0.028, 0.082, M.cupLid, 0, 0.077, 0, cup);
  box(0.082, 0.016, 0.082, M.reflect, 0, 0.015, 0, cup);
  cup.visible = true;
  // 深灰裤 + 登山鞋（裤兜、膝盖拼片、鞋带、鞋头）
  const legL = new THREE.Group(); legL.position.set(-0.085, 0.30, 0); body.add(legL);
  box(0.12, 0.28, 0.12, M.pants, 0, -0.14, 0, legL);
  box(0.055, 0.055, 0.012, M.pocket, -0.04, -0.08, 0.062, legL);
  box(0.10, 0.045, 0.125, M.packTop, 0, -0.205, 0, legL);
  box(0.14, 0.07, 0.19, M.shoe, 0, -0.30, 0.035, legL);
  box(0.145, 0.02, 0.20, M.sole, 0, -0.34, 0.035, legL);
  box(0.10, 0.012, 0.030, M.lace, 0, -0.265, 0.075, legL);
  box(0.10, 0.012, 0.030, M.lace, 0, -0.265, 0.115, legL);
  box(0.135, 0.030, 0.035, M.glove, 0, -0.305, 0.125, legL);
  const legR = new THREE.Group(); legR.position.set(0.085, 0.30, 0); body.add(legR);
  box(0.12, 0.28, 0.12, M.pants, 0, -0.14, 0, legR);
  box(0.055, 0.055, 0.012, M.pocket, 0.04, -0.08, 0.062, legR);
  box(0.10, 0.045, 0.125, M.packTop, 0, -0.205, 0, legR);
  box(0.14, 0.07, 0.19, M.shoe, 0, -0.30, 0.035, legR);
  box(0.145, 0.02, 0.20, M.sole, 0, -0.34, 0.035, legR);
  box(0.10, 0.012, 0.030, M.lace, 0, -0.265, 0.075, legR);
  box(0.10, 0.012, 0.030, M.lace, 0, -0.265, 0.115, legR);
  box(0.135, 0.030, 0.035, M.glove, 0, -0.305, 0.125, legR);
  // 停留时的呼吸白雾：几块半透明感的小方块（用亮色模拟）
  const mist = new THREE.Group(); mist.position.set(0, -0.045, 0.16); head.add(mist);
  for (const [mx, my, ms] of [[0, 0, 1], [0.055, 0.055, 0.8], [0.10, 0.11, 0.6], [-0.045, 0.065, 0.7]])
    box(0.055 * ms, 0.045 * ms, 0.035, M.mist, mx, my, 0, mist);
  mist.visible = false;

  // 初始姿态，动画循环按真实位移驱动摆臂迈腿与上下起伏
  armL.rotation.x = 0.08;
  armR.rotation.x = -0.08;
  legL.rotation.x = -0.06;
  legR.rotation.x = 0.06;
  body.position.y = 0;
  eyeL.scale.y = 1; eyeR.scale.y = 1;

  // 老婆与两个孩子：按 DSC_7801 真实穿着做成同款体素小人，前后排拉开距离一起走
  const family = makeFamily();
  family.forEach(m => g.add(m.root));
  g.userData = { body, head, armL, armR, legL, legR, eyeL, eyeR, cup, mist, family };
  return g;
}

// ---------- 一家四口：老婆 + 女儿(12) + 儿子(9)，紫色小人本体不变 ----------
const _famVOX = 0.028;
const _famCube = new THREE.BoxGeometry(_famVOX * 0.94, _famVOX * 0.94, _famVOX * 0.94);
const _famMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
const _famDummy = new THREE.Object3D();
function fBox(parent, w, h, d, color, x, y, z) {
  const nx = Math.max(1, Math.round(w / _famVOX)), ny = Math.max(1, Math.round(h / _famVOX)), nz = Math.max(1, Math.round(d / _famVOX));
  const im = new THREE.InstancedMesh(_famCube, _famMat, nx * ny * nz);
  const base = new THREE.Color(color);
  let k = 0;
  for (let a = 0; a < nx; a++) for (let b = 0; b < ny; b++) for (let c = 0; c < nz; c++) {
    _famDummy.position.set(x + (a + 0.5) * (w / nx) - w / 2,
                           y + (b + 0.5) * (h / ny) - h / 2,
                           z + (c + 0.5) * (d / nz) - d / 2);
    _famDummy.rotation.set(0, 0, 0); _famDummy.scale.set(1, 1, 1);
    _famDummy.updateMatrix(); im.setMatrixAt(k, _famDummy.matrix);
    const top = b === ny - 1 ? 1.14 : 1;
    const face = c === nz - 1 ? 1.04 : (c === 0 ? 0.88 : 1);
    im.setColorAt(k, base.clone().multiplyScalar(Math.min(1.38, top * face * (0.95 + 0.08 * ((a * 7 + b * 11 + c * 17) % 5) / 4))));
    k++;
  }
  im.instanceMatrix.needsUpdate = true;
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  im.castShadow = true;
  parent.add(im); return im;
}
function makeFamily() {
  const skin = 0xd9ad86, hair = 0x2d1e16, dark = 0x1b1c20;
  const eyeWhite = 0xf6f1e8, pupil = 0x1a1b20, blush = 0xe29a8c, nose = 0xc4926d, lip = 0xa94b4d;
  const red = 0xcf2b2f, gold = 0xe9bd5b;
  const out = [];
  function person(x, z, scale, phaseOff) {
    const root = new THREE.Group(); root.position.set(x, 0, z); root.scale.setScalar(scale);
    const body = new THREE.Group(); root.add(body);
    const armL = new THREE.Group(); armL.position.set(-0.165, 0.55, 0); body.add(armL);
    const armR = new THREE.Group(); armR.position.set(0.165, 0.55, 0); body.add(armR);
    const legL = new THREE.Group(); legL.position.set(-0.072, 0.29, 0); body.add(legL);
    const legR = new THREE.Group(); legR.position.set(0.072, 0.29, 0); body.add(legR);
    out.push({ root, body, armL, armR, legL, legR, phaseOff, lx: x, lz: z });
    return { body, armL, armR, legL, legR };
  }
  // 完整五官（眉、眼白、黑瞳、鼻、嘴、腮红），保证三个新加的小人特写里有表情
  function face(body, ey, ez, dx, w, browColor, smile) {
    for (const s of [-1, 1]) {
      fBox(body, w + 0.014, 0.040, 0.012, eyeWhite, s * dx, ey, ez - 0.004);
      fBox(body, w, 0.032, 0.016, pupil, s * dx, ey, ez + 0.006);
      fBox(body, w + 0.010, 0.012, 0.014, browColor, s * dx, ey + 0.038, ez + 0.002);
      fBox(body, 0.030, 0.018, 0.012, blush, s * (dx + 0.026), ey - 0.035, ez);
    }
    fBox(body, 0.026, 0.024, 0.018, nose, 0, ey - 0.030, ez + 0.006);
    fBox(body, smile ? 0.054 : 0.046, 0.014, 0.016, lip, 0, ey - 0.068, ez + 0.002);
    if (smile) for (const s of [-1, 1]) fBox(body, 0.016, 0.012, 0.014, lip, s * 0.030, ey - 0.060, ez + 0.002);
  }
  function scarf(body, y, w) {
    fBox(body, w, 0.045, 0.18, red, 0, y, 0.01);
    fBox(body, w * 0.32, 0.024, 0.19, gold, 0, y - 0.024, 0.012);
    fBox(body, 0.048, 0.15, 0.045, red, 0.065, y - 0.09, 0.095);
    fBox(body, 0.048, 0.022, 0.048, gold, 0.065, y - 0.165, 0.095);
  }

  // 老婆：黑短袖 + 红色长裙 + 棕色长发 + 墨镜 + 米色斜挎包（前后排第二排左侧）
  const wf = person(-0.68, -0.48, 0.90, 0.9);
  fBox(wf.body, 0.28, 0.30, 0.18, dark, 0, 0.47, 0);
  fBox(wf.body, 0.29, 0.045, 0.19, 0x303238, 0, 0.61, 0);
  // 红裙改成及膝短裙：裙身分三层 + 外扩裙摆 + 裙褶，裙摆下面露出两条小腿和白鞋，走路时两腿分明
  fBox(wf.body, 0.31, 0.15, 0.21, 0xd93e4f, 0, 0.385, 0);
  fBox(wf.body, 0.34, 0.09, 0.24, 0xc43446, 0, 0.285, 0);
  fBox(wf.body, 0.35, 0.028, 0.25, 0xa62a38, 0, 0.238, 0);
  for (const sgn of [-1, 1]) fBox(wf.body, 0.035, 0.085, 0.012, 0xb92e3f, sgn * 0.082, 0.285, 0.126);
  fBox(wf.body, 0.23, 0.23, 0.21, skin, 0, 0.79, 0);
  fBox(wf.body, 0.27, 0.085, 0.25, hair, 0, 0.91, -0.01);
  fBox(wf.body, 0.27, 0.27, 0.10, hair, 0, 0.77, -0.11);
  fBox(wf.body, 0.055, 0.26, 0.12, hair, -0.135, 0.75, -0.02);
  fBox(wf.body, 0.055, 0.26, 0.12, hair, 0.135, 0.75, -0.02);
  face(wf.body, 0.796, 0.108, 0.055, 0.030, hair, true);
  // 墨镜架在眼睛上方一点，镜片内透出眼神，五官不被完全挡住
  fBox(wf.body, 0.235, 0.038, 0.022, 0x101114, 0, 0.832, 0.114);
  fBox(wf.body, 0.050, 0.020, 0.014, 0x59626b, -0.055, 0.832, 0.125);
  fBox(wf.body, 0.050, 0.020, 0.014, 0x59626b, 0.055, 0.832, 0.125);
  fBox(wf.body, 0.032, 0.30, 0.025, 0xe2b34d, -0.06, 0.49, 0.10);
  fBox(wf.body, 0.15, 0.13, 0.08, 0xd8c49a, 0.16, 0.33, 0.05);
  scarf(wf.body, 0.655, 0.25);
  fBox(wf.armL, 0.09, 0.085, 0.11, dark, -0.020, 0, 0);
  fBox(wf.armR, 0.09, 0.085, 0.11, dark, 0.020, 0, 0);
  fBox(wf.armL, 0.075, 0.19, 0.085, skin, -0.020, -0.14, 0);
  fBox(wf.armR, 0.075, 0.19, 0.085, skin, 0.020, -0.14, 0);
  for (const lg of [wf.legL, wf.legR]) {
    fBox(lg, 0.078, 0.28, 0.088, 0xe6b98f, 0, -0.15, 0);   // 腿（上段被裙摆盖住，下段露小腿）
    fBox(lg, 0.086, 0.05, 0.098, 0xf3efe6, 0, -0.245, 0);   // 短袜
    fBox(lg, 0.096, 0.06, 0.155, 0xeeeae2, 0, -0.26, 0.022); // 白鞋
  }

  // 老大（女儿 12 岁）：橙红鸭舌帽 + 黑灰拼色长袖(胸前白 8) + 灰紫紧身裤 + 白鞋（第二排右侧）
  const dt = person(0.92, -0.48, 0.88, 2.1);
  fBox(dt.body, 0.25, 0.27, 0.17, 0x24262b, 0, 0.44, 0);
  fBox(dt.body, 0.27, 0.12, 0.18, 0x5b6068, 0, 0.52, 0);
  fBox(dt.body, 0.055, 0.055, 0.014, 0xf2efe8, -0.03, 0.44, 0.092);
  fBox(dt.body, 0.055, 0.055, 0.014, 0xf2efe8, 0.03, 0.44, 0.092);
  fBox(dt.body, 0.23, 0.22, 0.21, skin, 0, 0.73, 0);
  fBox(dt.body, 0.26, 0.08, 0.24, 0xc85a2b, 0, 0.85, 0);
  fBox(dt.body, 0.24, 0.025, 0.09, 0xb84e24, 0, 0.82, 0.14);
  face(dt.body, 0.745, 0.108, 0.052, 0.030, hair, true);
  fBox(dt.body, 0.032, 0.25, 0.022, 0xddc8a0, -0.05, 0.46, 0.095);
  fBox(dt.body, 0.12, 0.11, 0.07, 0xd4d0c4, 0.16, 0.30, 0.04);
  scarf(dt.body, 0.585, 0.22);
  fBox(dt.armL, 0.08, 0.26, 0.09, 0x3c4048, 0, -0.14, 0);
  fBox(dt.armR, 0.08, 0.26, 0.09, 0x3c4048, 0, -0.14, 0);
  fBox(dt.legL, 0.10, 0.27, 0.10, 0x6e6b7d, 0, -0.14, 0);
  fBox(dt.legR, 0.10, 0.27, 0.10, 0x6e6b7d, 0, -0.14, 0);
  fBox(dt.legL, 0.11, 0.06, 0.15, 0xeeeae2, 0, -0.26, 0.02);
  fBox(dt.legR, 0.11, 0.06, 0.15, 0xeeeae2, 0, -0.26, 0.02);

  // 老二（儿子 9 岁）：深灰长袖(绿色小标) + 蓝牛仔裤 + 深色鞋 + 黑短发（第三排居中）
  const sn = person(-0.24, -1.14, 0.80, 3.6);
  fBox(sn.body, 0.23, 0.26, 0.16, 0x3a3e44, 0, 0.42, 0);
  fBox(sn.body, 0.05, 0.05, 0.014, 0x63a86a, -0.04, 0.46, 0.088);
  fBox(sn.body, 0.22, 0.21, 0.20, skin, 0, 0.70, 0);
  fBox(sn.body, 0.24, 0.075, 0.22, 0x1a1a1c, 0, 0.81, 0);
  face(sn.body, 0.715, 0.104, 0.048, 0.028, 0x1a1a1c, true);
  scarf(sn.body, 0.555, 0.20);
  fBox(sn.armL, 0.075, 0.24, 0.085, 0x3a3e44, 0, -0.13, 0);
  fBox(sn.armR, 0.075, 0.24, 0.085, 0x3a3e44, 0, -0.13, 0);
  fBox(sn.legL, 0.10, 0.26, 0.10, 0x4a6f9c, 0, -0.14, 0);
  fBox(sn.legR, 0.10, 0.26, 0.10, 0x4a6f9c, 0, -0.14, 0);
  fBox(sn.legL, 0.11, 0.06, 0.15, 0x3a342c, 0, -0.26, 0.02);
  fBox(sn.legR, 0.11, 0.06, 0.15, 0x3a342c, 0, -0.26, 0.02);
  return out;
}

// ---------- 近景像素地景：贴着真实地形铺的一小段路 + 路边小景，人物身边留空不穿模 ----------
let nearScenery = null, nearRoad = null, nearTrail = null;
let nearKinds = null, nearActive = null;
const NEAR_U = 0.12, NEAR_TILE_LIFT = 0.10, NEAR_LIFT_OFF = 0.02, NEAR_HALF_X = 0.60;
const NEAR_TOP = 0.056;
// 一家四口在近景局部坐标里的落位（紫衣本体在原点，其余三个按 0.78 缩放后的站位），用来给地景挖空
const NEAR_PEOPLE = [
  { x: 0, z: 0, r: 0.26 },
  { x: -0.68 * 0.78, z: -0.48 * 0.78, r: 0.24 },
  { x: 0.92 * 0.78, z: -0.48 * 0.78, r: 0.22 },
  { x: -0.24 * 0.78, z: -1.14 * 0.78, r: 0.20 }
];
const nearDummy = new THREE.Object3D();
function nearHitsPerson(x, z, hx, hz) {
  for (const p of NEAR_PEOPLE) {
    if (Math.abs(x - p.x) < hx + p.r && Math.abs(z - p.z) < hz + p.r) return true;
  }
  return false;
}
function makeNearScenery() {
  nearScenery = new THREE.Group(); world.add(nearScenery);
  nearScenery.rotation.order = 'YXZ';
  const U = NEAR_U, cube = new THREE.BoxGeometry(U * 0.94, U * 0.94, U * 0.94);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96 });
  const rnd = randSeed(1207);
  function pack(list, cast, parent) {
    const im = new THREE.InstancedMesh(cube, mat, Math.max(1, list.length));
    im.frustumCulled = false;
    im.castShadow = !!cast; im.receiveShadow = true;
    const col = new THREE.Color();
    list.forEach((it, i) => { col.set(it.c); im.setColorAt(i, col); });
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    parent.add(im);
    return { im, items: list };
  }
  // 路面地砖：只铺轨迹两侧 ±0.60 的窄条，逐块按真实高程贴地，不再被山体盖住、也不扎进山体
  function ground(kind) {
    const list = [], rows = 23, half = (rows - 1) / 2, cols = 5;
    for (let j = 0; j < rows; j++) for (let i = -cols; i <= cols; i++) {
      const x = i * U, z = (j - half) * U, r = rnd();
      let c;
      if (kind === 'road') {
        if (Math.abs(x) < 0.52) {
          const grit = Math.sin(i * 2.7 + j * 1.9) * Math.cos(j * 3.1 - i * 1.3);
          c = r < 0.24 ? '#5b5a54' : (r < 0.55 ? '#52514c' : (grit > 0.5 ? '#6d6a61' : '#66635c'));
        } else if (Math.abs(x) < 0.70) c = r < 0.5 ? '#b9b3a2' : '#a9a392';
        else {
          const g2 = Math.sin(i * 4.3 + j * 2.7);
          c = r < 0.4 ? '#4c6b40' : (r < 0.72 ? '#587a48' : (g2 > 0.6 ? '#6f9355' : '#3f5f38'));
        }
      } else {
        if (Math.abs(x) < 0.28) {
          const grit = Math.sin(i * 3.3 + j * 2.1);
          c = r < 0.38 ? '#8a6a45' : (r < 0.70 ? '#9c7c52' : (grit > 0.55 ? '#ae8d5f' : '#7d603e'));
        } else if (Math.abs(x) < 0.47) c = r < 0.5 ? '#6f8a4e' : '#7d9460';
        else {
          const g2 = Math.cos(i * 3.7 - j * 4.1);
          c = r < 0.38 ? '#4c6b40' : (r < 0.70 ? '#5b7d48' : (g2 > 0.6 ? '#6a8f4d' : '#3f5f38'));
        }
      }
      list.push({ x, y: -0.10 + (r - 0.5) * 0.012, z, sx: 1, sy: 1, sz: 1, ry: 0, lift: NEAR_TILE_LIFT, c });
    }
    return list;
  }
  function props(kind) {
    const out = [];
    // 一组一起摆的小物件：只要有一块蹭到人物站位，整组都不要（避免树冠削一半、树干还立着）
    function group(pieces) {
      for (const it of pieces) {
        const hx = NEAR_U * 0.5 * Math.abs(it.sx), hz = NEAR_U * 0.5 * Math.abs(it.sz);
        if (nearHitsPerson(it.x, it.z, hx, hz)) return;
      }
      for (const it of pieces) out.push(it);
    }
    const mk = (x, y, z, sx, sy, sz, c, ry) => ({
      x, y, z, sx, sy, sz, ry: ry || 0, c,
      lift: Math.abs(x) <= NEAR_HALF_X + 0.02 ? NEAR_TILE_LIFT : NEAR_LIFT_OFF
    });
    if (kind === 'road') {
      // 中心虚线 + 两侧白边线（细砖连排）
      for (let z = -1.32; z <= 1.32; z += 0.40) {
        group([mk(0, 0.005, z, 0.42, 0.12, 1.15, '#f0dfa4')]);
        for (const s of [-1, 1]) group([mk(0.60 * s, 0.004, z, 0.20, 0.10, 1.30, '#d9d4c2')]);
        for (const s of [-1, 1]) group([mk(0.72 * s, 0.012, z, 0.55, 0.30, 0.90, '#c9c3b1')]);
      }
      // 护栏柱 + 双层横杆 + 柱顶反光块（横杆拆成小节，照着人物站位挖空就不会整根消失）
      for (const s of [-1, 1]) {
        for (let z = -1.30; z <= 1.30; z += 0.52)
          group([mk(0.98 * s, 0.19, z, 0.42, 2.4, 0.42, '#8d8778'), mk(0.98 * s, 0.34, z, 0.34, 0.28, 0.34, '#d8d2c0')]);
        for (let z = -1.26; z <= 1.26; z += 0.42)
          group([mk(0.98 * s, 0.24, z, 0.20, 0.16, 0.42, '#b0aa99'), mk(0.98 * s, 0.13, z, 0.20, 0.12, 0.42, '#9c9686')]);
        // 排水沟暗砖
        for (let z = -1.30; z <= 1.30; z += 0.24)
          group([mk(0.82 * s, -0.02, z, 0.30, 0.10, 0.80, '#4a4a44')]);
      }
      // 里程碑 + 铁杆路牌
      group([mk(-0.88, 0.14, 0.95, 0.65, 1.9, 0.55, '#e8e2d2'), mk(-0.88, 0.28, 0.95, 0.70, 0.28, 0.60, '#9aa0a6')]);
      group([mk(1.05, 0.36, -1.05, 0.22, 4.6, 0.22, '#8d9499'), mk(1.05, 0.58, -1.05, 2.6, 1.1, 0.22, '#4f8fb0'),
             mk(1.05, 0.58, -1.05, 1.8, 0.16, 0.26, '#e8e2d2')]);
      // 路边草丛、灌木、野花、落叶
      for (let k = 0; k < 70; k++) {
        const x = (rnd() < 0.5 ? -1 : 1) * (1.08 + rnd() * 0.55), z = (rnd() - 0.5) * 2.7;
        const t = rnd();
        if (t < 0.55) group([mk(x, 0.06, z, 0.46, 0.9 + rnd() * 0.9, 0.46, rnd() < 0.5 ? '#6d9350' : '#557b43')]);
        else if (t < 0.80) { const c1 = rnd() < 0.5; group([mk(x, 0.05, z, 0.85, 0.9, 0.85, '#41653a'), mk(x, 0.14, z, 0.55, 0.7, 0.55, '#6b8e4d')]); }
        else group([mk(x, 0.03, z, 0.30, 0.24, 0.30, rnd() < 0.5 ? '#d6b455' : '#d46b45')]);
      }
      for (let k = 0; k < 26; k++) {
        const x = (rnd() < 0.5 ? -1 : 1) * (0.75 + rnd() * 0.75), z = (rnd() - 0.5) * 2.7;
        group([mk(x, 0.008, z, 0.34, 0.12, 0.30, rnd() < 0.5 ? '#c98a3f' : '#a9703a', rnd() * 6.28)]);
      }
    } else {
      // 山路：碎石、落叶、野花、残雪、树桩、石堆、草丛分层
      for (let k = 0; k < 150; k++) {
        const x = (rnd() - 0.5) * 2.9, z = (rnd() - 0.5) * 2.9, t = rnd();
        if (Math.abs(x) < 0.20 && t < 0.55) continue;
        if (t < 0.30) group([mk(x, 0.005, z, 0.5, 0.32, 0.5, '#9a927e', rnd() * 6.28)]);
        else if (t < 0.42) group([mk(x, 0.005, z, 0.30, 0.12, 0.30, rnd() < 0.5 ? '#c98a3f' : '#a9703a', rnd() * 6.28)]);
        else if (t < 0.52) group([mk(x, 0.008, z, 0.42, 0.20, 0.42, '#d9ddd2')]);
        else if (t < 0.60) group([mk(x, 0.03, z, 0.28, 0.26, 0.28, rnd() < 0.5 ? '#d6b455' : '#d46b45')]);
        else if (t < 0.85) group([mk(x, 0.07, z, 0.44, 1.0 + rnd() * 1.1, 0.44, rnd() < 0.5 ? '#6d9350' : '#4f7440')]);
        else group([mk(x, 0.05, z, 0.85, 0.8, 0.85, '#41653a'), mk(x, 0.14, z, 0.55, 0.6, 0.55, '#6b8e4d')]);
      }
      // 树桩（带年轮面）
      for (const [sx0, sz0] of [[-1.05, 0.85], [1.15, -0.95]])
        group([mk(sx0, 0.10, sz0, 0.95, 1.4, 0.95, '#6b5036'), mk(sx0, 0.19, sz0, 0.70, 0.16, 0.70, '#9a7a52')]);
      // 石堆（三层小方块）
      for (const [sx0, sz0] of [[-0.80, -0.55], [1.25, 1.10]]) {
        const ps = [];
        for (let l = 0; l < 3; l++) ps.push(mk(sx0 + (rnd() - 0.5) * 0.05, 0.05 + l * 0.10, sz0,
          1.1 - l * 0.25, 0.75, 1.0 - l * 0.20, l === 2 ? '#b3b0a2' : '#8e8b7c'));
        group(ps);
      }
      // 路标木桩 + 红布条 + 木质指示牌
      group([mk(0.55, 0.24, -0.7, 0.42, 3.2, 0.42, '#6f5338'), mk(0.55, 0.46, -0.7, 1.1, 0.72, 0.32, '#d8493a')]);
      group([mk(-0.62, 0.30, -1.15, 0.35, 4.0, 0.35, '#6f5338'),
             mk(-0.40, 0.46, -1.15, 1.9, 0.55, 0.22, '#9c7c52'), mk(-0.40, 0.32, -1.15, 1.9, 0.55, 0.22, '#8a6a45')]);
      // 像素小树：树干明暗块 + 四层树冠
      for (const [tx, tz, sc] of [[-1.5, -1.4, 1], [1.65, 0.9, 0.85], [-1.8, 1.5, 0.7], [-0.9, -1.7, 0.62], [1.9, -1.5, 0.55]]) {
        const ps = [mk(tx, 0.24 * sc, tz, 0.6 * sc, 3.2 * sc, 0.6 * sc, '#5a4330'),
                    mk(tx, 0.42 * sc, tz, 0.35 * sc, 0.5 * sc, 0.35 * sc, '#6d5338')];
        for (let l = 0; l < 4; l++) ps.push(mk(tx, (0.48 + l * 0.17) * sc, tz,
          (3.6 - l * 0.75) * sc, 1.25 * sc, (3.6 - l * 0.75) * sc,
          ['#2f5637', '#375f3d', '#47734a', '#54845a'][l]));
        group(ps);
      }
    }
    return out;
  }
  // 远处的像素山影：两层更细的方块山，两种路面共用
  const hills = [];
  for (let layer = 0; layer < 2; layer++) for (let i = -13; i <= 13; i++) {
    const h = 0.35 + 0.75 * Math.abs(Math.sin(i * 0.52 + 0.4 + layer * 0.8)) + (i % 4 === 0 ? 0.22 : 0);
    const levels = Math.round(h * (layer ? 5 : 7));
    for (let l = 0; l < levels; l++) hills.push({
      x: i * 0.22, y: 0.02 + l * 0.12, z: -1.62 - layer * 0.12,
      sx: 1, sy: 1, sz: 1, ry: 0, lift: NEAR_TILE_LIFT,
      c: l > h * 3.6 ? (layer ? '#5a7560' : '#4d6a4b') : (layer ? '#47604f' : '#3a5740') });
  }
  nearRoad = new THREE.Group(); nearTrail = new THREE.Group();
  nearScenery.add(nearRoad, nearTrail);
  nearKinds = {
    road: [pack(ground('road'), false, nearRoad), pack(props('road'), true, nearRoad), pack(hills, false, nearRoad)],
    trail: [pack(ground('trail'), false, nearTrail), pack(props('trail'), true, nearTrail), pack(hills, false, nearTrail)]
  };
  nearRoad.visible = false; nearTrail.visible = true;
  nearScenery.visible = false;
}
// 每帧按真实高程把近景地砖和小物件重新贴地（只更新当前这一种路面），不再被山体盖住或浮空
function updateNearScenery(px, py, pz, dir) {
  if (!nearScenery || !nearActive) return;
  const a = Math.atan2(dir.x, dir.z);
  nearScenery.position.set(px, py, pz);
  nearScenery.rotation.y = a;
  const ca = Math.cos(a), sa = Math.sin(a);
  for (const m of nearActive) {
    const it = m.items, im = m.im;
    for (let i = 0; i < it.length; i++) {
      const o = it[i];
      const wx = px + o.x * ca + o.z * sa;
      const wz = pz - o.x * sa + o.z * ca;
      const dy = hAt(wx, wz) - py;
      nearDummy.position.set(o.x, o.y + dy + o.lift, o.z);
      nearDummy.rotation.set(0, o.ry || 0, 0);
      nearDummy.scale.set(o.sx || 1, o.sy || 1, o.sz || 1);
      nearDummy.updateMatrix();
      im.setMatrixAt(i, nearDummy.matrix);
    }
    im.instanceMatrix.needsUpdate = true;
  }
}

// ---------- 照片锚点 ----------
const photoData = [
  { title: '起点 · 出发', time: '11:19', note: '示意影像，可拖入当天的实拍照片替换' },
  { title: '上坡途中', time: '12:35', note: '示意影像，可拖入当天的实拍照片替换' },
  { title: '庙前山顶', time: '13:26', note: '示意影像，可拖入当天的实拍照片替换' },
  { title: '返程收尾', time: '15:41', note: '示意影像，可拖入当天的实拍照片替换' }
];
function makeDemoPhotoURL(i) {
  const cv = document.createElement('canvas'); cv.width = 480; cv.height = 300;
  const c = cv.getContext('2d');
  const palettes = [['#6b8f6a','#b7c88e','#3e5c42'], ['#3f8b93','#8fc7b6','#c75232'],
                    ['#a94f35','#e4a04a','#425b3a'], ['#628448','#c9d39b','#4c6c54']];
  const p = palettes[i % palettes.length];
  const gr = c.createLinearGradient(0, 0, 0, 300);
  gr.addColorStop(0, p[0]); gr.addColorStop(1, p[1]);
  c.fillStyle = gr; c.fillRect(0, 0, 480, 300);
  c.fillStyle = p[2];
  for (let k = 0; k < 8; k++) {
    c.beginPath(); c.moveTo(k * 70 - 40, 300);
    c.lineTo(k * 70 + 50, 110 + 30 * Math.sin(k)); c.lineTo(k * 70 + 140, 300); c.fill();
  }
  c.fillStyle = 'rgba(255,255,255,.85)'; c.fillRect(28, 24, 118, 26);
  c.fillStyle = '#2b3329'; c.font = 'bold 14px sans-serif'; c.fillText('示意影像 · 可替换', 36, 42);
  return cv.toDataURL('image/jpeg', 0.85);
}
function buildPhotoMarkers() {
  if (photoGroup) world.remove(photoGroup);
  photoGroup = new THREE.Group(); world.add(photoGroup);
  photoMarkers = [];
  const positions = [0.15, 0.42, 0.63, 0.86];
  state.photos.forEach((ph, i) => {
    const p = path2D[Math.round(ph.progress * (path2D.length - 1))];
    const y = hAt(p.x, p.z) + 0.16;
    const g = new THREE.Group(); g.position.set(p.x, y, p.z);
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10),
      new THREE.MeshBasicMaterial({ color: 0xffd27a }));
    const halo = new THREE.Mesh(new THREE.SphereGeometry(0.30, 12, 10),
      new THREE.MeshBasicMaterial({ color: 0xffc85c, transparent: true, opacity: 0.25, depthWrite: false }));
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.65, 5),
      new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.65 }));
    stem.position.y = 0.34;
    g.add(core, halo, stem);
    photoGroup.add(g);
    photoMarkers.push({ group: g, core, halo, photo: ph, progress: ph.progress });
  });
}

function renderGallery() {
  const el = document.getElementById('gallery');
  el.innerHTML = '';
  state.photos.forEach((ph, i) => {
    const d = document.createElement('div'); d.className = 'thumb';
    d.innerHTML = `<img src="${ph.url}" alt=""><span>${ph.title}</span>`;
    d.onclick = () => { state.progress = ph.progress; snapFollowCamera(); showPostcard(i); };
    el.appendChild(d);
  });
  document.getElementById('galleryCount').textContent = `沿途影像 ${state.photos.length} 张`;
}

let activePostcard = -1;
function showPostcard(i) {
  activePostcard = i;
  const ph = state.photos[i]; if (!ph) return;
  const pc = document.getElementById('postcard');
  pc.querySelector('img').src = ph.url;
  pc.querySelector('.pc-title').textContent = ph.title;
  pc.querySelector('.pc-time').textContent = ph.time;
  pc.classList.add('show');
  positionPostcard();
}
function hidePostcard() { activePostcard = -1; document.getElementById('postcard').classList.remove('show');
  document.getElementById('linkSvg').innerHTML = ''; }
function positionPostcard() {
  if (activePostcard < 0) return;
  const pc = document.getElementById('postcard');
  const m = photoMarkers[activePostcard]; if (!m) return;
  const v = new THREE.Vector3().setFromMatrixPosition(m.group.matrixWorld).project(camera);
  const sx = (v.x * 0.5 + 0.5) * VW, sy = (-v.y * 0.5 + 0.5) * VH;
  let px = sx + 46, py = sy - 110;
  if (px + 280 > VW - 16) px = sx - 300;
  if (px < 16) px = 16;
  if (py < 16) py = 16;
  if (py + 230 > VH - 130) py = VH - 360;
  pc.style.left = px + 'px'; pc.style.top = py + 'px';
  const svg = document.getElementById('linkSvg');
  const ax = px + (px > sx ? 0 : 268), ay = py + 90;
  svg.innerHTML = `<line x1="${sx}" y1="${sy}" x2="${ax}" y2="${ay}" stroke="#e0ba6a" stroke-width="2.2" stroke-dasharray="5 3"/><circle cx="${sx}" cy="${sy}" r="8" fill="rgba(255,210,122,.28)"/><circle cx="${sx}" cy="${sy}" r="4" fill="#ffd27a"/>`;
}

// ---------- 地名标注：3D 沙盘标签 + 地名清单 + 腾讯地图真实底图 ----------
let SCENE_GEO = null;
let allPlaces = [], placeItems = [];
let realMap = null, realInfo = null, realInitTried = false;
function geoToScene(lat, lon) {
  const g = SCENE_GEO;
  return {
    x: ((lon - g.minLo) / g.span - g.spanLo / 2) * 11.5,
    z: -((lat - g.minLa) / g.span - 0.5) * 11.5
  };
}
function hm(ts) {
  if (!ts) return '';
  return new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Shanghai' }).format(new Date(ts * 1000));
}
function collectPlaces(useRealNames) {
  const g = DATA.gcj, raw = DATA.raw;
  let hi = 0, north = 0;
  raw.forEach((p, i) => { if (p.ele > raw[hi].ele) hi = i; if (g[i].lat > g[north].lat) north = i; });
  // 换成别的 GPX：只给通用位置名，绝不沿用庙前山一带的真实地名
  if (!useRealNames) {
    const p0 = raw[0], p1 = raw[raw.length - 1];
    const gap = Math.hypot((p1.lat - p0.lat) * 111320,
      (p1.lon - p0.lon) * 111320 * Math.cos(p0.lat * Math.PI / 180));
    // 环线首尾几乎重合（< 400m）就合并成一块「起终点」牌，不叠两块打架
    const merged = gap < 400;
    const out = [];
    if (merged) {
      out.push({ id: 'gate', name: '登山起终点', cat: `起终点 · ${hm(p0.t)} / ${hm(p1.t)}`, trackKey: true,
        short: `海拔 ${Math.round(p0.ele)} m · 首尾相距 ${Math.round(gap)} m`, lat: g[0].lat, lon: g[0].lon,
        scene: true, dx: -34, dy: -34,
        sub: '本条 GPX 的起走与收尾位置，首尾相距很近，按同一地点标注。' });
    } else {
      out.push({ id: 'start', name: '登山起点', cat: `路线点位 · ${hm(p0.t)}`, trackKey: true,
        short: `海拔 ${Math.round(p0.ele)} m`, lat: g[0].lat, lon: g[0].lon, scene: true, dx: -34, dy: -34,
        sub: '本条 GPX 的起走位置。换路线后真实地名需按坐标重新核实再标。' });
      out.push({ id: 'end', name: '登山终点', cat: `路线点位 · ${hm(p1.t)}`, trackKey: true,
        short: `海拔 ${Math.round(p1.ele)} m`, lat: g[g.length-1].lat, lon: g[g.length-1].lon,
        scene: true, dx: 34, dy: 36,
        sub: '本条 GPX 的收尾位置。' });
    }
    out.push({ id: 'high', name: '全程最高点', cat: `路线点位 · ${hm(raw[hi].t)}`, trackKey: true, peak: true,
      short: `实测 ${Math.round(raw[hi].ele)} m`, lat: g[hi].lat, lon: g[hi].lon,
      scene: true, dx: 0, dy: -16,
      sub: '本条 GPX 记录的海拔最高处。真实地名需另按轨迹坐标核实后再标注。' });
    out.push({ id: 'north', name: '山脊折返点', cat: `路线点位 · ${hm(raw[north].t)}`, trackKey: true,
      short: `海拔 ${Math.round(raw[north].ele)} m`, lat: g[north].lat, lon: g[north].lon, scene: true, dx: 0, dy: 0,
      sub: '轨迹最北端，沿山脊绕行后由此折返。' });
    return out;
  }
  // 本次路线：只标真正走到的三个地点名称（起终点相距约 137m，合并为同一地点）
  return [
    { id: 'gate', name: '庙前山东侧登山口', cat: '起 · 终点', trackKey: true,
      short: `${hm(raw[0].t)} 出发 / ${hm(raw[raw.length-1].t)} 返回 · 海拔 ${Math.round(raw[0].ele)}m`, lat: g[0].lat, lon: g[0].lon, scene: true, dx: -34, dy: -34,
      sub: `位于庙前山东侧、虎峪河上游（杜儿坪小虎峪一侧），本地走法为「杜儿坪—马疙台—庙前山—北石崖」。${hm(raw[0].t)} 从海拔约 ${Math.round(raw[0].ele)}m 起步，${hm(raw[raw.length-1].t)} 在相距约 137m 处收尾，起终点按同一地点标注。` },
    { id: 'mqs', name: '庙前山', cat: `西山最高峰 · ${hm(raw[hi].t)} 登顶`, trackKey: true, peak: true, ele: 1865.8,
      short: `官方 1865.8m · 实测 ${Math.round(raw[hi].ele)}m`,
      lat: 37.781764, lon: 112.330926, scene: true, dx: 0, dy: -16,
      sub: `太原西山最高峰，位于风峪西北尽处，为晋源区、清徐县与古交市界山；又名妙尖山、婴山、蒙山，山顶有小大王庙与二二八台发射塔。腾讯地图标注点 1865.8m，本次轨迹实测 ${Math.round(raw[hi].ele)}m，两点相差约 40m。` },
    { id: 'ridge', name: '庙前山北侧山脊', cat: `折返点 · ${hm(raw[north].t)}`, trackKey: true,
      short: `海拔 ${Math.round(raw[north].ele)}m`, lat: g[north].lat, lon: g[north].lon, scene: true, dx: 0, dy: 0,
      sub: '轨迹最北端，沿庙前山北侧山脊绕行后折向南侧回程。本地资料中与这一带相关的地名还有北石崖、三岔口，未做精确坐标核对，故不单独标点。' }
  ];
}
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])); }
function placeHTML(p) {
  return `<div style="font-family:'Microsoft YaHei',sans-serif;max-width:250px;padding:2px 4px">
    <div style="font-size:14px;font-weight:700;color:#2d2a22">${esc(p.name)}</div>
    <div style="font-size:11px;color:#8a7b5e;margin:3px 0 6px">${esc(p.cat)} · ${esc(p.short||'')}</div>
    <div style="font-size:11px;line-height:1.6;color:#5a5446">${esc(p.sub||'')}</div>
    <div style="font-size:10px;color:#9a8e73;margin-top:6px">GCJ-02 ${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}</div></div>`;
}
function buildPlaceSystem(useRealNames) {
  allPlaces = collectPlaces(useRealNames);
  // 3D 沙盘标签
  const box = document.getElementById('placeLabels');
  box.innerHTML = '';
  placeItems = [];
  for (const p of allPlaces) {
    if (!p.scene) continue;
    const s = geoToScene(p.lat, p.lon);
    const v = new THREE.Vector3(s.x, hAt(s.x, s.z) + 0.95, s.z);
    const el = document.createElement('div');
    el.className = 'place-label' + (p.peak ? ' peak' : '');
    el.innerHTML = `<div class="pn">${esc(p.name)}</div><div class="ps">${esc(p.short || p.cat)}</div>`;
    el.onclick = ev => { ev.stopPropagation(); showPlaceTip(p, ev.clientX, ev.clientY); };
    box.appendChild(el);
    placeItems.push({ p, v, el, dx: p.dx || 0, dy: p.dy || 0 });
  }
  // 据实水系标签：只跟这条路线真实存在的河流/沟谷
  waterLabels = [];
  if (typeof WATER_SYSTEM !== 'undefined' && WATER_SYSTEM && WATER_SYSTEM.onTrack) {
    for (const w of WATER_SYSTEM.onTrack) {
      if (!w.labelAt) continue;
      const s = w.labelAt;
      const el = document.createElement('div');
      el.className = 'place-label water-label';
      el.innerHTML = `<div class="pn">${esc(w.name)}</div><div class="ps">${esc(w.kind)}</div>`;
      el.onclick = ev => { ev.stopPropagation(); showWaterTip(w, ev.clientX, ev.clientY); };
      box.appendChild(el);
      waterLabels.push({ p: w, v: new THREE.Vector3(s[0], hAt(s[0], s[1]) + 0.35, s[1]),
        el, dx: w.labelOff ? w.labelOff[0] : 0, dy: w.labelOff ? w.labelOff[1] : 0 });
    }
  }
  renderPlacePanel();
  // 真实地图已存在则刷新覆盖物
  if (realMap) refreshRealMapLayers();
}
function showWaterTip(w, x, y) {
  const t = document.getElementById('placeTip');
  t.innerHTML = `<h3>${esc(w.name)}</h3><p>${esc(w.sub || '')}</p>
    <div class="pt-meta">${esc(w.kind)} · 依据：${esc(w.src || '官方水文资料')}</div>`;
  t.style.left = Math.min(VW - 250, Math.max(12, x - 110)) + 'px';
  t.style.top = Math.min(VH - 150, Math.max(12, y + 16)) + 'px';
  t.classList.add('show');
}
function updatePlaceLabels() {
  const show = state.view !== 'real' && state.view !== 'follow';
  const all = placeItems.concat(waterLabels);
  if (!show) { for (const it of all) it.el.style.display = 'none'; return; }
  const cand = [];
  for (const it of all) {
    const v = it.v.clone().project(camera);
    if (v.z > 1) { it.el.style.display = 'none'; continue; }
    const x = (v.x * 0.5 + 0.5) * VW + it.dx, y = (-v.y * 0.5 + 0.5) * VH + it.dy;
    if (x < 0 || x > VW || y < 0 || y > VH) { it.el.style.display = 'none'; continue; }
    it.el.style.display = 'block';
    if (!it.w) { it.w = it.el.offsetWidth || 120; it.h = it.el.offsetHeight || 44; }
    cand.push({ it, x, y });
  }
  // 牌子之间做一次简单避让：靠上的先占位，后来者压到就往上让；让出画面就藏起来，不叠成一团也不被裁
  cand.sort((a, b) => a.y - b.y);
  const placed = [];
  for (const c of cand) {
    const w = c.it.w, h = c.it.h;
    const x = Math.min(VW - w / 2 - 10, Math.max(w / 2 + 10, c.x));
    let y = c.y;
    for (let g = 0; g < 6; g++) {
      const hit = placed.find(p => Math.abs(x - p.x) < (w + p.w) / 2 + 6
        && y > p.y - p.h - 6 && y - h < p.y + 6);
      if (!hit) break;
      y = hit.y - hit.h - 7;
    }
    if (y - h < 46 || y > VH - 110) { c.it.el.style.display = 'none'; continue; }
    placed.push({ x, y, w, h });
    c.it.el.style.left = x + 'px';
    c.it.el.style.top = y + 'px';
  }
}
function showPlaceTip(p, x, y) {
  const t = document.getElementById('placeTip');
  t.innerHTML = `<h3>${esc(p.name)}</h3><p>${esc(p.sub || p.short || '')}</p>
    <div class="pt-meta">${esc(p.cat)} · ${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}</div>`;
  t.style.left = Math.min(VW - 250, Math.max(12, x - 110)) + 'px';
  t.style.top = Math.min(VH - 150, Math.max(12, y + 16)) + 'px';
  t.classList.add('show');
}
function hidePlaceTip() { document.getElementById('placeTip').classList.remove('show'); }
function renderPlacePanel() {
  const el = document.getElementById('placeRows');
  el.innerHTML = allPlaces.map((p, i) =>
    `<div class="place-row" data-i="${i}"><div class="pr-name"><span>${esc(p.name)}</span><em>${esc(p.cat)}</em></div>
     <div class="pr-sub">${esc(p.short || '')}${p.ele ? ' · ' + p.ele + 'm' : ''}</div></div>`).join('');
  el.querySelectorAll('.place-row').forEach(r => r.onclick = () => focusPlace(allPlaces[+r.dataset.i]));
}
function iconSVG(color) {
  return 'data:image/svg+xml,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26"><circle cx="13" cy="13" r="11" fill="rgba(12,22,18,.35)"/><circle cx="13" cy="13" r="6" fill="${color}" stroke="#fff" stroke-width="2"/></svg>`);
}
function placeById(id) { return allPlaces.find(p => p.id === id); }
function sceneToGcj(x, z) {
  const g = SCENE_GEO;
  return {
    lat: g.minLa + (0.5 - z / 11.5) * g.span,
    lon: g.minLo + (x / 11.5 + g.spanLo / 2) * g.span
  };
}
function waterGcjPaths(w) {
  const g = SCENE_GEO;
  if (!g || !w || !w.pts) return [];
  const pts = w.pts.map(([x, z]) => sceneToGcj(x, z));
  // 加密折点，曲线更贴谷底
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    out.push(pts[i]);
    for (let k = 1; k < 5; k++) {
      const t = k / 5;
      out.push({ lat: pts[i].lat + (pts[i + 1].lat - pts[i].lat) * t,
                 lon: pts[i].lon + (pts[i + 1].lon - pts[i].lon) * t });
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
function refreshRealMapLayers() {
  if (!realMap) return;
  if (realMap._myLayers) realMap._myLayers.forEach(l => { try { l.setMap(null); } catch (e) {} });
  const g = DATA.gcj;
  const idx = [];
  for (let i = 0; i < g.length; i += 6) idx.push(i);
  if (idx[idx.length - 1] !== g.length - 1) idx.push(g.length - 1);
  const thin = idx.map(i => new TMap.LatLng(g[i].lat, g[i].lon));
  // 底图上能通车的段画成浅色车道，其余画成紫色山路
  const geoms = [{ id: 'bg', styleId: 'bg', paths: thin }];
  let st = 0, curType = (DATA.surface && DATA.surface[idx[0]]) || 0;
  for (let k = 1; k <= idx.length; k++) {
    const t = k < idx.length ? (DATA.surface[idx[k]] || 0) : -1;
    if (t !== curType || k === idx.length) {
      if (k - st >= 2) {
        const end = Math.min(idx.length - 1, k);
        geoms.push({ id: 's' + st, styleId: curType === 1 ? 'road' : 'trail',
          paths: idx.slice(st, end + 1).map(i => new TMap.LatLng(g[i].lat, g[i].lon)) });
      }
      st = k; curType = t;
    }
  }
  const line = new TMap.MultiPolyline({
    map: realMap, zIndex: 20, enableSimplify: false,
    styles: {
      bg: new TMap.PolylineStyle({ color: 'rgba(255,255,255,.42)', width: 11, borderWidth: 0, lineCap: 'round' }),
      road: new TMap.PolylineStyle({ color: '#e9d7a2', width: 7, borderWidth: 2, borderColor: 'rgba(36,38,34,.9)', lineCap: 'round' }),
      trail: new TMap.PolylineStyle({ color: '#9a5bf0', width: 6, borderWidth: 2, borderColor: 'rgba(255,255,255,.95)', lineCap: 'round' })
    },
    geometries: geoms
  });
  const mk = new TMap.MultiMarker({
    map: realMap, zIndex: 30,
    styles: {
      peak: new TMap.MarkerStyle({ width: 26, height: 26, anchor: { x: 13, y: 13 }, src: iconSVG('#ff8a55') }),
      key: new TMap.MarkerStyle({ width: 26, height: 26, anchor: { x: 13, y: 13 }, src: iconSVG('#9a5bf0') }),
      poi: new TMap.MarkerStyle({ width: 26, height: 26, anchor: { x: 13, y: 13 }, src: iconSVG('#e0ba6a') })
    },
    geometries: allPlaces.map(p => ({ id: p.id, styleId: p.peak ? 'peak' : (p.trackKey ? 'key' : 'poi'),
      position: new TMap.LatLng(p.lat, p.lon) }))
  });
  const lb = new TMap.MultiLabel({
    map: realMap, zIndex: 40,
    styles: { t: new TMap.LabelStyle({ color: '#fff6e3', size: 13, strokeColor: 'rgba(8,18,14,.85)', strokeWidth: 3,
      offset: { x: 0, y: -24 }, backgroundColor: 'rgba(15,26,22,.82)', padding: '4px 8px',
      borderRadius: 6, borderWidth: 1, borderColor: 'rgba(224,186,106,.7)' }) },
    geometries: allPlaces.map(p => ({ id: 'lb_' + p.id, styleId: 't',
      position: new TMap.LatLng(p.lat, p.lon), content: p.name, rank: p.peak ? 99 : (p.trackKey ? 60 : 30) }))
  });
  // 据实水系：真实底图上把河流/沟谷线也标出来，和 3D 沙盘一致
  let waterLine = null, waterLb = null;
  if (typeof WATER_SYSTEM !== 'undefined' && WATER_SYSTEM && WATER_SYSTEM.onTrack && SCENE_GEO) {
    const wg = [], wlb = [];
    for (const w of WATER_SYSTEM.onTrack) {
      const p = waterGcjPaths(w);
      if (p.length >= 2) wg.push({ id: 'w_' + w.id, styleId: w.id === 'huyu' ? 'main' : 'branch',
        paths: p.map(q => new TMap.LatLng(q.lat, q.lon)) });
      if (w.labelAt) {
        const c = sceneToGcj(w.labelAt[0], w.labelAt[1]);
        wlb.push({ id: 'wl_' + w.id, styleId: 'water',
          position: new TMap.LatLng(c.lat, c.lon), content: w.name });
      }
    }
    if (wg.length) waterLine = new TMap.MultiPolyline({
      map: realMap, zIndex: 15, enableSimplify: false,
      styles: {
        main: new TMap.PolylineStyle({ color: '#3f9eb5', width: 7, borderWidth: 1, borderColor: 'rgba(255,255,255,.7)', lineCap: 'round' }),
        branch: new TMap.PolylineStyle({ color: '#68b6c8', width: 4, borderWidth: 1, borderColor: 'rgba(255,255,255,.55)', lineCap: 'round' })
      },
      geometries: wg
    });
    if (wlb.length) waterLb = new TMap.MultiLabel({
      map: realMap, zIndex: 35,
      styles: { water: new TMap.LabelStyle({ color: '#c6f0ff', size: 12, strokeColor: 'rgba(8,32,42,.9)', strokeWidth: 3,
        offset: { x: 0, y: 6 }, backgroundColor: 'rgba(12,48,60,.82)', padding: '3px 7px',
        borderRadius: 6, borderWidth: 1, borderColor: 'rgba(100,200,225,.7)' }) },
      geometries: wlb
    });
  }
  realMap._myLayers = [line, mk, lb, waterLine, waterLb].filter(Boolean);
  const open = p => {
    if (!p) return;
    realInfo.setPosition(new TMap.LatLng(p.lat, p.lon));
    realInfo.setContent(placeHTML(p));
    realInfo.open();
  };
  mk.on('click', e => open(placeById(e.geometry.id)));
  lb.on('click', e => open(placeById(String(e.geometry.id).replace(/^lb_/, ''))));
  realMap._openPlace = open;
}
function initRealMap() {
  if (realMap) return true;
  realInitTried = true;
  if (typeof TMap === 'undefined' || !DATA || !DATA.gcj) return failRealMap();
  try {
    const g = DATA.gcj, c = g[Math.floor(g.length / 2)];
    realMap = new TMap.Map('realmap', {
      center: new TMap.LatLng(c.lat, c.lon), zoom: (VW / VH < 0.9 ? 12.9 : 13.4), pitch: 42, rotation: 0, viewMode: '3D'
    });
    realInfo = new TMap.InfoWindow({ map: realMap, position: new TMap.LatLng(c.lat, c.lon),
      content: '', offset: { x: 0, y: -32 } });
    realInfo.close();
    refreshRealMapLayers();
    const old = document.getElementById('realmap-fail'); if (old) old.remove();
    return true;
  } catch (e) { console.warn('real map init failed', e); return failRealMap(); }
}
function failRealMap() {
  if (document.getElementById('realmap-fail')) return false;
  const d = document.createElement('div');
  d.id = 'realmap-fail';
  d.innerHTML = '真实底图需要在 WorkBuddy 预览面板中打开本页（联网）才能加载。<br>3D 微缩沙盘、地名清单与全部交互在离线状态下仍可使用。';
  document.getElementById('app').appendChild(d);
  d.style.display = 'block';
  return false;
}
function focusPlace(p) {
  if (!p) return;
  if (state.view !== 'real') setView('real');
  const go = () => {
    if (!realMap) return;
    realMap.setCenter(new TMap.LatLng(p.lat, p.lon));
    realMap.setZoom(15);
    if (realMap._openPlace) realMap._openPlace(p);
  };
  if (realMap) go(); else setTimeout(go, 700);
}

// ---------- 天气驱动：实时天气做进路线 ----------
let WEATHER = null, weatherNow = null, weatherDate = '';
let windField = null, precip = null, windArrows = null, weatherRoute = null;
let weatherKey = '', weatherHudKey = '', weatherLens = [0, 0, 0];
function windVec(dirDeg) {
  const t = dirDeg * Math.PI / 180;
  // 气象风向是「从哪吹来」，取风吹去的方向；场景 x 向东、z 向南（北为负）
  return new THREE.Vector2(-Math.sin(t), Math.cos(t));
}
function localParts(ts) {
  const d = new Date(ts * 1000);
  const f = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
  const o = {}; for (const p of f) o[p.type] = p.value;
  let hh = +o.hour; if (hh === 24) hh = 0;
  return { date: `${o.year}-${o.month}-${o.day}`, hour: hh + (+o.minute) / 60 };
}
function progressHour() {
  const t0 = DATA.t0 || DATA.raw[0].t || Date.now() / 1000;
  return localParts(t0 + state.progress * DATA.duration).hour;
}
function makeWeatherLayers() {
  // Windy 风格风线：一批沿风向流动的短线，速度随实时风速
  const rnd = randSeed(5566), N = 260;
  const pts = [], pos = new Float32Array(N * 6);
  for (let i = 0; i < N; i++) {
    const x = (rnd() - 0.5) * SIZE, z = (rnd() - 0.5) * SIZE;
    pts.push({ x, z, y: hAt(x, z) + 0.30 + rnd() * 2.4, len: 0.10 + rnd() * 0.22 });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mesh = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
    color: 0xc8eee6, transparent: true, opacity: 0.34, depthWrite: false }));
  world.add(mesh);
  windField = { pts, pos, geo, mesh, w: windVec(295), speed: 0.7 };
  // 降水粒子：雪用白点慢飘，雨用蓝点快落
  const M = 460, ppos = new Float32Array(M * 3), drops = [];
  for (let i = 0; i < M; i++) {
    const x = (rnd() - 0.5) * SIZE, z = (rnd() - 0.5) * SIZE;
    drops.push({ x, z, y: 0.4 + rnd() * 7 });
  }
  const pgeo = new THREE.BufferGeometry();
  pgeo.setAttribute('position', new THREE.BufferAttribute(ppos, 3));
  const pmat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.085, transparent: true,
    opacity: 0.85, depthWrite: false, sizeAttenuation: true });
  const pmesh = new THREE.Points(pgeo, pmat); pmesh.visible = false; world.add(pmesh);
  precip = { drops, ppos, pgeo, pmesh, pmat, kind: 'none' };
  // 沿路线的风向箭头（天气视图显示）
  const count = Math.max(8, Math.floor(DATA.total / 220));
  const ageo = new THREE.ConeGeometry(0.085, 0.24, 4);
  const amat = new THREE.MeshBasicMaterial({ color: 0xbfe6e0 });
  const im = new THREE.InstancedMesh(ageo, amat, count);
  const dummy = new THREE.Object3D(), up = new THREE.Vector3(0, 1, 0);
  const items = [];
  for (let k = 0; k < count; k++) {
    const p = path2D[Math.round((k + 0.5) / count * (path2D.length - 1))];
    const a = path2D[Math.max(0, Math.round((k + 0.5) / count * (path2D.length - 1)) - 4)];
    const b = path2D[Math.min(path2D.length - 1, Math.round((k + 0.5) / count * (path2D.length - 1)) + 4)];
    const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1;
    const ox = -dz / L * 0.32, oz = dx / L * 0.32;
    items.push({ x: p.x + ox, z: p.z + oz, y: hAt(p.x + ox, p.z + oz) + 0.20 });
  }
  windArrows = { mesh: im, items, dummy, up };
  im.visible = false; world.add(im);
  // 顶风 / 侧风 / 顺风分段路线
  weatherRoute = new THREE.Group(); weatherRoute.visible = false; world.add(weatherRoute);
}
function windBands(w) {
  const dir = windVec(w.dir), bands = [], lens = [0, 0, 0];
  for (let i = 0; i < path2D.length; i++) {
    const a = path2D[Math.max(0, i - 4)], b = path2D[Math.min(path2D.length - 1, i + 4)];
    const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1;
    const dot = (dx / L) * dir.x + (dz / L) * dir.y;
    const k = dot < -0.35 ? 0 : (dot > 0.35 ? 2 : 1);   // 0顶风 1侧风 2顺风
    bands.push(k);
    if (i > 0) lens[k] += DATA.dist[Math.min(i, DATA.dist.length - 1)] - DATA.dist[i - 1];
  }
  return { bands, lens };
}
function applyWeatherAt(w) {
  weatherNow = w;
  if (!windField) return;
  const c = Math.max(0, Math.min(1, w.cloud / 100)), snow = Weather.isSnow(w.code), rain = Weather.isRain(w.code);
  // 光照、雾、背景随云量与降水变化
  sun.intensity = 1.30 * (1 - 0.52 * c) * (snow ? 0.85 : 1);
  sun.color.setHex(c > 0.6 ? 0xd8e0e6 : 0xffe4bc);
  fill.intensity = 0.35 + 0.25 * c;
  scene.fog.density = 0.0035 + 0.006 * c + (rain || snow ? 0.004 : 0);
  scene.fog.color.setHex(c > 0.6 ? 0xdfe4e2 : 0xf1eadc);
  const bgEl = document.getElementById('scene');
  if (bgEl) bgEl.dataset.weather = c > 0.6 ? 'overcast' : 'clear';
  // 风线方向 / 速度 / 明暗
  windField.w = windVec(w.dir);
  windField.speed = 0.30 + w.wind / 3.6 * 0.075;
  windField.mesh.material.opacity = 0.22 + Math.min(0.30, w.wind / 60);
  windField.mesh.material.color.setHex(w.wind > 18 ? 0xffe3b0 : 0xc8eee6);
  // 降水开关
  precip.kind = snow ? 'snow' : (rain || w.prcp > 0.05 ? 'rain' : 'none');
  precip.pmesh.visible = precip.kind !== 'none';
  precip.pmat.color.setHex(precip.kind === 'snow' ? 0xf4f8f2 : 0x9fd2e6);
  precip.pmat.size = precip.kind === 'snow' ? 0.095 : 0.055;
  // 风向箭头
  const d = windField.w, q = new THREE.Quaternion().setFromUnitVectors(windArrows.up,
    new THREE.Vector3(d.x, 0, d.y));
  const col = new THREE.Color(w.wind > 18 ? 0xffb46a : 0xbfe6e0);
  windArrows.items.forEach((it, k) => {
    windArrows.dummy.position.set(it.x, it.y, it.z);
    windArrows.dummy.quaternion.copy(q);
    windArrows.dummy.scale.setScalar(0.85 + Math.min(0.6, w.wind / 35));
    windArrows.dummy.updateMatrix(); windArrows.mesh.setMatrixAt(k, windArrows.dummy.matrix);
  });
  windArrows.mesh.instanceMatrix.needsUpdate = true;
  windArrows.mesh.material.color.copy(col);
  // 天气视图路线分段着色（只在天气变化时重建，不每帧刷）
  const wb = windBands(w);
  weatherLens = wb.lens;
  while (weatherRoute.children.length) weatherRoute.remove(weatherRoute.children[0]);
  weatherRoute.add(makeRibbon(path2D, wb.bands, 0.175, 0.115, ['#ffffff'], 0.22));
  weatherRoute.add(makeRibbon(path2D, wb.bands, 0.135, 0.155,
    ['#e0573f', '#efa640', '#4ec39a'], 1));
  renderWeatherHUD(w, wb.lens);
}
function renderWeatherHUD(w, lens) {
  const hour = progressHour(), hh = Math.floor(hour), mm = Math.round((hour - hh) * 60);
  const time = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  // 没有该日期的真实气象记录时就明说，不拿别的月份快照冒充当天实况
  if (WEATHER && WEATHER.source === 'snapshot') {
    document.getElementById('wpBody').innerHTML =
      `<div class="wp-main"><span class="wp-temp">—</span><span class="wp-text">无当日气象记录</span><span class="wp-hour">${time}</span></div>
       <div class="wp-warn">该日期没有可用的逐小时气象数据，路线与地形不受影响。</div>`;
    return;
  }
  const desc = Weather.codeText(w.code), dir = Weather.dirText(w.dir);
  let warn = '';
  if (w.gust >= 40) warn += `阵风 ${w.gust.toFixed(0)} km/h，山脊顶风段注意防风；`;
  if (w.temp <= -5) warn += `零下 ${Math.abs(w.temp).toFixed(0)}℃，注意保暖防冻；`;
  if (w.prcp > 0.05) warn += `当天有${desc}，路面湿滑；`;
  if (!warn) warn = '天气适合徒步，风不大、无降水。';
  const seg = (lens || [0, 0, 0]).map(v => (v / 1000).toFixed(2));
  document.getElementById('wpBody').innerHTML =
    `<div class="wp-main"><span class="wp-temp">${w.temp.toFixed(1)}℃</span><span class="wp-text">${desc}</span><span class="wp-hour">${time}</span></div>
     <div class="wp-row"><span>风</span><b>${dir} ${w.wind.toFixed(1)} km/h</b></div>
     <div class="wp-row"><span>阵风</span><b>${w.gust.toFixed(1)} km/h</b></div>
     <div class="wp-row"><span>云量 / 降水</span><b>${Math.round(w.cloud)}% / ${w.prcp > 0.05 ? w.prcp.toFixed(1) + 'mm' : '无'}</b></div>
     <div class="wp-warn">${warn}</div>
     <div class="wp-seg">
       <div class="wp-seg-row"><i style="background:#e0573f"></i>顶风段<b>${seg[0]} km</b></div>
       <div class="wp-seg-row"><i style="background:#efa640"></i>侧风段<b>${seg[1]} km</b></div>
       <div class="wp-seg-row"><i style="background:#4ec39a"></i>顺风段<b>${seg[2]} km</b></div>
     </div>`;
}
async function initWeather() {
  if (typeof Weather === 'undefined' || !DATA) return;
  const raw = DATA.raw, mid = raw[Math.floor(raw.length / 2)];
  const ele = raw.reduce((s, p) => s + (isFinite(p.ele) ? p.ele : 0), 0) / raw.length;
  const lp = localParts(DATA.t0 || raw[0].t || Date.now() / 1000);
  weatherDate = lp.date;
  document.getElementById('wpSource').textContent = '读取中';
  WEATHER = await Weather.load(mid.lat, mid.lon, ele, weatherDate);
  document.getElementById('wpSource').textContent =
    WEATHER.source === 'live' ? '实时' : (WEATHER.source === 'prefetched' ? '当天实况' : '无当日记录');
  weatherKey = ''; weatherHudKey = '';
  syncWeather(true);
  // 页面一直开着时每 10 分钟静默刷一次实时天气，数据没变就不动画面
  if (!initWeather._timer) initWeather._timer = setInterval(async () => {
    if (!WEATHER || typeof Weather === 'undefined') return;
    const raw = DATA.raw, mid = raw[Math.floor(raw.length / 2)];
    const ele = raw.reduce((s, p) => s + (isFinite(p.ele) ? p.ele : 0), 0) / raw.length;
    const nw = await Weather.load(mid.lat, mid.lon, ele, weatherDate);
    if (nw.source === 'live' && (WEATHER.source !== 'live'
        || JSON.stringify(nw.hours) !== JSON.stringify(WEATHER.hours))) {
      WEATHER = nw;
      document.getElementById('wpSource').textContent = '实时';
      syncWeather(true);
    }
  }, 600000);
}
function syncWeather(force) {
  if (!WEATHER || !windField) return;
  const hour = progressHour();
  const w = Weather.at(WEATHER, hour);
  const key = Math.floor(hour * 4) + '|' + Math.round(w.wind) + '|' + Math.round(w.cloud / 10) + '|' + w.code;
  if (force || key !== weatherKey) { weatherKey = key; applyWeatherAt(w); }
  const hk = `${Math.floor(hour * 12)}|${w.temp.toFixed(1)}|${w.wind.toFixed(1)}|${WEATHER.source}`;
  if (force || hk !== weatherHudKey) { weatherHudKey = hk; renderWeatherHUD(w, weatherLens); }
}
function updateWeatherParticles(dt) {
  if (windField) {
    const { pts, pos, w, speed, geo } = windField;
    const step = speed * dt, trail = 0.10 + speed * 0.22;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      p.x += w.x * step; p.z += w.y * step;
      if (p.x < -SIZE / 2 || p.x > SIZE / 2 || p.z < -SIZE / 2 || p.z > SIZE / 2) {
        p.x = -w.x * SIZE / 2 + (Math.random() - 0.5) * SIZE * 0.6;
        p.z = -w.y * SIZE / 2 + (Math.random() - 0.5) * SIZE * 0.6;
        p.y = hAt(p.x, p.z) + 0.30 + Math.random() * 2.4;
      }
      const k = i * 6;
      pos[k] = p.x; pos[k + 1] = p.y; pos[k + 2] = p.z;
      pos[k + 3] = p.x - w.x * trail * p.len * 4;
      pos[k + 4] = p.y; pos[k + 5] = p.z - w.y * trail * p.len * 4;
    }
    geo.attributes.position.needsUpdate = true;
  }
  if (precip && precip.pmesh.visible) {
    const snow = precip.kind === 'snow', sp = snow ? 0.85 : 3.6;
    const drift = (windField ? windField.w : windVec(295)), fall = dt * sp;
    for (let i = 0; i < precip.drops.length; i++) {
      const d = precip.drops[i];
      d.y -= fall;
      d.x += drift.x * fall * (snow ? 0.42 : 0.18);
      d.z += drift.y * fall * (snow ? 0.42 : 0.18);
      if (d.y < 0.25) { d.y = 5.5 + Math.random() * 2.5; d.x = (Math.random() - 0.5) * SIZE; d.z = (Math.random() - 0.5) * SIZE; }
      if (d.x > SIZE / 2) d.x -= SIZE; if (d.x < -SIZE / 2) d.x += SIZE;
      if (d.z > SIZE / 2) d.z -= SIZE; if (d.z < -SIZE / 2) d.z += SIZE;
      const k = i * 3;
      precip.ppos[k] = d.x; precip.ppos[k + 1] = d.y; precip.ppos[k + 2] = d.z;
    }
    precip.pgeo.attributes.position.needsUpdate = true;
  }
}

// ---------- 状态与交互 ----------
const state = { view: 'overview', playing: true, progress: 0, ring: null, photos: [], t: 0,
  rec: false, recCam: 'orbit', recPure: false, holdT: 0, orbit: 0.42, followZoom: 1 };
function fmtDur(sec) {
  const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = Math.floor(sec % 60);
  return h > 0 ? `${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}` : `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
}
function updateStatsUI() {
  document.getElementById('mDist').innerHTML = `${(DATA.total/1000).toFixed(2)}<small>km</small>`;
  document.getElementById('mTime').innerHTML = `${fmtDur(DATA.duration).replace(/:(\d\d)$/, ':$1')}`;
  document.getElementById('mGain').innerHTML = `${Math.round(DATA.up)}<small>m</small>`;
  const mMax = document.getElementById('mMax');
  if (mMax) mMax.innerHTML = `${Math.round(DATA.maxEle)}<small>m</small>`;
  const sub = document.getElementById('mapSub');
  if (sub) {
    // 副标题不再重复下方指标条的距离/用时/爬升，改说季节和海拔区间
    const d = (typeof DEFAULT_WEATHER !== 'undefined' && DEFAULT_WEATHER.date) ? DEFAULT_WEATHER.date + ' · ' : '';
    const mo = parseInt(d.slice(5, 7), 10) || 0;
    const season = !mo ? '' : (mo >= 3 && mo <= 5 ? '春季' : (mo >= 6 && mo <= 8 ? '夏季' : (mo >= 9 && mo <= 11 ? '秋季' : '冬季')));
    const lo = Math.round(DATA.minEle), hi = Math.round(DATA.maxEle);
    sub.textContent = `${d}${[season, `海拔 ${lo}–${hi} m`].filter(Boolean).join(' · ')}`;
  }
  const strip = document.getElementById('paceStrip');
  if (strip) {
    const segs = []; let cur = DATA.bands[0], start = 0;
    for (let i = 1; i <= DATA.bands.length; i++) {
      if (i === DATA.bands.length || DATA.bands[i] !== cur) {
        const a = (start / DATA.bands.length * 100).toFixed(2);
        const b = (i / DATA.bands.length * 100).toFixed(2);
        segs.push(`${DATA.bandColors[cur]} ${a}% ${b}%`);
        cur = DATA.bands[i]; start = i;
      }
    }
    strip.style.background = `linear-gradient(90deg, ${segs.join(', ')})`;
  }
  const rows = document.getElementById('bandRows');
  rows.innerHTML = DATA.bandNames.map((nm, i) =>
    `<div class="band-row${i === 2 ? ' hi' : ''}"><span class="band-dot" style="background:${DATA.bandColors[i]}"></span><span class="band-name">${nm}</span><span class="band-val">${fmtDur(DATA.bandTime[i])}</span></div>`).join('');
  const sr = document.getElementById('stopRows');
  sr.innerHTML = DATA.stops.slice(0, 3).map((s, i) =>
    `<div class="stop-row" data-i="${i}"><span>歇 ${i+1} · ${(DATA.dist[s.idx]/1000).toFixed(2)} km 处</span><b>${fmtDur(s.dur)}</b></div>`).join('');
  sr.querySelectorAll('.stop-row').forEach(el => el.onclick = () => {
    const s = DATA.stops[+el.dataset.i];
    state.progress = s.idx / (DATA.raw.length - 1);
    snapFollowCamera();
  });
  const sf = surfaceStats(), sl = document.getElementById('surfaceLegend');
  if (sl) sl.innerHTML = `<div class="sl-title">路面分段 <span>对照腾讯底图</span></div>
    <div class="sl-row"><span class="sl-dot road"></span>车道 · 通村铺装路<b>${(sf.road / 1000).toFixed(2)} km</b></div>
    <div class="sl-row"><span class="sl-dot trail"></span>山路 · 土径碎石<b>${(sf.trail / 1000).toFixed(2)} km</b></div>`;
  const waterNote = (typeof WATER_SYSTEM !== 'undefined' && WATER_SYSTEM)
    ? `<div class="sl-title" style="margin-top:9px">沿线水系 <span>据实核对</span></div>
       <div class="place-note" style="margin-top:3px">${esc(WATER_SYSTEM.onTrack && WATER_SYSTEM.onTrack.length
         ? WATER_SYSTEM.onTrack.map(w => w.name + '（' + w.kind + '）').join('、')
         : '本路线沿线无河流/小溪；' + (WATER_SYSTEM.nearby && WATER_SYSTEM.nearby[0]
           ? '最近为' + WATER_SYSTEM.nearby[0].name + '（' + WATER_SYSTEM.nearby[0].dir + '）' : ''))}</div>`
    : '';
  const tl = document.getElementById('terrainLegend');
  if (tl && TERRAIN && TERRAIN.ele) {
    const p0 = (TERRAIN.peaks && TERRAIN.peaks[0]) ? TERRAIN.peaks[0].ele : TERRAIN.maxEle;
    tl.innerHTML = `<div class="sl-title">真实地形 <span>公开高程数值</span></div>
      <div class="sl-row"><span class="sl-dot" style="background:#d8b46a"></span>本区最高点<b>${Math.round(p0)} m</b></div>
      <div class="sl-row"><span class="sl-dot" style="background:#9a5bf0"></span>轨迹实测最高<b>${Math.round(TERRAIN.trackMax || DATA.maxEle)} m</b></div>
      <div class="sl-row"><span class="sl-dot" style="background:#7fb6c9"></span>腾讯地图标注点<b>${Math.round(TERRAIN.tmapPeak || 0)} m</b></div>
      <div class="place-note" style="margin-top:5px">山脊、沟谷、高点位置由真实高程网格重建；${TERRAIN.n}×${TERRAIN.n} 格，约 75m 一格。</div>${waterNote}`;
  } else if (tl) {
    tl.innerHTML = '<div class="place-note">未取到真实高程，已回退轨迹插值地形。</div>' + waterNote;
  }
  const tn = document.getElementById('terrainNote');
  if (tn) tn.textContent = (TERRAIN && TERRAIN.ele)
    ? '地形依据公开高程数值重建，真实底图与地名依据腾讯地图官方标注，非测绘地图'
    : '示意地形依据 GPX 高程，非测绘地图；地名依据腾讯地图公开标注与官方资料';
}
function setTrack(raw, title, useRealNames) {
  hidePostcard();
  DATA = analyzeTrack(raw);
  if (DATA.raw.length < 3) return;
  DATA.surface = classifySurface();
  DATA.gcj = DATA.raw.map(p => wgs84ToGcj02(p.lat, p.lon));
  const lats = DATA.gcj.map(p => p.lat), lons = DATA.gcj.map(p => p.lon);
  const minLa = Math.min(...lats), maxLa = Math.max(...lats), minLo = Math.min(...lons), maxLo = Math.max(...lons);
  const span = Math.max(maxLa - minLa, (maxLo - minLo) * 0.75, 1e-5);
  const spanLo = (maxLo - minLo) / span;
  const eleSpan = Math.max(1, DATA.maxEle - DATA.minEle);
  SCENE_GEO = { minLa, minLo, span, spanLo };
  path2D = DATA.gcj.map((q, k) => ({
    ...geoToScene(q.lat, q.lon),
    h: ((DATA.raw[k].ele - DATA.minEle) / eleSpan)
  }));
  const stride = Math.max(1, Math.ceil(path2D.length / 520));
  terrainPath = path2D.filter((_, i) => i % stride === 0 || i === path2D.length - 1);
  camPath2D = [];
  for (let k = 6; k < path2D.length - 6; k += 12) {
    const a = path2D[k - 6], b = path2D[k + 6], p = path2D[k];
    const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1;
    camPath2D.push({ x: p.x + dx / L * 1.15 - dz / L * 1.9, z: p.z + dz / L * 1.15 + dx / L * 1.9 });
  }
  buildStreamRow();   // 谷底线按真实高程算，地形/溪流/植被共用
  buildHeightGrid();  // 真实 DEM → 沙盘高度场
  while (world.children.length) world.remove(world.children[0]);
  makeTerrainMesh(); makeStream(); makeWaterLines(); makeVegetation(); makeVillage(); makeLandmarks(); makeSurfaceRoads();
  rebuildRoute(); lastRouteKey = currentRouteKey();
  avatarGroup = makeAvatar(); world.add(avatarGroup); avatarFacing = null;
  makeNearScenery(); makeWeatherLayers();
  state.photos = photoData.map((p, i) => ({ ...p, url: makeDemoPhotoURL(i), progress: [0.02, 0.28, 0.50, 0.97][i] }));
  buildPhotoMarkers(); renderGallery(); updateStatsUI();
  if (state.rec) { updateRecHead(); buildRecProfile(); updateRecHud(true); }
  buildPlaceSystem(!!useRealNames); hidePlaceTip();
  if (title) document.getElementById('mapTitle').textContent = title;
  document.getElementById('loading').classList.add('done');
  // 换轨迹就按新坐标、新海拔、新日期重新取当天天气，实时重做路线
  weatherKey = ''; weatherHudKey = '';
  initWeather();
}
function loadTrack(gpxText, title) { setTrack(parseGPX(gpxText), title); }
function loadDefaultTrack() {
  const raw = DEFAULT_TRACK.map(a => ({ lat: a[0], lon: a[1], ele: a[2], t: a[3] }));
  setTrack(raw, DEFAULT_TITLE, DEFAULT_REALNAMES);
}
// ---------- 跟拍机位：固定朝向，只平移不转身 ----------
// 方位角、俯角全程写死；相机位置与注视点都等于「平滑后的人物位置 + 固定偏移」，
// 视角方向恒定，画面只跟着人横移／平移，拐弯不甩镜、上下坡不颠镜，录屏不眼晕
const FOLLOW_DIST = 6.4, FOLLOW_LOOK_UP = 0.28;
// 默认角度与平时一致；右键拖动时只改这两个数，松手后重新锁死，镜头依旧不晃
let followAz = 0.62, followEl = 0.40, followAzWant = followAz, followElWant = followEl;
const followDirUnit = new THREE.Vector3();
function updateFollowDir() {
  followDirUnit.set(Math.sin(followAz) * Math.cos(followEl), Math.sin(followEl), Math.cos(followAz) * Math.cos(followEl));
}
updateFollowDir();
let followCenter = new THREE.Vector3(), followReady = false, followDist = FOLLOW_DIST;
// 求平滑中心：相机固定偏在人的一侧；那侧山坡挡镜头时抬高「中心」而不是单独抬相机，
// 这样相机与注视点始终同增同减，朝向一点不变
function followCenterAt(px, py, pz, out, d) {
  d = d || FOLLOW_DIST;
  const cx = px + followDirUnit.x * d, cz = pz + followDirUnit.z * d;
  const need = hAt(cx, cz) + 1.25 - followDirUnit.y * d;
  out.set(px, Math.max(py + FOLLOW_LOOK_UP, need), pz);
}
function applyFollowCamera(outPos, outLook) {
  outLook.copy(followCenter);
  outPos.copy(followCenter).addScaledVector(followDirUnit, followDist);
}
function snapFollowCamera() {
  if (state.view !== 'follow' || path2D.length < 2) return;
  const i = Math.min(path2D.length - 1, Math.round(state.progress * (path2D.length - 1)));
  const p = path2D[i];
  followCenterAt(p.x, hAt(p.x, p.z), p.z, followCenter, followDist);
  followReady = true;
  applyFollowCamera(camPos, camLook);
  camera.position.copy(camPos); camera.lookAt(camLook);
}
function setView(v) {
  state.view = v;
  document.querySelectorAll('.view-btn').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  const app = document.getElementById('app');
  app.classList.toggle('real-on', v === 'real');
  app.classList.toggle('follow-on', v === 'follow');
  document.getElementById('placeLabels').style.display = (v === 'real') ? 'none' : '';
  const fail = document.getElementById('realmap-fail');
  if (fail) fail.style.display = (v === 'real') ? 'block' : 'none';
  const rk = currentRouteKey();
  if (rk !== lastRouteKey) { rebuildRoute(); lastRouteKey = rk; }
  hidePlaceTip();
  if (weatherRoute) weatherRoute.visible = (v === 'weather');
  if (windArrows) windArrows.mesh.visible = (v === 'weather');
  const ty = RATIO === 'vertical' ? 1.2 : 1.0;
  if (v === 'weather') {
    controls.enabled = true;
    document.getElementById('pace-panel').classList.add('collapsed');
    document.getElementById('pace-panel').classList.remove('ratio-show');
    document.getElementById('place-panel').classList.add('collapsed');
    document.getElementById('place-panel').classList.remove('ratio-show');
    document.getElementById('followCaption').classList.remove('show');
    const s = camScale(); camera.position.set(0, 21 * s, 17 * s); controls.target.set(0, ty, 0);
    syncWeather(true);
    return;
  }
  if (v === 'real') {
    controls.enabled = false;
    hidePostcard();
    document.getElementById('pace-panel').classList.add('collapsed');
    document.getElementById('pace-panel').classList.remove('ratio-show');
    document.getElementById('place-panel').classList.add('collapsed');
    document.getElementById('place-panel').classList.remove('ratio-show');
    document.getElementById('followCaption').classList.remove('show');
    initRealMap();
    return;
  }
  if (v === 'follow') {
    controls.enabled = false;
    document.getElementById('pace-panel').classList.add('collapsed');
    document.getElementById('pace-panel').classList.remove('ratio-show');
    document.getElementById('place-panel').classList.add('collapsed');
    document.getElementById('place-panel').classList.remove('ratio-show');
    document.getElementById('followCaption').classList.add('show');
    snapFollowCamera();
  } else {
    controls.enabled = true;
    if (RATIO !== 'wide') document.getElementById('place-panel').classList.remove('collapsed');
    if (RATIO === 'vertical' || RATIO === 'wide') {
      const pp = document.getElementById('pace-panel');
      pp.classList.remove('collapsed');
      pp.classList.add('ratio-show');
    }
    document.getElementById('followCaption').classList.remove('show');
    const s = camScale();
    const wideFull = RATIO === 'wide' ? 0.96 : 1.0;
    const lookY = RATIO === 'wide' ? ty - 0.55 : ty;
    if (v === 'overview') { camera.position.set(0, 19 * s * wideFull, 24 * s * wideFull); controls.target.set(0, lookY, 0); }
    if (v === 'pace') { camera.position.set(0, 28 * s * wideFull, 9 * s * wideFull); controls.target.set(0, lookY, 0); }
  }
}

// ---------- 人物特写小窗 ----------
// 同一个渲染器开第二视口，只画小人，不额外开页面、不重新加载场景
const portraitCam = new THREE.PerspectiveCamera(32, 220 / 260, 0.35, 100);
const PORTRAIT = { w: 220, h: 260, right: 22, bottom: 250 };
function renderPortrait(px, py, pz, dir) {
  if (state.view !== 'follow' || !avatarGroup || state.rec) return;
  const { w, h, right, bottom } = PORTRAIT;
  const x = VW - right - w, y = bottom;
  // 特写窗同样用固定朝向：只跟着人平移，不随行进方向摆来摆去
  const pc = new THREE.Vector3(px, py + 0.34, pz), pd = 3.5;
  // 特写窗只画小人、地形是藏起来的，不用做「别钻进山」的抬高，否则人会被顶到画面下沿
  portraitCam.position.copy(pc).addScaledVector(followDirUnit, pd);
  portraitCam.lookAt(pc);
  portraitCam.aspect = w / h; portraitCam.updateProjectionMatrix();
  const hidden = [];
  for (const c of world.children) if (c !== avatarGroup && c !== nearScenery && c.visible) { c.visible = false; hidden.push(c); }
  renderer.setScissorTest(true);
  renderer.setViewport(x, y, w, h);
  renderer.setScissor(x, y, w, h);
  renderer.render(scene, portraitCam);
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, VW, VH);
  for (const c of hidden) c.visible = true;
}

// ---------- 动画循环 ----------
const clock = new THREE.Clock();
const ui = { scrub: -1, time: '', cap: '', portrait: '', camKey: '' };
let avatarFacing = null;   // 平滑后的朝向角，转身不跳、不来回晃
let walkPhase = 0.85, walkAmp = 0.55, lastPx = null, lastPz = null;
let camPos = new THREE.Vector3(0, 19, 24), camLook = new THREE.Vector3(0, 1.0, 0);
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, clock.getDelta());
  state.t += dt;
  if (state.playing) {
    if (state.rec) {
      // 素材模式：走完整条线停 1.6 秒再回到起点，一段就能录完一整条
      if (state.progress >= 1) {
        state.holdT += dt;
        if (state.holdT > 1.6) { state.progress = 0; state.holdT = 0; }
      } else state.progress = Math.min(1, state.progress + dt / 28);
    } else {
      state.progress += dt / 24;
      if (state.progress > 1) state.progress = 0;
    }
  }
  const N = path2D.length;
  const f = state.progress * (N - 1), i = Math.floor(f), frac = f - i;
  const a = path2D[i], b = path2D[Math.min(N - 1, i + 1)];
  const px = a.x + (b.x - a.x) * frac, pz = a.z + (b.z - a.z) * frac;
  const py = hAt(px, pz);
  // 用前后若干点算方向，停留时相邻点几乎重合会让方向乱跳甚至变成 NaN
  const a2 = path2D[Math.max(0, i - 6)], b2 = path2D[Math.min(N - 1, i + 6)];
  const dir = new THREE.Vector3(b2.x - a2.x, 0, b2.z - a2.z);
  if (dir.lengthSq() < 1e-8) dir.set(0, 0, 1); else dir.normalize();
  // 按真实前进距离累计步频：走得快迈得频、停留就自然收住，不是平着滑行
  const step = lastPx === null ? 0 : Math.min(0.08, Math.hypot(px - lastPx, pz - lastPz));
  lastPx = px; lastPz = pz;
  const moving = step > 0.0006;
  if (moving) walkPhase += step * 13.0;
  walkAmp += ((moving ? 1 : 0.55) - walkAmp) * (1 - Math.exp(-dt * 8));
  const grade = Math.max(-0.5, Math.min(0.5,
    (hAt(px + dir.x * 0.6, pz + dir.z * 0.6) - hAt(px - dir.x * 0.6, pz - dir.z * 0.6)) / 1.2));
  if (avatarGroup) {
    avatarGroup.scale.setScalar(0.78);
    avatarGroup.position.set(px, py + (state.view === 'follow' ? 0.02 : 0.05), pz);
    const targetAng = Math.atan2(dir.x, dir.z);
    if (avatarFacing === null) avatarFacing = targetAng;
    else {
      let d = targetAng - avatarFacing;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      avatarFacing += d * (1 - Math.exp(-dt * 5));
    }
    avatarGroup.rotation.y = avatarFacing;
    const u = avatarGroup.userData;
    const sw = Math.sin(walkPhase) * walkAmp;
    const bounce = Math.abs(Math.sin(walkPhase)) * 0.052 * walkAmp;
    u.body.position.y = bounce;
    u.body.rotation.x = 0.05 * walkAmp + grade * 0.22 + Math.sin(walkPhase * 2) * 0.012 * walkAmp;
    u.body.rotation.z = sw * 0.032;
    u.head.rotation.x = -u.body.rotation.x * 0.4;
    u.legL.rotation.x = sw * 0.55;
    u.legR.rotation.x = -sw * 0.55;
    u.armL.rotation.x = -sw * 0.26;
    u.armR.rotation.x = sw * 0.38;
    u.mist.visible = !moving && !state.playing;
    // 一家四口各自踩在自己脚下的真实地形上：横坡上也不会半边身子埋进山体里
    const fca = Math.cos(avatarFacing), fsa = Math.sin(avatarFacing);
    for (const f of u.family) {
      const p = walkPhase + f.phaseOff;
      const s = Math.sin(p) * walkAmp;
      const fwx = px + (f.lx * fca + f.lz * fsa) * 0.78, fwz = pz + (-f.lx * fsa + f.lz * fca) * 0.78;
      const wantY = (hAt(fwx, fwz) - py) / 0.78;
      f.root.position.y += (wantY - f.root.position.y) * (1 - Math.exp(-dt * 7));
      f.body.position.y = Math.abs(Math.sin(p)) * 0.044 * walkAmp;
      f.body.rotation.x = 0.045 * walkAmp + grade * 0.18;
      f.body.rotation.z = s * 0.035;
      f.armL.rotation.x = -s * 0.50;
      f.armR.rotation.x = s * 0.50;
      f.legL.rotation.x = s * 0.58;
      f.legR.rotation.x = -s * 0.58;
    }
  }
  if (nearScenery) {
    const showNear = false;
    nearScenery.visible = false;
  }
  // 近景小人视图：只留地形 + 路线带 + 小人。全图路面带、沿线路标（里程碑/红布条/碎石/石堆）和照片圆点都收起，
  // 这些是给全图视角看的，凑到小人脚边只会和身体、和路线互相穿插
  const nearOn = state.view === 'follow';
  if (surfaceGroup) surfaceGroup.visible = !nearOn;
  if (photoGroup) photoGroup.visible = !nearOn;
  if (routeGroup) for (const c of routeGroup.children) if (c.userData.nearHide) c.visible = !nearOn;
  if (state.ring) {
    state.ring.position.set(px, py + 0.13, pz);
    const s = 1 + 0.22 * Math.sin(state.t * 3);
    state.ring.scale.set(s, s, 1);
  }
  photoMarkers.forEach((m, k) => {
    const d = Math.abs(m.progress - state.progress);
    const near = d < 0.045;
    const pulse = 1 + 0.28 * Math.sin(state.t * 4 + k);
    m.halo.scale.setScalar(near ? pulse * 1.35 : 0.85);
    m.halo.material.opacity = near ? 0.42 : 0.16;
    m.core.material.color.setHex(near ? 0xffe9a8 : 0xe0b665);
  });
  // 右键拖动时角度平滑跟随，松手后 want 与当前值相等，朝向重新锁死
  if (state.view === 'follow' &&
      (Math.abs(followAzWant - followAz) > 1e-5 || Math.abs(followElWant - followEl) > 1e-5)) {
    const ka = 1 - Math.exp(-dt * 12);
    followAz += (followAzWant - followAz) * ka;
    followEl += (followElWant - followEl) * ka;
    updateFollowDir();
  }
  if (state.view === 'follow' && avatarGroup) {
    // 稳定跟拍：滚轮只沿固定机位轴推拉距离，人物位置低通过滤，镜头朝向始终不变
    const dWant = FOLLOW_DIST * state.followZoom;
    followDist += (dWant - followDist) * (1 - Math.exp(-dt * 6));
    const want = new THREE.Vector3();
    followCenterAt(px, py, pz, want, followDist);
    if (!followReady) { followCenter.copy(want); followReady = true; }
    else {
      // 水平跟着人走，上下再慢一拍：起伏被抹平，画面更像稳定的横移镜头
      const kx = 1 - Math.exp(-dt * 2.6), ky = 1 - Math.exp(-dt * 1.8);
      followCenter.x += (want.x - followCenter.x) * kx;
      followCenter.y += (want.y - followCenter.y) * ky;
      followCenter.z += (want.z - followCenter.z) * kx;
    }
    applyFollowCamera(camPos, camLook);
    camera.position.copy(camPos); camera.lookAt(camLook);
  } else if (state.rec && state.recCam === 'orbit') {
    // 素材模式「环绕」：整块沙盘匀速转圈，山脊沟谷从各个角度看一遍
    state.orbit += dt * 0.085;
    const os = recCamScale();
    camera.position.set(Math.sin(state.orbit) * 23.5 * os, 15.6 * os, Math.cos(state.orbit) * 23.5 * os);
    camera.lookAt(0, -0.92, 0);
    controls.target.set(0, -0.92, 0);
  } else {
    controls.update();
    // 全景/步速视图：再怎么滚轮放大，相机也不低于脚下地形
    camera.position.y = Math.max(camera.position.y, hAt(camera.position.x, camera.position.z) + 2.0);
    camera.lookAt(controls.target);
  }
  // 底部时间轴：只在数值变化时写，避免每帧刷 DOM
  const sv = Math.round(state.progress * 1000);
  if (sv !== ui.scrub) { document.getElementById('scrub').value = sv; ui.scrub = sv; }
  const tl = `${fmtDur(state.progress * DATA.duration)} / ${fmtDur(DATA.duration)}`;
  if (tl !== ui.time) { document.getElementById('timeLabel').textContent = tl; ui.time = tl; }
  const cap = document.getElementById('followCaption');
  const box = document.getElementById('portraitBox');
  if (state.view === 'follow') {
    let best = photoMarkers[0], bd = 9;
    for (const m of photoMarkers) { const d = Math.abs(m.progress - state.progress); if (d < bd) { bd = d; best = m; } }
    const capHtml = (best && bd < 0.06)
      ? `<h2>${best.photo.title}</h2><p>${best.photo.note}</p>`
      : `<h2>沿着轨迹重走</h2><p>右下角特写能看清当天的穿着 · 滚轮缩放镜头</p>`;
    if (capHtml !== ui.cap) { cap.innerHTML = capHtml; ui.cap = capHtml; }
    const stop = DATA.stops.find(s => i >= s.start && i <= s.end);
    const tag = stop ? '停留中' : '徒步中';
    const surf = DATA.surface[i] === 1 ? '车道段 · 通村铺装路' : '山路段 · 土径碎石';
    const txt = stop
      ? `停留 ${fmtDur(stop.dur)} · 海拔 ${Math.round(DATA.raw[i].ele)}m<br>紫冲锋衣 · 黑毛线帽 · 灰黑背包 · 手拿红保温杯<br>${surf}`
      : `${DATA.bandNames[DATA.bands[i]]} · ${DATA.speed[i].toFixed(1)} km/h<br>紫冲锋衣 · 黑毛线帽 · 灰黑背包 · 左臂黑臂章<br>${surf}`;
    if (txt !== ui.portrait) {
      document.getElementById('portraitTag').textContent = tag;
      document.getElementById('portraitCap').innerHTML = txt;
      box.classList.toggle('stay', !!stop);
      ui.portrait = txt;
    }
    box.classList.add('show');
  } else {
    box.classList.remove('show');
    ui.portrait = '';
  }
  if (activePostcard >= 0) positionPostcard();
  const ck = camera.position.toArray().map(v => v.toFixed(2)).join(',') + '|'
    + camera.quaternion.toArray().map(v => v.toFixed(3)).join(',') + '|' + state.view;
  if (ck !== ui.camKey) { updatePlaceLabels(); ui.camKey = ck; }
  updateWeatherParticles(dt);
  syncWeather(false);
  if (state.rec) updateRecHud(false);
  renderer.render(scene, camera);
  renderPortrait(px, py, pz, dir);
}

// ---------- 素材模式：干净画面 + 爬升/下降剖面，直接录屏当视频素材 ----------
let recProf = null, recPrevView = null;
function updateRecHead() {
  const t = document.getElementById('recTitle'), s = document.getElementById('recSub');
  if (!t || !DATA) return;
  t.textContent = document.getElementById('mapTitle').textContent;
  const d = (typeof DEFAULT_WEATHER !== 'undefined' && DEFAULT_WEATHER.date) ? DEFAULT_WEATHER.date + ' · ' : '';
  s.textContent = `${d}${(DATA.total / 1000).toFixed(2)} km · ${fmtDur(DATA.duration)} · 海拔 ${Math.round(DATA.minEle)}–${Math.round(DATA.maxEle)} m`;
}
function buildRecProfile() {
  const svg = document.getElementById('recProfile');
  if (!svg || !DATA) return;
  const W = 1000, H = 150, padT = 14, padB = 8;
  const n = DATA.raw.length;
  const step = Math.max(1, Math.floor(n / 320));
  const idxs = [];
  for (let i = 0; i < n; i += step) idxs.push(i);
  if (idxs[idxs.length - 1] !== n - 1) idxs.push(n - 1);
  const lo = DATA.minEle, hi = DATA.maxEle, span = Math.max(1, hi - lo);
  const xOf = i => DATA.dist[i] / Math.max(1, DATA.total) * W;
  const yOf = e => padT + (1 - (e - lo) / span) * (H - padT - padB);
  const pt = i => `${xOf(i).toFixed(1)},${yOf(DATA.raw[i].ele).toFixed(1)}`;
  const line = 'M' + idxs.map(pt).join(' L');
  const area = `M0,${H} L` + idxs.map(pt).join(' L') + ` L${W},${H} Z`;
  const segs = { up: [], down: [], flat: [] };
  let cls = null, cur = null;
  for (let k = 1; k < idxs.length; k++) {
    const a = idxs[k - 1], b = idxs[k];
    const s = DATA.grade[b] || 0;
    const c = s > 0.04 ? 'up' : (s < -0.04 ? 'down' : 'flat');
    if (c !== cls) {
      if (cur) segs[cls].push(cur);
      cls = c; cur = `M${pt(a)}`;
    }
    cur += ` L${pt(b)}`;
  }
  if (cur) segs[cls].push(cur);
  const segPaths = ['up', 'down', 'flat'].map(c =>
    segs[c].map(dd => `<path class="rp-seg ${c}" d="${dd}"/>`).join('')).join('');
  svg.innerHTML = `<defs><clipPath id="rpClip"><rect id="rpClipRect" x="0" y="0" width="0" height="${H}"/></clipPath></defs>`
    + `<path class="rp-area" d="${area}"/>`
    + `<path class="rp-base" d="${line}"/>`
    + `<g clip-path="url(#rpClip)">${segPaths}</g>`
    + `<line class="rp-cur" id="rpCur" x1="0" y1="0" x2="0" y2="${H}"/>`
    + `<circle class="rp-dot" id="rpDot" cx="0" cy="0" r="4.5"/>`;
  recProf = { W, H, xOf, yOf };
  const ax = document.getElementById('recAxis');
  if (ax) ax.textContent = `海拔 ${Math.round(lo)}–${Math.round(hi)} m · 全程 ${(DATA.total / 1000).toFixed(2)} km`;
}
function updateRecHud(force) {
  if (!DATA || !recProf) return;
  const n = DATA.raw.length;
  const i = Math.max(0, Math.min(n - 1, Math.round(state.progress * (n - 1))));
  if (!force && i === ui.recI) return;
  ui.recI = i;
  const up = document.getElementById('recUp'), dn = document.getElementById('recDown');
  if (!up) return;
  up.textContent = Math.round(DATA.gain[i]);
  dn.textContent = Math.round(DATA.descent[i]);
  document.getElementById('recEle').textContent = Math.round(DATA.raw[i].ele);
  const sl = (DATA.grade[i] || 0) * 100;
  const gEl = document.getElementById('recGrade');
  gEl.textContent = Math.abs(sl) < 3 ? '平路' : (sl > 0 ? '+' : '') + Math.round(sl) + '%';
  const gBox = gEl.parentElement;
  gBox.classList.toggle('up', sl > 3); gBox.classList.toggle('down', sl < -3);
  const x = recProf.xOf(i), y = recProf.yOf(DATA.raw[i].ele);
  const clip = document.getElementById('rpClipRect');
  if (clip) clip.setAttribute('width', x.toFixed(1));
  const cur = document.getElementById('rpCur'), dot = document.getElementById('rpDot');
  if (cur) { cur.setAttribute('x1', x.toFixed(1)); cur.setAttribute('x2', x.toFixed(1)); }
  if (dot) { dot.setAttribute('cx', x.toFixed(1)); dot.setAttribute('cy', y.toFixed(1)); }
}
function setRecCam(mode) {
  if (!state.rec) return;
  if (mode) state.recCam = mode;
  if (state.recCam === 'follow') { setView('follow'); controls.enabled = false; return; }
  setView('overview');
  controls.enabled = false;
  if (state.recCam === 'orbit') {
    const s = recCamScale();
    camera.position.set(Math.sin(state.orbit) * 23.5 * s, 15.6 * s, Math.cos(state.orbit) * 23.5 * s);
    controls.target.set(0, -0.92, 0);
    camera.lookAt(0, -0.92, 0);
  }
  if (state.recCam === 'overview') {
    const s = recCamScale();
    camera.position.set(0, 19.6 * s, 25.2 * s);
    controls.target.set(0, -0.92, 0);
    camera.lookAt(0, -0.92, 0);
  }
}
function setRec(on) {
  const app = document.getElementById('app');
  state.rec = !!on;
  app.classList.toggle('rec', state.rec);
  const btn = document.getElementById('recBtn');
  if (btn) btn.classList.toggle('on', state.rec);
  if (state.rec) {
    recPrevView = state.view === 'real' ? 'overview' : state.view;
    state.playing = true; state.holdT = 0; state.progress = 0;
    document.getElementById('playBtn').textContent = '⏸';
    state.recCam = 'orbit';
    lastRouteKey = ''; rebuildRoute(); lastRouteKey = currentRouteKey();
    if (state.view === 'follow') setView('overview');
    controls.enabled = false;
    const s = recCamScale();
    state.orbit = 0.42;
    camera.position.set(Math.sin(state.orbit) * 23.5 * s, 15.6 * s, Math.cos(state.orbit) * 23.5 * s);
    controls.target.set(0, -0.92, 0);
    camera.lookAt(0, -0.92, 0);
    updateRecHead(); buildRecProfile(); updateRecHud(true);
  } else {
    app.classList.remove('pure');
    state.recPure = false;
    controls.enabled = true;
    setView(recPrevView || 'overview');
    const rk = currentRouteKey(); if (rk !== lastRouteKey) { rebuildRoute(); lastRouteKey = rk; }
  }
}

// ---------- 事件绑定 ----------
// 跟拍视图：右键拖动调视角（上下＝俯视程度，左右＝环绕方位），松手即锁定，
// 不改人物跟随的平移逻辑，平时镜头仍然固定朝向、不甩不晃
let rcDrag = null;
renderer.domElement.addEventListener('contextmenu', e => { if (state.view === 'follow') e.preventDefault(); });
renderer.domElement.addEventListener('pointerdown', e => {
  if (e.button !== 2 || state.view !== 'follow') return;
  rcDrag = { x: e.clientX, y: e.clientY, az: followAzWant, el: followElWant };
  e.preventDefault();
  try { renderer.domElement.setPointerCapture(e.pointerId); } catch (err) { /* 抓不到也不影响拖拽 */ }
});
renderer.domElement.addEventListener('pointermove', e => {
  if (!rcDrag) return;
  const dx = e.clientX - rcDrag.x, dy = e.clientY - rcDrag.y;
  followAzWant = rcDrag.az - dx * 0.005;
  // 往下拖＝更俯视（接近鸟瞰），往上拖＝更平视；留一点上下限，别翻到地平线以下
  followElWant = Math.max(0.10, Math.min(1.20, rcDrag.el + dy * 0.004));
});
window.addEventListener('pointerup', e => { if (e.button === 2) rcDrag = null; });
window.addEventListener('blur', () => { rcDrag = null; });
// 跟拍视图下旋转/平移关掉了，滚轮单独接管：沿固定机位轴推拉，只缩放不转向
renderer.domElement.addEventListener('wheel', e => {
  if (state.view !== 'follow') return;
  e.preventDefault();
  const k = Math.exp(Math.max(-180, Math.min(180, e.deltaY)) * 0.0011);
  state.followZoom = Math.max(0.55, Math.min(2.15, state.followZoom * k));
}, { passive: false });
document.querySelectorAll('.view-btn').forEach(b => b.onclick = () => setView(b.dataset.view));
document.getElementById('recBtn').onclick = () => setRec(!state.rec);
document.querySelectorAll('.ratio-btn').forEach(b => b.onclick = () => setRatio(b.dataset.ratio));
// 腾讯地图官方矢量 / 卫星影像底图切换（只是底图类型，不改坐标与标注）
document.querySelectorAll('#realmap-tools button').forEach(b => b.onclick = () => {
  if (!realMap) initRealMap();
  if (!realMap) return;
  const kind = b.dataset.base;
  try {
    realMap.setBaseMap(kind === 'satellite'
      ? { type: 'satellite', features: ['base', 'road'] }
      : { type: 'vector' });
  } catch (e) { return; }
  document.querySelectorAll('#realmap-tools button').forEach(x => x.classList.toggle('active', x === b));
});
document.getElementById('playBtn').onclick = () => {
  state.playing = !state.playing;
  document.getElementById('playBtn').textContent = state.playing ? '⏸' : '▶';
};
document.getElementById('scrub').oninput = e => { state.progress = +e.target.value / 1000; snapFollowCamera(); };
document.getElementById('galleryToggle').onclick = () => {
  const g = document.getElementById('gallery');
  g.classList.toggle('hidden');
  document.getElementById('galleryToggle').textContent = g.classList.contains('hidden') ? '展开 ▴' : '收起 ▾';
};
// ---------- 侧栏：同一角落里互斥展开，绝不互相压盖 ----------
function panelOpen(id) {
  const el = document.getElementById(id);
  if (!el) return false;
  return RATIO === 'full' ? !el.classList.contains('collapsed') : el.classList.contains('ratio-show');
}
function syncChips() {
  const a = document.getElementById('chipPlace'), b = document.getElementById('chipPace');
  if (a) a.classList.toggle('active', panelOpen('place-panel'));
  if (b) b.classList.toggle('active', panelOpen('pace-panel'));
}
function setPanel(id, on) {
  const el = document.getElementById(id);
  if (!el) return;
  const other = document.getElementById(id === 'place-panel' ? 'pace-panel' : 'place-panel');
  if (RATIO === 'full') {
    el.classList.toggle('collapsed', !on);
    if (on && other) other.classList.add('collapsed');
  } else {
    el.classList.remove('collapsed');
    el.classList.toggle('ratio-show', on);
    if (on && other) other.classList.remove('ratio-show');
  }
  syncChips();
}
function togglePanel(id) { setPanel(id, !panelOpen(id)); }
document.getElementById('paceToggle').onclick = () => togglePanel('pace-panel');
document.getElementById('placeToggle').onclick = () => togglePanel('place-panel');
document.getElementById('chipPace').onclick = () => togglePanel('pace-panel');
document.getElementById('chipPlace').onclick = () => togglePanel('place-panel');
document.getElementById('toolsToggle').onclick = () => {
  const r = document.getElementById('hud-right');
  const open = r.classList.toggle('tools-open');
  document.getElementById('app').classList.toggle('wide-tools-open', open);
};
// 各角落面板自带的「收起」：只动自己，不影响其它角落
function addFoldBtn(hostSel, panelId) {
  const host = document.querySelector(hostSel);
  if (!host) return;
  const b = document.createElement('button');
  b.className = 'fold-btn'; b.type = 'button'; b.textContent = '收起';
  b.onclick = e => {
    e.stopPropagation();
    if (panelId === 'place-panel' || panelId === 'pace-panel') { setPanel(panelId, false); return; }
    const p = document.getElementById(panelId);
    if (!p) return;
    const folded = p.classList.toggle('wide-folded');
    b.textContent = folded ? '展开' : '收起';
  };
  host.appendChild(b);
}
addFoldBtn('#weather-panel .wp-title', 'weather-panel');
addFoldBtn('#place-panel .ptitle', 'place-panel');
addFoldBtn('#pace-panel .ptitle', 'pace-panel');
addFoldBtn('#hud-bottom .timeline', 'hud-bottom');
document.getElementById('scene').onclick = hidePlaceTip;
document.getElementById('realmap').onclick = hidePlaceTip;
document.getElementById('postcard').querySelector('.pc-close').onclick = hidePostcard;
document.getElementById('importGPXBtn').onclick = () => document.getElementById('importGPX').click();
document.getElementById('importPhotoBtn').onclick = () => document.getElementById('importPhotos').click();
document.getElementById('importGPX').onchange = e => {
  const f = e.target.files[0]; if (!f) return;
  f.text().then(txt => loadTrack(txt, f.name.replace(/\.gpx$/i, '')));
};
document.getElementById('importPhotos').onchange = async e => {
  const files = Array.from(e.target.files); if (!files.length) return;
  const added = [];
  for (let k = 0; k < files.length; k++) {
    const f = files[k];
    const url = URL.createObjectURL(f);
    let progress = (k + 0.5) / files.length, time = '';
    try {
      const meta = await exifr.parse(f, { gps: true, tiff: true });
      if (meta && meta.latitude && meta.longitude && DATA) {
        let best = 0, bd = 1e9;
        DATA.raw.forEach((p, i) => {
          const d = (p.lat - meta.latitude) ** 2 + (p.lon - meta.longitude) ** 2;
          if (d < bd) { bd = d; best = i; }
        });
        progress = best / (DATA.raw.length - 1);
      }
      if (meta && meta.DateTimeOriginal) {
        const d = new Date(meta.DateTimeOriginal);
        time = `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
      }
    } catch (err) {}
    added.push({ title: f.name.replace(/\.[^.]+$/, ''), time: time || '沿途影像', note: '实拍影像', url, progress });
  }
  state.photos = added;
  buildPhotoMarkers(); renderGallery();
};
document.addEventListener('dragover', e => { e.preventDefault(); document.getElementById('drop').classList.add('on'); });
document.addEventListener('dragleave', () => document.getElementById('drop').classList.remove('on'));
document.addEventListener('drop', e => {
  e.preventDefault(); document.getElementById('drop').classList.remove('on');
  const files = Array.from(e.dataTransfer.files);
  const gpx = files.find(f => /\.gpx$/i.test(f.name));
  const imgs = files.filter(f => /image\//.test(f.type));
  if (gpx) gpx.text().then(txt => loadTrack(txt, gpx.name.replace(/\.gpx$/i, '')));
  if (imgs.length) {
    const inp = document.getElementById('importPhotos');
    // 直接构造 FileList 不方便，逐个处理
    imgs.forEach((f, k) => {
      const url = URL.createObjectURL(f);
      const ph = { title: f.name.replace(/\.[^.]+$/, ''), time: '沿途影像', note: '实拍影像', url, progress: 0.2 + 0.6 * k / Math.max(1, imgs.length - 1) };
      state.photos.push(ph);
    });
    buildPhotoMarkers(); renderGallery();
  }
});
window.addEventListener('resize', () => applyLayout());
window.addEventListener('keydown', e => {
  const tag = (e.target && e.target.tagName) || '';
  if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;
  const k = (e.key || '').toLowerCase();
  if (k === 'r') { setRec(!state.rec); return; }
  if (k === ' ' || k === 'spacebar') {
    e.preventDefault();
    state.playing = !state.playing;
    document.getElementById('playBtn').textContent = state.playing ? '⏸' : '▶';
    return;
  }
  if (!state.rec) return;
  if (k === 'escape') setRec(false);
  else if (k === '1') setRecCam('orbit');
  else if (k === '2') setRecCam('follow');
  else if (k === '3') setRecCam('overview');
  else if (k === 'p') {
    state.recPure = !state.recPure;
    document.getElementById('app').classList.toggle('pure', state.recPure);
  }
});

applyLayout();
loadDefaultTrack();
setView('overview');
animate();
window.__MINI3D_READY__ = true;
window.__mini = { state, getData: () => DATA, setView, loadTrack, loadDefaultTrack, showPostcard, hidePostcard,
  places: () => allPlaces, focusPlace, initRealMap, snap: snapFollowCamera,
  weather: () => WEATHER, weatherNow: () => weatherNow, initWeather, syncWeather,
  camera, controls, camPos, camLook, avatar: () => avatarGroup, path: () => path2D,
  world: () => world, nearScenery: () => nearScenery,
  terrain: () => TERRAIN, hAt, demAtScene, streamCenterX,
  setRatio, ratio: () => RATIO, size: () => [VW, VH], setPanel, panelOpen,
  setRec, setRecCam, rec: () => state.rec, buildRecProfile,
  realMap: () => realMap, realMapSetBase: kind => {
    if (!realMap) return false;
    try { realMap.setBaseMap(kind === 'satellite'
      ? { type: 'satellite', features: ['base', 'road'] } : { type: 'vector' }); return true; }
    catch (e) { return false; }
  } };
})();
