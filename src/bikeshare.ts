// Share-cycle ports near a point, with live availability (GBFS from 公共交通オープンデータセンター).
// HELLO CYCLING: port list bundled (data/bikeshare_hello.json, Tokyo area), status fetched live.
// Docomo bike share (Tokyo, the app is now "NOLL"): list and status fetched live.

import helloUrl from "../data/bikeshare_hello.json?url";

export interface Port {
  operator: "hello" | "docomo";
  id: string;
  name: string;
  lat: number;
  lon: number;
}

export interface NearPort extends Port {
  m: number;
  bikes: number;
  docks: number;
  link: string;
}

const ODPT = "https://api-public.odpt.org/api/v4/gbfs";

let portsPromise: Promise<Port[]> | null = null;

function loadPorts(): Promise<Port[]> {
  if (!portsPromise) {
    const hello = fetch(helloUrl)
      .then((r) => r.json())
      .then((d: { ports: Array<[string, string, number, number]> }) =>
        d.ports.map(([id, name, lat, lon]): Port => ({ operator: "hello", id, name, lat, lon })),
      );
    const docomo = fetch(`${ODPT}/docomo-cycle-tokyo/station_information.json`)
      .then((r) => r.json())
      .then((d: { data: { stations: Array<{ station_id: string; name: string; lat: number; lon: number }> } }) =>
        d.data.stations.map((s): Port => ({ operator: "docomo", id: s.station_id, name: s.name.replace(/^[A-Z]\d+-\d+\./, ""), lat: s.lat, lon: s.lon })),
      )
      .catch(() => [] as Port[]);
    portsPromise = Promise.all([hello, docomo]).then(([a, b]) => a.concat(b));
    portsPromise.catch(() => (portsPromise = null));
  }
  return portsPromise;
}

interface Status { bikes: number; docks: number; renting: boolean; returning: boolean }
type StatusFeed = { data: { stations: Array<{ station_id: string; num_bikes_available: number; num_docks_available: number; is_renting: boolean; is_returning: boolean }> } };

async function loadStatus(): Promise<Map<string, Status>> {
  const map = new Map<string, Status>();
  const feeds: Array<[Port["operator"], string]> = [["hello", "hellocycling"], ["docomo", "docomo-cycle-tokyo"]];
  await Promise.all(
    feeds.map(async ([op, path]) => {
      try {
        const d: StatusFeed = await (await fetch(`${ODPT}/${path}/station_status.json`)).json();
        for (const s of d.data.stations) {
          map.set(`${op}:${s.station_id}`, { bikes: s.num_bikes_available, docks: s.num_docks_available, renting: s.is_renting, returning: s.is_returning });
        }
      } catch {
        /* one operator down: show the other */
      }
    }),
  );
  return map;
}

function distM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const r = 6371000;
  const p1 = (aLat * Math.PI) / 180;
  const p2 = (bLat * Math.PI) / 180;
  const dl = ((bLon - aLon) * Math.PI) / 180;
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

function linkFor(p: Port): string {
  if (p.operator === "hello") return `https://www.hellocycling.jp/app/port/detail/${p.id}?referrer=odpt`;
  return "https://play.google.com/store/apps/details?id=jp.docomo_cycle.bikeshare";
}

export type Operator = Port["operator"];

/** Per operator: ports within radius that can rent a bike near `from` and take it back near `to`, nearest first.
 *  A bike has to go back to the same operator's port, so the two lists are paired by operator. */
export async function nearPorts(
  points: { from: { lat: number; lon: number }; to: { lat: number; lon: number } },
  operators: Operator[],
  radiusM = 600,
  limit = 2,
): Promise<Record<Operator, { from: NearPort[]; to: NearPort[] }>> {
  const [ports, status] = await Promise.all([loadPorts(), loadStatus()]);
  const pick = (pt: { lat: number; lon: number }, op: Operator, need: "bikes" | "docks") =>
    ports
      .filter((p) => p.operator === op)
      .map((p) => ({ p, m: distM(pt.lat, pt.lon, p.lat, p.lon) }))
      .filter((x) => x.m <= radiusM)
      .map(({ p, m }): NearPort | null => {
        const s = status.get(`${p.operator}:${p.id}`);
        if (!s) return null;
        if (need === "bikes" && (!s.renting || s.bikes <= 0)) return null;
        if (need === "docks" && (!s.returning || s.docks <= 0)) return null;
        return { ...p, m, bikes: s.bikes, docks: s.docks, link: linkFor(p) };
      })
      .filter((x): x is NearPort => x !== null)
      .sort((a, b) => a.m - b.m)
      .slice(0, limit);
  const out = {} as Record<Operator, { from: NearPort[]; to: NearPort[] }>;
  for (const op of operators) out[op] = { from: pick(points.from, op, "bikes"), to: pick(points.to, op, "docks") };
  return out;
}
