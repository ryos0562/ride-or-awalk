// Turns the Pareto set into what the result screen shows: a baseline (what a normal app would suggest)
// and up to three detours with different characters.
//   No step target: most efficient, cheapest, most steps.
//   With a step target ("あと何歩"): among detours that reach it — fastest, cheapest, most efficient.

import type { Network } from "./network.ts";
import type { Journey } from "./search.ts";

export type FareClass = "cheaper" | "same" | "pricier";
export type Pick = "efficient" | "cheapest" | "mostSteps" | "fastest";

export interface RankOptions {
  strideM: number;
  /** "noHigher": cheaper or same fare as the baseline (default); "cheaper": strictly cheaper; "any" */
  fareFilter: "noHigher" | "cheaper" | "any";
  /** order of the full list shown under the three picks */
  sort: "efficiency" | "steps" | "fare";
  /** minimum extra steps for something to count as a detour */
  minExtraSteps: number;
  /** steps this trip should earn (e.g. what is left to today's goal); 0 = no target */
  targetSteps: number;
}

export const DEFAULT_RANK: RankOptions = { strideM: 0.7, fareFilter: "noHigher", sort: "efficiency", minExtraSteps: 100, targetSteps: 0 };

export interface Option {
  journey: Journey;
  steps: number; // steps walked on the whole trip
  extraMin: number;
  extraSteps: number;
  fareDiff: number; // negative = cheaper
  fareClass: FareClass;
  transfersDiff: number;
  efficiency: number; // extra steps per extra minute
  signature: string;
  picks: Pick[];
}

export interface Ranked {
  baseline: Option | null;
  /** up to three detours */
  picks: Option[];
  /** all detours that pass the filters, in the chosen order */
  all: Option[];
  /** walking the whole way, shown on its own line (it would always win "cheapest") */
  walkAll: Option | null;
  /** with a step target: whether any detour (or the baseline) reaches it, and the most steps on offer */
  target: { steps: number; reached: boolean; baselineReaches: boolean; maxSteps: number } | null;
}

/** Same boarding/alighting stations = same "shape", whatever the train type. */
export function signature(net: Network, j: Journey): string {
  return j.legs
    .filter((l) => l.kind === "ride")
    .map((l) => {
      if (l.kind !== "ride") return "";
      const p = net.patterns[l.pattern];
      return `${net.stations[p.stops[l.fromIdx]].name}>${net.stations[p.stops[l.toIdx]].name}`;
    })
    .join("|");
}

const transfers = (j: Journey) => Math.max(0, j.rides - 1);

export function rank(net: Network, journeys: Journey[], opts: Partial<RankOptions> = {}): Ranked {
  const o: RankOptions = { ...DEFAULT_RANK, ...opts };
  const riding = journeys.filter((j) => j.rides > 0);
  if (riding.length === 0) return { baseline: null, picks: [], all: [], walkAll: null, target: null };

  // Baseline: like a normal app — near the fastest (within 3 min), fewest transfers, then cheapest, then least walking.
  const fastest = Math.min(...riding.map((j) => j.totalMin));
  const base = riding
    .filter((j) => j.totalMin <= fastest + 3)
    .sort((a, b) => transfers(a) - transfers(b) || a.fare - b.fare || a.walkMin - b.walkMin || a.totalMin - b.totalMin)[0];

  const toOption = (j: Journey): Option => {
    const extraMin = j.totalMin - base.totalMin;
    const extraSteps = (j.walkM - base.walkM) / o.strideM;
    const fareDiff = j.fare - base.fare;
    return {
      journey: j,
      steps: j.walkM / o.strideM,
      extraMin,
      extraSteps,
      fareDiff,
      fareClass: fareDiff < -5 ? "cheaper" : fareDiff > 5 ? "pricier" : "same",
      transfersDiff: transfers(j) - transfers(base),
      efficiency: extraSteps / Math.max(extraMin, 1),
      signature: signature(net, j),
      picks: [],
    };
  };
  const baseline = toOption(base);
  const walking = journeys.find((j) => j.rides === 0);
  const walkAll = walking ? toOption(walking) : null;

  let options = riding.filter((j) => j !== base).map(toOption).filter((x) => x.extraSteps >= o.minExtraSteps);
  if (o.fareFilter === "noHigher") options = options.filter((x) => x.fareClass !== "pricier");
  if (o.fareFilter === "cheaper") options = options.filter((x) => x.fareClass === "cheaper");

  // One option per shape: keep the variant with the best efficiency.
  const byShape = new Map<string, Option>();
  for (const x of options) {
    if (x.signature === baseline.signature) continue;
    const cur = byShape.get(x.signature);
    if (!cur || x.efficiency > cur.efficiency) byShape.set(x.signature, x);
  }
  const unique = [...byShape.values()];

  const orders: Record<Pick, (a: Option, b: Option) => number> = {
    efficient: (a, b) => b.efficiency - a.efficiency || a.fareDiff - b.fareDiff,
    cheapest: (a, b) => a.fareDiff - b.fareDiff || a.extraMin - b.extraMin,
    mostSteps: (a, b) => b.extraSteps - a.extraSteps || a.extraMin - b.extraMin,
    fastest: (a, b) => a.extraMin - b.extraMin || a.fareDiff - b.fareDiff,
  };

  let pool = unique;
  let kinds: Pick[] = ["efficient", "cheapest", "mostSteps"];
  let target: Ranked["target"] = null;
  if (o.targetSteps > 0) {
    const reaching = unique.filter((x) => x.steps >= o.targetSteps);
    target = {
      steps: o.targetSteps,
      reached: reaching.length > 0,
      baselineReaches: baseline.steps >= o.targetSteps,
      maxSteps: Math.max(baseline.steps, ...unique.map((x) => x.steps)),
    };
    if (reaching.length > 0) {
      pool = reaching;
      kinds = ["fastest", "cheapest", "efficient"];
    }
  }

  const picks: Option[] = [];
  for (const kind of kinds) {
    const top = [...pool].sort(orders[kind])[0];
    if (!top) break;
    top.picks.push(kind);
    if (!picks.includes(top)) picks.push(top);
  }

  const listOrder = { efficiency: orders.efficient, steps: orders.mostSteps, fare: orders.cheapest }[o.sort];
  return { baseline, picks, all: [...unique].sort(listOrder), walkAll, target };
}
