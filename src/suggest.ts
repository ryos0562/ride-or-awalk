// Place suggestions for the origin/destination inputs:
//   1. saved places and stations (local, instant)
//   2. buildings and spots via Photon (OpenStreetMap-based geocoder), addresses via the GSI address search
// Only text that is not a station or saved place is sent out, after a short pause in typing.

import type { UiPoint } from "./types.ts";

export interface Suggestion extends UiPoint {
  kind: "here" | "place" | "station" | "spot" | "address";
  sub?: string;
}

const BBOX = "138.9,34.85,140.95,36.3"; // west, south, east, north (Tokyo area)

export function localSuggestions(q: string, places: UiPoint[], stations: UiPoint[], withHere: boolean): Suggestion[] {
  const t = q.trim().replace(/駅$/, "");
  const out: Suggestion[] = [];
  if (withHere && (!t || "現在地".includes(t))) out.push({ kind: "here", name: "現在地", lat: NaN, lon: NaN });
  const placeHits = places.filter((p) => !t || p.name.includes(t));
  out.push(...placeHits.slice(0, 4).map((p): Suggestion => ({ ...p, kind: "place", sub: "登録した場所" })));
  if (t) {
    const starts = stations.filter((s) => s.name.startsWith(t));
    const contains = stations.filter((s) => !s.name.startsWith(t) && s.name.includes(t));
    out.push(...[...starts, ...contains].slice(0, 6).map((s): Suggestion => ({ ...s, kind: "station", sub: "駅" })));
  }
  return out;
}

type PhotonFeature = { geometry: { coordinates: [number, number] }; properties: Record<string, string | undefined> };

async function photon(q: string, signal: AbortSignal): Promise<Suggestion[]> {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6&lang=default&bbox=${BBOX}`;
  const d: { features: PhotonFeature[] } = await (await fetch(url, { signal })).json();
  return d.features
    .filter((f) => f.properties.name && f.properties.osm_value !== "bus_stop")
    .map((f): Suggestion => {
      const p = f.properties;
      const area = [p.city, p.locality ?? p.district].filter(Boolean).join(" ");
      return { kind: "spot", name: p.name!, sub: area || "場所", lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] };
    });
}

async function gsiAddress(q: string, signal: AbortSignal): Promise<Suggestion[]> {
  const url = `https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`;
  const d: Array<{ geometry: { coordinates: [number, number] }; properties: { title: string } }> = await (await fetch(url, { signal })).json();
  return d
    .filter((f) => /^(東京都|神奈川県|埼玉県|千葉県)/.test(f.properties.title))
    .slice(0, 3)
    .map((f): Suggestion => ({ kind: "address", name: f.properties.title, sub: "住所", lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] }));
}

// Addresses: a prefecture or ward/city name, a chome, or a block number. (Not 町/村 alone: 田町, 野村...)
const looksLikeAddress = (q: string) => /^(東京都|神奈川県|埼玉県|千葉県)|[区市]|丁目|番地|\d/.test(q);

export async function remoteSuggestions(q: string, signal: AbortSignal): Promise<Suggestion[]> {
  const t = q.trim();
  if (t.length < 2) return [];
  const tasks: Array<Promise<Suggestion[]>> = [photon(t, signal).catch(() => [])];
  if (looksLikeAddress(t)) tasks.push(gsiAddress(t, signal).catch(() => [])); // after buildings
  const lists = await Promise.all(tasks);
  // Same name within ~300 m (e.g. a tower and the bike port named after it) is one place.
  const kept: Suggestion[] = [];
  for (const s of lists.flat()) {
    if (kept.some((k) => k.name === s.name && Math.abs(k.lat - s.lat) < 0.003 && Math.abs(k.lon - s.lon) < 0.003)) continue;
    kept.push(s);
  }
  return kept;
}
