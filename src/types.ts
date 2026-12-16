// Messages between the page (main.ts) and the search worker (worker.ts).

import type { SearchOptions } from "./engine/search.ts";
import type { RankOptions } from "./engine/rank.ts";

export interface UiPoint { name: string; lat: number; lon: number }

export type UiLeg =
  | { kind: "walk"; min: number; m: number; from: UiPoint; to: UiPoint; fromOrigin: boolean; toDest: boolean }
  | { kind: "ride"; line: string; colour: string; from: UiPoint; to: UiPoint; stops: UiPoint[]; waitMin: number; rideMin: number };

export interface UiOption {
  totalMin: number;
  walkMin: number;
  walkM: number;
  steps: number;
  fare: number;
  rides: number;
  extraMin: number;
  extraSteps: number;
  fareDiff: number;
  fareClass: "cheaper" | "same" | "pricier";
  transfersDiff: number;
  efficiency: number;
  picks: string[];
  legs: UiLeg[];
}

export interface UiResult {
  id: number;
  ms: number;
  fastestMin: number;
  baseline: UiOption | null;
  picks: UiOption[];
  all: UiOption[];
  walkAll: UiOption | null;
  target: { steps: number; reached: boolean; baselineReaches: boolean; maxSteps: number } | null;
  /** the whole trip without trains: road distance (rough), walking and cycling minutes */
  direct: { m: number; walkMin: number; bikeMin: number };
}

export type ToWorker = {
  type: "search";
  id: number;
  origin: UiPoint;
  dest: UiPoint;
  options: Partial<SearchOptions>;
  rank: Partial<RankOptions>;
};

export type FromWorker =
  | { type: "ready"; stations: UiPoint[]; lines: Array<{ colour: string; coords: Array<[number, number]> }> }
  | ({ type: "result" } & UiResult)
  | { type: "error"; id: number; message: string };
