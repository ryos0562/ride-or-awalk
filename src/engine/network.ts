// Loads data/network.json and derives what the search needs:
// rough ride times, segment distances, operators per segment, headways and a spatial index.

export interface Station { id: number; name: string; lat: number; lon: number }

export interface Pattern {
  id: number;
  osm: number;
  name: string;
  type: string;
  operators: string[];
  interval: number | null;
  colour?: string | null;
  stops: number[];
  stopOps: Array<string | null>;
}

export interface NetworkData {
  meta: Record<string, unknown>;
  stations: Station[];
  patterns: Pattern[];
}

export interface Network {
  stations: Station[];
  patterns: Pattern[];
  /** per pattern: minutes from stop i to stop i+1 */
  rideMin: number[][];
  /** per pattern: km from stop i to stop i+1 (for fares) */
  segKm: number[][];
  /** per pattern: operator that runs the segment from stop i to stop i+1 */
  segOp: string[][];
  /** per pattern: average minutes between trains */
  headway: number[];
  /** per station: which patterns stop here, and at which index */
  patternsAt: Array<Array<{ p: number; idx: number }>>;
  near: (lat: number, lon: number, radiusM: number) => Array<{ s: number; m: number }>;
  /** true if a train on pattern `from` runs through into pattern `to` at station `s` (no transfer) */
  through: (from: number, to: number, s: number) => boolean;
}

// Through services that OSM keeps as two separate relations: [line A name prefix, line B name prefix, station].
// Not every train runs through; treating the pair as through is optimistic but matches what riders plan for.
const THROUGH_RULES: Array<[string, string, string]> = [
  ["JR埼京線", "りんかい線", "大崎"],
  ["都営三田線", "東急目黒線", "目黒"],
  ["東京メトロ南北線", "東急目黒線", "目黒"],
  ["東京メトロ副都心線", "東急東横線", "渋谷"],
  ["東京メトロ半蔵門線", "東急田園都市線", "渋谷"],
  ["東京メトロ半蔵門線", "東武スカイツリーライン", "押上"],
  ["都営新宿線", "京王電鉄京王新線", "新宿"],
  ["都営浅草線", "京急本線", "泉岳寺"],
  ["都営浅草線", "京成", "押上"],
  ["東京メトロ東西線", "JR中央・総武緩行線", "中野"],
  ["東京メトロ東西線", "JR中央・総武緩行線", "西船橋"],
  ["東京メトロ東西線", "東葉高速線", "西船橋"],
  ["東京メトロ千代田線", "小田急", "代々木上原"],
  ["東京メトロ千代田線", "JR常磐線", "綾瀬"],
  ["東京メトロ日比谷線", "東武スカイツリーライン", "北千住"],
  ["東京メトロ有楽町線", "東武東上線", "和光市"],
  ["東京メトロ副都心線", "東武東上線", "和光市"],
  ["東京メトロ有楽町線", "西武有楽町線", "小竹向原"],
  ["東京メトロ副都心線", "西武有楽町線", "小竹向原"],
  ["東京メトロ南北線", "埼玉高速鉄道線", "赤羽岩淵"],
];

/** Straight-line distance in metres. */
export function distM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const r = 6371000;
  const p1 = (aLat * Math.PI) / 180;
  const p2 = (bLat * Math.PI) / 180;
  const dp = p2 - p1;
  const dl = ((bLon - aLon) * Math.PI) / 180;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

// Track is a little longer than the straight line between stations.
const TRACK_FACTOR = 1.08;

/** Rough minutes for one hop: fixed stop/accel cost + distance at a speed that rises with hop length. */
function hopMinutes(km: number, type: string): number {
  const cap = type === "subway" ? 1.2 : type === "monorail" ? 1.1 : type === "light_rail" ? 0.6 : 1.6; // km per minute
  const v = Math.min(cap, 0.85 + 0.09 * km);
  return 0.75 + km / v;
}

function defaultHeadway(p: Pattern): number {
  if (p.interval && p.interval > 0) return Math.min(p.interval, 30);
  if (/快速|急行|特急|快特|準急|通勤|ライナー|アクセス/.test(p.name)) return 10;
  if (/山手線|京浜東北|緩行|中央・総武/.test(p.name)) return 4;
  if (p.type === "subway") return 5;
  if (p.type === "monorail") return 6;
  if (p.type === "light_rail") return 8;
  return 8;
}

export function buildNetwork(data: NetworkData): Network {
  const { stations, patterns } = data;
  const rideMin: number[][] = [];
  const segKm: number[][] = [];
  const segOp: string[][] = [];
  const headway: number[] = [];
  const patternsAt: Array<Array<{ p: number; idx: number }>> = stations.map(() => []);

  for (const p of patterns) {
    const rm: number[] = [];
    const km: number[] = [];
    const ops: string[] = [];
    const fallback = p.operators.length === 1 ? p.operators[0] : null;
    for (let i = 0; i < p.stops.length - 1; i++) {
      const a = stations[p.stops[i]];
      const b = stations[p.stops[i + 1]];
      const k = (distM(a.lat, a.lon, b.lat, b.lon) / 1000) * TRACK_FACTOR;
      km.push(k);
      rm.push(hopMinutes(k, p.type));
      // A single-operator service is that operator's all the way (stations on shared track may be tagged with
      // the station manager, e.g. 三田線's 白金台・目黒 as Tokyo Metro). Through services use the stop tags:
      // the segment belongs to the operator of the stop it leaves (e.g. 品川→泉岳寺 is Keikyu).
      ops.push(fallback ?? p.stopOps[i] ?? p.stopOps[i + 1] ?? "不明");
    }
    rideMin.push(rm);
    segKm.push(km);
    segOp.push(ops);
    headway.push(defaultHeadway(p));
    p.stops.forEach((s, idx) => patternsAt[s].push({ p: p.id, idx }));
  }

  // Spatial grid (~1 km cells) for "stations near a point".
  const CELL = 0.01;
  const grid = new Map<string, number[]>();
  const key = (lat: number, lon: number) => `${Math.floor(lat / CELL)}:${Math.floor(lon / CELL)}`;
  for (const s of stations) {
    const k = key(s.lat, s.lon);
    const list = grid.get(k);
    if (list) list.push(s.id);
    else grid.set(k, [s.id]);
  }
  const near = (lat: number, lon: number, radiusM: number) => {
    const span = Math.ceil(radiusM / 1000 / (CELL * 111)) + 1;
    const ci = Math.floor(lat / CELL);
    const cj = Math.floor(lon / CELL);
    const out: Array<{ s: number; m: number }> = [];
    for (let i = ci - span; i <= ci + span; i++) {
      for (let j = cj - span; j <= cj + span; j++) {
        for (const s of grid.get(`${i}:${j}`) ?? []) {
          const m = distM(lat, lon, stations[s].lat, stations[s].lon);
          if (m <= radiusM) out.push({ s, m });
        }
      }
    }
    return out;
  };

  const throughKeys = new Set<string>();
  for (const [a, b, stationName] of THROUGH_RULES) {
    for (const s of stations) {
      if (s.name !== stationName) continue;
      const here = patternsAt[s.id];
      for (const x of here) {
        for (const y of here) {
          const pa = patterns[x.p].name;
          const pb = patterns[y.p].name;
          if ((pa.startsWith(a) && pb.startsWith(b)) || (pa.startsWith(b) && pb.startsWith(a))) {
            throughKeys.add(`${x.p}|${y.p}|${s.id}`);
          }
        }
      }
    }
  }
  const through = (from: number, to: number, s: number) => throughKeys.has(`${from}|${to}|${s}`);

  return { stations, patterns, rideMin, segKm, segOp, headway, patternsAt, near, through };
}
