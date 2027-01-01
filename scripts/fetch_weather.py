"""按当前默认轨迹（GPX）的坐标/海拔/出发日期，预取当天逐小时天气，生成 default_weather.js。

用法： python fetch_weather.py
说明： 每次换 GPX 后由 use_gpx.py 自动调用；页面仍会先尝试浏览器直连实时接口，
       连不上就用这里预取的实况，再不行才用内置兜底快照。不写入任何密钥或地图瓦片。
"""
import json, re, pathlib, datetime, urllib.parse, urllib.request

from datetime import timezone, timedelta
# 中国统一 UTC+8，无夏令时；Windows Python 常缺 tzdata，固定偏移更稳
TZ = timezone(timedelta(hours=8))

D = pathlib.Path(__file__).resolve().parent
FIELDS = ('temperature_2m,precipitation,weather_code,wind_speed_10m,wind_direction_10m,'
          'wind_gusts_10m,cloud_cover,relative_humidity_2m')
API = 'https://api.open-meteo.com/v1/forecast'
ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive'
KEYS = {'temp': 'temperature_2m', 'wind': 'wind_speed_10m', 'dir': 'wind_direction_10m',
        'gust': 'wind_gusts_10m', 'cloud': 'cloud_cover', 'prcp': 'precipitation',
        'code': 'weather_code', 'rh': 'relative_humidity_2m'}


def slice_day(H, date_str):
    out = []
    for i, t in enumerate(H.get('time', [])):
        if not t.startswith(date_str):
            continue
        o = {'h': int(t[11:13])}
        for k, v in KEYS.items():
            o[k] = H[v][i]
        out.append(o)
    return out


def main():
    src = (D / 'default_track.js').read_text(encoding='utf-8')
    m = re.search(r'const DEFAULT_TRACK = (\[.*\]);', src, re.S)
    if not m:
        print('找不到 DEFAULT_TRACK')
        return
    rows = json.loads(m.group(1))
    mid = rows[len(rows) // 2]
    lat, lon = mid[0], mid[1]
    ele = sum(r[2] for r in rows) / len(rows)
    t0 = next((r[3] for r in rows if r[3]), None)
    d0 = datetime.datetime.fromtimestamp(t0, TZ) if t0 else datetime.datetime.now(TZ)
    date_str = d0.strftime('%Y-%m-%d')
    today = datetime.datetime.now(TZ).date()
    day_diff = (d0.date() - today).days
    past = min(92, max(3, -day_diff + 2))
    base = {'latitude': round(lat, 4), 'longitude': round(lon, 4), 'hourly': FIELDS,
            'timezone': 'Asia/Shanghai', 'elevation': round(ele)}
    hours = []
    try:
        q = urllib.parse.urlencode({**base, 'past_days': past, 'forecast_days': 1})
        with urllib.request.urlopen(API + '?' + q, timeout=15) as r:
            hours = slice_day(json.load(r)['hourly'], date_str)
    except Exception as e:
        print('预报接口未取到:', e)
    if len(hours) < 3:
        # 超过预报回溯窗口的历史日期（超过约 92 天），改查历史再分析接口
        try:
            qa = urllib.parse.urlencode({**base, 'start_date': date_str, 'end_date': date_str})
            with urllib.request.urlopen(ARCHIVE + '?' + qa, timeout=25) as r:
                hours = slice_day(json.load(r)['hourly'], date_str)
        except Exception as e:
            print('历史气象接口也失败，页面将不显示该日实况:', e)
            hours = []
    if len(hours) >= 3:
        print('预取天气成功:', date_str, len(hours), '小时 | 坐标', lat, lon, '| 海拔', round(ele))
    else:
        print('该日期没有可用气象记录:', date_str)
    data = {'date': date_str, 'source': 'prefetched', 'lat': lat, 'lon': lon,
            'ele': round(ele), 'hours': hours}
    (D / 'default_weather.js').write_text(
        'const DEFAULT_WEATHER = ' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';',
        encoding='utf-8')
    print('已写出 default_weather.js')


if __name__ == '__main__':
    main()
