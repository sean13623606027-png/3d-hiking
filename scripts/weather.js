/* 天气数据层：按 GPX 的坐标、海拔、出发日期取逐小时天气（实时），失败回退内置快照。
   只用气象数值，不引入任何境外地图底图/瓦片；地图底图始终为腾讯地图官方底图。 */
const Weather = (function () {
  'use strict';
  const FIELDS = 'temperature_2m,precipitation,weather_code,wind_speed_10m,wind_direction_10m,'
               + 'wind_gusts_10m,cloud_cover,relative_humidity_2m';
  const API = 'https://api.open-meteo.com/v1/forecast';
  const ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive';

  // 2026-12-27 庙前山一带逐小时实况（离线兜底，太原西山海拔约 1700m）
  const SNAPSHOT = [
    { h: 9,  temp: -12.6, wind: 8.2,  dir: 261, gust: 33.8, cloud: 0, prcp: 0, code: 0, rh: 29 },
    { h: 10, temp: -9.7,  wind: 8.6,  dir: 286, gust: 36.0, cloud: 0, prcp: 0, code: 0, rh: 21 },
    { h: 11, temp: -7.7,  wind: 12.0, dir: 286, gust: 42.8, cloud: 0, prcp: 0, code: 0, rh: 18 },
    { h: 12, temp: -6.0,  wind: 15.3, dir: 294, gust: 47.9, cloud: 0, prcp: 0, code: 0, rh: 16 },
    { h: 13, temp: -4.4,  wind: 19.1, dir: 294, gust: 54.7, cloud: 0, prcp: 0, code: 0, rh: 14 },
    { h: 14, temp: -3.2,  wind: 21.0, dir: 295, gust: 57.6, cloud: 0, prcp: 0, code: 0, rh: 13 },
    { h: 15, temp: -3.6,  wind: 19.7, dir: 297, gust: 58.3, cloud: 0, prcp: 0, code: 0, rh: 14 },
    { h: 16, temp: -4.7,  wind: 15.9, dir: 301, gust: 55.1, cloud: 0, prcp: 0, code: 0, rh: 16 },
    { h: 17, temp: -7.2,  wind: 10.8, dir: 307, gust: 46.4, cloud: 0, prcp: 0, code: 0, rh: 20 }
  ];

  function localDate(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function codeText(c) {
    if (c === 0) return '晴';
    if (c === 1) return '大部晴朗'; if (c === 2) return '局部多云'; if (c === 3) return '阴';
    if (c === 45 || c === 48) return '有雾';
    if (c >= 51 && c <= 57) return '毛毛雨';
    if (c >= 61 && c <= 67) return '下雨';
    if (c >= 71 && c <= 77) return '下雪';
    if (c >= 80 && c <= 82) return '阵雨';
    if (c === 85 || c === 86) return '阵雪';
    if (c >= 95) return '雷雨';
    return '多云';
  }
  function dirText(deg) {
    const names = ['北', '东北偏北', '东北', '东北偏东', '东', '东南偏东', '东南', '东南偏南',
                   '南', '西南偏南', '西南', '西南偏西', '西', '西北偏西', '西北', '西北偏北'];
    return names[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16] + '风';
  }
  function isSnow(code) { return (code >= 71 && code <= 77) || code === 85 || code === 86; }
  function isRain(code) {
    return (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95;
  }

  // 依据轨迹坐标、平均海拔、出发日期请求逐小时天气
  async function load(lat, lon, ele, dateStr) {
    const today = localDate(new Date());
    const dayDiff = Math.round((Date.parse(dateStr + 'T00:00:00') - Date.parse(today + 'T00:00:00')) / 86400000);
    const past = Math.min(92, Math.max(3, -dayDiff + 2));
    const base = 'latitude=' + lat.toFixed(4) + '&longitude=' + lon.toFixed(4)
      + '&hourly=' + FIELDS + '&timezone=Asia%2FShanghai&elevation=' + Math.round(ele);
    // 超过预报回溯窗口（约 92 天）的日期改查历史再分析接口，不在窗口内用预报接口
    const urls = dayDiff < -4
      ? [ARCHIVE + '?' + base + '&start_date=' + dateStr + '&end_date=' + dateStr]
      : [API + '?' + base + '&past_days=' + past + '&forecast_days=1',
         ARCHIVE + '?' + base + '&start_date=' + dateStr + '&end_date=' + dateStr];
    let lastErr = '';
    for (const url of urls) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 5000);
      try {
        const r = await fetch(url, { signal: ctl.signal });
        if (!r.ok) throw new Error('http ' + r.status);
        const j = await r.json(), H = j.hourly;
        if (!H || !H.time) throw new Error('no hourly');
        const hours = [];
        for (let i = 0; i < H.time.length; i++) {
          if (H.time[i].slice(0, 10) !== dateStr) continue;
          hours.push({ h: +H.time[i].slice(11, 13), temp: H.temperature_2m[i], wind: H.wind_speed_10m[i],
            dir: H.wind_direction_10m[i], gust: H.wind_gusts_10m[i], cloud: H.cloud_cover[i],
            prcp: H.precipitation[i], code: H.weather_code[i], rh: H.relative_humidity_2m[i] });
        }
        if (hours.length < 3) throw new Error('date out of range');
        return { date: dateStr, hours, source: 'live', lat, lon, ele, today };
      } catch (e) {
        lastErr = String(e);
      } finally { clearTimeout(timer); }
    }
    // 浏览器直连不通（预览面板/内网）：用换 GPX 时预取的同源实况
    if (typeof DEFAULT_WEATHER !== 'undefined' && DEFAULT_WEATHER.date === dateStr
        && DEFAULT_WEATHER.hours && DEFAULT_WEATHER.hours.length >= 3
        && Math.abs(DEFAULT_WEATHER.lat - lat) < 0.6 && Math.abs(DEFAULT_WEATHER.lon - lon) < 0.6) {
      return { date: dateStr, hours: DEFAULT_WEATHER.hours, source: 'prefetched',
        lat, lon, ele, today, why: lastErr };
    }
    // 该日期确实没有可用气象记录：不拿别的月份快照冒充当日数据
    return { date: dateStr, hours: SNAPSHOT, source: 'snapshot', lat, lon, ele, today, why: lastErr };
  }

  // 取当地某小时（可为小数）的天气，线性插值；超出范围取端点
  function at(data, hour) {
    const H = data && data.hours;
    if (!H || !H.length) return { temp: 0, wind: 8, dir: 300, gust: 20, cloud: 0, prcp: 0, code: 0, rh: 30 };
    if (hour <= H[0].h) return H[0];
    if (hour >= H[H.length - 1].h) return H[H.length - 1];
    let a = H[0], b = H[H.length - 1];
    for (let i = 0; i < H.length - 1; i++) if (hour >= H[i].h && hour <= H[i + 1].h) { a = H[i]; b = H[i + 1]; break; }
    const t = (hour - a.h) / Math.max(0.001, b.h - a.h);
    const L = (k) => a[k] + (b[k] - a[k]) * t;
    return { h: hour, temp: L('temp'), wind: L('wind'), dir: L('dir'), gust: L('gust'),
      cloud: L('cloud'), prcp: L('prcp'), code: t < 0.5 ? a.code : b.code, rh: L('rh') };
  }
  return { load, at, codeText, dirText, isSnow, isRain, SNAPSHOT };
})();
