"""Build data/bikeshare_hello.json: HELLO CYCLING ports in the Tokyo area (id, name, lat, lon).

HELLO CYCLING's nationwide station list is about 8 MB, too big to load on a phone, so the ports in the
Tokyo-area bbox are cut out here. Bike availability is fetched live in the app (station_status, ~120 KB gzip).
Docomo bike share (Tokyo) is small enough to load live.

Source: 公共交通オープンデータセンター, HELLO CYCLING (OpenStreet) GBFS, CC BY 4.0 / ODC-BY 1.0 / ODbL 1.0.
Usage: python tools/build_bikeshare.py
"""
import json
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "bikeshare_hello.json"
URL = "https://api-public.odpt.org/api/v4/gbfs/hellocycling/station_information.json"
BBOX = (34.85, 138.9, 36.3, 140.95)  # south, west, north, east


def main():
    req = urllib.request.Request(URL, headers={"User-Agent": "ride-or-awalk-build/0.1"})
    data = json.load(urllib.request.urlopen(req, timeout=120))
    s, w, n, e = BBOX
    ports = [
        [st["station_id"], st["name"], round(st["lat"], 6), round(st["lon"], 6)]
        for st in data["data"]["stations"]
        if s <= st["lat"] <= n and w <= st["lon"] <= e
    ]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    json.dump({
        "meta": {
            "source": "公共交通オープンデータセンター / HELLO CYCLING (OpenStreet) GBFS station_information",
            "license": "CC BY 4.0 / ODC-BY 1.0 / ODbL 1.0",
            "last_updated": data.get("last_updated"),
        },
        "ports": ports,
    }, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(f"ports {len(ports)}, size {OUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
