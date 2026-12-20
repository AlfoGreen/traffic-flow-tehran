#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
ساخت دادهٔ ترافیک از اسنپ‌شات کاشی‌های لایهٔ ترافیک Google Maps.

ورودی‌ها:
    data/google-traffic/17/{x}_{y}.png      کاشی‌های لایهٔ ترافیک (زوم ۱۷)
    data/google-traffic/metadata.json       زمان و دامنهٔ اسنپ‌شات
    data/google-traffic/link-samples.json   نقاط نمونهٔ لینک‌ها (tools/export_link_samples.js)
خروجی:
    js/google-traffic.js                    ضریب سرعت تقریبی برای لینک‌ها و خیابان‌ها

روش:
  * کاشی‌های ترافیک Google فقط رنگ دارند (سبز/زرد/نارنجی/قرمز/زرشکی) و عدد سرعت
    منتشر نمی‌کنند. این اسکریپت رنگِ نزدیک‌ترین پیکسل ترافیک را در امتداد هر لینک
    می‌خواند و به یک «ضریب سرعت مطلوب» تقریبی تبدیل می‌کند.
  * برای لینک‌هایی که دست‌کم دو نمونهٔ رنگی دارند از میانگین همان لینک استفاده
    می‌شود. برای سایر لینک‌های همان خیابان (اگر کل خیابان دست‌کم ۵ نمونهٔ رنگی
    داشته باشد) از میانگین خیابان استفاده می‌شود. خیابان‌های بدون پوشش، ضریبی
    نمی‌گیرند و رفتار پیش‌فرض موتور را دارند.

اجرا:
    node tools/export_link_samples.js
    python tools/build_google_traffic.py
"""
from __future__ import annotations

import json
import math
import sys
from collections import Counter
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
TRAFFIC_DIR = ROOT / "data" / "google-traffic"
OUTPUT = ROOT / "js" / "google-traffic.js"

# نمرهٔ تقریبی هر رنگ: ۱ یعنی بدون افت نسبت به سرعت مجاز.
# Google Maps عدد سرعت منتشر نمی‌کند؛ این ضرایب «تقریبی/مدل‌سازی» هستند.
FACTOR_BY_CLASS = {
    "green": 0.95,    # روان
    "yellow": 0.62,   # کند
    "orange": 0.42,   # سنگین
    "red": 0.28,      # بسیار کند
    "darkred": 0.16,  # قفل/گیر
}
LABEL_BY_CLASS = {
    "green": "روان",
    "yellow": "کند",
    "orange": "سنگین",
    "red": "بسیار کند",
    "darkred": "گیر",
    "mixed": "ترکیبی",
}

MATCH_RADIUS_PX = 4
LINK_MIN_HITS = 2
STREET_MIN_HITS = 5


def load_network():
    text = (ROOT / "js" / "real-network.js").read_text(encoding="utf-8")
    start = text.index("this, ") + len("this, ")
    end = text.rindex(");")
    return json.loads(text[start:end])


def classify_rgba(pixel):
    r, g, b, a = pixel
    if a < 15:
        return None
    # RGB -> hue (بدون کتابخانهٔ رنگ؛ کافی است)
    mx = max(r, g, b)
    mn = min(r, g, b)
    if mx == mn:
        return None
    delta = mx - mn
    if mx == r:
        h = ((g - b) / delta) % 6
    elif mx == g:
        h = (b - r) / delta + 2
    else:
        h = (r - g) / delta + 4
    hue = h * 60
    value = mx / 255.0
    if 65 <= hue <= 175:
        return "green"
    if 35 <= hue < 65:
        return "yellow"
    if 15 <= hue < 35:
        return "orange"
    if hue < 15 or hue >= 340:
        return "darkred" if value < 0.5 else "red"
    return None


class TrafficTiles:
    def __init__(self, zoom):
        self.zoom = zoom
        self.cache = {}
        self.n = 2 ** zoom

    def world_px(self, lat, lon):
        lat_r = math.radians(lat)
        x = (lon + 180.0) / 360.0 * self.n * 256.0
        y = (1.0 - math.log(math.tan(lat_r) + 1.0 / math.cos(lat_r)) / math.pi) / 2.0 * self.n * 256.0
        return x, y

    def pixel(self, px, py):
        tx = int(px // 256)
        ty = int(py // 256)
        key = (tx, ty)
        if key not in self.cache:
            fn = TRAFFIC_DIR / str(self.zoom) / f"{tx}_{ty}.png"
            self.cache[key] = None
            if fn.exists():
                try:
                    self.cache[key] = Image.open(fn).convert("RGBA")
                except Exception:
                    self.cache[key] = None
        im = self.cache[key]
        if im is None:
            return None
        return im.getpixel((int(px - tx * 256), int(py - ty * 256)))

    def nearest_color(self, px, py, max_radius=MATCH_RADIUS_PX):
        for radius in range(0, max_radius + 1):
            colors = []
            for dy in range(-radius, radius + 1):
                for dx in range(-radius, radius + 1):
                    if max(abs(dx), abs(dy)) != radius:
                        continue
                    p = self.pixel(px + dx, py + dy)
                    if p is not None:
                        cls = classify_rgba(p)
                        if cls:
                            colors.append(cls)
            if colors:
                return Counter(colors).most_common(1)[0][0], radius
        return None, None


def round3(value):
    return round(float(value), 3)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    network = load_network()
    metadata = json.loads((TRAFFIC_DIR / "metadata.json").read_text(encoding="utf-8"))
    samples_doc = json.loads((TRAFFIC_DIR / "link-samples.json").read_text(encoding="utf-8"))
    links = samples_doc["links"]
    zoom = int(metadata["zoom"])
    tiles = TrafficTiles(zoom)

    # ---------- نمونه‌خوانی رنگ‌ها برای هر لینک ----------
    link_analysis = []
    for rec in links:
        colors = []
        distances = []
        for lat, lon in rec["samples"]:
            px, py = tiles.world_px(lat, lon)
            cls, dist = tiles.nearest_color(px, py)
            if cls:
                colors.append(cls)
                distances.append(dist)
        counts = Counter(colors)
        link_analysis.append({
            "id": rec["id"],
            "streetId": rec["streetId"],
            "samples": len(rec["samples"]),
            "hits": len(colors),
            "colors": dict(counts),
            "avgDistancePx": round3(sum(distances) / len(distances)) if distances else None,
        })

    # ---------- میانگین خیابان ----------
    by_street = {}
    for rec in links:
        by_street.setdefault(rec["streetId"], [])
    for analysis in link_analysis:
        by_street[analysis["streetId"]].append(analysis)

    streets = {}
    for street_id, items in by_street.items():
        colors = Counter()
        samples_total = 0
        hits_total = 0
        for item in items:
            colors.update(item["colors"])
            samples_total += item["samples"]
            hits_total += item["hits"]
        if hits_total < STREET_MIN_HITS:
            continue
        weighted = sum(FACTOR_BY_CLASS[k] * v for k, v in colors.items()) / hits_total
        dominant, dominant_count = colors.most_common(1)[0]
        label_class = dominant if dominant_count / hits_total >= 0.6 else "mixed"
        streets[street_id] = {
            "class": label_class,
            "label": LABEL_BY_CLASS[label_class],
            "factor": round3(weighted),
            "hits": hits_total,
            "samples": samples_total,
            "coverage": round3(hits_total / samples_total),
            "colors": dict(colors),
            "linkCount": len(items),
        }

    # ---------- ضریب هر لینک ----------
    links_out = {}
    for analysis in link_analysis:
        street = streets.get(analysis["streetId"])
        if analysis["hits"] >= LINK_MIN_HITS:
            colors = analysis["colors"]
            weighted = sum(FACTOR_BY_CLASS[k] * v for k, v in colors.items()) / analysis["hits"]
            dominant, dominant_count = Counter(colors).most_common(1)[0]
            label_class = dominant if dominant_count / analysis["hits"] >= 0.6 else "mixed"
            links_out[analysis["id"]] = {
                "class": label_class,
                "label": LABEL_BY_CLASS[label_class],
                "factor": round3(weighted),
                "hits": analysis["hits"],
                "samples": analysis["samples"],
                "coverage": round3(analysis["hits"] / analysis["samples"]),
                "source": "link",
            }
        elif street is not None:
            links_out[analysis["id"]] = {
                "class": street["class"],
                "label": street["label"],
                "factor": street["factor"],
                "hits": analysis["hits"],
                "samples": analysis["samples"],
                "coverage": round3(analysis["hits"] / analysis["samples"]),
                "source": "street",
            }

    total_hits = sum(a["hits"] for a in link_analysis)
    total_samples = sum(a["samples"] for a in link_analysis)
    covered_streets = len(streets)
    covered_links = len(links_out)
    palette = {
        key: {
            "label": LABEL_BY_CLASS[key],
            "factor": factor,
            "description": "ضریب تقریبی سرعت مطلوب نسبت به سرعت مجاز؛ Google Maps عدد سرعت منتشر نمی‌کند.",
        }
        for key, factor in FACTOR_BY_CLASS.items()
    }
    palette["mixed"] = {"label": LABEL_BY_CLASS["mixed"], "factor": None, "description": "میانگین رنگ‌های مختلف در یک لینک/خیابان."}

    data = {
        "meta": {
            "source": "Google Maps traffic layer (رنگ‌های کاشی‌های ترافیک)",
            "sourceAttribution": "© Google Maps",
            "fetchedAtUTC": metadata.get("fetchedAtUTC"),
            "fetchedAtTehran": metadata.get("fetchedAtTehran"),
            "tileZoom": zoom,
            "matchingRadiusPx": MATCH_RADIUS_PX,
            "linkMinHits": LINK_MIN_HITS,
            "streetMinHits": STREET_MIN_HITS,
            "method": "نمونه‌برداری رنگ نزدیک‌ترین پیکسل ترافیک در امتداد هر لینک جهت‌دار (بدون API)؛ تبدیل رنگ به ضریب سرعت تقریبی.",
            "totalLinkSamples": total_samples,
            "totalColoredSamples": total_hits,
            "coveredLinks": covered_links,
            "totalLinks": len(links),
            "coveredStreets": covered_streets,
            "totalStreets": len(network["streets"]),
            "notes": [
                "Google Maps سرعت عددی منتشر نمی‌کند؛ ضرایب از رنگ لایهٔ ترافیک تخمین زده شده‌اند.",
                "پوشش لایهٔ ترافیک Google در این محدوده کامل نیست؛ خیابان‌های بدون داده رفتار پیش‌فرض موتور را دارند.",
                "این اسنپ‌شات در یک زمان مشخص است و دادهٔ زندهٔ لحظه‌ای نیست.",
            ],
        },
        "palette": palette,
        "links": links_out,
        "streets": streets,
        "analysis": link_analysis,
    }

    js = "/* تولیدشده با tools/build_google_traffic.py — اسنپ‌شات لایهٔ ترافیک Google Maps (بدون API) */\n"
    js += "(function (root, data) {\n"
    js += "  if (typeof module === 'object' && module.exports) module.exports = data;\n"
    js += "  else root.GOOGLE_TRAFFIC = data;\n"
    js += "})(typeof globalThis !== 'undefined' ? globalThis : this, "
    js += json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    js += ");\n"
    OUTPUT.write_text(js, encoding="utf-8")

    # گزارش خوانا برای بازبینی/اشکال‌زدایی
    report = {
        "meta": {k: v for k, v in data["meta"].items() if k != "notes"},
        "streets": streets,
        "links": links_out,
    }
    (TRAFFIC_DIR / "analysis.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    print("ساخته شد:", OUTPUT)
    print(f"نمونه‌های رنگی: {total_hits}/{total_samples}؛ لینک‌های دارای ضریب: {covered_links}/{len(links)}؛ خیابان‌های دارای داده: {covered_streets}/{len(network['streets'])}")
    for street_id, st in streets.items():
        print(f"  {street_id:22s} factor {st['factor']:.2f} | {st['label']:10s} | hits {st['hits']:2d}/{st['samples']:2d} | colors {st['colors']}")
    missing = [s["id"] for s in network["streets"] if s["id"] not in streets]
    print("بدون داده:", " | ".join(missing))


if __name__ == "__main__":
    main()
