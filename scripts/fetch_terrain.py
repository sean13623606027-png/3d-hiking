"""按当前轨迹所在区域，取真实高程数值重建地形（公开高程数据，非地图瓦片）。

主数据源：AWS Terrain Tiles（Terrarium 编码，约 8m/px 真实高程），比原来的
Open-Meteo 90m 网格细 10 倍，山脊、沟谷、鞍部都是实测形态。
兜底数据源：Open-Meteo elevation（Copernicus DEM 90m），仅在瓦片取不到时使用。

合规：只取高程数值，不引入任何境外地图瓦片/底图；国内真实底图仍是腾讯地图官方 GL JS。
产出 default_terrain.js，随 HTML 一起内联；换 GPX 时由 use_gpx.py 自动重跑。
网格与页面 geoToScene() 完全对齐：场景 x,z ∈ [-10,10]，先算 GCJ-02 再反算 WGS84 取高程。
"""
import sys, re, json, math, time, urllib.request, urllib.parse, pathlib, io
from concurrent.futures import ThreadPoolExecutor

D = pathlib.Path(__file__).resolve().parent
API = 'https://api.open-meteo.com/v1/elevation'
TILE = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
N = 97                     # 97×97 个高程点
ZOOM = 14                  # z14 约 7.5 m/px（该纬度）

A = 6378245.0
EE = 0.00669342162296594323


def _tlat(x, y):
    r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * math.sqrt(abs(x))
    r += (20 * math.sin(6 * x * math.pi) + 20 * math.sin(2 * x * math.pi)) * 2 / 3
    r += (20 * math.sin(y * math.pi) + 40 * math.sin(y / 3 * math.pi)) * 2 / 3
    r += (160 * math.sin(y / 12 * math.pi) + 320 * math.sin(y / 30 * math.pi)) * 2 / 3
    return r


def _tlon(x, y):
    r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * math.sqrt(abs(x))
    r += (20 * math.sin(6 * x * math.pi) + 20 * math.sin(2 * x * math.pi)) * 2 / 3
    r += (20 * math.sin(x * math.pi) + 40 * math.sin(x / 3 * math.pi)) * 2 / 3
    r += (150 * math.sin(x / 12 * math.pi) + 300 * math.sin(x / 30 * math.pi)) * 2 / 3
    return r


def wgs_to_gcj(lat, lon):
    dlat, dlon = _tlat(lon - 105.0, lat - 35.0), _tlon(lon - 105.0, lat - 35.0)
    rl = lat / 180 * math.pi
    magic = 1 - EE * math.sin(rl) ** 2
    sm = math.sqrt(magic)
    dlat = (dlat * 180) / ((A * (1 - EE)) / (magic * sm) * math.pi)
    dlon = (dlon * 180) / (A / sm * math.cos(rl) * math.pi)
    return lat + dlat, lon + dlon


def gcj_to_wgs(lat, lon):
    wla, wlo = lat, lon
    for _ in range(6):
        g = wgs_to_gcj(wla, wlo)
        wla += lat - g[0]
        wlo += lon - g[1]
    return wla, wlo


def scene_to_gcj(x, z, g):
    lon = g['minLo'] + (x / 11.5 + g['spanLo'] / 2) * g['span']
    lat = g['minLa'] + (0.5 - z / 11.5) * g['span']
    return lat, lon


def scene_geo(g):
    """场景坐标 → 带 GCJ/WGS 的经纬度网格（与页面 geoToScene 完全一致）。"""
    pts = []
    for j in range(N):
        z = -10 + 20 * j / (N - 1)
        for i in range(N):
            x = -10 + 20 * i / (N - 1)
            gla, glo = scene_to_gcj(x, z, g)
            pts.append(gcj_to_wgs(gla, glo))
    return pts


# ---------- 主数据源：Terrarium 高程瓦片 ----------
def tile_xy(lat, lon, z):
    n = 2 ** z
    x = (lon + 180.0) / 360.0 * n
    y = (1.0 - math.log(math.tan(math.radians(lat)) + 1.0 / math.cos(math.radians(lat))) / math.pi) / 2.0 * n
    return x, y


def fetch_tile(z, x, y):
    url = TILE.format(z=z, x=x, y=y)
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'gpx-3d-hiking/1.0'})
            with urllib.request.urlopen(req, timeout=25) as r:
                return r.read()
        except Exception:
            time.sleep(1.5)
    raise RuntimeError('tile fetch failed %s' % url)


def terrain_from_tiles(pts):
    from PIL import Image
    xs, ys = [], []
    for la, lo in pts:
        tx, ty = tile_xy(la, lo, ZOOM)
        xs.append(tx * 256.0); ys.append(ty * 256.0)
    x0, x1 = int(min(xs) // 256), int(max(xs) // 256)
    y0, y1 = int(min(ys) // 256), int(max(ys) // 256)
    cols, rows = x1 - x0 + 1, y1 - y0 + 1
    print('Terrarium z%d 瓦片 %d×%d = %d 块' % (ZOOM, cols, rows, cols * rows))
    mosaic = Image.new('RGB', (cols * 256, rows * 256))
    def one(item):
        cx, cy = item
        return cx, cy, fetch_tile(ZOOM, cx, cy)
    with ThreadPoolExecutor(max_workers=8) as ex:
        for cx, cy, data in ex.map(one, [(cx, cy) for cy in range(y0, y1 + 1) for cx in range(x0, x1 + 1)]):
            mosaic.paste(Image.open(io.BytesIO(data)).convert('RGB'), ((cx - x0) * 256, (cy - y0) * 256))
    px = mosaic.load()
    out = []
    for (tx, ty) in zip(xs, ys):
        u = tx - x0 * 256.0; v = ty - y0 * 256.0
        i = max(0, min(mosaic.width - 2, int(u))); j = max(0, min(mosaic.height - 2, int(v)))
        fu, fv = u - i, v - j
        acc = 0.0
        for dj, wj in ((0, 1 - fv), (1, fv)):
            for di, wi in ((0, 1 - fu), (1, fu)):
                r, g, b = px[i + di, j + dj]
                acc += ((r * 256.0 + g + b / 256.0) - 32768.0) * wi * wj
        out.append(round(acc, 1))
    return out, 'AWS Terrain Tiles / Terrarium (≈8m/px 真实高程)'
    # noqa


# ---------- 兜底：Open-Meteo elevation ----------
def ask(points):
    url = API + '?latitude=' + ','.join('%.5f' % p[0] for p in points) \
        + '&longitude=' + ','.join('%.5f' % p[1] for p in points)
    last = None
    for attempt in range(5):
        try:
            with urllib.request.urlopen(url, timeout=25) as r:
                d = json.load(r)
            e = d.get('elevation')
            if not e or len(e) != len(points):
                raise ValueError('bad elevation response')
            return e
        except urllib.error.HTTPError as ex:
            last = ex
            if ex.code == 429:
                wait = min(30, int(ex.headers.get('Retry-After') or 10) + 1)
                print('  限流，等待 %ds 后继续' % wait, flush=True)
                time.sleep(wait)
            else:
                time.sleep(2)
        except Exception as ex:
            last = ex
            time.sleep(2)
    raise RuntimeError('elevation request failed: %s' % last)


def terrain_from_api(pts):
    BATCH = 100
    batches = [pts[k:k + BATCH] for k in range(0, len(pts), BATCH)]
    results = []
    for k, b in enumerate(batches):
        print('  Open-Meteo 批 %d/%d' % (k + 1, len(batches)), flush=True)
        results.append(ask(b))
        time.sleep(1.1)
    return [round(float(v), 1) for part in results for v in part], 'Copernicus DEM 90m / Open-Meteo elevation'


def main():
    src = (D / 'default_track.js').read_text(encoding='utf-8')
    m = re.search(r'const DEFAULT_TRACK = (\[[\s\S]*\]);', src)
    T = json.loads(m.group(1))
    gcj = [wgs_to_gcj(p[0], p[1]) for p in T]
    lats = [p[0] for p in gcj]
    lons = [p[1] for p in gcj]
    min_la, max_la, min_lo, max_lo = min(lats), max(lats), min(lons), max(lons)
    span = max(max_la - min_la, (max_lo - min_lo) * 0.75, 1e-5)
    g = {'minLa': min_la, 'minLo': min_lo, 'span': span,
         'spanLo': (max_lo - min_lo) / span}
    print('区域 GCJ-02: lat %.6f~%.6f lon %.6f~%.6f span %.6f' % (min_la, max_la, min_lo, max_lo, span))

    pts = scene_geo(g)
    ele, source = [], ''
    try:
        ele, source = terrain_from_tiles(pts)
        print('高程来源:', source)
    except Exception as ex:
        print('Terrarium 瓦片不可用（%s），改用 Open-Meteo 90m 高程' % ex)
        ele, source = terrain_from_api(pts)

    mn, mx = min(ele), max(ele)
    print('DEM 海拔 %.1f ~ %.1f m, 落差 %.1f m' % (mn, mx, mx - mn))
    track_ele = [p[2] for p in T if len(p) > 2]
    print('轨迹实测海拔 %.1f ~ %.1f m' % (min(track_ele), max(track_ele)))

    # 局部峰值：3×3 邻域最大、高于周边、彼此拉开距离
    peaks = []
    cand = []
    for j in range(2, N - 2):
        for i in range(2, N - 2):
            v = ele[j * N + i]
            if all(v >= ele[(j + dj) * N + (i + di)]
                   for dj in (-2, -1, 0, 1, 2) for di in (-2, -1, 0, 1, 2)
                   if (di or dj) and abs(di) + abs(dj) <= 2):
                cand.append((v, i, j))
    for v, i, j in sorted(cand, reverse=True):
        x = -10 + 20 * i / (N - 1)
        z = -10 + 20 * j / (N - 1)
        if any((x - p['x']) ** 2 + (z - p['z']) ** 2 < 1.2 for p in peaks):
            continue
        peaks.append({'x': round(x, 3), 'z': round(z, 3), 'ele': round(v, 1)})
        if len(peaks) >= 8:
            break
    print('真实高点（场景坐标）:', [(p['x'], p['z'], p['ele']) for p in peaks])

    out = {'n': N, 'minLa': min_la, 'minLo': min_lo, 'span': span, 'spanLo': g['spanLo'],
           'minEle': mn, 'maxEle': mx, 'ele': ele, 'peaks': peaks,
           'source': source,
           'trackMax': max(track_ele), 'trackMin': min(track_ele)}
    (D / 'default_terrain.js').write_text(
        'const DEFAULT_TERRAIN = ' + json.dumps(out, separators=(',', ':')) + ';',
        encoding='utf-8')
    print('已写出 default_terrain.js (%d 字节)' % (D / 'default_terrain.js').stat().st_size)


if __name__ == '__main__':
    main()
