"""一键把任意 GPX 设为默认轨迹并重打包 mini3d_map.html。

用法： python use_gpx.py "路径/你的轨迹.gpx"
说明： 换轨迹后，页面地名清单自动切成通用关键点（起点/最高点/折返/终点），
       庙前山一带的真实地名不会误标到别的路线上。
"""
import sys, os, re, json, datetime, pathlib, subprocess

D = pathlib.Path(__file__).resolve().parent
if len(sys.argv) < 2:
    print('用法: python use_gpx.py "路径/你的轨迹.gpx"')
    sys.exit(1)
src = pathlib.Path(sys.argv[1])
if not src.exists():
    print('找不到文件:', src)
    sys.exit(1)
text = src.read_text(encoding='utf-8-sig', errors='replace')

def attr(tag, name):
    m = re.search(name + r'="([^"]+)"', tag)
    return float(m.group(1)) if m else None

rows = []
for m in re.finditer(r'<(?:trkpt|rtept)\b([^>]*)>(.*?)</(?:trkpt|rtept)>', text, re.S | re.I):
    tag, body = m.group(1), m.group(2)
    lat, lon = attr(tag, 'lat'), attr(tag, 'lon')
    if lat is None or lon is None:
        continue
    e = re.search(r'<ele>([^<]+)</ele>', body)
    t = re.search(r'<time>([^<]+)</time>', body)
    ele = float(e.group(1)) if e else 0.0
    sec = 0
    if t:
        try:
            sec = int(datetime.datetime.fromisoformat(t.group(1).strip().replace('Z', '+00:00')).timestamp())
        except ValueError:
            sec = 0
    rows.append([round(lat, 6), round(lon, 6), round(ele, 1), sec])

if len(rows) < 3:
    print('轨迹点太少（%d 个），换轨迹失败' % len(rows))
    sys.exit(1)

title = re.sub(r'\.gpx(\.bin_tmp)?$', '', src.stem, flags=re.I).replace("'", "")
(D / 'default_track.js').write_text(
    "const DEFAULT_TITLE = '%s';\nconst DEFAULT_REALNAMES = false;\n" % title
    + 'const DEFAULT_TRACK = ' + json.dumps(rows, separators=(',', ':')) + ';', encoding='utf-8')
# 按新轨迹的坐标、海拔、出发日期重新取当天天气，再做进路线
subprocess.run([sys.executable, str(D / 'fetch_weather.py')], check=False)
# 按新轨迹所在区域重新取真实高程网格，重建沙盘地形形态
subprocess.run([sys.executable, str(D / 'fetch_terrain.py')], check=False)
# 按新轨迹所在区域取真实地表覆盖（林地/空地/路网），植被与地表颜色跟着实际走
subprocess.run([sys.executable, str(D / 'fetch_landcover.py')], check=False)
# 换轨迹后旧水系线不再适用，清空（待按新路线真实地图水系核实后再写入）
(D / 'default_water.js').write_text('const WATER_SYSTEM = null;', encoding='utf-8')
subprocess.run([sys.executable, str(D / 'build_mini3d.py')], check=True)
print('已换轨迹:', src.name, '| %d 个点 | 标题「%s」' % (len(rows), title))
print('提示: 地名清单已切成通用关键点，真实地名需按新轨迹坐标重新核实。')

# 自动用腾讯地图官方真实底图重新生成一张新地图（预览服务会实时读最新打包文件）
purl = os.environ.get('WB_PREVIEW_URL')
f = D / '.preview_url'
if not purl and f.exists():
    purl = f.read_text(encoding='utf-8').strip() or None
if purl:
    subprocess.run([sys.executable, str(D / 'make_map.py'), str(src), '--preview-url', purl], check=False)
else:
    print('未找到预览地址，跳过真实底图成图；补上 .preview_url 或环境变量 WB_PREVIEW_URL 即可自动出图。')
