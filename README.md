# GPX 3D 徒步微缩地图 Skill

把任意 GPX 轨迹做成可交互的 3D 微缩徒步沙盘，并导出竖版 9:16 / 宽屏 16:9 双画幅成图。本仓库同时是一个 WorkBuddy Skill 包（根目录 `SKILL.md`）。

## 特点

- **据实还原**：路线、地形、车道/山路、当天逐小时天气、沿线水系均依据真实数据源；沿线没有河流小溪就如实标注「没有」，不虚构水面。
- **合规底图**：仅用腾讯地图官方矢量/卫星底图，不使用境外底图源；仓库不含任何地图密钥，仅保留代理占位符。
- **人物可辨**：按真人穿着配色的像素小人，可放一家四口前后错开同行，随实际位移摆臂迈腿、上下起伏、平滑转身，五官清晰；附特写小窗，放大防穿模。
- **干净排版**：默认 16:9 横版整合布局（可一键切 9:16 竖版）；宋体大标题、磨砂指标条与常驻「步速与停留」卡、彩色时间轴，整套 HUD 随取景框等比缩放，中间留给路线。
- **一次换线**：`python use_gpx.py "轨迹.gpx"` 自动重取天气、高程、重建地形与页面，并清空上一条线的地名和水系结论。

## 快速开始

1. 将 `scripts/` 下所有文件复制到你的工作目录。
2. 运行 `python fetch_vendor.py` 下载 Three.js r128、OrbitControls、exifr（如目录中已有可跳过）。
3. 运行 `python use_gpx.py "你的轨迹.gpx"` 生成 `mini3d_map.html`。
4. 在 WorkBuddy 预览面板打开 `mini3d_map.html`，让服务替换地图代理占位符，并把预览地址写入 `.preview_url`。
5. 运行 `python make_map.py "你的轨迹.gpx"` 导出 8 张双画幅成图。

详见 `SKILL.md`、`references/compliance-and-layout.md` 与 `references/data-and-workflow.md`。

## 依赖

- Python 3（标准库即可，无需额外 pip 包）
- Node.js（用于无头浏览器导出成图与语法检查）
- Chrome / Edge（导出成图时由 `make_map.py` 调用）
- 预览服务的 `http` 地址（腾讯地图官方底图代理）

## 合规与隐私

- 底图与地名核对仅使用腾讯地图官方底图及国内公开资料。
- 示例轨迹 `examples/sample_demo.gpx` 为演示数据；个人真实 GPX、照片、天气/高程缓存和地图密钥均不随本仓库分发。
