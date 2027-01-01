import pathlib
D = pathlib.Path(__file__).resolve().parent
html = (D / "mini3d_template.html").read_text(encoding="utf-8")
repl = {
    "/*__STYLE__*/": (D / "mini3d_style.css").read_text(encoding="utf-8"),
    "/*__THREE__*/": (D / "three.min.js").read_text(encoding="utf-8"),
    "/*__ORBIT__*/": (D / "OrbitControls.js").read_text(encoding="utf-8"),
    "/*__EXIFR__*/": (D / "exifr.min.js").read_text(encoding="utf-8"),
    "/*__TRACK__*/": (D / "default_track.js").read_text(encoding="utf-8"),
    "/*__TERRAIN_DATA__*/": (D / "default_terrain.js").read_text(encoding="utf-8")
        if (D / "default_terrain.js").exists() else "const DEFAULT_TERRAIN = null;",
    "/*__LANDCOVER_DATA__*/": (D / "default_landcover.js").read_text(encoding="utf-8")
        if (D / "default_landcover.js").exists() else "const DEFAULT_LANDCOVER = null;",
    "/*__WATER_DATA__*/": (D / "default_water.js").read_text(encoding="utf-8")
        if (D / "default_water.js").exists() else "const WATER_SYSTEM = null;",
    "/*__WEATHER_DATA__*/": (D / "default_weather.js").read_text(encoding="utf-8")
        if (D / "default_weather.js").exists() else "const DEFAULT_WEATHER = {date:'',hours:[]};",
    "/*__WEATHER__*/": (D / "weather.js").read_text(encoding="utf-8"),
    "/*__APP__*/": (D / "mini3d_app.js").read_text(encoding="utf-8"),
}
for k, v in repl.items():
    assert k in html, k
    html = html.replace(k, v)
(D / "mini3d_map.html").write_text(html, encoding="utf-8")
print("built mini3d_map.html", len(html), "chars")
