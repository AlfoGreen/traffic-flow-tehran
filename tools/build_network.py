#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
ساخت شبکهٔ شبیه‌سازی از یک قطعهٔ واقعی OpenStreetMap در مرکز یوسف‌آباد تهران.

ورودی: data/osm-roads-yusefabad.json (خروجی Overpass API، فقط راه‌های خودرویی نام‌دار)
خروجی: js/real-network.js  (نودها، قطعه‌های راه، جهت‌های مجاز، رده و سرعت مجاز خیابان‌ها)

مراحل:
  1) فیلتر خیابان‌های منتخب و برچسب‌های highway
  2) ساخت گراف از گره‌های مشترک OSM و فشرده‌سازی زنجیره‌های بین تقاطع‌ها
  3) انتخاب بزرگ‌ترین مؤلفهٔ متصل
  4) ادغام قطعه‌های کوتاه‌تر از ۲۰ متر (تقاطع‌های خیلی نزدیک)
  5) محاسبهٔ جهت‌های مجاز (oneway)، درجه‌ها، دروازه‌های مرزی و آمار خیابان‌ها

اجرای مجدد (اختیاری):
    python tools/build_network.py
برای خواندن دوباره از Overpass به data/osm-roads-yusefabad.json نگاه کن؛
دادهٔ فعلی در تاریخ ۲۰۲۶-۱۲-۱۹ از Overpass گرفته شده است.
"""
from __future__ import annotations

import json
import math
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path
from shapely.geometry import Point, shape
from shapely.prepared import prep

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "data" / "osm-roads-yusefabad.json"
OUTPUT = ROOT / "js" / "real-network.js"

# کادر واقعی محله (مرکز یوسف‌آباد) — فقط برای انتخاب راه‌ها و محدودکردن دامنه
BBOX = (35.7280, 51.4028, 35.7352, 51.4115)
# برای شبکه‌های منطقه‌ای: یک شیء آماده‌شدهٔ shapely (یا None برای شبکهٔ فعلی یوسف‌آباد)
POLYGON = None
AREA = None
TITLE = None
NOTE = None
DISTRICT_MODE = False
SIGNAL_POINTS = None
HIGHWAY_CLASSES = {
    "motorway": ("arterial", 3),
    "motorway_link": ("collector", 2),
    "trunk": ("arterial", 3),
    "trunk_link": ("collector", 2),
    "primary": ("arterial", 3),
    "primary_link": ("collector", 2),
    "secondary": ("arterial", 3),
    "secondary_link": ("collector", 2),
    "tertiary": ("collector", 2),
    "tertiary_link": ("collector", 2),
    "residential": ("alley", 1),
    "unclassified": ("alley", 1),
    "living_street": ("alley", 1),
    "road": ("alley", 1),
}
CLASS_LABEL = {"arterial": "خیابان اصلی", "collector": "خیابان فرعی", "alley": "کوچه"}
CLASS_FALLBACK_LIMIT = {"arterial": 50, "collector": 40, "alley": 30}
CLASS_RANK = {"alley": 1, "collector": 2, "arterial": 3}
CLASS_FROM_RANK = {rank: name for name, rank in CLASS_RANK.items()}
SPEED_FACTOR_BY_CLASS = {"arterial": 1.0, "collector": 0.82, "alley": 0.62}

# نام‌های نمایشی و شناسه‌های پایدار. کلید تطبیق، نام OSM بدون فاصله/نیم‌فاصله است.
STREET_DEFS = [
    {
        "id": "asadabadi",
        "name": "خیابان سید جمال‌الدین اسدآبادی",
        "shortName": "اسدآبادی",
        "aliases": ["سید جمال الدین اسدآبادی", "سید جمال‌الدین اسدآبادی"],
    },
    {
        "id": "meydan-farhang",
        "name": "میدان فرهنگ",
        "shortName": "میدان فرهنگ",
        "aliases": ["میدان فرهنگ"],
    },
    {
        "id": "ebn-sina",
        "name": "خیابان ابن سینا",
        "shortName": "ابن سینا",
        "aliases": ["ابن سینا"],
    },
    {
        "id": "bistoon",
        "name": "خیابان بیستون",
        "shortName": "بیستون",
        "aliases": ["بیستون"],
    },
    {
        "id": "mahram",
        "name": "خیابان مهرام",
        "shortName": "مهرام",
        "aliases": ["مهرام"],
    },
    {
        "id": "abdolmajid-akbari",
        "name": "خیابان عبدالمجید اکبری",
        "shortName": "عبدالمجید اکبری",
        "aliases": ["عبدالمجید اکبری"],
    },
    {
        "id": "fazlollahi",
        "name": "خیابان فضل اللهی",
        "shortName": "فضل اللهی",
        "aliases": ["فضل الهی", "فضل اللهی"],
    },
    {
        "id": "ekhvan",
        "name": "خیابان اخوان",
        "shortName": "اخوان",
        "aliases": ["اخوان"],
    },
    {
        "id": "bist-o-nohom",
        "name": "کوچهٔ بیست و نهم",
        "shortName": "بیست و نهم",
        "aliases": ["بیست ونهم", "بیست و نهم"],
    },
    {
        "id": "bist-o-hashtom",
        "name": "کوچهٔ بیست و هشتم",
        "shortName": "بیست و هشتم",
        "aliases": ["بیست وهشتم", "بیست و هشتم"],
    },
    {
        "id": "bist-o-panjom",
        "name": "کوچهٔ بیست و پنجم",
        "shortName": "بیست و پنجم",
        "aliases": ["بیست وپنجم", "بیست و پنجم"],
    },
    {
        "id": "zeynali",
        "name": "خیابان زینالی",
        "shortName": "زینالی",
        "aliases": ["زینالی"],
    },
    {
        "id": "si-o-dovom",
        "name": "کوچهٔ سی و دوم",
        "shortName": "سی و دوم",
        "aliases": ["سی و دوم", "سی ودوم"],
    },
    {
        "id": "si-o-sevvom",
        "name": "کوچهٔ سی و سوم",
        "shortName": "سی و سوم",
        "aliases": ["سی و سوم", "سی وسوم"],
    },
    {
        "id": "gholamreza-elahi",
        "name": "خیابان غلامرضا الهی",
        "shortName": "غلامرضا الهی",
        "aliases": ["غلامرضا الهی"],
    },
]


def compact_name(value: str) -> str:
    value = (value or "").replace("ي", "ی").replace("ك", "ک").replace("ۀ", "ه")
    return re.sub(r"[\s\u200c\u200d\u200e\u200f]+", "", value).strip()


def parse_speed(value):
    if value is None:
        return None
    text = str(value).strip().lower()
    fa = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")
    text = text.translate(fa)
    m = re.search(r"\d+(?:\.\d+)?", text)
    if not m:
        return None
    speed = float(m.group(0))
    if "mph" in text:
        speed *= 1.60934
    return int(round(speed))


def round_pt(lat, lon):
    return (round(lat, 7), round(lon, 7))


def dist_m(a, b):
    """فاصلهٔ تقریبی دو نقطهٔ (lat, lon) بر حسب متر (تصویر استوانه‌ای محلی)."""
    lat0 = math.radians((a[0] + b[0]) / 2.0)
    return math.hypot((a[1] - b[1]) * math.cos(lat0) * 111320.0, (a[0] - b[0]) * 110540.0)


def seg_length(seg):
    return sum(dist_m(p, q) for p, q in zip(seg["pts"], seg["pts"][1:]))


def make_lookup():
    compact_to_def = {}
    for definition in STREET_DEFS:
        for alias in definition["aliases"]:
            compact_to_def[compact_name(alias)] = definition["id"]
    return compact_to_def


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    raw = json.loads(SOURCE.read_text(encoding="utf-8"))
    elements = raw.get("elements", [])
    ways_all = [w for w in elements if w.get("type") == "way"]
    compact_to_def = make_lookup()
    defs_by_id = {definition["id"]: definition for definition in STREET_DEFS}

    # ---------- ۱) انتخاب راه‌ها — همهٔ معابر قابل‌رانندگی همین کادر ----------
    minlat, minlon, maxlat, maxlon = BBOX
    selected_ways = []
    dynamic_counter = 0
    prefix_words = ("خیابان", "کوچه", "بلوار", "میدان", "بزرگراه", "آزادراه", "جاده", "پل", "تونل", "تقاطع", "شهرک", "مجتمع", "میدانگاه")
    for way in ways_all:
        tags = way.get("tags", {}) or {}
        highway = tags.get("highway")
        if highway not in HIGHWAY_CLASSES:
            continue
        name_raw = (tags.get("name") or "").strip()
        key = compact_name(name_raw)
        street_id = compact_to_def.get(key) if key else None
        geometry = way.get("geometry") or []
        if not geometry:
            continue
        if not any(minlat <= p["lat"] <= maxlat and minlon <= p["lon"] <= maxlon for p in geometry):
            continue
        if POLYGON is not None and not any(
            POLYGON.contains(Point(p["lon"], p["lat"])) for p in geometry
        ):
            continue
        if not street_id:
            if key:
                street_id = compact_to_def.get(key)
            if not street_id and name_raw:
                dynamic_counter += 1
                street_id = f"dyn{dynamic_counter:03d}"
                compact_to_def[key] = street_id
                display = name_raw if name_raw.startswith(prefix_words) else (
                    ("کوچهٔ " if HIGHWAY_CLASSES[highway][0] == "alley" else "خیابان ") + name_raw
                )
                defs_by_id[street_id] = {"id": street_id, "name": display, "shortName": name_raw, "aliases": [name_raw]}
            elif not street_id:
                street_id = f"unnamed-{way.get('id')}"
                defs_by_id[street_id] = {"id": street_id, "name": "معبر بدون نام", "shortName": "معبر بدون نام", "aliases": []}
        pts = [round_pt(p["lat"], p["lon"]) for p in geometry]
        ones = str(tags.get("oneway", "no") or "no").strip().lower()
        selected_ways.append({
            "id": way.get("id"),
            "streetId": street_id,
            "highway": highway,
            "roadClass": HIGHWAY_CLASSES[highway][0],
            "priority": HIGHWAY_CLASSES[highway][1],
            "pts": pts,
            "oneway": ones,
            "speed": parse_speed(tags.get("maxspeed")),
        })

    if not selected_ways:
        raise SystemExit("هیچ راهی برای شبکهٔ واقعی پیدا نشد.")

    # ---------- ۲) گراف اولیه روی گره‌های OSM ----------
    edges = {}

    def edge_key(a, b):
        return (a, b) if a <= b else (b, a)

    for way in selected_ways:
        pts = way["pts"]
        for a, b in zip(pts, pts[1:]):
            if a == b:
                continue
            key = edge_key(a, b)
            edge = edges.setdefault(key, {"a": key[0], "b": key[1], "allowed": set(), "names": set(), "classes": set(), "speeds": []})
            edge["allowed"].add((a, b))
            edge["names"].add(way["streetId"])
            edge["classes"].add(way["roadClass"])
            if way["speed"]:
                edge["speeds"].append(way["speed"])
            ones = way["oneway"]
            if ones in ("-1", "reverse"):
                edge["allowed"].discard((a, b))
                edge["allowed"].add((b, a))
            elif ones in ("yes", "true", "1"):
                pass
            else:
                edge["allowed"].add((b, a))

    adj = defaultdict(set)
    for a, b in edges:
        adj[a].add(b)
        adj[b].add(a)
    names_at = defaultdict(set)
    for edge in edges.values():
        names_at[edge["a"]].update(edge["names"])
        names_at[edge["b"]].update(edge["names"])

    # تقاطع: درجهٔ متفاوت از ۲ یا محل برخورد دو خیابان متفاوت
    junctions = {node for node in adj if len(adj[node]) != 2 or len(names_at[node]) > 1}

    def allows(u, v):
        return (u, v) in edges[edge_key(u, v)]["allowed"]

    # ---------- ۳) فشرده‌سازی زنجیره‌های بین تقاطع‌ها ----------
    seen_edges = set()
    segments = []
    for start in sorted(junctions):
        for nb in adj[start]:
            key = edge_key(start, nb)
            if key in seen_edges:
                continue
            seen_edges.add(key)
            pts = [start, nb]
            prev, cur = start, nb
            edge0 = edges[key]
            names = set(edge0["names"])
            classes = set(edge0["classes"])
            fwd_ok = allows(start, nb)
            rev_ok = allows(nb, start)
            while cur not in junctions:
                nxts = [x for x in adj[cur] if x != prev]
                if not nxts:
                    break
                nxt = nxts[0]
                key2 = edge_key(cur, nxt)
                if key2 in seen_edges:
                    break
                seen_edges.add(key2)
                edge2 = edges[key2]
                # نام قطعه: خیابانی با بالاترین رده (در تقاطع‌های نام‌دار، نام خیابان اصلی قطعه)
                names.update(edge2["names"])
                classes.update(edge2["classes"])
                fwd_ok = fwd_ok and allows(cur, nxt)
                rev_ok = rev_ok and allows(nxt, cur)
                pts.append(nxt)
                prev, cur = cur, nxt
            segments.append({
                "pts": pts,
                "names": names,
                "classes": classes,
                "allowFwd": fwd_ok,
                "allowRev": rev_ok,
            })

    # انتخاب بزرگ‌ترین مؤلفهٔ متصل (بر اساس همسایگی بدون جهت)
    undirected = defaultdict(set)
    for seg in segments:
        a, b = seg["pts"][0], seg["pts"][-1]
        undirected[a].add(b)
        undirected[b].add(a)
    visited = set()
    components = []
    for node in undirected:
        if node in visited:
            continue
        stack = [node]
        visited.add(node)
        comp = []
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for nb in undirected[cur]:
                if nb not in visited:
                    visited.add(nb)
                    stack.append(nb)
        components.append(comp)
    components.sort(key=len, reverse=True)
    main_component = set(components[0])
    segments = [s for s in segments if s["pts"][0] in main_component and s["pts"][-1] in main_component]

    # ---------- ۴) ادغام قطعه‌های خیلی کوتاه (تقاطع‌های نزدیک‌تر از ۲۰ متر) ----------
    parent = {node: node for node in main_component}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    for seg in segments:
        if seg_length(seg) < 20.0:
            union(seg["pts"][0], seg["pts"][-1])

    groups = defaultdict(list)
    for node in main_component:
        groups[find(node)].append(node)
    representative = {
        gid: (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))
        for gid, pts in groups.items()
    }

    contracted = []
    for seg in segments:
        a, b = find(seg["pts"][0]), find(seg["pts"][-1])
        if a == b:
            continue
        pts = [representative[a]] + seg["pts"][1:-1] + [representative[b]]
        contracted.append({
            "a": a, "b": b, "pts": pts,
            "allowFwd": seg["allowFwd"], "allowRev": seg["allowRev"],
            "names": set(seg["names"]), "classes": set(seg["classes"]),
        })

    # حذف مؤلفه‌های تکی و مرتب‌سازی پایدار
    contracted.sort(key=lambda s: (min(s["a"], s["b"]), max(s["a"], s["b"]), tuple(s["pts"][0])))
    node_keys = sorted({p for s in contracted for p in (s["a"], s["b"])})
    node_index = {key: f"n{i}" for i, key in enumerate(node_keys)}

    degree = Counter()
    for seg in contracted:
        degree[seg["a"]] += 1
        degree[seg["b"]] += 1

    # ---------- ۵) آمار خیابان‌ها ----------
    street_usage = defaultdict(lambda: {"segments": 0, "length": 0.0, "classes": [], "speeds": []})
    for way in selected_ways:
        street_id = way["streetId"]
        street_usage[street_id]["classes"].append(way["roadClass"])
        if way["speed"]:
            street_usage[street_id]["speeds"].append(way["speed"])

    # ردهٔ هر خیابان = بالاترین ردهٔ راه‌های همان خیابان؛ سرعت = رایج‌ترین maxspeed OSM
    street_meta = {}
    for street_id, definition in defs_by_id.items():
        usage = street_usage[street_id]
        if not usage["classes"]:
            continue
        class_rank = max(way["priority"] for way in selected_ways if way["streetId"] == street_id)
        road_class = CLASS_FROM_RANK[class_rank]
        speeds = usage["speeds"]
        if speeds:
            # اگر چند مقدار بود، نزدیک‌ترین به میانه
            speeds_sorted = sorted(speeds)
            limit = speeds_sorted[len(speeds_sorted) // 2]
        else:
            limit = CLASS_FALLBACK_LIMIT[road_class]
        street_meta[street_id] = {
            "id": street_id,
            "name": definition["name"],
            "shortName": definition["shortName"],
            "roadClass": road_class,
            "defaultLimitKmh": int(limit),
            "osmClasses": sorted(set(usage["classes"])),
            "limitSource": "OpenStreetMap maxspeed" if speeds else "پیش‌فرض رده (بدون maxspeed)",
        }

    # قطعه‌ها با انتخاب نام اصلی: بالاترین رده و سپس شناسهٔ خیابان
    segments_out = []
    for i, seg in enumerate(contracted):
        natural_names = sorted(seg["names"], key=lambda sid: (-CLASS_RANK[street_meta[sid]["roadClass"]], sid))
        street_id = natural_names[0]
        road_class = street_meta[street_id]["roadClass"]
        street_meta[street_id]["segmentCount"] = street_meta[street_id].get("segmentCount", 0) + 1
        street_meta[street_id]["lengthM"] = round(street_meta[street_id].get("lengthM", 0) + seg_length(seg), 1)
        segments_out.append({
            "id": f"seg{i}",
            "from": node_index[seg["a"]],
            "to": node_index[seg["b"]],
            "streetId": street_id,
            "allowFwd": bool(seg["allowFwd"]),
            "allowRev": bool(seg["allowRev"]),
            "points": [[round(lat, 7), round(lon, 7)] for lat, lon in seg["pts"]],
        })

    # ---------- ۶) خروجی ----------
    nodes_out = []
    latitudes = []
    longitudes = []
    for key in node_keys:
        node_id = node_index[key]
        lat, lon = representative[key]
        latitudes.append(lat)
        longitudes.append(lon)
        nodes_out.append({
            "id": node_id,
            "lat": round(lat, 7),
            "lon": round(lon, 7),
            "kind": "actual" if degree[key] >= 2 else "virtual",
            "degree": degree[key],
        })

    # چراغ‌دارها: از گره‌های واقعی highway=traffic_signals در OpenStreetMap.
    # هر نقطهٔ چراغ به نزدیک‌ترین گرهٔ واقعی شبکه (حداکثر ۲۵ متر) متصل می‌شود.
    # اگر فهرست OSM در دسترس نباشد، به گزینهٔ قدیمیِ مبتنی بر ردهٔ راه برمی‌گردیم.
    streets_at_node = defaultdict(set)
    for seg in segments_out:
        streets_at_node[seg["from"]].add(seg["streetId"])
        streets_at_node[seg["to"]].add(seg["streetId"])
    for node in nodes_out:
        node["hasSignal"] = False
    signal_ids = []
    if SIGNAL_POINTS:
        actual_nodes = [node for node in nodes_out if node["kind"] == "actual"]
        max_lat = max(node["lat"] for node in actual_nodes)
        min_lat = min(node["lat"] for node in actual_nodes)
        max_lon = max(node["lon"] for node in actual_nodes)
        min_lon = min(node["lon"] for node in actual_nodes)
        cos_lat = math.cos(math.radians((max_lat + min_lat) / 2))
        for lat, lon in SIGNAL_POINTS:
            if not (min_lat - 0.001 <= lat <= max_lat + 0.001 and min_lon - 0.001 <= lon <= max_lon + 0.001):
                continue
            best = None
            best_d = 1e9
            for node in actual_nodes:
                d = math.hypot((node["lat"] - lat) * 110540, (node["lon"] - lon) * 111320 * cos_lat)
                if d < best_d:
                    best_d = d
                    best = node
            if best and best_d <= 25 and not best["hasSignal"]:
                best["hasSignal"] = True
                signal_ids.append(best["id"])
    if (not SIGNAL_POINTS) or (not signal_ids and not DISTRICT_MODE):
        for node in nodes_out:
            if node["kind"] != "actual":
                continue
            major_count = sum(
                1 for street_id in streets_at_node[node["id"]]
                if street_meta[street_id]["roadClass"] in ("arterial", "collector")
            )
            node["hasSignal"] = major_count >= 2
            if node["hasSignal"]:
                signal_ids.append(node["id"])

    streets_out = []
    order = {"arterial": 0, "collector": 1, "alley": 2}
    # محور اصلی هر خیابان (شمالی–جنوبی یا شرقی–غربی) برای سناریوی یک‌طرفه‌کردن
    street_extents = {}
    for seg in segments_out:
        street_id = seg["streetId"]
        ext = street_extents.setdefault(street_id, [90.0, 180.0, -90.0, -180.0])
        for lat, lon in seg["points"]:
            ext[0] = min(ext[0], lat)
            ext[1] = min(ext[1], lon)
            ext[2] = max(ext[2], lat)
            ext[3] = max(ext[3], lon)
    for street_id, (south, west, north, east) in street_extents.items():
        lat_span = north - south
        lon_span = (east - west) * math.cos(math.radians((south + north) / 2))
        street_meta[street_id]["axis"] = "ns" if lat_span >= lon_span else "ew"
    for street_id, meta in street_meta.items():
        if meta.get("segmentCount", 0) <= 0:
            continue
        streets_out.append({
            "id": meta["id"],
            "name": meta["name"],
            "shortName": meta["shortName"],
            "roadClass": meta["roadClass"],
            "defaultLimitKmh": meta["defaultLimitKmh"],
            "segmentCount": meta["segmentCount"],
            "lengthM": meta["lengthM"],
            "limitSource": meta["limitSource"],
            "axis": meta.get("axis", "ew"),
        })
    streets_out.sort(key=lambda s: (order[s["roadClass"]], s["defaultLimitKmh"] * -1, s["name"]))

    actual_nodes = sum(1 for n in nodes_out if n["kind"] == "actual")
    virtual_nodes = sum(1 for n in nodes_out if n["kind"] == "virtual")
    # دروازه‌های ورود: یال‌های جهت‌داری که از گرهٔ مجازی می‌آیند
    entry_gates = 0
    exit_gates = 0
    for seg in segments_out:
        from_is_virtual = nodes_out[int(seg["from"][1:])]["kind"] == "virtual"
        to_is_virtual = nodes_out[int(seg["to"][1:])]["kind"] == "virtual"
        if from_is_virtual and seg["allowFwd"]:
            entry_gates += 1
        if from_is_virtual and seg["allowRev"]:
            exit_gates += 1
        if to_is_virtual and seg["allowRev"]:
            entry_gates += 1
        if to_is_virtual and seg["allowFwd"]:
            exit_gates += 1

    bounds = [min(latitudes), min(longitudes), max(latitudes), max(longitudes)]
    center = [sum(latitudes) / len(latitudes), sum(longitudes) / len(longitudes)]

    data = {
        "meta": {
            "title": "یوسف‌آباد، تهران",
            "subtitle": "شبکهٔ واقعی برگرفته از OpenStreetMap",
            "source": "OpenStreetMap contributors",
            "license": "ODbL 1.0",
            "sourceUrl": "https://www.openstreetmap.org/copyright",
            "dataTimestamp": raw.get("osm3s", {}).get("timestamp_osm_base"),
            "generatedBy": "tools/build_network.py",
            "selectionBBox": list(BBOX),
            "networkBounds": bounds,
            "center": center,
            "note": "همهٔ معابر قابل‌رانندگی کادر مرکزی یوسف‌آباد (پس از انتخاب بزرگ‌ترین مؤلفهٔ متصل) فعال‌اند؛ یک‌طرفه‌ها از تگ oneway گرفته شده‌اند.",
            "signalSource": ("گره‌های highway=traffic_signals ثبت‌شده در OpenStreetMap (تطبیق تا ۲۵ متر با گرهٔ تقاطع). OSM نیز ممکن است کامل نباشد؛ این فهرست نیازمند تأیید میدانی است." if (SIGNAL_POINTS and (signal_ids or DISTRICT_MODE)) else "OSM در این محدوده هیچ گرهٔ highway=traffic_signals ندارد؛ چراغ‌ها فقط در تقاطع‌هایی قرار گرفته‌اند که دست‌کم دو خیابان اصلی/فرعی در آن‌ها به هم می‌رسند (گزینش محافظه‌کارانه، نیازمند تأیید میدانی)."),
        },
        "streets": streets_out,
        "nodes": nodes_out,
        "segments": segments_out,
        "stats": {
            "actualNodes": actual_nodes,
            "virtualNodes": virtual_nodes,
            "segments": len(segments_out),
            "streets": len(streets_out),
            "entryGates": entry_gates,
            "exitGates": exit_gates,
            "totalLengthM": round(sum(s["lengthM"] for s in streets_out), 1),
            "onewaySegments": sum(1 for s in segments_out if s["allowFwd"] != s["allowRev"]),
            "twoWaySegments": sum(1 for s in segments_out if s["allowFwd"] and s["allowRev"]),
            "signals": len(signal_ids),
        },
        "signals": signal_ids,
        "roadClasses": {
            "arterial": {"label": "خیابان اصلی", "shortLabel": "اصلی", "rank": 3, "widthM": 12.0, "laneOffsetM": 1.8, "gateWeight": 1.35, "nodeRadiusM": 8.0, "casingM": 3.0, "color": "#d99a2b"},
            "collector": {"label": "خیابان فرعی", "shortLabel": "فرعی", "rank": 2, "widthM": 8.5, "laneOffsetM": 1.6, "gateWeight": 1.0, "nodeRadiusM": 6.0, "casingM": 2.2, "color": "#e5e2d8"},
            "alley": {"label": "کوچه", "shortLabel": "کوچه", "rank": 1, "widthM": 5.2, "laneOffsetM": 1.25, "gateWeight": 0.45, "nodeRadiusM": 4.0, "casingM": 1.6, "color": "#efede6"},
        },
    }

    if AREA is not None:
        data["meta"]["area"] = AREA
    if TITLE:
        data["meta"]["title"] = TITLE
    if NOTE:
        data["meta"]["note"] = NOTE
    if DISTRICT_MODE:
        # تقاضای منطقه‌ای متناسب با طول شبکه؛ سقف ۱۸ برابر برای جلوگیری از بار سنگین
        scale = min(18.0, max(4.0, data["stats"]["totalLengthM"] / 21195.2))
        data["meta"]["demandScale"] = round(scale, 1)

    js = "/* تولیدشده با tools/build_network.py — دادهٔ واقعی OpenStreetMap (ODbL) */\n"
    js += "(function (root, data) {\n"
    js += "  if (typeof module === 'object' && module.exports) module.exports = data;\n"
    js += "  else root.REAL_NETWORK = data;\n"
    js += "})(typeof globalThis !== 'undefined' ? globalThis : this, "
    js += json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    js += ");\n"
    OUTPUT.write_text(js, encoding="utf-8")

    print("شبکه ساخته شد:", OUTPUT)
    print(json.dumps(data["stats"], ensure_ascii=False, indent=2))
    print("مرز شبکه:", [round(x, 5) for x in bounds])
    print("مرکز:", [round(x, 6) for x in center])
    for street in streets_out:
        print(f"  {street['roadClass']:9s} | {street['defaultLimitKmh']:2d} km/h | {street['segmentCount']:2d} قطعه | {street['lengthM']:5.0f} متر | {street['name']}")

if __name__ == "__main__":
    main()
