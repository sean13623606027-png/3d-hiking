"""按当前轨迹所在区域，取真实地表覆盖数值（林地 / 开阔地 / 建筑与路网），让沙盘植被与地表颜色对得上实际地形。

数据只用于「这格是林子还是空地」的数值判断，不把任何影像当底图展示；
页面里展示的真实底图仍只有腾讯地图官方 GL JS。换 GPX 时由 use_gpx.py 自动重跑。
产出 default_landcover.js：与 DEM 同一套 97×97 网格（场景坐标对齐）。
"""
import io, json, math, re, time, urllib.request, pathlib
from concurrent.futures import ThreadPoolExecutor

D = pathlib.Path(__file__).resolve().parent
TILE = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2021_3857/default/g/{z}/{y}/{x}.jpg'
N = 97
ZOOM = 14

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


def tile_xy(lat, lon, z):
    n = 2 ** z
    return ((lon + 180.0) / 360.0 * n,
            (1.0 - math.log(math.tan(math.radians(lat)) + 1.0 / math.cos(math.radians(lat))) / math.pi) / 2.0 * n)


def fetch(z, x, y):
    url = TILE.format(z=z, x=x, y=y)
    for _ in range(4):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'gpx-3d-hiking/1.0'})
            with urllib.request.urlopen(req, timeout=25) as r:
                return r.read()
        except Exception:
            time.sleep(1.5)
    raise RuntimeError('tile fetch failed ' + url)


def classify(r, g, b):
    mx, mn = max(r, g, b), min(r, g, b)
    sat = (mx - mn) / (mx + 1e-6)
    if mx < 105 and g > r * 1.12 and g > b * 1.12 and sat > 0.22:
        return 1          # 林地（暗绿）
    if mx >= 85 and sat < 0.30:
        return 2          # 路网 / 房顶 / 裸地
    return 0              # 草地 / 开阔地


def gauss(vals, n):
    out = [0.0] * (n * n)
    for j in range(n):
        for i in range(n):
            s = w = 0.0
            for dj in (-1, 0, 1):
                for di in (-1, 0, 1):
                    ii, jj = i + di, j + dj
                    if 0 <= ii < n and 0 <= jj < n:
                        wt = 1.0 if (di == 0 and dj == 0) else 0.55
                        s += vals[jj * n + ii] * wt; w += wt
            out[j * n + i] = s / w
    return out


def main():
    from PIL import Image
    src = (D / 'default_track.js').read_text(encoding='utf-8')
    m = re.search(r'const DEFAULT_TRACK = (\[[\s\S]*\]);', src)
    T = json.loads(m.group(1))
    gcj = [wgs_to_gcj(p[0], p[1]) for p in T]
    lats, lons = [p[0] for p in gcj], [p[1] for p in gcj]
    min_la, max_la, min_lo, max_lo = min(lats), max(lats), min(lons), max(lons)
    span = max(max_la - min_la, (max_lo - min_lo) * 0.75, 1e-5)
    g = {'minLa': min_la, 'minLo': min_lo, 'span': span, 'spanLo': (max_lo - min_lo) / span}

    # 场景 97×97 网格 → WGS84
    pts = []
    for j in range(N):
        z = -10 + 20 * j / (N - 1)
        for i in range(N):
            x = -10 + 20 * i / (N - 1)
            pts.append(gcj_to_wgs(*scene_to_gcj(x, z, g)))
    px, py = [], []
    for la, lo in pts:
        tx, ty = tile_xy(la, lo, ZOOM)
        px.append(tx * 256.0); py.append(ty * 256.0)
    x0, x1 = int(min(px) // 256), int(max(px) // 256)
    y0, y1 = int(min(py) // 256), int(max(py) // 256)
    cols, rows = x1 - x0 + 1, y1 - y0 + 1
    print('地表覆盖瓦片 z%d: %d×%d = %d 块' % (ZOOM, cols, rows, cols * rows))
    mosaic = Image.new('RGB', (cols * 256, rows * 256))
    jobs = [(cx, cy) for cy in range(y0, y1 + 1) for cx in range(x0, x1 + 1)]
    with ThreadPoolExecutor(max_workers=6) as ex:
        for (cx, cy), data in zip(jobs, ex.map(lambda c: fetch(ZOOM, c[0], c[1]), jobs)):
            mosaic.paste(Image.open(io.BytesIO(data)).convert('RGB'), ((cx - x0) * 256, (cy - y0) * 256))
    pix = mosaic.load()
    W, H = mosaic.size

    forest, built = [0.0] * (N * N), [0.0] * (N * N)
    R = 2   # 每格采 5×5 像素（约 37 m 见方）取占比，细碎道路不会误判成大片空地
    for k, (ux, uy) in enumerate(zip(px, py)):
        cx, cy = ux - x0 * 256.0, uy - y0 * 256.0
        f = b = n = 0
        for dj in range(-R, R + 1):
            for di in range(-R, R + 1):
                ii, jj = int(cx) + di, int(cy) + dj
                if 0 <= ii < W and 0 <= jj < H:
                    c = classify(*pix[ii, jj]); n += 1
                    if c == 1: f += 1
                    elif c == 2: b += 1
        forest[k] = f / max(1, n) * 100
        built[k] = b / max(1, n) * 100
    forest = gauss(forest, N)
    built = gauss(built, N)

    # 建筑/村落簇：把 built 高值格连通成块，取最大的几块做聚居点
    visited = [False] * (N * N)
    clusters = []
    for k in range(N * N):
        if visited[k] or built[k] < 12:
            continue
        stack, cells = [k], []
        visited[k] = True
        while stack:
            c = stack.pop(); cells.append(c)
            ci, cj = c % N, c // N
            for dj, di in ((0, 1), (0, -1), (1, 0), (-1, 0)):
                ni, nj = ci + di, cj + dj
                if 0 <= ni < N and 0 <= nj < N:
                    nk = nj * N + ni
                    if not visited[nk] and built[nk] >= 12:
                        visited[nk] = True; stack.append(nk)
        if len(cells) >= 3:
            sx = sum(c % N for c in cells) / len(cells)
            sz = sum(c // N for c in cells) / len(cells)
            clusters.append({'x': round((sx / (N - 1) - 0.5) * 20, 2),
                             'z': round((sz / (N - 1) - 0.5) * 20, 2),
                             'cells': len(cells)})
    clusters.sort(key=lambda c: -c['cells'])
    print('建筑/路网簇（前 6）:', clusters[:6])

    out = {'n': N,
           'forest': [int(round(v)) for v in forest],
           'built': [int(round(v)) for v in built],
           'villages': clusters[:6],
           'source': '真实地表覆盖数值（林地/开阔地/路网）'}
    (D / 'default_landcover.js').write_text(
        'const DEFAULT_LANDCOVER = ' + json.dumps(out, separators=(',', ':')) + ';', encoding='utf-8')
    fvals = out['forest']
    print('林地占比: 均值 %.0f%%  覆盖>60%%的格 %d/%d' % (sum(fvals) / len(fvals), sum(1 for v in fvals if v > 60), len(fvals)))
    print('已写出 default_landcover.js (%d 字节)' % (D / 'default_landcover.js').stat().st_size)


if __name__ == '__main__':
    main()
