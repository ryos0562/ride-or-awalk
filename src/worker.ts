// Runs the search off the main thread so the page stays responsive.

import networkUrl from "../data/network.json?url";
import { buildNetwork, distM } from "./engine/network.ts";
import type { Network } from "./engine/network.ts";
import { search, DEFAULT_OPTIONS } from "./engine/search.ts";
import type { Journey } from "./engine/search.ts";
import { rank } from "./engine/rank.ts";
import type { Option } from "./engine/rank.ts";
import type { FromWorker, ToWorker, UiLeg, UiOption, UiPoint } from "./types.ts";

const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);

// Official line colours for lines whose OSM data has none. First matching prefix wins.
const LINE_COLOURS: Array<[string, string]> = [
  ["都営三田線", "#0079C2"], ["都営浅草線", "#E85298"], ["都営大江戸線", "#B6007A"], ["都営新宿線", "#6CBB5A"],
  ["東京メトロ銀座線", "#F39700"], ["東京メトロ丸ノ内線", "#E60012"], ["東京メトロ日比谷線", "#9CAEB7"], ["東京メトロ東西線", "#009BBF"],
  ["東京メトロ千代田線", "#00BB85"], ["東京メトロ有楽町線", "#C1A470"], ["東京メトロ半蔵門線", "#8F76D6"], ["東京メトロ南北線", "#00AC9B"],
  ["東京メトロ副都心線", "#9C5E31"], ["JR山手線", "#80C241"], ["JR京浜東北", "#00B2E5"], ["JR埼京線", "#00AC9A"],
  ["JR中央線快速", "#F15A22"], ["JR中央・総武緩行", "#FFD400"], ["湘南新宿ライン", "#E21F26"], ["JR東海道", "#F68B1E"],
  ["JR横須賀", "#1069B4"], ["りんかい線", "#00418E"], ["東京モノレール", "#004A9C"], ["京急", "#E8334A"], ["京浜電鉄", "#E8334A"],
  ["エアポート快特", "#E8334A"], ["東急東横線", "#DA0442"], ["東急田園都市線", "#20A288"], ["東急目黒線", "#009CD2"],
  ["京王", "#DD0077"], ["小田急", "#2288CC"], ["西武", "#3366CC"], ["東武", "#0F6CC3"], ["京成", "#0F3F8C"],
  ["ゆりかもめ", "#1C5FAF"], ["つくばエクスプレス", "#2E3192"],
];
const DEFAULT_COLOUR = "#0f766e";

function lineColour(name: string, osm?: string | null): string {
  if (osm && /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(osm)) return osm;
  return LINE_COLOURS.find(([prefix]) => name.startsWith(prefix))?.[1] ?? DEFAULT_COLOUR;
}

let net: Network | null = null;
const ready = fetch(networkUrl)
  .then((r) => r.json())
  .then((data) => {
    net = buildNetwork(data);
    const seen = new Set<string>();
    const stations: UiPoint[] = [];
    for (const s of net.stations) {
      if (seen.has(s.name)) continue;
      seen.add(s.name);
      stations.push({ name: s.name, lat: s.lat, lon: s.lon });
    }
    // Line map overlay: station-to-station segments of all-stops services only (express hops would draw long
    // straight lines across the map). Each station pair is drawn once, in the colour of the first line seen.
    const n = net;
    const seenSeg = new Set<string>();
    const lines: Array<{ colour: string; coords: Array<[number, number]> }> = [];
    for (const p of n.patterns) {
      const colour = lineColour(p.name, p.colour);
      for (let i = 0; i < p.stops.length - 1; i++) {
        const a = p.stops[i];
        const b = p.stops[i + 1];
        const key = a < b ? `${a}-${b}` : `${b}-${a}`;
        if (seenSeg.has(key)) continue;
        const sa = n.stations[a];
        const sb = n.stations[b];
        if (distM(sa.lat, sa.lon, sb.lat, sb.lon) > 2500) continue;
        seenSeg.add(key);
        lines.push({ colour, coords: [[sa.lon, sa.lat], [sb.lon, sb.lat]] });
      }
    }
    post({ type: "ready", stations, lines });
  });

function stationPoint(n: Network, id: number): UiPoint {
  const s = n.stations[id];
  return { name: s.name, lat: s.lat, lon: s.lon };
}

// OSM relation names are not always what riders call the line (through services, English names).
const LINE_NAME_RULES: Array<[RegExp, string]> = [
  [/^京浜電鉄/, "京急・浅草線直通"],
  [/^エアポート快特/, "京急エアポート快特"],
  [/^京急(空港線|逗子線)[•・]/, "京急線"],
  [/^京急本線・久里浜線/, "京急本線"],
  [/^東京地下鉄-(.+)$/, "$1"],
  [/^(Sotetsu|相鉄 )/, "相鉄線"],
  [/^Stopping service/, "小田急線"],
];

function shortLine(name: string): string {
  for (const [re, label] of LINE_NAME_RULES) if (re.test(name)) return name.replace(re, label).split(/[ (（:：]/)[0];
  const through = name.match(/^東京地下鉄の直通運転 - (.+)$/);
  if (through) return through[1].split(/[ (（]/)[0];
  const keisei = name.match(/^京成電鉄 (\S+)/);
  if (keisei) return keisei[1];
  return name.split(/[ (（:：]/)[0] || name;
}

function legsOf(n: Network, j: Journey, origin: UiPoint, dest: UiPoint): UiLeg[] {
  return j.legs.map((l): UiLeg => {
    if (l.kind === "walk") {
      return {
        kind: "walk",
        min: l.min,
        m: l.m,
        from: l.from === null ? origin : stationPoint(n, l.from),
        to: l.to === null ? dest : stationPoint(n, l.to),
        fromOrigin: l.from === null,
        toDest: l.to === null,
      };
    }
    const p = n.patterns[l.pattern];
    const stops = p.stops.slice(l.fromIdx, l.toIdx + 1).map((s) => stationPoint(n, s));
    return {
      kind: "ride",
      line: shortLine(p.name),
      colour: lineColour(p.name, p.colour),
      from: stops[0],
      to: stops[stops.length - 1],
      stops,
      waitMin: l.waitMin,
      rideMin: l.rideMin,
    };
  });
}

function toUi(n: Network, x: Option | null, origin: UiPoint, dest: UiPoint): UiOption | null {
  if (!x) return null;
  const j = x.journey;
  return {
    totalMin: j.totalMin,
    walkMin: j.walkMin,
    walkM: j.walkM,
    steps: x.steps,
    fare: j.fare,
    rides: j.rides,
    extraMin: x.extraMin,
    extraSteps: x.extraSteps,
    fareDiff: x.fareDiff,
    fareClass: x.fareClass,
    transfersDiff: x.transfersDiff,
    efficiency: x.efficiency,
    picks: x.picks,
    legs: legsOf(n, j, origin, dest),
  };
}

const BIKE_MPM = 250; // about 15 km/h

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type !== "search") return;
  try {
    await ready;
    const n = net!;
    const t0 = performance.now();
    const { fastestMin, journeys } = search(n, m.origin, m.dest, m.options);
    const r = rank(n, journeys, m.rank);
    const detour = m.options.detour ?? DEFAULT_OPTIONS.detour;
    const speed = m.options.walkSpeedMpm ?? DEFAULT_OPTIONS.walkSpeedMpm;
    const road = distM(m.origin.lat, m.origin.lon, m.dest.lat, m.dest.lon) * detour;
    post({
      type: "result",
      id: m.id,
      ms: Math.round(performance.now() - t0),
      fastestMin,
      baseline: toUi(n, r.baseline, m.origin, m.dest),
      picks: r.picks.map((x) => toUi(n, x, m.origin, m.dest)!),
      all: r.all.slice(0, 20).map((x) => toUi(n, x, m.origin, m.dest)!),
      walkAll: toUi(n, r.walkAll, m.origin, m.dest),
      target: r.target,
      direct: { m: road, walkMin: road / speed, bikeMin: road / BIKE_MPM },
    });
  } catch (err) {
    post({ type: "error", id: m.id, message: String(err) });
  }
};
