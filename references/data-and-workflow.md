# 数据与脚本说明

## 脚本职责

| 文件 | 作用 |
|---|---|
| `use_gpx.py` | 入口：解析 GPX 写 `default_track.js`，依次调天气、高程、打包，并在有 `.preview_url` 时出图 |
| `fetch_weather.py` | 调 Open-Meteo 逐小时天气，写 `default_weather.js`（带缓存与失败回退） |
| `fetch_terrain.py` | 调高程接口取 49×49 DEM，写 `default_terrain.js` 与 `_terrain_cache.json`（顺序请求 + `Retry-After` 退避） |
| `build_mini3d.py` | 把 CSS、JS、Three/OrbitControls/exifr、轨迹/地形/水系/天气内联进 `mini3d_map.html` |
| `make_map.py` | 用无头 Chrome + CDP 导出竖版/宽屏各 4 张成图 |
| `fetch_vendor.py` | 从公开 CDN 下载三个前端依赖（仓库不含第三方大文件时使用） |

所有脚本通过 `D = pathlib.Path(__file__).resolve().parent` 定位同级数据文件，复制到任意工作目录即可运行。

## 运行时数据文件（由脚本生成，不入库）

- `default_track.js`：`DEFAULT_TITLE`、`DEFAULT_REALNAMES`、`DEFAULT_TRACK`（`[lat, lon, ele, unix_sec]` 数组）。
- `default_terrain.js`：`DEFAULT_TERRAIN`（49×49 高程数组、经纬度范围、峰值与腾讯标注高点）。
- `default_weather.js`：`DEFAULT_WEATHER`（逐小时温度、降水、天气码、风速风向、阵风、云量、湿度及数据来源标记）。
- `default_water.js`：`WATER_SYSTEM = { onTrack: [], nearby: [], conclusion, source }`；有真实水系时把坐标点填进 `onTrack`。

## 坐标与场景换算

- GPX 为 WGS84；腾讯地图 GL JS 使用 GCJ-02，页面内做 WGS84→GCJ-02 转换后再叠加路线与标记。
- 地形/路线按轨迹经纬度范围归一化到沙盘场景坐标，横向跨越约 20 个单位（`x,z ∈ [-10,10]`）。
- `demAtScene()` 对高程网格做双线性插值，`hAt()` 供人物、植被、标签与相机防穿模共用。

## 天气与高程接口限制

- Open-Meteo 只覆盖近期日期（约 92 天内）；轨迹日期过早时回退内置快照并在来源标记中说明。
- 公开高程接口有速率限制（曾出现 429），网格从 61×61 降到 49×49、并发降到顺序请求并加本地缓存；不要随意调大网格或并发。
- 人物特写窗的 CSS 变量（`--pb-w/--pb-h/--pb-right/--pb-bottom`）必须与 JS 第二视口 `PORTRAIT` 用同一组尺寸，否则边框与画面错位。
