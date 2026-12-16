// Runs hand-found routes (an "answer key") through the engine and reports whether they reach the three picks.
// The cases are personal (they reveal where someone lives and works), so they live outside git:
//   work/answer-key.local.json  (work/ is in .gitignore)
// Format: { "options": {...SearchOptions}, "cases": [{ "title", "from", "to", "expected", "match", "rank"? }] }
//   from/to: a station name or { "lat", "lon" }
//   match:   { "boardsAt": [names] } | { "alightsAt": [names] } | { "walksFrom": [names] }
// Usage: node tests/answer-key.ts

import { existsSync, readFileSync } from "node:fs";
import { buildNetwork } from "../src/engine/network.ts";
import type { Network } from "../src/engine/network.ts";
import { search } from "../src/engine/search.ts";
import type { Journey, Point, SearchOptions } from "../src/engine/search.ts";
import { rank } from "../src/engine/rank.ts";
import type { Option, RankOptions } from "../src/engine/rank.ts";

const casesUrl = new URL("../work/answer-key.local.json", import.meta.url);
if (!existsSync(casesUrl)) {
  console.log("work/answer-key.local.json がありません（個人のルートなので Git には入れていません）。");
  process.exit(0);
}

interface Match { boardsAt?: string[]; alightsAt?: string[]; walksFrom?: string[] }
interface CaseSpec {
  title: string;
  from: string | Point;
  to: string | Point;
  expected: string;
  match: Match;
  rank?: Partial<RankOptions>;
}
const spec: { options: Partial<SearchOptions>; cases: CaseSpec[] } = JSON.parse(readFileSync(casesUrl, "utf-8"));
const net: Network = buildNetwork(JSON.parse(readFileSync(new URL("../data/network.json", import.meta.url), "utf-8")));

function point(p: string | Point): Point {
  if (typeof p !== "string") return p;
  const s = net.stations.find((x) => x.name === p);
  if (!s) throw new Error(`no station ${p}`);
  return { lat: s.lat, lon: s.lon };
}

const stationOf = (patternId: number, idx: number) => net.stations[net.patterns[patternId].stops[idx]].name;

function describe(j: Journey): string {
  return j.legs
    .map((l) => {
      if (l.kind === "walk") {
        const from = l.from === null ? "" : net.stations[l.from].name;
        const to = l.to === null ? "" : net.stations[l.to].name;
        return `🚶${Math.round(l.min)}分${from && to ? `(${from}→${to})` : ""}`;
      }
      const line = net.patterns[l.pattern].name.split(/[ (（:：]/)[0];
      return `${line}[${stationOf(l.pattern, l.fromIdx)}→${stationOf(l.pattern, l.toIdx)}]`;
    })
    .join(" → ");
}

function line(x: Option): string {
  const fare = x.fareClass === "same" ? "同等の運賃" : `${x.fareDiff > 0 ? "+" : ""}${Math.round(x.fareDiff)}円`;
  return `+${Math.round(x.extraMin)}分 +${Math.round(x.extraSteps)}歩 ${fare} 乗換${x.transfersDiff >= 0 ? "+" : ""}${x.transfersDiff}  ${describe(x.journey)}`;
}

type Ride = Extract<Journey["legs"][number], { kind: "ride" }>;
function matcher(m: Match): (j: Journey) => boolean {
  return (j) => {
    const rides = j.legs.filter((l): l is Ride => l.kind === "ride");
    if (m.boardsAt) return rides.some((r) => m.boardsAt!.includes(stationOf(r.pattern, r.fromIdx)));
    if (m.alightsAt) return rides.some((r) => m.alightsAt!.includes(stationOf(r.pattern, r.toIdx)));
    if (m.walksFrom) return j.legs.some((l) => l.kind === "walk" && l.from !== null && l.to !== null && m.walksFrom!.includes(net.stations[l.from].name));
    return false;
  };
}

const tag: Record<string, string> = { efficient: "効率", cheapest: "安い", mostSteps: "歩く", fastest: "早い" };
let found = 0;
for (const c of spec.cases) {
  const match = matcher(c.match);
  const t0 = performance.now();
  const { fastestMin, journeys } = search(net, point(c.from), point(c.to), spec.options);
  const ms = Math.round(performance.now() - t0);
  const { baseline, picks, all, walkAll } = rank(net, journeys, c.rank);
  console.log(`\n=== ${c.title}  （期待: ${c.expected}）  候補 ${journeys.length} 本 / ${ms} ms`);
  if (!baseline) {
    console.log("  ルートなし");
    continue;
  }
  const b = baseline.journey;
  console.log(`  基準: ${Math.round(b.totalMin)}分 ¥${b.fare} 乗換${Math.max(0, b.rides - 1)}  ${describe(b)}  （最速 ${Math.round(fastestMin)}分）`);
  let hit = false;
  for (const x of picks) {
    const ok = match(x.journey);
    if (ok) hit = true;
    console.log(`  ${ok ? "★" : " "}[${x.picks.map((k) => tag[k]).join("・")}] ${line(x)}`);
  }
  if (walkAll) console.log(`   （全部歩くと ${Math.round(walkAll.journey.totalMin)}分・+${Math.round(walkAll.extraSteps)}歩）`);
  const i = all.findIndex((x) => match(x.journey));
  if (hit) found++;
  console.log(`  → 3枠に${hit ? "入った" : "無い"}。一覧では ${i >= 0 ? `${i + 1}/${all.length}位: ${line(all[i])}` : "無し"}（候補の中に${journeys.some(match) ? "ある" : "無い"}）`);
}
console.log(`\n3枠に入った: ${found} / ${spec.cases.length}`);
