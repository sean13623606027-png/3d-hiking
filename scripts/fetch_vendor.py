"""下载前端依赖到脚本所在目录（仓库默认不提交第三方大文件）。

用法： python fetch_vendor.py
遇到 CDN 不可达时可手动把同名文件放到本目录：
  three.min.js (r128)、OrbitControls.js (r128)、exifr.min.js (7.x)
"""
import pathlib, urllib.request

D = pathlib.Path(__file__).resolve().parent
FILES = {
    'three.min.js': 'https://cdn.jsdelivr.net/npm/three@0.128.0/build/three.min.js',
    'OrbitControls.js': 'https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js',
    'exifr.min.js': 'https://cdn.jsdelivr.net/npm/exifr@7.1.3/dist/full/exifr.min.js',
}
for name, url in FILES.items():
    target = D / name
    if target.exists() and target.stat().st_size > 1000:
        print('已存在', name, target.stat().st_size)
        continue
    try:
        req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
        data = urllib.request.urlopen(req, timeout=30).read()
        target.write_bytes(data)
        print('已下载', name, len(data))
    except Exception as e:
        print('下载失败', name, repr(e)[:120])
