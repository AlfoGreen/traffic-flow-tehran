#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""ساخت دادهٔ ماکروی کل تهران از مرزهای ۲۲ منطقه و راه‌های اصلی OSM.

ورودی‌ها:
  data/city/tehran-areas-22-polygon.geojson   مرزهای مناطق شهرداری (GitHub: sadegh-khan/tehran-map-geojson)
  data/city/osm-major-roads-tehran.json        راه‌های major از Overpass (motorway تا tertiary + لینک‌ها)
خروجی‌ها:
  js/tehran-city.js                            دادهٔ ماکرو + آمار سرعت‌ها و مناطق
  data/city/speed-overlay.png                  لایهٔ تصویری سریع برای رنگ‌بندی حداکثر سرعت‌ها روی نقشهٔ ماکرو
"""
from __future__ import annotations

import json
import math
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

from PIL import Image, ImageDraw
from shapely.geometry import Point, shape
from shapely.prepared import prep

ROOT = Path(__file__).resolve().parent.parent
CITY_DIR = ROOT / "data" / "city"
OUT_JS = ROOT / "js" / "tehran-city.js"
OUT_PNG = CITY_DIR / "speed-overlay.png"

CLASS_ORDER = {
    "motorway": 7, "trunk": 6, "primary": 5, "secondary": 4, "tertiary": 3,
    "motorway_link": 2, "trunk_link": 2, "primary_link": 2, "secondary_link": 2, "tertiary_link": 2,
}
SPEED_FALLBACK = {"motorway": 100, "trunk": 80, "primary": 60, "secondary": 50, "tertiary": 40}
SPEED_COLORS = [
    (140, 150, 160),  # بدون maxspeed
    (204, 66, 52),    # <= 30
    (222, 126, 46),   # 31-50
    (216, 166, 30),   # 51-70
    (74, 160, 108),   # 71-90
    (24, 126, 92),    # > 90
]


def speed_bucket(speed):
    if speed is None:
        return 0
    if speed <= 30:
        return 1
    if speed <= 50:
        return 2
    if speed <= 70:
        return 3
    if speed <= 90:
        return 4
    return 5


def parse_speed(value):
    if value is None:
        return None
    text = str(value).lower().replace("km/h", "").replace("kmh", "")
    fa = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")
    m = re.search(r"\d+(?:\.\d+)?", text.translate(fa))
    if not m:
        return None
    speed = float(m.group(0))
    if "mph" in text:
        speed *= 1.60934
    if speed < 5 or speed > 130:  # داده‌های پرت مثل 800 را نادیده بگیر
        return None
    return int(round(speed))


def distance_m(a, b):
    lat = math.radians((a[0] + b[0]) / 2)
    return math.hypot((a[1] - b[1]) * math.cos(lat) * 111320, (a[0] - b[0]) * 110540)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    districts_raw = json.loads((CITY_DIR / "tehran-areas-22-polygon.geojson").read_text(encoding="utf-8"))
    roads_raw = json.loads((CITY_DIR / "osm-major-roads-tehran.json").read_text(encoding="utf-8")).get("elements", [])
    districts = []
    prepared = []
    for f in districts_raw["features"]:
        props = f.get("properties", {})
        geom = f["geometry"]
        shp = shape(geom)
        pre = prep(shp)
        item = {
            "id": props.get("id"),
            "area": int(props.get("area") or 0),
            "name": str(props.get("name", "")).replace(" شهر تهران", ""),
            "bounds": [round(v, 6) for v in shp.bounds],  # [minLon, minLat, maxLon, maxLat]
            "geometry": geom,
            "stats": {"ways": 0, "lengthM": 0.0, "speedSum": 0, "speedTagged": 0,
                      "speeds": Counter(), "classes": Counter()},
        }
        districts.append(item)
        prepared.append(pre)
    districts.sort(key=lambda d: d["area"])
    by_area = {d["area"]: d for d in districts}

    street_catalog = {}
    city_speeds = Counter()
    city_classes = Counter()
    total_length = 0.0
    tagged_length = 0.0
    for way in roads_raw:
        tags = way.get("tags", {}) or {}
        highway = tags.get("highway")
        if highway not in CLASS_ORDER:
            continue
        geom = way.get("geometry") or []
        if len(geom) < 2:
            continue
        pts = [(p["lat"], p["lon"]) for p in geom]
        length = sum(distance_m(a, b) for a, b in zip(pts, pts[1:]))
        speed = parse_speed(tags.get("maxspeed"))
        name = tags.get("name") or tags.get("full_name") or ""
        total_length += length
        if speed is not None:
            tagged_length += length
            city_speeds[speed] += 1
        city_classes[highway] += 1
        mid = pts[len(pts) // 2]
        area = None
        for d, pre in zip(districts, prepared):
            if pre.contains(Point(mid[1], mid[0])):
                area = d["area"]
                break
        st = None
        if area is not None:
            st = by_area[area]["stats"]
            st["ways"] += 1
            st["lengthM"] += length
            st["classes"][highway] += 1
            if speed is not None:
                st["speedSum"] += speed
                st["speedTagged"] += 1
                st["speeds"][str(speed)] += 1
        if name:
            cur = street_catalog.setdefault(name, {"name": name, "speed": Counter(), "lengthM": 0.0,
                                                    "class": Counter(), "areas": set()})
            cur["lengthM"] += length
            cur["class"][highway] += 1
            if speed is not None:
                cur["speed"][speed] += 1
            if area is not None:
                cur["areas"].add(area)

    # آمار نهایی قابل‌حمل در JS
    for d in districts:
        st = d["stats"]
        cnt = st["speedTagged"]
        st["avgMaxspeedKmh"] = round(st["speedSum"] / cnt, 1) if cnt else None
        st["maxspeedCoverage"] = round(cnt / st["ways"], 3) if st["ways"] else 0
        st["topClass"] = st["classes"].most_common(1)[0][0] if st["classes"] else None
        st["lengthKm"] = round(st["lengthM"] / 1000, 1)
        st.pop("speedSum", None)
        del st["speeds"]

    # فهرست خیابان‌های شاخص برای جست‌وجوی سریع سرعت (نام‌های بدون نام حذف‌شده)
    streets = []
    for name, cur in street_catalog.items():
        if not cur["speed"]:
            continue
        speed = cur["speed"].most_common(1)[0][0]
        cls = cur["class"].most_common(1)[0][0]
        streets.append({
            "name": name,
            "speedKmh": speed,
            "roadClass": cls,
            "lengthM": round(cur["lengthM"]),
            "areas": sorted(cur["areas"]),
        })
    streets.sort(key=lambda s: (-s["lengthM"], s["name"]))

    stats = {
        "ways": len([w for w in roads_raw if (w.get("tags", {}) or {}).get("highway") in CLASS_ORDER]),
        "totalLengthKm": round(total_length / 1000, 1),
        "taggedLengthKm": round(tagged_length / 1000, 1),
        "maxspeedCoverage": round(tagged_length / total_length, 3) if total_length else 0,
        "classes": dict(city_classes),
        "speedHistogram": {str(k): v for k, v in sorted(city_speeds.items())},
        "namedStreets": len(streets),
    }

    # ---- رندر لایهٔ تصویری سرعت روی محدودهٔ تهران ----
    all_bounds = [min(d["bounds"][0] for d in districts), min(d["bounds"][1] for d in districts),
                  max(d["bounds"][2] for d in districts), max(d["bounds"][3] for d in districts)]
    west, south, east, north = all_bounds
    width = 1600
    height = int(round(width * ((north - south) * 110540) / ((east - west) * math.cos(math.radians((north + south) / 2)) * 111320)))
    scale_x = width / (east - west)
    scale_y = height / (north - south)
    img = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    # ابتدا خطوط کم‌اهمیت‌تر، سپس بزرگراه‌ها
    roads_sorted = sorted(roads_raw, key=lambda w: CLASS_ORDER.get((w.get("tags", {}) or {}).get("highway"), 0))
    for way in roads_sorted:
        tags = way.get("tags", {}) or {}
        highway = tags.get("highway")
        if highway not in CLASS_ORDER:
            continue
        speed = parse_speed(tags.get("maxspeed"))
        bucket = speed_bucket(speed)
        color = SPEED_COLORS[bucket]
        line_width = 3 if highway in ("motorway", "trunk", "primary") else 2 if highway in ("secondary", "tertiary") else 1
        pts = [((p["lon"] - west) * scale_x, (north - p["lat"]) * scale_y) for p in (way.get("geometry") or [])]
        if len(pts) >= 2:
            draw.line(pts, fill=color + (220,), width=line_width, joint="curve")
    img.save(OUT_PNG)

    data = {
        "meta": {
            "title": "تهران — نمای ماکرو",
            "sources": {
                "districts": "sadegh-khan/tehran-map-geojson (بر پایهٔ OpenStreetMap، ODbL)",
                "roads": "OpenStreetMap contributors — Overpass API، 2026-12-19T14:22:51Z",
                "speedLayer": "data/city/speed-overlay.png (ساخته‌شده از maxspeed راه‌های major)",
            },
            "bounds": [round(south, 6), round(west, 6), round(north, 6), round(east, 6)],
            "overlayBounds": [south, west, north, east],
            "speedOverlay": {"width": width, "height": height, "colors": [
                {"label": "بدون maxspeed", "color": "#8c96a0"},
                {"label": "≤ ۳۰ km/h", "color": "#cc4234"},
                {"label": "۳۱–۵۰ km/h", "color": "#de7e2e"},
                {"label": "۵۱–۷۰ km/h", "color": "#d8a61e"},
                {"label": "۷۱–۹۰ km/h", "color": "#4aa06c"},
                {"label": "بیش از ۹۰ km/h", "color": "#187e5c"},
            ]},
            "note": "این نمای ماکروست: فقط راه‌های major (بزرگراه، اصلی، فرعی و لینک‌ها) و مرزهای ۲۲ منطقه. شبیه‌سازی خرد فعلاً برای یوسف‌آباد (منطقهٔ ۶) فعال است.",
        },
        "districts": districts,
        "stats": stats,
        "streets": streets,
        "selectedMicroArea": {
            "district": 6,
            "name": "یوسف‌آباد (شبکهٔ ۱۵ خیابانی)",
            "microAvailable": True,
        },
    }
    js = "/* تولیدشده با tools/build_city.py — دادهٔ ماکروی تهران */\n"
    js += "(function (root, data) {\n  if (typeof module === 'object' && module.exports) module.exports = data;\n  else root.TEHRAN_CITY = data;\n})(typeof globalThis !== 'undefined' ? globalThis : this, "
    js += json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    js += ");\n"
    OUT_JS.write_text(js, encoding="utf-8")
    (CITY_DIR / "city-stats.json").write_text(json.dumps(stats, ensure_ascii=False, indent=2), encoding="utf-8")
    print("ساخته شد:", OUT_JS, "| districts", len(districts), "| roads", stats["ways"], "| streets(catalog)", len(streets))
    print("stats", stats)


if __name__ == "__main__":
    main()
