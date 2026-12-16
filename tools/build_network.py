"""Build data/network.json (stations + service patterns) from OpenStreetMap route relations.

Input (downloaded beforehand into work/raw/):
  osm_routes_body.json  -- Overpass: route relations (train/subway/light_rail/monorail) in the Tokyo-area bbox
  osm_route_nodes.json  -- node members of those relations (stops/platforms) with tags and coordinates

Output:
  data/network.json     -- derived from OpenStreetMap data (c) OpenStreetMap contributors, ODbL 1.0

Usage: python tools/build_network.py
"""
import json
import math
import re
import unicodedata
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "work" / "raw"
OUT = ROOT / "data" / "network.json"

# Stops with the same name closer than this are treated as one station.
SAME_STATION_M = 600

# Services that need an extra limited-express/reserved-seat ticket, plus amusement rides.
# Matched against the first token of the relation name (split on space, brackets and colons).
EXCLUDE_FIRST_TOKENS = {
    "JRさざなみ", "JR成田エクスプレス", "S-Train", "TJライナー", "あさま", "あずさ", "えのしま", "かがやき",
    "きぬがわ列車", "こだま", "こまち", "さがみ", "しおさい", "たにがわ", "ちちぶ", "つばさ", "とき",
    "なすの列車", "のぞみ", "はくたか", "はこね", "はやて", "はやぶさ", "ひたち", "ふじさん", "やまびこ",
    "スーパーはこね", "京成スカイライナー", "小江戸", "拝島ライナー", "日光列車", "東北新幹線", "踊り子",
    "ロムニー鉄道", "エコーリフト",
}
EXCLUDE_SUBSTRINGS = ["新幹線", "シテイライナー"]


def is_excluded(name):
    first = re.split(r"[ (（:：]", name or "")[0]
    return first in EXCLUDE_FIRST_TOKENS or any(s in (name or "") for s in EXCLUDE_SUBSTRINGS)


# Operator name variants in OSM -> one canonical name.
OPERATOR_ALIASES = [
    ("東日本旅客鉄道", "JR東日本"), ("JR東日本", "JR東日本"), ("JR East", "JR東日本"),
    ("東海旅客鉄道", "JR東海"),
    ("東京地下鉄", "東京メトロ"), ("東京メトロ", "東京メトロ"), ("Tokyo Metro", "東京メトロ"),
    ("東京都交通局", "都営"),
    ("京浜急行", "京急"), ("京急", "京急"),
    ("東京臨海高速鉄道", "りんかい線"),
    ("東京モノレール", "東京モノレール"),
    ("Seibu", "西武"), ("西武", "西武"),
    ("Tokyo Tama Intercity Monorail", "多摩モノレール"), ("多摩都市モノレール", "多摩モノレール"),
    ("Saitama New Urban Transit", "ニューシャトル"),
]


def canon_operator(op):
    if not op:
        return None
    for key, name in OPERATOR_ALIASES:
        if key in op:
            return name
    return re.sub(r"株式会社|\s", "", op) or None


def norm_name(s):
    return unicodedata.normalize("NFKC", s or "").replace(" ", "").strip()


def dist_m(a_lat, a_lon, b_lat, b_lon):
    r = 6371000.0
    p1, p2 = math.radians(a_lat), math.radians(b_lat)
    dp, dl = p2 - p1, math.radians(b_lon - a_lon)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def parse_interval(v):
    """OSM interval tag ('00:05', '5', '5-10', '00:05-00:10') -> minutes (first value) or None."""
    if not v:
        return None
    first = re.split(r"[-;,]", v.strip())[0].strip()
    m = re.fullmatch(r"(\d{1,2}):(\d{2})(?::\d{2})?", first)
    if m:
        return int(m.group(1)) * 60 + int(m.group(2))
    if first.isdigit():
        return int(first)
    return None


def main():
    rels = json.load(open(RAW / "osm_routes_body.json", encoding="utf-8"))["elements"]
    nodes = {n["id"]: n for n in json.load(open(RAW / "osm_route_nodes.json", encoding="utf-8"))}

    # 1. ordered stop nodes per relation
    rel_stops = {}
    for r in rels:
        if is_excluded(r["tags"].get("name")):
            continue
        seq = [m["ref"] for m in r["members"]
               if m["type"] == "node" and m["role"].startswith("stop") and m["ref"] in nodes
               and nodes[m["ref"]].get("tags", {}).get("name")]
        if len(seq) >= 2:
            rel_stops[r["id"]] = seq

    # 2. cluster stop nodes into stations (same name, within SAME_STATION_M)
    by_name = defaultdict(list)
    for nid in {n for seq in rel_stops.values() for n in seq}:
        by_name[norm_name(nodes[nid]["tags"]["name"])].append(nid)
    stations, node_station = [], {}
    for name, nids in sorted(by_name.items()):
        clusters = []  # each: list of node ids
        for nid in nids:
            n = nodes[nid]
            hit = None
            for c in clusters:
                if any(dist_m(n["lat"], n["lon"], nodes[o]["lat"], nodes[o]["lon"]) <= SAME_STATION_M for o in c):
                    hit = c
                    break
            if hit is None:
                clusters.append([nid])
            else:
                hit.append(nid)
        for c in clusters:
            sid = len(stations)
            lat = sum(nodes[i]["lat"] for i in c) / len(c)
            lon = sum(nodes[i]["lon"] for i in c) / len(c)
            stations.append({"id": sid, "name": name, "lat": round(lat, 6), "lon": round(lon, 6)})
            for i in c:
                node_station[i] = sid

    # 3. service patterns
    patterns = []
    for r in rels:
        if r["id"] not in rel_stops:
            continue
        t = r["tags"]
        rel_ops = [canon_operator(o) for o in (t.get("operator") or "").split(";") if o.strip()]
        st, ops = [], []
        for nid in rel_stops[r["id"]]:
            sid = node_station[nid]
            if st and st[-1] == sid:
                continue
            st.append(sid)
            op = canon_operator(nodes[nid].get("tags", {}).get("operator"))
            ops.append(op or (rel_ops[0] if len(rel_ops) == 1 else None))
        if len(st) < 2:
            continue
        patterns.append({
            "id": len(patterns),
            "osm": r["id"],
            "name": t.get("name") or t.get("ref") or "?",
            "type": t.get("route"),
            "operators": sorted({o for o in rel_ops if o}),
            "interval": parse_interval(t.get("interval")),
            "colour": t.get("colour"),
            "stops": st,
            "stopOps": ops,
        })

    # Some lines are mapped in one direction only (e.g. 埼京線 大崎→大宮 exists, 大宮→大崎 does not).
    # Add the reverse of any pattern whose reverse is missing.
    seqs = {tuple(p["stops"]) for p in patterns}
    for p in list(patterns):
        rev = tuple(reversed(p["stops"]))
        if rev in seqs:
            continue
        seqs.add(rev)
        patterns.append({**p, "id": len(patterns), "name": p["name"] + " (逆向きを補完)",
                         "stops": list(rev), "stopOps": list(reversed(p["stopOps"])), "reversed": True})

    used = {s for p in patterns for s in p["stops"]}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    json.dump({
        "meta": {
            "source": "Derived from OpenStreetMap data (c) OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright)",
            "relations": len(rels),
        },
        "stations": stations,
        "patterns": patterns,
    }, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(f"stations {len(stations)} (used {len(used)}), patterns {len(patterns)}, size {OUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
