// Runs the search off the main thread so the page stays responsive.

import networkUrl from "../data/network.json?url";
import { buildNetwork } from "./engine/network.ts";
import type { Network } from "./engine/network.ts";
import { search } from "./engine/search.ts";
import type { Journey } from "./engine/search.ts";
import { rank } from "./engine/rank.ts";
import type { Option } from "./engine/rank.ts";
import type { FromWorker, ToWorker, UiLeg, UiOption, UiPoint } from "./types.ts";

const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);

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
    post({ type: "ready", stations });
  });

function stationPoint(n: Network, id: number): UiPoint {
  const s = n.stations[id];
  return { name: s.name, lat: s.lat, lon: s.lon };
}

function shortLine(name: string): string {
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
      };
    }
    const p = n.patterns[l.pattern];
    const stops = p.stops.slice(l.fromIdx, l.toIdx + 1).map((s) => stationPoint(n, s));
    return {
      kind: "ride",
      line: shortLine(p.name),
      colour: p.colour ?? null,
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

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type !== "search") return;
  try {
    await ready;
    const n = net!;
    const t0 = performance.now();
    const { fastestMin, journeys } = search(n, m.origin, m.dest, m.options);
    const r = rank(n, journeys, m.rank);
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
    });
  } catch (err) {
    post({ type: "error", id: m.id, message: String(err) });
  }
};
