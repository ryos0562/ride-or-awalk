// Ride or Awalk ― 遠まわり案内: the page. Search runs in worker.ts.
// Settings and saved places are kept only in this browser (localStorage).

import * as maplibregl from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";
import type { FromWorker, ToWorker, UiOption, UiPoint, UiResult } from "./types.ts";
import { localSuggestions, remoteSuggestions } from "./suggest.ts";
import type { Suggestion } from "./suggest.ts";
import { nearPorts } from "./bikeshare.ts";
import type { NearPort, Operator } from "./bikeshare.ts";

// MapLibre 6 ships its tile worker as a separate module; let Vite bundle it and tell MapLibre where it is.
maplibregl.setWorkerUrl(maplibreWorkerUrl);

// ---------- settings and saved places ----------

type Speed = "slow" | "normal" | "brisk" | "fast";
const SPEEDS: Record<Speed, { label: string; kmh: number }> = {
  slow: { label: "ゆっくり（時速3.5km）", kmh: 3.5 },
  normal: { label: "ふつう（時速4km）", kmh: 4 },
  brisk: { label: "やや速め（時速4.8km）", kmh: 4.8 },
  fast: { label: "速め（時速5.5km）", kmh: 5.5 },
};

interface Settings {
  speed: Speed;
  cadence: number; // steps per minute
  maxAccessMin: number;
  maxEgressMin: number;
  maxTransferWalkMin: number;
  fareFilter: "noHigher" | "cheaper" | "any";
  showFare: boolean;
  showTransfers: boolean;
  showEfficiency: boolean;
  sort: "efficiency" | "steps" | "fare";
  shareOps: Record<Operator, boolean>;
}

const DEFAULTS: Settings = {
  speed: "normal",
  cadence: 110,
  maxAccessMin: 45,
  maxEgressMin: 30,
  maxTransferWalkMin: 15,
  fareFilter: "noHigher",
  showFare: true,
  showTransfers: false,
  showEfficiency: true,
  sort: "efficiency",
  shareOps: { hello: true, docomo: true },
};

const KEY_SETTINGS = "roa.settings.v2";
const KEY_PLACES = "roa.places";

function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY_SETTINGS) ?? "{}");
    return { ...DEFAULTS, ...saved, shareOps: { ...DEFAULTS.shareOps, ...(saved.shareOps ?? {}) } };
  } catch {
    return { ...DEFAULTS };
  }
}
function loadPlaces(): UiPoint[] {
  try {
    return JSON.parse(localStorage.getItem(KEY_PLACES) ?? "[]");
  } catch {
    return [];
  }
}
let settings = loadSettings();
let places = loadPlaces();
const saveSettings = () => localStorage.setItem(KEY_SETTINGS, JSON.stringify(settings));
const savePlaces = () => localStorage.setItem(KEY_PLACES, JSON.stringify(places));
const walkMpm = () => (SPEEDS[settings.speed].kmh * 1000) / 60;
const strideM = () => walkMpm() / settings.cadence;

// ---------- small helpers ----------

type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const c of children) if (c) el.append(c);
  return el;
}
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

const ICONS = {
  walk: '<svg viewBox="0 0 24 24"><path d="M13.5 5.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM9.8 8.9 7 23h2.1l1.8-8 2.1 2v6h2v-7.5l-2.1-2 .6-3A7.3 7.3 0 0 0 19 13v-2a5.1 5.1 0 0 1-4.4-2.4l-1-1.6a2 2 0 0 0-2.5-.8L6 8.3V13h2V9.6l1.8-.7"/></svg>',
  bike: '<svg viewBox="0 0 24 24"><path d="M15.5 5.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM5 12a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 8.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7zm5.8-10.4 2.4-2.4.8.8a7 7 0 0 0 5 2V8.4a5.3 5.3 0 0 1-3.8-1.6l-1.9-1.9a2 2 0 0 0-1.4-.6c-.5 0-1 .2-1.4.6L7.8 7.6c-.4.4-.6.9-.6 1.4 0 .6.2 1.1.6 1.4L11 13.2V18h2v-6.2l-2.2-1.7zM19 12a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 8.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z"/></svg>',
  train: '<svg viewBox="0 0 24 24"><path d="M12 2C8 2 4 2.5 4 6v9.5A3.5 3.5 0 0 0 7.5 19L6 20.5v.5h2.2l2-2h3.6l2 2H18v-.5L16.5 19a3.5 3.5 0 0 0 3.5-3.5V6c0-3.5-3.6-4-8-4zM7.5 17a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zM11 10H6V6h5v4zm2 0V6h5v4h-5zm3.5 7a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z"/></svg>',
  swap: '<svg viewBox="0 0 24 24"><path d="M16 17.01V10h-2v7.01h-3L15 21l4-3.99h-3zM9 3 5 6.99h3V14h2V6.99h3L9 3z"/></svg>',
  locate: '<svg viewBox="0 0 24 24"><path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm8.9 3A9 9 0 0 0 13 3.1V1h-2v2.1A9 9 0 0 0 3.1 11H1v2h2.1a9 9 0 0 0 7.9 7.9V23h2v-2.1a9 9 0 0 0 7.9-7.9H23v-2h-2.1zM12 19a7 7 0 1 1 0-14 7 7 0 0 1 0 14z"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><path d="M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.7 7.7 0 0 0-1.7-1L15 3.3h-4l-.4 2.6a7.7 7.7 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1c.5.4 1.1.7 1.7 1l.4 2.6h4l.4-2.6c.6-.3 1.2-.6 1.7-1l2.5 1 2-3.5-2.3-1.6zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z" transform="translate(-1 0)"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M12 2a7 7 0 0 0-7 7c0 5.3 7 13 7 13s7-7.7 7-13a7 7 0 0 0-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="M12 17.3 18.2 21l-1.6-7L22 9.2l-7.2-.6L12 2 9.2 8.6 2 9.2 7.4 14l-1.6 7z"/></svg>',
};
function icon(name: keyof typeof ICONS, cls = ""): HTMLElement {
  const span = h("span", { class: `ic ${cls}`, "aria-hidden": "true" });
  span.innerHTML = ICONS[name];
  return span;
}

const fmtDur = (min: number) => {
  const m = Math.max(0, Math.round(min));
  return m < 60 ? `${m}分` : `${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ""}`;
};
const num = (n: number) => Math.round(n).toLocaleString("ja-JP");
const fmtSteps = (n: number) => `${num(Math.round(n / 10) * 10)}歩`;
const signed = (n: number, unit: string) => `${n >= 0 ? "+" : "−"}${num(Math.abs(n))}${unit}`;
const hhmm = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
const at = (base: Date, min: number) => new Date(base.getTime() + min * 60000);

function shortLine(name: string): string {
  return name.replace(/^(東京メトロ|都営|JR)/, "").replace(/羽田空港線$/, "") || name;
}
function textOn(bg: string): string {
  const hex = bg.replace("#", "");
  const full = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 170 ? "#111827" : "#ffffff";
}
function linePill(line: string, colour: string): HTMLElement {
  const pill = h("span", { class: "chip line" }, shortLine(line));
  pill.style.background = colour;
  pill.style.color = textOn(colour);
  return pill;
}

// Google Maps: stations are passed by name ("板橋駅"), addresses and buildings picked from the suggestions by
// their text (coordinates would make Google show the nearest shop's name instead), and private points
// (saved places, map picks, current location) by coordinates. A missing origin starts from the current location.
type Place = UiPoint & { isStation?: boolean; query?: string };
const stationQuery = (name: string) => (name.endsWith("駅") ? name : `${name}駅`);
function gmText(p: Place): string {
  if (p.isStation) return stationQuery(p.name);
  if (p.query) return p.query;
  return `${p.lat},${p.lon}`;
}
function gmEnd(p: Place): string {
  return encodeURIComponent(gmText(p));
}
function gmaps(a: Place | null, b: Place, mode: "walking" | "transit" | "bicycling"): string {
  const origin = a ? `&origin=${gmEnd(a)}` : "";
  return `https://www.google.com/maps/dir/?api=1${origin}&destination=${gmEnd(b)}&travelmode=${mode}`;
}
const st = (p: UiPoint): Place => ({ ...p, isStation: true });
/** Transit link that carries a departure time. The official Maps URLs have no time parameter, so this uses
 *  the web URL form (data=...!8j<local time as epoch seconds>...!3e3). Not documented; may be ignored by the app. */
function gmapsTransitAt(a: Place, b: Place, when: Date): string {
  const ts = Math.floor(Date.UTC(when.getFullYear(), when.getMonth(), when.getDate(), when.getHours(), when.getMinutes()) / 1000);
  const part = (p: Place) => encodeURIComponent(gmText(p));
  return `https://www.google.com/maps/dir/${part(a)}/${part(b)}/data=!4m6!4m5!2m3!6e0!7e2!8j${ts}!3e3`;
}

const PICK_LABEL: Record<string, string> = { efficient: "コスパが一番", cheapest: "安さが一番", mostSteps: "歩数が一番", fastest: "早さが一番" };

function linkButton(label: string, href: string, cls = ""): HTMLAnchorElement {
  return h("a", { href, target: "_blank", rel: "noopener", class: `link-btn ${cls}` }, label);
}

// ---------- layout ----------

$("#app").append(
  h("div", { id: "map" }),
  h("div", { id: "top" },
    h("div", { class: "panel", id: "search-panel" },
      h("div", { class: "brand" },
        h("div", { class: "wordmark", role: "heading", "aria-level": "1" },
          h("div", { class: "wm-name" }, "Ride ", h("span", { class: "wm-or" }, "or"), " ", h("span", { class: "wm-awalk" }, "Awalk")),
          h("div", { class: "wm-sub" }, "遠まわり案内"),
        ),
        h("button", { type: "button", class: "icon-btn settings-btn", title: "設定", "aria-label": "設定" }),
      ),
      h("div", { class: "od" },
        h("div", { class: "od-rail" }, h("span", { class: "dot o" }), h("span", { class: "rail" }), h("span", { class: "dot d" })),
        h("div", { class: "od-inputs" },
          h("div", { class: "od-field" },
            h("input", { id: "from", placeholder: "出発地", autocomplete: "off", enterkeyhint: "next", role: "combobox", "aria-autocomplete": "list" }),
            h("button", { id: "here", type: "button", class: "in-btn", title: "現在地を出発にする", "aria-label": "現在地" }),
          ),
          h("div", { class: "od-field" },
            h("input", { id: "to", placeholder: "目的地", autocomplete: "off", enterkeyhint: "search", role: "combobox", "aria-autocomplete": "list" }),
          ),
        ),
        h("button", { id: "swap", type: "button", class: "icon-btn small", title: "出発地と目的地を入れ替える", "aria-label": "入れ替え" }),
      ),
      h("ul", { id: "suggest", class: "suggest", role: "listbox", hidden: "" }),
      h("div", { class: "conds" },
        h("label", { class: "cond" }, h("span", {}, "時刻"),
          h("select", { id: "time-mode" },
            h("option", { value: "now" }, "今すぐ出発"),
            h("option", { value: "dep" }, "出発時刻を指定"),
            h("option", { value: "arr" }, "到着時刻を指定"),
          ),
        ),
        h("div", { id: "when", class: "cond", hidden: "" },
          h("span", { id: "when-label" }, "出発"),
          h("select", { id: "when-day", "aria-label": "日付" }),
          h("select", { id: "when-h", "aria-label": "時" }), h("span", {}, ":"),
          h("select", { id: "when-m", "aria-label": "分" }),
        ),
        h("p", { id: "arr-note", class: "cond-note", hidden: "" }, "到着時刻を指定すると、出発時刻を変えながら探すので、検索に少し時間がかかります。"),
        h("label", { id: "deadline-cond", class: "cond" }, h("span", {}, "期限"),
          h("select", { id: "deadline-mode" },
            h("option", { value: "none" }, "なし"),
            h("option", { value: "within" }, "○分以内"),
            h("option", { value: "by" }, "○時○分まで"),
          ),
        ),
        h("input", { id: "within", type: "number", min: "5", max: "240", value: "45", class: "cond-extra", hidden: "", inputmode: "numeric", "aria-label": "何分以内" }),
        h("div", { id: "by", class: "cond", hidden: "" },
          h("select", { id: "by-h", "aria-label": "時" }), h("span", {}, ":"),
          h("select", { id: "by-m", "aria-label": "分" }), h("span", {}, "まで"),
        ),
        h("label", { class: "cond" }, h("span", {}, "あと何歩？"),
          h("input", { id: "target", type: "number", min: "0", step: "500", placeholder: "任意", inputmode: "numeric" }),
        ),
      ),
      h("button", { id: "go", type: "button", class: "primary" }, "検索"),
    ),
    h("div", { id: "summary", class: "panel summary", hidden: "" },
      h("button", { id: "summary-open", type: "button", class: "sum-text" }),
      h("button", { type: "button", class: "icon-btn settings-btn", title: "設定", "aria-label": "設定" }),
    ),
  ),
  h("section", { id: "sheet", class: "sheet", "data-state": "peek" },
    h("button", { id: "handle", type: "button", class: "handle", "aria-label": "結果を広げる・たたむ" }),
    h("div", { id: "results" }),
  ),
  h("div", { id: "settings", class: "modal", hidden: "" }),
);
$("#here").append(icon("locate"));
$("#swap").append(icon("swap"));
document.querySelectorAll(".settings-btn").forEach((b) => b.append(icon("gear")));

// ---------- bottom sheet ----------

const sheet = $("#sheet");
type SheetState = "peek" | "half" | "full";
function sheetHeight(state: SheetState): string {
  if (state === "peek") return "120px";
  const topBottom = document.querySelector("#top")?.getBoundingClientRect().bottom ?? 90;
  const max = Math.max(200, window.innerHeight - topBottom - 12); // keep the search bar visible
  if (!lastResult) {
    // Before a search there is only a short note: open just enough to read it.
    // Measure the note itself (scrollHeight would include the sheet's own height and grow on every drag).
    const box = document.querySelector("#results") as HTMLElement | null;
    const last = box?.lastElementChild as HTMLElement | null;
    const content = box && last ? last.getBoundingClientRect().bottom - box.getBoundingClientRect().top + box.scrollTop + 16 : 0;
    return `${Math.min(Math.max(content + 44, 120), window.innerHeight * 0.52, max)}px`;
  }
  return `${Math.min(state === "half" ? window.innerHeight * 0.52 : max, max)}px`;
}
function setSheet(state: SheetState) {
  if (!lastResult && state === "full") state = "half"; // nothing more to show yet
  sheet.dataset.state = state;
  document.documentElement.style.setProperty("--sheet-h", sheetHeight(state));
  if (state !== "peek" && lastResult && !$("#search-panel").hidden) collapseSearch();
}
const handle = $("#handle");
let dragY: number | null = null;
handle.addEventListener("pointerdown", (e) => {
  dragY = e.clientY;
  try {
    handle.setPointerCapture(e.pointerId);
  } catch {
    /* the pointer may already be gone (very quick taps); the tap still works without capture */
  }
});
handle.addEventListener("pointerup", (e) => {
  if (dragY === null) return;
  const dy = e.clientY - dragY;
  dragY = null;
  const order: SheetState[] = ["peek", "half", "full"];
  const i = order.indexOf(sheet.dataset.state as SheetState);
  if (dy > 30) setSheet(order[Math.max(0, i - 1)]);
  else if (dy < -30) setSheet(order[Math.min(2, i + 1)]);
  else setSheet(i === 0 ? "half" : "peek"); // a tap opens, or closes when open
});

// ---------- map ----------

const map = new maplibregl.Map({
  container: "map",
  style: "https://tiles.openfreemap.org/styles/positron",
  center: [139.767, 35.681],
  zoom: 12,
  attributionControl: false,
});
map.addControl(
  new maplibregl.AttributionControl({
    compact: true,
    customAttribution: '駅と路線: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>（ODbL） ／ シェアサイクル: 公共交通オープンデータセンター',
  }),
  "bottom-right",
);

let mapReady = false;
let pendingRoute: UiOption | null = null;
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const source = (id: string) => map.getSource(id) as maplibregl.GeoJSONSource | undefined;

map.on("load", () => {
  // Japanese labels only (the style shows "latin + local" by default).
  for (const layer of map.getStyle().layers ?? []) {
    if (layer.type !== "symbol") continue;
    const tf = map.getLayoutProperty(layer.id, "text-field");
    if (tf && JSON.stringify(tf).includes("name")) {
      map.setLayoutProperty(layer.id, "text-field", ["coalesce", ["get", "name:ja"], ["get", "name:nonlatin"], ["get", "name"]]);
    }
  }
  // The base map draws railways in very light grey; make the real track geometry stand out like Google Maps does.
  for (const id of ["railway", "railway_transit", "railway_service"]) {
    if (!map.getLayer(id)) continue;
    map.setPaintProperty(id, "line-color", "#8b929c");
    map.setPaintProperty(id, "line-width", ["interpolate", ["linear"], ["zoom"], 10, 1, 13, 1.8, 16, 3]);
  }
  // Show rails from a wider zoom, and subways too (the style hides tunnels), in a lighter grey like Google Maps.
  if (map.getLayer("railway")) map.setLayerZoomRange("railway", 9, 24);
  if (map.getLayer("railway_transit")) {
    map.setLayerZoomRange("railway_transit", 11, 24);
    map.setFilter("railway_transit", ["all", ["match", ["geometry-type"], ["LineString", "MultiLineString"], true, false], ["==", ["get", "class"], "transit"]]);
    map.setPaintProperty("railway_transit", "line-color", ["match", ["get", "brunnel"], "tunnel", "#b4bac2", "#8b929c"]);
  }
  for (const id of ["railway_dashline", "railway_transit_dashline", "railway_service_dashline"]) {
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", "none");
  }
  map.addSource("route", { type: "geojson", data: EMPTY });
  map.addSource("stops", { type: "geojson", data: EMPTY });
  map.addSource("ports", { type: "geojson", data: EMPTY });
  map.addLayer({ id: "ride-casing", type: "line", source: "route", filter: ["==", ["get", "kind"], "ride"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 10 } });
  map.addLayer({ id: "ride", type: "line", source: "route", filter: ["==", ["get", "kind"], "ride"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": 6 } });
  map.addLayer({ id: "walk", type: "line", source: "route", filter: ["==", ["get", "kind"], "walk"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#475569", "line-width": 5, "line-dasharray": [0.1, 1.8] } });
  map.addLayer({ id: "stops", type: "circle", source: "stops", paint: { "circle-radius": 6, "circle-color": "#ffffff", "circle-stroke-color": "#111827", "circle-stroke-width": 2.5 } });
  map.addLayer({
    id: "stops-label", type: "symbol", source: "stops",
    layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 13, "text-offset": [0, 1.2], "text-anchor": "top" },
    paint: { "text-color": "#111827", "text-halo-color": "#ffffff", "text-halo-width": 2 },
  });
  map.addLayer({ id: "ports", type: "circle", source: "ports", paint: { "circle-radius": 7, "circle-color": ["get", "color"], "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 } });
  document.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
  mapReady = true;
  if (pendingRoute) drawRoute(pendingRoute);
});

function fitPadding() {
  const top = ($("#top").getBoundingClientRect().bottom || 120) + 12;
  const bottom = sheet.getBoundingClientRect().height + 12;
  return { top, bottom, left: 36, right: 36 };
}

function drawRoute(o: UiOption) {
  if (!mapReady) {
    pendingRoute = o;
    return;
  }
  const features: GeoJSON.Feature[] = [];
  const stopFeatures: GeoJSON.Feature[] = [];
  const bounds = new maplibregl.LngLatBounds();
  for (const l of o.legs) {
    if (l.kind === "walk") {
      if (l.min < 0.5) continue;
      const coords = [[l.from.lon, l.from.lat], [l.to.lon, l.to.lat]];
      features.push({ type: "Feature", properties: { kind: "walk" }, geometry: { type: "LineString", coordinates: coords } });
      coords.forEach((c) => bounds.extend(c as [number, number]));
    } else {
      const coords = l.stops.map((s) => [s.lon, s.lat]);
      features.push({ type: "Feature", properties: { kind: "ride", color: l.colour }, geometry: { type: "LineString", coordinates: coords } });
      coords.forEach((c) => bounds.extend(c as [number, number]));
      for (const s of [l.from, l.to]) stopFeatures.push({ type: "Feature", properties: { name: s.name }, geometry: { type: "Point", coordinates: [s.lon, s.lat] } });
    }
  }
  source("route")?.setData({ type: "FeatureCollection", features });
  source("stops")?.setData({ type: "FeatureCollection", features: stopFeatures });
  if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: fitPadding(), maxZoom: 15, duration: 600 });
}

function clearRoute() {
  if (!mapReady) return;
  source("route")?.setData(EMPTY);
  source("stops")?.setData(EMPTY);
  source("ports")?.setData(EMPTY);
}

// ---------- origin / destination with suggestions ----------

let stations: UiPoint[] = [];
const stationByName = new Map<string, UiPoint>();
const chosen: { from: Place | null; to: Place | null } = { from: null, to: null };
const inputs = { from: $<HTMLInputElement>("#from"), to: $<HTMLInputElement>("#to") };
const markers: { from: maplibregl.Marker | null; to: maplibregl.Marker | null } = { from: null, to: null };

function drawEndpoint(which: "from" | "to") {
  markers[which]?.remove();
  markers[which] = null;
  const p = chosen[which];
  if (!p) return;
  markers[which] = new maplibregl.Marker({ element: h("div", { class: `pin ${which}` }) }).setLngLat([p.lon, p.lat]).addTo(map);
}

function setPoint(which: "from" | "to", p: Place | null) {
  chosen[which] = p;
  inputs[which].value = p?.name ?? "";
  drawEndpoint(which);
}

/** Exact text → station or saved place (when the user types a full name without picking). */
function resolveTyped(which: "from" | "to"): Place | null {
  const t = inputs[which].value.trim();
  if (!t) return null;
  const cur = chosen[which];
  if (cur && cur.name === t) return cur;
  const place = places.find((p) => p.name === t);
  if (place) return { ...place, isStation: false };
  const s = stationByName.get(t) ?? stationByName.get(t.replace(/駅$/, ""));
  return s ? st(s) : null;
}

function useCurrentLocation(which: "from" | "to") {
  if (!navigator.geolocation) return alert("この端末では現在地を取得できません。");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      setPoint(which, { name: "現在地", lat: pos.coords.latitude, lon: pos.coords.longitude, isStation: false });
      map.flyTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: 15 });
    },
    () => alert("現在地を取得できませんでした。位置情報の設定を確認してください。"),
    { enableHighAccuracy: true, timeout: 10000 },
  );
}

const suggestBox = $<HTMLUListElement>("#suggest");
let suggestFor: "from" | "to" | null = null;
let suggestItems: Suggestion[] = [];
let remoteTimer = 0;
let remoteAbort: AbortController | null = null;
const KIND_ICON: Record<Suggestion["kind"], keyof typeof ICONS> = { here: "locate", place: "star", station: "train", spot: "pin", address: "pin" };

function renderSuggest() {
  if (!suggestFor || suggestItems.length === 0) {
    suggestBox.hidden = true;
    return;
  }
  suggestBox.replaceChildren(
    ...suggestItems.map((s, i) => {
      const li = h("li", { role: "option", "data-i": String(i) }, icon(KIND_ICON[s.kind], "sg-ic"), h("span", { class: "sg-name" }, s.name), s.sub ? h("span", { class: "sg-sub" }, s.sub) : null);
      // Choose on a tap (click), not on touch-down: touching the list to scroll it must not pick an item.
      // With a mouse, keep the input focused so the list does not close before the click lands.
      li.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "mouse") e.preventDefault();
      });
      li.addEventListener("click", () => choose(s));
      return li;
    }),
  );
  suggestBox.hidden = false;
}

function choose(s: Suggestion) {
  const which = suggestFor;
  if (!which) return;
  suggestBox.hidden = true;
  suggestFor = null;
  if (s.kind === "here") useCurrentLocation(which);
  else {
    // What Google Maps should search for: the address itself, or the building name with its area.
    const query = s.kind === "address" ? s.name : s.kind === "spot" ? `${s.name} ${s.sub ?? ""}`.trim() : undefined;
    setPoint(which, { name: s.name, lat: s.lat, lon: s.lon, isStation: s.kind === "station", query });
  }
  if (which === "from" && !chosen.to) inputs.to.focus();
  else (document.activeElement as HTMLElement | null)?.blur();
}

function updateSuggest(which: "from" | "to") {
  suggestFor = which;
  const q = inputs[which].value;
  suggestItems = localSuggestions(q, places, stations, which === "from");
  renderSuggest();
  clearTimeout(remoteTimer);
  remoteAbort?.abort();
  const exactStation = stationByName.has(q.trim().replace(/駅$/, ""));
  if (q.trim().length < 2 || exactStation) return;
  remoteTimer = window.setTimeout(async () => {
    remoteAbort = new AbortController();
    const extra = await remoteSuggestions(q, remoteAbort.signal).catch(() => []);
    if (suggestFor !== which || inputs[which].value !== q) return;
    suggestItems = suggestItems.concat(extra);
    renderSuggest();
    if (suggestItems.length === 0) {
      suggestBox.replaceChildren(h("li", { class: "sg-hint" }, "見つかりませんでした。住所で検索するか、地図を長押しして指定してください。"));
      suggestBox.hidden = false;
    }
  }, 400);
}

for (const which of ["from", "to"] as const) {
  const input = inputs[which];
  input.addEventListener("focus", () => updateSuggest(which));
  input.addEventListener("input", () => {
    chosen[which] = null;
    updateSuggest(which);
  });
  input.addEventListener("blur", () => {
    setTimeout(() => {
      if (suggestFor === which) {
        suggestBox.hidden = true;
        suggestFor = null;
      }
      if (!chosen[which]) chosen[which] = resolveTyped(which);
      drawEndpoint(which);
    }, 150);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (suggestFor === which && suggestItems.length && !resolveTyped(which)) choose(suggestItems[0]);
      else if (which === "to") $("#go").click();
    }
  });
}

$("#swap").addEventListener("click", () => {
  const f = chosen.from;
  setPoint("from", chosen.to);
  setPoint("to", f);
});
$("#here").addEventListener("click", () => useCurrentLocation("from"));

let openPopup: maplibregl.Popup | null = null;

function showPlacePopup(lngLat: maplibregl.LngLat) {
  openPopup?.remove();
  const pt = { lat: lngLat.lat, lon: lngLat.lng };
  const box = h("div", { class: "popup" });
  const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, maxWidth: "240px" });
  const close = () => {
    popup.remove();
    openPopup = null;
  };
  const bFrom = h("button", { type: "button" }, "出発地にする");
  const bTo = h("button", { type: "button" }, "目的地にする");
  const bSave = h("button", { type: "button", class: "ghost" }, "登録する");
  bFrom.onclick = () => { setPoint("from", { name: "地図で指定した地点", ...pt }); close(); expandSearch(); };
  bTo.onclick = () => { setPoint("to", { name: "地図で指定した地点", ...pt }); close(); expandSearch(); };
  bSave.onclick = () => {
    const name = prompt("登録名（例: 自宅、職場）")?.trim();
    if (!name) return;
    places = places.filter((p) => p.name !== name).concat({ name, ...pt });
    savePlaces();
    renderSettings();
    close();
  };
  box.append(bFrom, bTo, bSave);
  popup.setLngLat(lngLat).setDOMContent(box).addTo(map);
  openPopup = popup;
}

/** Make room for the map: shrink the result sheet and fold the search panel. */
function tuckAway() {
  if (sheet.dataset.state !== "peek") setSheet("peek");
  if (!$("#search-panel").hidden) collapseSearch();
}

// Long press (touch) or right click: choose this place. Tap: close the popup if one is open, otherwise tuck away.
let longPressTimer = 0;
let swallowClick = false; // the tap that ends a long press is part of it; the next gesture clears this
map.on("touchstart", (e) => {
  swallowClick = false;
  if (e.points.length !== 1) return;
  clearTimeout(longPressTimer);
  const at = e.lngLat;
  longPressTimer = window.setTimeout(() => {
    swallowClick = true;
    showPlacePopup(at);
  }, 500);
});
map.on("mousedown", (e) => {
  if (e.originalEvent.button === 0) swallowClick = false;
});
for (const ev of ["touchend", "touchmove", "dragstart", "zoomstart"] as const) map.on(ev, () => clearTimeout(longPressTimer));
map.on("contextmenu", (e) => {
  clearTimeout(longPressTimer);
  if (swallowClick) return; // the touch timer already opened it
  swallowClick = true;
  showPlacePopup(e.lngLat);
});
map.on("click", () => {
  if (swallowClick) {
    swallowClick = false;
    return;
  }
  if (openPopup) {
    openPopup.remove();
    openPopup = null;
    return;
  }
  tuckAway();
});

// ---------- departure / deadline / target ----------

// Times are picked from lists (day / hour / 5-minute steps) rather than the browser's clock dialog,
// which can push its buttons off screen on phones with large text.
const timeMode = $<HTMLSelectElement>("#time-mode");
const deadlineMode = $<HTMLSelectElement>("#deadline-mode");
const sel = (id: string) => $<HTMLSelectElement>(`#${id}`);
const pad2 = (n: number) => String(n).padStart(2, "0");
const WEEKDAY = "日月火水木金土";
const ARRIVAL_WINDOW_MIN = 180; // arrive-by search: consider leaving up to 3 hours before
const ARRIVAL_SLACK_MIN = 45; // ...but only routes up to this much slower than the fastest (keeps the search fast)

function fillHourMinute(hId: string, mId: string) {
  sel(hId).replaceChildren(...Array.from({ length: 24 }, (_, i) => h("option", { value: String(i) }, String(i))));
  sel(mId).replaceChildren(...Array.from({ length: 12 }, (_, i) => h("option", { value: String(i * 5) }, pad2(i * 5))));
}
function fillDays() {
  const keep = sel("when-day").value;
  const today = new Date();
  sel("when-day").replaceChildren(...Array.from({ length: 7 }, (_, i) => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
    const label = i === 0 ? "今日" : i === 1 ? "明日" : `${d.getMonth() + 1}/${d.getDate()}(${WEEKDAY[d.getDay()]})`;
    return h("option", { value: String(i) }, label);
  }));
  if (keep) sel("when-day").value = keep;
}
fillHourMinute("when-h", "when-m");
fillHourMinute("by-h", "by-m");
fillDays();

/** Put a time into the pickers, rounded up to 5 minutes. */
function setPicker(t: Date, dayId: string | null, hId: string, mId: string) {
  const r = new Date(Math.ceil(t.getTime() / 300000) * 300000);
  if (dayId) {
    const today = new Date();
    const d0 = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    const d1 = new Date(r.getFullYear(), r.getMonth(), r.getDate()).getTime();
    sel(dayId).value = String(Math.min(6, Math.max(0, Math.round((d1 - d0) / 86400000))));
  }
  sel(hId).value = String(r.getHours());
  sel(mId).value = String(r.getMinutes());
}
function pickedWhen(): Date {
  const today = new Date();
  return new Date(today.getFullYear(), today.getMonth(), today.getDate() + Number(sel("when-day").value), Number(sel("when-h").value), Number(sel("when-m").value));
}

let whenTouched = false;
function syncTimeUi() {
  const mode = timeMode.value;
  $("#when").hidden = mode === "now";
  $("#when-label").textContent = mode === "arr" ? "到着" : "出発";
  $("#arr-note").hidden = mode !== "arr";
  // arriving by a time already is the deadline
  $("#deadline-cond").hidden = mode === "arr";
  $("#within").hidden = mode === "arr" || deadlineMode.value !== "within";
  $("#by").hidden = mode === "arr" || deadlineMode.value !== "by";
}
timeMode.addEventListener("change", () => {
  if (timeMode.value !== "now" && !whenTouched) {
    fillDays();
    setPicker(new Date(Date.now() + (timeMode.value === "arr" ? 120 : 60) * 60000), "when-day", "when-h", "when-m");
  }
  syncTimeUi();
});
["when-day", "when-h", "when-m"].forEach((id) => sel(id).addEventListener("change", () => (whenTouched = true)));
deadlineMode.addEventListener("change", () => {
  if (deadlineMode.value === "by") setPicker(new Date(Date.now() + 60 * 60000), null, "by-h", "by-m");
  syncTimeUi();
});

type TimePlan = { dep: Date; arriveBy: Date | null; deadline: number | undefined };
/** When to leave, and the deadline (minutes) for the search. Returns a message when something is off. */
function timePlan(): TimePlan | string {
  const now = new Date();
  if (timeMode.value === "arr") {
    const arr = pickedWhen();
    if (arr.getTime() - now.getTime() < 10 * 60000) return "到着時刻は、今から10分以上あとにしてください。";
    // The search ignores the clock (times are estimates), so search from up to 3 hours before
    // and show each route's latest departure (arrival − travel time).
    const dep = new Date(Math.max(now.getTime(), arr.getTime() - ARRIVAL_WINDOW_MIN * 60000));
    return { dep, arriveBy: arr, deadline: (arr.getTime() - dep.getTime()) / 60000 };
  }
  const dep = timeMode.value === "dep" ? pickedWhen() : now;
  if (deadlineMode.value === "within") {
    const v = Number($<HTMLInputElement>("#within").value);
    return v > 0 ? { dep, arriveBy: null, deadline: v } : "期限（○分以内）を確認してください。";
  }
  if (deadlineMode.value === "by") {
    const t = new Date(dep);
    t.setHours(Number(sel("by-h").value), Number(sel("by-m").value), 0, 0);
    if (t.getTime() <= dep.getTime()) t.setDate(t.getDate() + 1); // e.g. leave 23:30, arrive by 0:30
    return { dep, arriveBy: null, deadline: (t.getTime() - dep.getTime()) / 60000 };
  }
  return { dep, arriveBy: null, deadline: undefined };
}

// ---------- search panel collapse ----------

let lastDeparture = new Date();
let lastArriveBy: Date | null = null; // set when searching by arrival time
const mdhm = (d: Date) => `${d.getMonth() + 1}/${d.getDate()} ${hhmm(d)}`;
function collapseSearch() {
  const when = lastArriveBy ? `${mdhm(lastArriveBy)} 着` : timeMode.value === "now" ? "今すぐ出発" : `${mdhm(lastDeparture)} 出発`;
  const hasRoute = chosen.from || chosen.to;
  $("#summary-open").replaceChildren(
    h("span", { class: "sum-route" }, hasRoute ? `${chosen.from?.name ?? "（出発地）"} → ${chosen.to?.name ?? "（目的地）"}` : "どこへ行く？"),
    h("span", { class: "sum-when" }, hasRoute ? when : "タップして検索"),
  );
  $("#summary").hidden = false;
  $("#search-panel").hidden = true;
  suggestBox.hidden = true;
}
function expandSearch() {
  $("#summary").hidden = true;
  $("#search-panel").hidden = false;
  if (sheet.dataset.state !== "peek") {
    sheet.dataset.state = "peek";
    document.documentElement.style.setProperty("--sheet-h", sheetHeight("peek"));
  }
}
$("#summary-open").addEventListener("click", expandSearch);

// ---------- earlier results (Back returns to them) ----------

const CONTROL_IDS = ["time-mode", "when-day", "when-h", "when-m", "deadline-mode", "within", "by-h", "by-m", "target"];
type Shown = { from: Place | null; to: Place | null; dep: Date; arriveBy: Date | null; ctl: Record<string, string>; result: UiResult };
let pending: Omit<Shown, "result"> | null = null; // conditions of the search in progress
let shown: Shown | null = null; // the result on screen (or, while searching, the one before)
let searching = false;
const past: Shown[] = [];
function readControls(): Record<string, string> {
  return Object.fromEntries(CONTROL_IDS.map((id) => [id, (document.getElementById(id) as HTMLInputElement).value]));
}
const later: Shown[] = []; // results stepped back from (for 次の検索)

function showEarlier(): boolean {
  if (searching) {
    // Back during a search cancels it and shows the result from before it
    searching = false;
    seq++;
    if (!shown) return false;
    showResult(shown);
    return true;
  }
  const s = past.pop();
  if (!s) return false;
  if (shown) later.push(shown);
  showResult(s);
  return true;
}
function showLater(): boolean {
  const s = later.pop();
  if (!s) return false;
  if (shown) past.push(shown);
  showResult(s);
  return true;
}
function showResult(s: Shown) {
  seq++; // drop a search still running
  for (const [id, v] of Object.entries(s.ctl)) (document.getElementById(id) as HTMLInputElement).value = v;
  whenTouched = true;
  syncTimeUi();
  setPoint("from", s.from);
  setPoint("to", s.to);
  lastDeparture = s.dep;
  lastArriveBy = s.arriveBy;
  lastResult = s.result;
  shown = s;
  render(s.result);
  collapseSearch();
}

/** ‹ 前の検索  2 / 3  次の検索 › — shown once there is more than one result to step through. */
function resultNav(): HTMLElement | null {
  const total = past.length + 1 + later.length;
  if (total < 2) return null;
  const prev = h("button", { type: "button" }, "‹ 前の検索");
  const next = h("button", { type: "button" }, "次の検索 ›");
  prev.disabled = past.length === 0;
  next.disabled = later.length === 0;
  prev.addEventListener("click", () => showEarlier());
  next.addEventListener("click", () => showLater());
  return h("div", { class: "res-nav" }, prev, h("span", {}, `${past.length + 1} / ${total}`), next);
}

// ---------- worker ----------

const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
let seq = 0;
let lastResult: UiResult | null = null;
const results = $("#results");
// The wanted poster in index.html covers the first load; keep a copy to show while searching.
const posterTpl = document.querySelector("#boot .poster")?.cloneNode(true) as HTMLElement | undefined;
function searchingPoster(): HTMLElement {
  if (!posterTpl) return h("p", { class: "hint" }, "検索中…");
  const p = posterTpl.cloneNode(true) as HTMLElement;
  p.setAttribute("aria-label", "検索中");
  const label = p.querySelector(".lbl");
  if (label) label.textContent = "検索中";
  return p;
}

worker.onmessage = (e: MessageEvent<FromWorker>) => {
  const m = e.data;
  if (m.type === "ready" || m.type === "error") document.getElementById("boot")?.remove();
  if (m.type === "ready") {
    stations = m.stations;
    for (const s of stations) stationByName.set(s.name, s);
    results.replaceChildren(
      h("p", { class: "hint" }, "駅名・住所・建物名で検索できます。地図を長押しすると、その場所を出発地・目的地にしたり、登録したりできます。"),
    );
    return;
  }
  if (m.type === "error") {
    searching = false;
    results.replaceChildren(h("div", { class: "notice error" }, `うまく検索できませんでした（${m.message}）`));
    return;
  }
  if (m.id !== seq) return; // an older search
  searching = false;
  if (shown) past.push(shown);
  if (past.length > 10) past.shift();
  later.length = 0; // a new search starts a new branch, like a browser
  if (pending) shown = { ...pending, result: m };
  lastResult = m;
  render(m);
};

$("#go").addEventListener("click", () => {
  chosen.from ??= resolveTyped("from");
  chosen.to ??= resolveTyped("to");
  if (!chosen.from || !chosen.to) {
    alert("出発地と目的地を候補から選んでください。地図の長押しでも指定できます。");
    return;
  }
  const plan = timePlan();
  if (typeof plan === "string") return alert(plan);
  const dep = plan.dep;
  const dl = plan.deadline;
  const target = Number($<HTMLInputElement>("#target").value) || 0;
  lastDeparture = dep;
  lastArriveBy = plan.arriveBy;
  pending = { from: chosen.from, to: chosen.to, dep, arriveBy: plan.arriveBy, ctl: readControls() };
  searching = true;
  drawEndpoint("from");
  drawEndpoint("to");
  lastResult = lastResult ?? null;
  collapseSearch();
  results.replaceChildren(searchingPoster()); // before measuring, so the sheet opens tall enough for the poster
  sheet.dataset.state = "half";
  document.documentElement.style.setProperty("--sheet-h", sheetHeight("half"));
  const msg: ToWorker = {
    type: "search",
    id: ++seq,
    origin: chosen.from,
    dest: chosen.to,
    options: {
      walkSpeedMpm: walkMpm(),
      maxAccessMin: settings.maxAccessMin,
      maxEgressMin: settings.maxEgressMin,
      maxTransferWalkMin: settings.maxTransferWalkMin,
      deadlineMin: dl,
      maxSlackMin: plan.arriveBy ? ARRIVAL_SLACK_MIN : undefined,
    },
    rank: { strideM: strideM(), fareFilter: settings.fareFilter, sort: settings.sort, targetSteps: target },
  };
  worker.postMessage(msg);
});

// ---------- results ----------

function routeChips(o: UiOption): HTMLElement {
  const box = h("div", { class: "chips" });
  const legs = o.legs.filter((l) => l.kind === "ride" || l.min >= 1);
  legs.forEach((l, i) => {
    if (i > 0) box.append(h("span", { class: "sep" }, "›"));
    if (l.kind === "walk") box.append(h("span", { class: "chip walk" }, icon("walk"), fmtDur(l.min)));
    else box.append(linePill(l.line, l.colour));
  });
  return box;
}

function fareBadge(o: UiOption): HTMLElement {
  const diff = o.fareClass === "same" ? "同等" : signed(o.fareDiff, "円");
  return h("span", { class: `badge ${o.fareClass}` }, `¥${num(o.fare)}（${diff}）`);
}

function timeline(o: UiOption, dep: Date): HTMLElement {
  const list = h("ol", { class: "timeline" });
  let t = 0;
  const stationRow = (time: number, name: string, end = false) =>
    h("li", { class: `tl-stop ${end ? "end" : ""}` }, h("span", { class: "tl-time" }, hhmm(at(dep, time))), h("span", { class: "tl-dot" }), h("span", { class: "tl-name" }, name));
  const legs = o.legs.filter((l) => l.kind === "ride" || l.min >= 0.5);
  let blockStart = 0;
  legs.forEach((l, i) => {
    if (l.kind === "walk") {
      list.append(stationRow(t, l.from.name));
      const from: Place | null = l.fromOrigin ? null : st(l.from);
      const to: Place = l.toDest ? { ...chosen.to!, ...l.to, isStation: chosen.to?.isStation ?? false } : st(l.to);
      list.append(h("li", { class: "tl-leg walk" }, h("span", { class: "tl-bar" }), h("div", { class: "tl-body" },
        h("div", {}, icon("walk"), ` 徒歩 ${fmtDur(l.min)}・約${fmtSteps(l.m / strideM())}`),
        linkButton("Googleマップ（徒歩）", gmaps(from, to, "walking")),
      )));
      t += l.min;
    } else {
      const board = t + l.waitMin;
      if (i === 0 || legs[i - 1].kind !== "ride") blockStart = board;
      list.append(stationRow(board, l.from.name));
      const bar = h("span", { class: "tl-bar" });
      bar.style.background = l.colour;
      const stopsText = `${l.stops.length - 1}駅・約${fmtDur(l.rideMin)}${l.waitMin >= 1 ? `（待ち約${fmtDur(l.waitMin)}）` : ""}`;
      const body = h("div", { class: "tl-body" }, h("div", {}, linePill(l.line, l.colour), " ", stopsText));
      // One Google Maps button per run of trains without walking in between (transfers inside the station).
      const next = legs[i + 1];
      if (!next || next.kind !== "ride") {
        let first = i;
        while (first > 0 && legs[first - 1].kind === "ride") first--;
        const start = legs[first];
        if (start.kind === "ride") body.append(linkButton(`Googleマップ（電車・${hhmm(at(dep, blockStart))}発）`, gmapsTransitAt(st(start.from), st(l.to), at(dep, blockStart))));
      }
      list.append(h("li", { class: "tl-leg ride" }, bar, body));
      t = board + l.rideMin;
    }
    if (i === legs.length - 1) list.append(stationRow(t, l.to.name, true));
  });
  return list;
}

/** Departure shown for a route: the search's departure, or (arriving by a time) the latest one that still makes it. */
function departFor(o: UiOption): Date {
  if (!lastArriveBy) return lastDeparture;
  // round up to the second, so departure + travel time shows exactly the arrival time (not a minute before)
  return new Date(Math.ceil((lastArriveBy.getTime() - o.totalMin * 60000) / 1000) * 1000);
}

function optionCard(o: UiOption, kind: "pick" | "base" | "other"): HTMLElement {
  const dep = departFor(o);
  const card = h("article", { class: `card opt ${kind}`, tabindex: "0" });
  const tags = h("div", { class: "tags" });
  for (const p of o.picks) tags.append(h("span", { class: `tag ${p}` }, PICK_LABEL[p] ?? p));
  if (tags.childElementCount) card.append(tags);
  card.append(
    h("div", { class: "row1" }, h("span", { class: "times" }, `${hhmm(dep)} → ${hhmm(at(dep, o.totalMin))}`), h("span", { class: "dur" }, fmtDur(o.totalMin))),
    routeChips(o),
  );
  const stats = h("div", { class: "stats" });
  if (kind === "base") {
    const a = chosen.from!;
    const z = chosen.to!;
    card.append(h("div", { class: "base-link" }, linkButton(`Googleマップで開く（${hhmm(dep)}発）`, gmapsTransitAt(a, z, dep))));
    stats.append(
      h("span", { class: "stat" }, `¥${num(o.fare)}`),
      h("span", { class: "stat" }, `乗換${Math.max(0, o.rides - 1)}回`),
      h("span", { class: "stat" }, `徒歩${fmtDur(o.walkMin)}・約${fmtSteps(o.steps)}`),
    );
  } else {
    stats.append(h("span", { class: "delta" }, signed(o.extraMin, "分")), h("span", { class: "delta steps" }, signed(o.extraSteps, "歩")));
    if (settings.showFare) stats.append(fareBadge(o));
    if (settings.showTransfers) stats.append(h("span", { class: "badge" }, `乗換${o.transfersDiff === 0 ? "±0" : signed(o.transfersDiff, "")}`));
    if (settings.showEfficiency) stats.append(h("span", { class: "badge" }, `1分あたり+${num(o.efficiency)}歩`));
  }
  card.append(stats);
  const detail = timeline(o, dep);
  detail.hidden = true;
  card.append(detail);
  const toggle = () => {
    const open = detail.hidden;
    document.querySelectorAll<HTMLElement>(".timeline").forEach((d) => (d.hidden = true));
    document.querySelectorAll(".opt.selected").forEach((c) => c.classList.remove("selected"));
    if (open) {
      detail.hidden = false;
      card.classList.add("selected");
    }
    drawRoute(o);
  };
  card.addEventListener("click", (ev) => {
    if ((ev.target as HTMLElement).closest("a")) return;
    toggle();
  });
  card.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") toggle();
  });
  return card;
}

const OPERATOR: Record<Operator, { label: string; color: string; fare: string }> = {
  hello: { label: "HELLO CYCLING", color: "#f5b400", fare: "料金目安: 東京は最初の30分160円〜（地域により異なります）" },
  docomo: { label: "ドコモ（NOLL）", color: "#e60033", fare: "料金はアプリで確認してください" },
};

function portRow(p: NearPort, need: "bikes" | "docks"): HTMLElement {
  return h("div", { class: "port" },
    h("div", { class: "port-text" }, h("strong", {}, p.name), h("span", {}, `徒歩${fmtDur((p.m * 1.3) / walkMpm())}`)),
    h("span", { class: "port-count" }, need === "bikes" ? `${p.bikes}台あり` : `${p.docks}台分空き`),
    linkButton("アプリ", p.link),
  );
}

function step(n: string, label: string, cls: string): HTMLElement {
  return h("div", { class: `step ${cls}` }, h("span", { class: "step-no" }, n), h("span", {}, label));
}

function operatorBlock(op: Operator, near: { from: NearPort[]; to: NearPort[] }): HTMLElement {
  const info = OPERATOR[op];
  const dot = h("span", { class: "op-dot" });
  dot.style.background = info.color;
  const head = h("div", { class: "op-head" }, dot, h("strong", {}, info.label));
  const box = h("div", { class: "op-block" }, head);
  if (near.from.length === 0 || near.to.length === 0) {
    const why = near.from.length === 0 ? "出発地の近くに借りられるポートがありません" : "目的地の近くに返却できるポートがありません";
    box.append(h("p", { class: "fine" }, `この区間では使えません（${why}）`));
    return box;
  }
  const a = near.from[0];
  const z = near.to[0];
  const rideMin = (Math.hypot((a.lat - z.lat) * 111000, (a.lon - z.lon) * 91000) * 1.3) / 250;
  const walkMin = ((a.m + z.m) * 1.3) / walkMpm();
  head.append(h("span", { class: "op-total" }, `合計 約${fmtDur(rideMin + walkMin)}`));
  box.append(
    step("1", "出発地の近くで借りる", "rent"),
    ...near.from.map((p) => portRow(p, "bikes")),
    step("2", `自転車で約${fmtDur(rideMin)}`, "ride"),
    step("3", "目的地の近くで返す", "ret"),
    ...near.to.map((p) => portRow(p, "docks")),
    h("p", { class: "fine" }, info.fare),
  );
  return box;
}

function otherWays(r: UiResult): HTMLElement {
  const b = chosen.to!;
  const box = h("section", { class: "card ways" }, h("h3", {}, "電車を使わずに行く"));
  const ops = (Object.keys(settings.shareOps) as Operator[]).filter((k) => settings.shareOps[k]);
  const shareArea = h("div", { class: "share-body" });
  const shareBtn = h("button", { type: "button", class: "link-btn" }, "近くのポートと空き台数を見る");
  shareBtn.addEventListener("click", async () => {
    shareBtn.disabled = true;
    shareArea.replaceChildren(h("p", { class: "fine" }, "読み込み中…"));
    try {
      const near = await nearPorts({ from: chosen.from!, to: chosen.to! }, ops);
      shareArea.replaceChildren(...ops.map((op) => operatorBlock(op, near[op])), h("p", { class: "fine" }, "自転車は借りた会社のポートに返却します。台数はリアルタイムで変わります。"));
      if (mapReady) {
        const feats = ops.flatMap((op) => [...near[op].from, ...near[op].to]).map((p): GeoJSON.Feature => ({ type: "Feature", properties: { color: OPERATOR[p.operator].color }, geometry: { type: "Point", coordinates: [p.lon, p.lat] } }));
        source("ports")?.setData({ type: "FeatureCollection", features: feats });
      }
    } catch {
      shareArea.replaceChildren(h("p", { class: "fine" }, "読み込めませんでした。しばらくしてから再度お試しください。"));
      shareBtn.disabled = false;
    }
  });
  box.append(
    h("div", { class: "way" },
      icon("walk", "way-ic"),
      h("div", { class: "way-text" }, h("strong", {}, `全部歩く 約${fmtDur(r.direct.walkMin)}`), h("span", {}, `約${fmtSteps(r.direct.walkMin * settings.cadence)}・0円`)),
      linkButton("Googleマップ", gmaps(null, b, "walking")),
    ),
    h("div", { class: "way" },
      icon("bike", "way-ic"),
      h("div", { class: "way-text" }, h("strong", {}, `自転車 約${fmtDur(r.direct.bikeMin)}`), h("span", {}, "時速15kmで計算")),
      linkButton("Googleマップ", gmaps(null, b, "bicycling")),
    ),
    h("div", { class: "share" },
      h("div", { class: "share-head" }, h("strong", {}, "シェアサイクル"), h("span", {}, ops.length ? ops.map((o) => OPERATOR[o].label).join("・") : "設定で選べます")),
      ops.length ? shareBtn : null,
      shareArea,
    ),
    h("p", { class: "fine" }, "Googleマップは現在地から案内します。"),
  );
  return box;
}

function render(r: UiResult) {
  clearRoute();
  const out: HTMLElement[] = [];
  const dep = r.baseline ? departFor(r.baseline) : lastDeparture;
  const hour = dep.getHours();
  if (hour >= 23 || hour < 5) {
    out.push(h("div", { class: "notice warn" }, "終電・始発は考慮していません。深夜・早朝はGoogleマップで時刻を確認してください。"));
  }
  if (lastArriveBy && r.baseline) {
    out.push(h("div", { class: "notice" }, `${mdhm(lastArriveBy)} に着くための、いちばん遅い出発時刻です（目安）`));
  }
  if (r.target && r.baseline) {
    out.push(
      h("div", { class: `notice ${r.target.reached || r.target.baselineReaches ? "" : "warn"}` },
        r.target.reached
          ? `あと${fmtSteps(r.target.steps)}に届くルートを表示しています`
          : r.target.baselineReaches
            ? `普通のルートでも${fmtSteps(r.target.steps)}に届きます`
            : `${fmtSteps(r.target.steps)}に届くルートはありません（最大 約${fmtSteps(r.target.maxSteps)}）。期限や設定の「歩く上限」を見直してみてください`),
    );
  }
  if (!r.baseline) {
    out.push(h("div", { class: "notice" }, "ルートが見つかりませんでした。出発地・目的地や期限を見直してみてください。"));
  } else {
    out.push(h("h2", { class: "section-title" }, "遠まわりルート"));
    if (r.picks.length === 0) out.push(h("p", { class: "hint" }, "条件に合う遠まわりルートはありません。"));
    for (const o of r.picks) out.push(optionCard(o, "pick"));
    out.push(h("h2", { class: "section-title" }, "普通のルート"), optionCard(r.baseline, "base"));
  }
  out.push(otherWays(r));
  const shape = (o: UiOption) => JSON.stringify(o.legs.map((l) => (l.kind === "ride" ? l.from.name + l.to.name : "w")));
  const pickedKeys = new Set(r.picks.map(shape));
  const others = r.all.filter((o) => !pickedKeys.has(shape(o)));
  if (others.length) {
    out.push(h("details", { class: "others" }, h("summary", {}, `その他のルート（${others.length}）`), ...others.map((o) => optionCard(o, "other"))));
  }
  out.push(h("p", { class: "fine" }, `時刻と運賃は、駅の間の距離から出した目安です。運賃は実際と数十円ずれることがあり、差が小さいときは安い・高いの判定が逆になることもあります。正確な時刻と運賃はGoogleマップで確認してください。（計算 ${(r.ms / 1000).toFixed(1)}秒）`));
  const nav = resultNav();
  if (nav) out.unshift(nav);
  results.replaceChildren(...out);
  results.scrollTop = 0;
  // The height was set while the search was running (before there were results): size it again.
  document.documentElement.style.setProperty("--sheet-h", sheetHeight(sheet.dataset.state as SheetState));
  const first = r.picks[0] ?? r.baseline;
  if (first) drawRoute(first);
}

// ---------- settings ----------

function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  return h("label", { class: "field" }, h("span", { class: "field-label" }, label, hint ? h("small", {}, hint) : null), control);
}
function numberInput(key: keyof Settings, min: number, max: number): HTMLInputElement {
  const input = h("input", { type: "number", min: String(min), max: String(max), value: String(settings[key]), inputmode: "numeric" });
  input.addEventListener("change", () => {
    const v = Number(input.value);
    if (v >= min && v <= max) {
      (settings[key] as number) = v;
      saveSettings();
      if (key === "cadence") renderSettings();
    } else input.value = String(settings[key]);
  });
  return input;
}
function selectInput(key: keyof Settings, choices: Array<[string, string]>): HTMLSelectElement {
  const sel = h("select", {}, ...choices.map(([v, t]) => h("option", { value: v }, t)));
  sel.value = settings[key] as string;
  sel.addEventListener("change", () => {
    (settings[key] as string) = sel.value;
    saveSettings();
    if (key === "speed") renderSettings();
    if (lastResult) render(lastResult);
  });
  return sel;
}
function toggle(label: string, key: keyof Settings, hint?: string): HTMLElement {
  const input = h("input", { type: "checkbox", class: "switch" });
  input.checked = settings[key] as boolean;
  input.addEventListener("change", () => {
    (settings[key] as boolean) = input.checked;
    saveSettings();
    if (lastResult) render(lastResult);
  });
  return h("label", { class: "field toggle" }, h("span", { class: "field-label" }, label, hint ? h("small", {}, hint) : null), input);
}

function shareToggle(label: string, op: Operator): HTMLElement {
  const input = h("input", { type: "checkbox", class: "switch" });
  input.checked = settings.shareOps[op];
  input.addEventListener("change", () => {
    settings.shareOps = { ...settings.shareOps, [op]: input.checked };
    saveSettings();
    if (lastResult) render(lastResult);
  });
  return h("label", { class: "field toggle" }, h("span", { class: "field-label" }, label), input);
}
function registerHere(): HTMLElement {
  const btn = h("button", { type: "button", class: "text-btn" }, "＋ 今いる場所を登録");
  btn.onclick = () => {
    if (!navigator.geolocation) return alert("この端末では現在地を使えません。");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const name = prompt("登録する名前（例: 自宅、職場）")?.trim();
        if (!name) return;
        places = places.filter((p) => p.name !== name).concat({ name, lat: pos.coords.latitude, lon: pos.coords.longitude });
        savePlaces();
        renderSettings();
      },
      () => alert("現在地を取得できませんでした。位置情報の許可を確認してください。"),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };
  return btn;
}

function backupButtons(): HTMLElement {
  const exp = h("button", { type: "button", class: "text-btn" }, "バックアップ");
  exp.onclick = () => {
    const blob = new Blob([JSON.stringify({ app: "ride-or-awalk", version: 1, places, settings }, null, 1)], { type: "application/json" });
    const a = h("a", { href: URL.createObjectURL(blob), download: "ride-or-awalk-backup.json" });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const file = h("input", { type: "file", accept: "application/json,.json", hidden: "" });
  file.addEventListener("change", async () => {
    const f = file.files?.[0];
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (!Array.isArray(d.places)) throw new Error("no places");
      const valid: UiPoint[] = d.places.filter((p: Partial<UiPoint>) => typeof p?.name === "string" && Number.isFinite(p?.lat) && Number.isFinite(p?.lon));
      for (const p of valid) places = places.filter((x) => x.name !== p.name).concat({ name: p.name, lat: p.lat, lon: p.lon });
      savePlaces();
      renderSettings();
      alert(`${valid.length}件の場所を復元しました`);
    } catch {
      alert("復元できませんでした。バックアップしたファイルを選んでください。");
    }
  });
  const imp = h("button", { type: "button", class: "text-btn" }, "復元");
  imp.onclick = () => file.click();
  return h("div", { class: "backup" },
    h("div", { class: "backup-btns" }, exp, imp),
    file,
    h("p", { class: "fine" }, "閲覧履歴やキャッシュを削除しても残りますが、「Cookieとサイトデータ」を削除すると消えます。シークレットモードでは保存されません。機種変更の前などにバックアップしておけます。"),
  );
}

/** Walking time comes from the speed, steps from time × steps per minute; together they imply a stride. */
function strideNote(): HTMLElement {
  const cm = Math.round(strideM() * 100);
  return h("p", { class: "fine" },
    `歩数 = 歩く時間 × 1分あたりの歩数。今の設定だと歩幅は約${cm}cmです（目安は身長×0.45）。ずれている場合は歩く速さを調整してください。`);
}

function renderSettings() {
  const modal = $("#settings");
  const close = h("button", { type: "button", class: "icon-btn", "aria-label": "閉じる" }, icon("close"));
  close.onclick = () => (modal.hidden = true);
  const placeList = places.length
    ? h("ul", { class: "places" }, ...places.map((p) => {
        const del = h("button", { type: "button", class: "text-btn danger" }, "削除");
        del.onclick = () => {
          places = places.filter((x) => x !== p);
          savePlaces();
          renderSettings();
        };
        return h("li", {}, h("span", {}, p.name), del);
      }))
    : h("p", { class: "fine" }, "登録した場所はまだありません。地図を長押しして登録できます。");
  const reset = h("button", { type: "button", class: "text-btn" }, "設定を最初に戻す");
  reset.onclick = () => {
    settings = { ...DEFAULTS };
    saveSettings();
    renderSettings();
  };
  modal.replaceChildren(
    h("div", { class: "modal-card" },
      h("header", {}, h("h2", {}, "設定"), close),
      h("section", {},
        h("h3", {}, "歩き方"),
        field("歩く速さ", selectInput("speed", Object.entries(SPEEDS).map(([k, v]) => [k, v.label])), "所要時間の計算に使います"),
        field("1分あたりの歩数", numberInput("cadence", 60, 180), "歩数の計算に使います。わからなければ110のままでOK"),
        strideNote(),
      ),
      h("section", {},
        h("h3", {}, "表示する条件"),
        field("運賃の条件", selectInput("fareFilter", [["noHigher", "高くならない（安い・同等）"], ["cheaper", "安くなるものだけ"], ["any", "気にしない"]])),
        field("その他のルートの並び順", selectInput("sort", [["efficiency", "コスパ順"], ["steps", "歩数が多い順"], ["fare", "運賃が安い順"]])),
      ),
      h("section", {},
        h("h3", {}, "表示する項目"),
        toggle("運賃", "showFare"),
        toggle("乗り換えの回数", "showTransfers"),
        toggle("コスパ", "showEfficiency", "1分遅れるごとに何歩増えるか"),
      ),
      h("section", {},
        h("h3", {}, "シェアサイクル"),
        shareToggle("HELLO CYCLING", "hello"),
        shareToggle("ドコモ・バイクシェア（NOLL）", "docomo"),
        h("p", { class: "fine" }, "LUUPは電車より割高になることが多いため、対象外にしています。"),
      ),
      h("details", { class: "advanced" },
        h("summary", {}, "詳細設定（歩く時間の上限）"),
        field("駅まで歩く上限（分）", numberInput("maxAccessMin", 5, 90)),
        field("駅から歩く上限（分）", numberInput("maxEgressMin", 5, 90)),
        field("途中で駅の間を歩く上限（分）", numberInput("maxTransferWalkMin", 0, 30)),
      ),
      h("section", {},
        h("h3", {}, "登録した場所"),
        h("p", { class: "fine" }, "この端末にのみ保存されます。"),
        placeList,
        registerHere(),
        backupButtons(),
      ),
      h("section", { class: "about" },
        h("p", {}, "時刻と運賃は、駅の間の距離から出した目安です。運賃は実際と数十円ずれることがあり、差が小さいときは安い・高いの判定が逆になることもあります。正確な時刻と運賃はGoogleマップで確認してください。"),
        h("p", {}, "地図: OpenFreeMap © OpenMapTiles ／ 駅と路線: © OpenStreetMap contributors（ODbL） ／ 場所の検索: Photon（OpenStreetMap）・国土地理院 ／ シェアサイクル: 公共交通オープンデータセンター（HELLO CYCLING・ドコモ・バイクシェア）"),
        h("p", {}, h("a", { href: "privacy.html" }, "プライバシーポリシー")),
        reset,
      ),
    ),
  );
}
renderSettings();
document.querySelectorAll(".settings-btn").forEach((b) => b.addEventListener("click", () => ($("#settings").hidden = false)));
$("#settings").addEventListener("click", (e) => {
  if (e.target === $("#settings")) $("#settings").hidden = true;
});

// Browser back: close the top-most open thing (settings, popup, sheet, search panel) instead of leaving the app.
function closeTopUi(): boolean {
  if (!$("#settings").hidden) {
    $("#settings").hidden = true;
    return true;
  }
  if (openPopup) {
    openPopup.remove();
    openPopup = null;
    return true;
  }
  if (!suggestBox.hidden) {
    suggestBox.hidden = true;
    return true;
  }
  if (!$("#search-panel").hidden && (lastResult || chosen.from || chosen.to)) {
    collapseSearch();
    return true;
  }
  if (showEarlier()) return true;
  if (sheet.dataset.state !== "peek") {
    setSheet("peek");
    return true;
  }
  return false;
}
history.replaceState({ roa: "base" }, "");
history.pushState({ roa: "guard" }, "");
window.addEventListener("popstate", () => {
  if (closeTopUi()) history.pushState({ roa: "guard" }, "");
  else history.back();
});

// Ask the browser not to evict saved places when storage runs low (manual deletion still clears them).
navigator.storage?.persist?.().catch(() => undefined);
