# 合规底图与界面排版细则

## 地图数据合规红线

- 国内路线只允许使用**腾讯地图官方底图**（GL JS，矢量 + 卫星）与国内官方公开资料。
- 禁止：Google 地图/卫星、Apple Maps、Bing 海外版、OSM 境外瓦片、Mapbox 作为国内底图。
- 天地图 WMTS 在部分网络环境返回 WAF 418，无法稳定获取时不绕行、不猜测。
- 页面通过 `window._TMapSecurityConfig.serviceHost` 指向预览服务注入的官方代理地址；源码只保留 `__WB_HTTP_PORT__` 与 `__WB_TMAP_SECRET__` 占位符，**仓库不得出现真实密钥**。
- `file://` 打开时鉴权与瓦片失败属预期，必须通过预览服务 `http` 访问。

## 水系据实核对方法

1. 切到真实地图视图，隐藏全部自定义覆盖物（路线、标记、地名、HUD），把底图设为俯视（pitch 0、zoom 约 13.4）拍纯官方矢量底图。
2. 按蓝色像素（蓝通道显著高于红通道）提取水系线，逐点用 `realMap.unprojectFromContainer(new TMap.Point(x,y))` 反算 GCJ-02 坐标。
3. 切卫星影像交叉核对同一位置是否有河谷/明水。
4. 将提取坐标换算到沙盘场景坐标，判断是否在沙盘范围 `x,z ∈ [-10,10]` 内；范围外只作为「附近水系」说明。
5. **没有就是没有**：沿线无蓝色水系线时，撤掉所有按 DEM 谷底或文献推演画出的溪线、小桥、踏石、芦苇，`default_water.js` 保持 `WATER_SYSTEM = null`，面板写明据实结论及最近真实水系的名称与方位距离。

## 界面分区与等比缩放

- 所有 HUD 放在 `#hudScale` 内；`#portraitBox`、`#placeLabels`、`#linkSvg`、`#postcard`、`#placeTip` 留在外层，因为 JS 按实际 `VW/VH` 像素定位。
- `#app.ratio-wide` / `#app.ratio-vertical` 时按基准尺寸计算：竖版 720×1280，宽屏与自适应 1280×720；
  `--ui-scale = min(1, VW / BASE_W, VH / BASE_H)`，
  `#hudScale` 设 `width: calc(100% / var(--ui-scale))`、`height: calc(100% / var(--ui-scale))`、`transform: scale(var(--ui-scale))`、`transform-origin: 0 0`。
- 这样预览面板再窄，标题、天气卡、按钮、时间轴都一起缩小，四角相对位置不变，中间始终让给路线。
- 分区：左上标题与三个指标；右上视图切换（导入/画幅收在「⋯ 工具」）；左下「地名／统计」两个小按钮 + 天气卡；右下人物特写窗；底部居中时间轴。地名与统计互斥展开，天气/时间轴可折成一条。
- 竖版额外收掉英文 kicker、免责行、跟随大字、底部画廊，主标题 26px、温度 34px 为视觉重点。
- 宽屏地名抽屉 `top: 118px; bottom: 285px`，避开左下角标列与天气卡（天气卡折叠/展开都要留足间距）。

## 常见坑

- 无头 Chrome 下 CSS `transition` 不一定推进，量展开态矩形前注入 `transition:none!important`，否则读到的是收起位置。
- 腾讯地图官方底图有当日请求上限（超限返回 `14003 daily map request limit exceeded`）；连续抓底图/导出容易耗尽，注意控制抓图次数，超限时不要拿空白图交付。
- 换 GPX 后必须清空旧水系的 `default_water.js` 与真实地名标记，否则旧结论会串到新路线。
