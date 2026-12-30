"""按当前轨迹自动导出「真实底图新地图」成图（腾讯地图官方底图，合规国内源）。

用法： python make_map.py "路径/轨迹.gpx" [--preview-url URL]
说明： 预览面板的 http 地址会实时替换腾讯地图代理占位符，底图瓦片才能加载；
       脚本只在运行时读取该地址，不写入任何地图密钥，也不改 HTML 文件。
产出： 竖版 9:16 与宽屏 16:9 两套，每套 4 张（真实底图/卫星影像/3D沙盘/天气实况）
       命名 <轨迹名>_竖版_*.png 与 <轨迹名>_宽屏16x9_*.png
"""
import sys, os, subprocess, pathlib, json, time, urllib.request, shutil, tempfile

D = pathlib.Path(__file__).resolve().parent
CHROME = r"C:/Program Files/Google/Chrome/Application/chrome.exe"
PORT = 9270
RATIOS = [('竖版', 720, 1280), ('宽屏16x9', 1280, 720)]

CDP = r'''
const ws = new WebSocket(process.argv[1]);
let id = 0; const pending = {};
const send = (m, p = {}) => new Promise(r => { const i = ++id; pending[i] = r; ws.send(JSON.stringify({id:i,method:m,params:p})); });
ws.onmessage = e => { const m = JSON.parse(e.data);
  if (m.id && pending[m.id]) { pending[m.id](m.result); delete pending[m.id]; }
  if (m.method === 'Runtime.exceptionThrown') console.log('EXCEPTION', (m.params.exceptionDetails.exception?.description) || m.params.exceptionDetails.text);
};
ws.onopen = async () => {
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', {width:Number(process.argv[7]),height:Number(process.argv[8]),deviceScaleFactor:1,mobile:false});
  await send('Page.navigate', {url: process.argv[2]});
  await new Promise(r => setTimeout(r, 6000));
  // 导出模式：只留底图、轨迹、地名标记，隐藏全部交互面板
  await send('Runtime.evaluate', {expression: `(()=>{const s=document.createElement('style');
    s.textContent='#hud-left,#hud-right,#hud-bottom,#place-panel,#pace-panel,#weather-panel,#portraitBox,.vignette,#followCaption,#placeTip,#placeLabels,#drop,#realmap-tools,#postcard,#linkSvg,#cornerChips,#cornerLeft,#hudScale{display:none!important}';
    document.head.appendChild(s); window.__mini.setRatio('full'); window.__mini.state.playing=false; window.__mini.state.progress=0;
    return document.title;})()`});
  await send('Runtime.evaluate', {expression: "window.__mini.setView('real');"});
  await new Promise(r => setTimeout(r, 9000));
  let st = await send('Runtime.evaluate', {expression: `JSON.stringify({TMap:typeof TMap,canvas:document.querySelectorAll('#realmap canvas').length,fail:!!document.getElementById('realmap-fail'),tiles:performance.getEntriesByType('resource').filter(x=>/qq.com/.test(x.name)).length})`, returnByValue:true});
  console.log('REAL_STATE', st.result.value);
  let shot = await send('Page.captureScreenshot', {format:'png'});
  require('fs').writeFileSync(process.argv[3], Buffer.from(shot.data,'base64'));
  // 腾讯地图官方卫星影像：真实地表参照，与真实高程重建的沙盘对照
  await send('Runtime.evaluate', {expression: "window.__mini.realMapSetBase ? window.__mini.realMapSetBase('satellite') : (window.__mini.realMap() ? window.__mini.realMap().setBaseMap({type:'satellite',features:['base','road']}) : null);"});
  await new Promise(r => setTimeout(r, 6500));
  shot = await send('Page.captureScreenshot', {format:'png'});
  require('fs').writeFileSync(process.argv[6], Buffer.from(shot.data,'base64'));
  await send('Runtime.evaluate', {expression: "window.__mini.setView('overview');"});
  await new Promise(r => setTimeout(r, 1400));
  shot = await send('Page.captureScreenshot', {format:'png'});
  require('fs').writeFileSync(process.argv[4], Buffer.from(shot.data,'base64'));
  await send('Runtime.evaluate', {expression: "window.__mini.setView('weather');"});
  await new Promise(r => setTimeout(r, 2600));
  shot = await send('Page.captureScreenshot', {format:'png'});
  require('fs').writeFileSync(process.argv[5], Buffer.from(shot.data,'base64'));
  ws.close();
};
'''

def get_preview_url(arg):
    if arg:
        return arg
    if os.environ.get('WB_PREVIEW_URL'):
        return os.environ['WB_PREVIEW_URL']
    f = D / '.preview_url'
    if f.exists():
        return f.read_text(encoding='utf-8').strip() or None
    return None

def main():
    args = sys.argv[1:]
    if not args:
        print('用法: python make_map.py "路径/轨迹.gpx" [--preview-url URL] [--ratio 竖版|宽屏16x9]')
        sys.exit(1)
    gpx = pathlib.Path(args[0])
    purl = None
    if '--preview-url' in args:
        k = args.index('--preview-url')
        if k + 1 < len(args):
            purl = args[k + 1]
    only = None
    if '--ratio' in args:
        k = args.index('--ratio')
        if k + 1 < len(args):
            only = args[k + 1]
    purl = get_preview_url(purl)
    if not purl:
        print('缺少预览地址：先在预览面板打开 mini3d_map.html，或传 --preview-url <地址>')
        sys.exit(2)
    if not gpx.exists():
        print('找不到 GPX:', gpx)
        sys.exit(1)
    stem = gpx.stem.replace("'", '').replace(' ', '_')
    made = []
    for idx, (tag, w, h) in enumerate(RATIOS):
        if only and only != tag:
            continue
        out_real = D / (stem + '_' + tag + '_真实底图.png')
        out_sand = D / (stem + '_' + tag + '_3D沙盘.png')
        out_weather = D / (stem + '_' + tag + '_天气实况.png')
        out_sat = D / (stem + '_' + tag + '_卫星影像.png')
        profile = pathlib.Path(tempfile.mkdtemp(prefix='wb_map_'))
        port = PORT + idx
        p = subprocess.Popen([CHROME, '--headless=new', '--no-sandbox', '--hide-scrollbars',
            '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader',
            f'--remote-debugging-port={port}', f'--user-data-dir={profile}',
            f'--window-size={w},{h}', 'about:blank'],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            ws = None
            for _ in range(60):
                try:
                    tabs = json.load(urllib.request.urlopen(f'http://127.0.0.1:{port}/json', timeout=1))
                    if tabs:
                        ws = tabs[0]['webSocketDebuggerUrl']; break
                except Exception:
                    time.sleep(0.25)
            if not ws:
                print('无头浏览器启动失败:', tag)
                continue
            r = subprocess.run(['node', '-e', CDP, ws, purl,
                str(out_real), str(out_sand), str(out_weather), str(out_sat), str(w), str(h)],
                capture_output=True, text=True, timeout=240)
            print('[%s %dx%d]' % (tag, w, h), r.stdout.strip()[-400:])
            if r.stderr.strip():
                print('STDERR', r.stderr.strip()[-400:])
        finally:
            p.terminate()
            try:
                p.wait(timeout=5)
            except Exception:
                p.kill()
            shutil.rmtree(profile, ignore_errors=True)
        for f in (out_real, out_sat, out_sand, out_weather):
            if f.exists():
                made.append(f)
                print('已出图:', f.name, f.stat().st_size // 1024, 'KB')
    print('共 %d 张成图；真实底图由腾讯地图官方底图渲染，谷歌地图等境外底图不可用于国内地图标注。' % len(made))

if __name__ == '__main__':
    main()
