"""按当前轨迹所在区域，取公开高程数值（Copernicus DEM / Open-Meteo elevation）重建真实地形。

合规：只用高程数值，不引入任何境外地图瓦片/底图；国内真实底图仍是腾讯地图官方 GL JS。
产出 default_terrain.js，随 HTML 一起内联；换 GPX 时由 use_gpx.py 自动重跑。

网格与页面 geoToScene() 完全对齐：场景 x,z ∈ [-10,10]，先反算 GCJ-02 再反算 WGS84 取高程。
"""
import sys, re, json, math, time, urllib.request, urllib.parse, urllib.error, pathlib
from concurrent.futures import ThreadPoolExecutor

D = pathlib.Path(__file__).resolve().parent
API = 'https://api.open-meteo.com/v1/elevation'
N = 49                     # 49×49 个高程点，间隔约 75m，接近 DEM 原生分辨率
BATCH = 100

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


def ask(points):
    """points: [(wgs_lat, wgs_lon), ...] -> [ele, ...]"""
    url = API + '?latitude=' + ','.join('%.5f' % p[0] for p in points) \
        + '&longitude=' + ','.join('%.5f' % p[1] for p in points)
    last = None
    for attempt in range(6):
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

    coords = []
    for j in range(N):
        z = -10 + 20 * j / (N - 1)
        for i in range(N):
            x = -10 + 20 * i / (N - 1)
            la, lo = scene_to_gcj(x, z, g)
            coords.append(gcj_to_wgs(la, lo))
    batches = [coords[k:k + BATCH] for k in range(0, len(coords), BATCH)]
    print('取高程: %d 点 / %d 批' % (len(coords), len(batches)))
    cache = D / '_terrain_cache.json'
    saved = {}
    if cache.exists():
        try:
            old = json.loads(cache.read_text(encoding='utf-8'))
            if old.get('n') == N and old.get('span') == span and old.get('minLa') == min_la:
                saved = old.get('batches', {})
        except Exception:
            pass
    results = []
    for k, b in enumerate(batches):
        key = str(k)
        if key in saved and len(saved[key]) == len(b):
            results.append(saved[key])
            continue
        print('  批 %d/%d' % (k + 1, len(batches)), flush=True)
        part = ask(b)
        saved[key] = part
        cache.write_text(json.dumps({'n': N, 'span': span, 'minLa': min_la,
                                    'batches': saved}, separators=(',', ':')), encoding='utf-8')
        results.append(part)
        time.sleep(1.1)
    ele = [round(float(v), 1) for part in results for v in part]
    mn, mx = min(ele), max(ele)
    print('DEM 海拔 %.1f ~ %.1f m, 落差 %.1f m' % (mn, mx, mx - mn))
    track_max = max(p[2] for p in T)
    print('轨迹实测最高 %.1f m ｜ 腾讯地图「庙前山」公开标注 1865.8 m' % track_max)

    # 局部峰值：3×3 邻域最大、高于中位偏上、彼此拉开距离
    peaks = []
    cand = []
    for j in range(1, N - 1):
        for i in range(1, N - 1):
            v = ele[j * N + i]
            if all(v >= ele[(j + dj) * N + (i + di)]
                   for dj in (-1, 0, 1) for di in (-1, 0, 1) if di or dj):
                cand.append((v, i, j))
    for v, i, j in sorted(cand, reverse=True):
        x = -10 + 20 * i / (N - 1)
        z = -10 + 20 * j / (N - 1)
        if any((x - p['x']) ** 2 + (z - p['z']) ** 2 < 1.6 for p in peaks):
            continue
        peaks.append({'x': round(x, 3), 'z': round(z, 3), 'ele': round(v, 1)})
        if len(peaks) >= 8:
            break
    print('真实高点（场景坐标）:', [(p['x'], p['z'], p['ele']) for p in peaks])

    out = {'n': N, 'minLa': min_la, 'minLo': min_lo, 'span': span, 'spanLo': g['spanLo'],
           'minEle': mn, 'maxEle': mx, 'ele': ele, 'peaks': peaks,
           'source': 'Copernicus DEM / Open-Meteo elevation (数值高程，非地图瓦片)',
           'trackMax': track_max, 'tmapPeak': 1865.8}
    (D / 'default_terrain.js').write_text(
        'const DEFAULT_TERRAIN = ' + json.dumps(out, separators=(',', ':')) + ';',
        encoding='utf-8')
    print('已写出 default_terrain.js (%d 字节)' % (D / 'default_terrain.js').stat().st_size)


if __name__ == '__main__':
    main()
