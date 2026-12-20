#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""خواندن کاشی‌های ترافیک Google (زوم ۱۴) و ساخت شاخص ترافیک هر منطقهٔ تهران."""
from __future__ import annotations

import colorsys
import json
import math
import sys
from collections import Counter
from pathlib import Path

from PIL import Image
from shapely.geometry import Point, shape
from shapely.prepared import prep

ROOT = Path(__file__).resolve().parent.parent
CITY = ROOT / "data" / "city"
TILES = ROOT / "data" / "google-traffic-city" / "14"
OUT = ROOT / "js" / "tehran-city-traffic.js"
Z = 14
RADIUS = 2
FACTOR = {"green": 0.95, "yellow": 0.62, "orange": 0.42, "red": 0.28, "darkred": 0.16}


def classify(rgba):
    r, g, b, a = rgba
    if a < 15:
        return None
    h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
    hd = h * 360
    if 65 <= hd <= 175:
        return "green"
    if 35 <= hd < 65:
        return "yellow"
    if 15 <= hd < 35:
        return "orange"
    if hd < 15 or hd >= 340:
        return "darkred" if v < 0.5 else "red"
    return None


class Tiles:
    def __init__(self):
        self.cache = {}
        self.n = 2 ** Z

    def world(self, lat, lon):
        r = math.radians(lat)
        return ((lon + 180) / 360 * self.n * 256,
                (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * self.n * 256)

    def at(self, px, py):
        tx, ty = int(px // 256), int(py // 256)
        key = (tx, ty)
        if key not in self.cache:
            fn = TILES / f"{tx}_{ty}.png"
            self.cache[key] = Image.open(fn).convert("RGBA") if fn.exists() else None
        im = self.cache[key]
        if im is None or im.size != (256, 256):
            return None
        return im.getpixel((int(px - tx * 256), int(py - ty * 256)))

    def nearest(self, lat, lon):
        px, py = self.world(lat, lon)
        for radius in range(0, RADIUS + 1):
            hits = []
            for dy in range(-radius, radius + 1):
                for dx in range(-radius, radius + 1):
                    if max(abs(dx), abs(dy)) != radius:
                        continue
                    pixel = self.at(px + dx, py + dy)
                    if pixel:
                        c = classify(pixel)
                        if c:
                            hits.append(c)
            if hits:
                return Counter(hits).most_common(1)[0][0]
        return None


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    text = (ROOT / "js" / "tehran-city.js").read_text(encoding="utf-8")
    city = json.loads(text[text.index("this, ") + 6:text.rindex(");")])
    districts = city["districts"]
    polys = [prep(shape(d["geometry"])) for d in districts]
    areas = [d["area"] for d in districts]
    roads = json.loads((CITY / "osm-major-roads-tehran.json").read_text(encoding="utf-8"))["elements"]
    tiles = Tiles()
    stats = {str(area): {"samples": 0, "hits": 0, "sumFactor": 0.0, "colors": Counter()} for area in areas}
    total_hits = total_samples = 0
    for i, way in enumerate(roads):
        tags = way.get("tags", {}) or {}
        if not tags.get("highway"):
            continue
        geom = way.get("geometry") or []
        # هر چند رأس یکی برای سبک‌ماندن
        gcd = 2 if tags.get("highway") in ("motorway", "trunk", "primary") else 4
        for p in geom[::gcd]:
            lat, lon = p["lat"], p["lon"]
            pt = Point(lon, lat)
            area = None
            for j, pre in enumerate(polys):
                if pre.contains(pt):
                    area = areas[j]
                    break
            if area is None:
                continue
            st = stats[str(area)]
            st["samples"] += 1
            total_samples += 1
            cls = tiles.nearest(lat, lon)
            if cls:
                st["hits"] += 1
                st["sumFactor"] += FACTOR[cls]
                st["colors"][cls] += 1
                total_hits += 1

    out = {}
    for area, st in stats.items():
        hits = st["hits"]
        out[area] = {
            "samples": st["samples"],
            "hits": hits,
            "coverage": round(hits / st["samples"], 3) if st["samples"] else 0,
            "avgFactor": round(st["sumFactor"] / hits, 3) if hits else None,
            "index": round(st["sumFactor"] / hits * 100) if hits else None,
            "colors": dict(st["colors"]),
        }
    meta = json.loads((ROOT / "data" / "google-traffic-city" / "metadata.json").read_text(encoding="utf-8"))
    data = {"meta": {
        "source": "Google Maps traffic layer — citywide raster snapshot (zoom 14)",
        "fetchedAtUTC": meta.get("fetchedAtUTC"),
        "zoom": Z,
        "matchingRadiusPx": RADIUS,
        "apiKeyUsed": False,
        "totalSamples": total_samples,
        "totalColoredSamples": total_hits,
        "coverage": round(total_hits / total_samples, 3) if total_samples else 0,
        "method": "نمونه‌برداری رنگ لایهٔ ترافیک Google در امتداد راه‌های major؛ شاخص ۱۰۰=روان‌تر، ۱۶=سنگین‌تر (تقریبی).",
        "notes": "پوشش ترافیک Google برای همهٔ معابر یکسان نیست؛ شاخص هر منطقه از همان نمونه‌های رنگی محاسبه شده است.",
    }, "districts": out}
    js = "/* تولیدشده با tools/build_city_traffic.py — Google Maps traffic snapshot (zoom 14) */\n"
    js += "(function (root, data) {\n  if (typeof module === 'object' && module.exports) module.exports = data;\n  else root.TEHRAN_TRAFFIC = data;\n})(typeof globalThis !== 'undefined' ? globalThis : this, "
    js += json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ");\n"
    OUT.write_text(js, encoding="utf-8")
    (CITY / "tehran-traffic-districts.json").write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    print("total samples", total_samples, "hits", total_hits, "coverage", data["meta"]["coverage"])
    for d in districts:
        s = out[str(d["area"])]
        print(f"{d['area']:2d} {d['name']:10s} index {str(s['index']):>3s} cov {s['coverage']:.2f} threshold")
    print("wrote", OUT)


if __name__ == "__main__":
    main()
