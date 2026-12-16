// Multi-criteria search on a frequency-based rail network (no timetables).
// Criteria: total minutes (lower), walking minutes (HIGHER is better), fare (lower), rides (lower).
// Structure follows RAPTOR (rounds = number of rides) with Pareto bags per station.

import type { Network } from "./network.ts";
import { distM } from "./network.ts";
import { runFare, transferDiscount } from "./fare.ts";

export interface Point { lat: number; lon: number }

export interface SearchOptions {
  walkSpeedMpm: number; // metres per minute
  detour: number; // road distance / straight-line distance
  maxAccessMin: number;
  maxEgressMin: number;
  maxTransferWalkMin: number; // walking between two different stations mid-journey
  maxRides: number;
  slackMin: number; // used when no deadline: fastest + slack
  deadlineMin?: number; // minutes from departure
  maxSlackMin?: number; // also cap at fastest + this, even with a deadline (arrive-by: a far deadline made the search 15-20x slower)
  transferMin: number; // in-station transfer (not counted as walking)
  bagLimit: number;
}

export const DEFAULT_OPTIONS: SearchOptions = {
  walkSpeedMpm: 80,
  detour: 1.3,
  maxAccessMin: 45,
  maxEgressMin: 30,
  maxTransferWalkMin: 15,
  maxRides: 5,
  slackMin: 30,
  transferMin: 2,
  bagLimit: 150,
};

export type Leg =
  | { kind: "walk"; from: number | null; to: number | null; min: number; m: number } // null = origin / destination
  | { kind: "ride"; pattern: number; fromIdx: number; toIdx: number; waitMin: number; rideMin: number };

export interface Journey {
  totalMin: number;
  walkMin: number;
  walkM: number;
  fare: number;
  rides: number;
  legs: Leg[];
}

interface Label {
  t: number;
  walk: number;
  walkM: number;
  fareDone: number;
  runOp: string | null; // operator whose fare is still being counted (same-operator transfers keep adding distance)
  runKm: number;
  rides: number;
  byWalk: boolean; // reached this station on foot: no in-station transfer cost, fare run already closed
  prev: Label | null;
  leg: Leg | null;
  dead: boolean;
}

interface RideLabel extends Label {
  boardIdx: number;
  boardT: number;
  waitMin: number;
  boardPrev: Label;
}

const EPS = 1e-6;

function fareNow(l: Label): number {
  return l.fareDone + (l.runOp ? runFare(l.runOp, l.runKm) : 0);
}

function dominates(a: Label, b: Label, timeOnly: boolean): boolean {
  if (timeOnly) return a.t <= b.t + EPS;
  return (
    a.t <= b.t + EPS &&
    a.walk >= b.walk - EPS &&
    fareNow(a) <= fareNow(b) + EPS &&
    a.rides <= b.rides &&
    a.runOp === b.runOp &&
    (a.byWalk || !b.byWalk)
  );
}

function score(l: Label): number {
  return l.t - 0.3 * l.walk + fareNow(l) / 100 + l.rides;
}

/** Adds l to bag unless dominated. Returns true if added. */
function addToBag(bag: Label[], l: Label, timeOnly: boolean, limit: number): boolean {
  for (const x of bag) if (dominates(x, l, timeOnly)) return false;
  for (let i = bag.length - 1; i >= 0; i--) {
    if (dominates(l, bag[i], timeOnly)) {
      bag[i].dead = true;
      bag.splice(i, 1);
    }
  }
  bag.push(l);
  if (bag.length > limit) {
    let worst = 0;
    for (let i = 1; i < bag.length; i++) if (score(bag[i]) > score(bag[worst])) worst = i;
    bag[worst].dead = true;
    bag.splice(worst, 1);
    if (bag.indexOf(l) < 0) return false;
  }
  return true;
}

function run(net: Network, origin: Point, dest: Point, o: SearchOptions, timeOnly: boolean, tMax: number): Journey[] {
  const { stations, patterns, rideMin, segKm, segOp, headway, patternsAt } = net;
  const walkMin = (m: number) => (m * o.detour) / o.walkSpeedMpm;
  const radius = (min: number) => (min * o.walkSpeedMpm) / o.detour;
  const limit = timeOnly ? 1 : o.bagLimit;
  const best: Label[][] = stations.map(() => []);

  let fresh = new Map<number, Label[]>();
  const push = (m: Map<number, Label[]>, s: number, l: Label) => {
    const a = m.get(s);
    if (a) a.push(l);
    else m.set(s, [l]);
  };

  // Access: walk from the origin to nearby stations.
  for (const { s, m } of net.near(origin.lat, origin.lon, radius(o.maxAccessMin))) {
    const w = walkMin(m);
    const l: Label = {
      t: w, walk: w, walkM: m * o.detour, fareDone: 0, runOp: null, runKm: 0, rides: 0, byWalk: true,
      prev: null, leg: { kind: "walk", from: null, to: s, min: w, m: m * o.detour }, dead: false,
    };
    if (addToBag(best[s], l, timeOnly, limit)) push(fresh, s, l);
  }

  for (let round = 1; round <= o.maxRides && fresh.size > 0; round++) {
    // Patterns to scan, from the earliest stop where something new can board.
    const queue = new Map<number, number>();
    for (const s of fresh.keys()) {
      for (const { p, idx } of patternsAt[s]) {
        if (idx >= patterns[p].stops.length - 1) continue;
        const cur = queue.get(p);
        if (cur === undefined || idx < cur) queue.set(p, idx);
      }
    }

    const arrivals = new Map<number, Label[]>();
    for (const [p, start] of queue) {
      const pat = patterns[p];
      let bag: RideLabel[] = [];
      for (let i = start; i < pat.stops.length; i++) {
        const s = pat.stops[i];
        if (i > start && bag.length > 0) {
          const dt = rideMin[p][i - 1];
          const km = segKm[p][i - 1];
          const op = segOp[p][i - 1];
          for (const r of bag) {
            r.t += dt;
            if (r.runOp === op) r.runKm += km;
            else {
              r.fareDone += r.runOp ? runFare(r.runOp, r.runKm) : 0; // through service into another operator
              r.runOp = op;
              r.runKm = km;
            }
          }
          bag = bag.filter((r) => r.t <= tMax);
          for (const r of bag) {
            const l: Label = {
              t: r.t, walk: r.walk, walkM: r.walkM, fareDone: r.fareDone, runOp: r.runOp, runKm: r.runKm,
              rides: r.rides, byWalk: false, prev: r.boardPrev,
              leg: { kind: "ride", pattern: p, fromIdx: r.boardIdx, toIdx: i, waitMin: r.waitMin, rideMin: r.t - r.boardT },
              dead: false,
            };
            if (addToBag(best[s], l, timeOnly, limit)) push(arrivals, s, l);
          }
        }
        if (i === pat.stops.length - 1) break;
        for (const l of fresh.get(s) ?? []) {
          if (l.dead) continue;
          if (l.leg?.kind === "ride" && patterns[l.leg.pattern].name === pat.name) continue; // no re-boarding the same service
          const isThrough = !l.byWalk && l.leg?.kind === "ride" && net.through(l.leg.pattern, p, s);
          // First train: the rider leaves home in time for it (like timetable apps). Later trains: half the headway.
          const wait = isThrough || l.rides === 0 ? 0 : headway[p] / 2 + (l.byWalk ? 0 : o.transferMin);
          const op = segOp[p][i];
          let fareDone = l.fareDone;
          let runOp: string | null = l.runOp;
          let runKm = l.runKm;
          if (l.byWalk || l.runOp !== op) {
            if (l.runOp) fareDone += runFare(l.runOp, l.runKm) - (l.byWalk ? 0 : transferDiscount(l.runOp, op));
            runOp = op;
            runKm = 0;
          }
          const r: RideLabel = {
            t: l.t + wait, walk: l.walk, walkM: l.walkM, fareDone, runOp, runKm, rides: isThrough ? l.rides : l.rides + 1,
            byWalk: false, prev: null, leg: null, dead: false,
            boardIdx: i, boardT: l.t + wait, waitMin: wait, boardPrev: l,
          };
          if (r.t > tMax) continue;
          let dominated = false;
          for (const x of bag) if (dominates(x, r, timeOnly)) { dominated = true; break; }
          if (dominated) continue;
          bag = bag.filter((x) => !dominates(r, x, timeOnly));
          bag.push(r);
        }
      }
    }

    // Walk from where we got off to other nearby stations.
    const next = new Map<number, Label[]>();
    for (const [s, ls] of arrivals) {
      const st = stations[s];
      const alive = ls.filter((l) => !l.dead);
      if (alive.length === 0) continue;
      push(next, s, alive[0]);
      for (const l of alive.slice(1)) push(next, s, l);
      for (const { s: s2, m } of net.near(st.lat, st.lon, radius(o.maxTransferWalkMin))) {
        if (s2 === s) continue;
        const w = walkMin(m);
        for (const l of alive) {
          const l2: Label = {
            t: l.t + w, walk: l.walk + w, walkM: l.walkM + m * o.detour, fareDone: fareNow(l), runOp: null, runKm: 0,
            rides: l.rides, byWalk: true, prev: l, leg: { kind: "walk", from: s, to: s2, min: w, m: m * o.detour }, dead: false,
          };
          if (l2.t <= tMax && addToBag(best[s2], l2, timeOnly, limit)) push(next, s2, l2);
        }
      }
    }
    fresh = next;
  }

  // Egress: from stations where we got off a train, walk to the destination.
  const journeys: Journey[] = [];
  for (const { s, m } of net.near(dest.lat, dest.lon, radius(o.maxEgressMin))) {
    const w = walkMin(m);
    for (const l of best[s]) {
      if (l.dead || l.byWalk || l.t + w > tMax) continue;
      journeys.push(toJourney(l, { kind: "walk", from: s, to: null, min: w, m: m * o.detour }));
    }
  }
  // Walking the whole way is also an answer.
  const direct = distM(origin.lat, origin.lon, dest.lat, dest.lon);
  const dw = walkMin(direct);
  if (dw <= tMax && dw <= o.maxAccessMin + o.maxEgressMin) {
    journeys.push({ totalMin: dw, walkMin: dw, walkM: direct * o.detour, fare: 0, rides: 0, legs: [{ kind: "walk", from: null, to: null, min: dw, m: direct * o.detour }] });
  }
  return pareto(journeys);
}

function toJourney(last: Label, egress: Leg & { kind: "walk" }): Journey {
  const legs: Leg[] = [egress];
  for (let l: Label | null = last; l; l = l.prev) if (l.leg) legs.push(l.leg);
  legs.reverse();
  return {
    totalMin: last.t + egress.min,
    walkMin: last.walk + egress.min,
    walkM: last.walkM + egress.m,
    fare: fareNow(last),
    rides: last.rides,
    legs,
  };
}

function pareto(js: Journey[]): Journey[] {
  const out: Journey[] = [];
  const dom = (a: Journey, b: Journey) =>
    a.totalMin <= b.totalMin + EPS && a.walkMin >= b.walkMin - EPS && a.fare <= b.fare && a.rides <= b.rides &&
    (a.totalMin < b.totalMin - EPS || a.walkMin > b.walkMin + EPS || a.fare < b.fare || a.rides < b.rides);
  for (const j of js) {
    if (js.some((x) => x !== j && dom(x, j))) continue;
    out.push(j);
  }
  return out;
}

export function search(net: Network, origin: Point, dest: Point, opts: Partial<SearchOptions> = {}): { fastestMin: number; journeys: Journey[] } {
  const o: SearchOptions = { ...DEFAULT_OPTIONS, ...opts };
  const fast = run(net, origin, dest, o, true, Infinity);
  if (fast.length === 0) return { fastestMin: Infinity, journeys: [] };
  const fastestMin = Math.min(...fast.map((j) => j.totalMin));
  let tMax = o.deadlineMin ?? fastestMin + o.slackMin;
  if (o.maxSlackMin !== undefined) tMax = Math.min(tMax, fastestMin + o.maxSlackMin);
  return { fastestMin, journeys: run(net, origin, dest, o, false, tMax) };
}
