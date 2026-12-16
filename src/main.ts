// Ride or Awalk ― 遠まわり案内: the page. Search runs in worker.ts.
// Settings and saved places are kept only in this browser (localStorage).

import * as maplibregl from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";
import type { FromWorker, ToWorker, UiOption, UiPoint, UiResult } from "./types.ts";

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
};

const KEY_SETTINGS = "roa.settings.v2";
const KEY_PLACES = "roa.places";

function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY_SETTINGS) ?? "{}") };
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
  open: '<svg viewBox="0 0 24 24"><path d="M14 3v2h3.6l-9.8 9.8 1.4 1.4L19 6.4V10h2V3h-7zm5 16H5V5h7V3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h14a2 2 0 0 0 2-2v-7h-2v7z"/></svg>',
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

function gmaps(a: UiPoint | null, b: UiPoint, mode: "walking" | "transit" | "bicycling"): string {
  const origin = a ? `&origin=${a.lat},${a.lon}` : ""; // no origin = Google Maps starts from the current location
  return `https://www.google.com/maps/dir/?api=1${origin}&destination=${b.lat},${b.lon}&travelmode=${mode}`;
}
const isAndroid = /Android/i.test(navigator.userAgent);
function appLink(pkg: string, web: string): string {
  if (!isAndroid) return web;
  const fallback = encodeURIComponent(`https://play.google.com/store/apps/details?id=${pkg}`);
  return `intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=${pkg};S.browser_fallback_url=${fallback};end`;
}
const SHARE_APPS = [
  { name: "LUUP", pkg: "sc.luup.luup", web: "https://luup.sc/" },
  { name: "HELLO CYCLING", pkg: "jp.hellocycling.hellocycling", web: "https://www.hellocycling.jp/" },
  { name: "ドコモ・バイクシェア", pkg: "jp.docomo_cycle.bikeshare", web: "https://docomo-cycle.jp/" },
];
const PICK_LABEL: Record<string, string> = { efficient: "効率が一番", cheapest: "一番安い", mostSteps: "一番歩く", fastest: "一番早い" };

function linkButton(label: string, href: string, cls = ""): HTMLAnchorElement {
  return h("a", { href, target: "_blank", rel: "noopener", class: `link-btn ${cls}` }, label);
}

// ---------- layout ----------

$("#app").append(
  h("div", { id: "map" }),
  h("div", { id: "top" },
    h("div", { class: "panel", id: "search-panel" },
      h("div", { class: "brand" }, h("strong", {}, "Ride or Awalk"), h("span", {}, "遠まわり案内")),
      h("div", { class: "od" },
        h("div", { class: "od-rail" }, h("span", { class: "dot o" }), h("span", { class: "rail" }), h("span", { class: "dot d" })),
        h("div", { class: "od-inputs" },
          h("div", { class: "od-row" },
            h("input", { id: "from", list: "places", placeholder: "出発地", autocomplete: "off", enterkeyhint: "next" }),
            h("button", { id: "here", type: "button", class: "icon-btn", title: "現在地を出発にする", "aria-label": "現在地" }),
          ),
          h("div", { class: "od-row" },
            h("input", { id: "to", list: "places", placeholder: "目的地", autocomplete: "off", enterkeyhint: "search" }),
          ),
        ),
        h("button", { id: "swap", type: "button", class: "icon-btn", title: "出発と到着を入れ替える", "aria-label": "入れ替え" }),
      ),
      h("div", { class: "conds" },
        h("label", { class: "cond" }, h("span", {}, "出発"),
          h("select", { id: "depart-mode" }, h("option", { value: "now" }, "今すぐ"), h("option", { value: "at" }, "日時を指定")),
        ),
        h("input", { id: "depart-at", type: "datetime-local", class: "cond-extra", hidden: "" }),
        h("label", { class: "cond" }, h("span", {}, "期限"),
          h("select", { id: "deadline-mode" },
            h("option", { value: "none" }, "なし"),
            h("option", { value: "within" }, "○分以内"),
            h("option", { value: "by" }, "○時○分まで"),
          ),
        ),
        h("input", { id: "within", type: "number", min: "5", max: "240", value: "45", class: "cond-extra", hidden: "", inputmode: "numeric", "aria-label": "何分以内" }),
        h("input", { id: "by", type: "time", class: "cond-extra", hidden: "", "aria-label": "何時何分まで" }),
        h("label", { class: "cond" }, h("span", {}, "あと何歩？"),
          h("input", { id: "target", type: "number", min: "0", step: "500", placeholder: "任意", inputmode: "numeric" }),
        ),
      ),
      h("button", { id: "go", type: "button", class: "primary" }, "検索"),
    ),
    h("button", { id: "summary", type: "button", class: "panel summary", hidden: "" }),
  ),
  h("button", { id: "open-settings", type: "button", class: "fab", title: "設定", "aria-label": "設定" }),
  h("section", { id: "sheet", class: "sheet", "data-state": "peek" },
    h("button", { id: "handle", type: "button", class: "handle", "aria-label": "結果を広げる・たたむ" }),
    h("div", { id: "results" }),
  ),
  h("div", { id: "settings", class: "modal", hidden: "" }),
  h("datalist", { id: "places" }),
);
$("#here").append(icon("locate"));
$("#swap").append(icon("swap"));
$("#open-settings").append(icon("gear"));

// ---------- bottom sheet ----------

const sheet = $("#sheet");
type SheetState = "peek" | "half" | "full";
function setSheet(state: SheetState) {
  sheet.dataset.state = state;
  document.documentElement.style.setProperty("--sheet-h", state === "peek" ? "120px" : state === "half" ? "52vh" : "88vh");
}
setSheet("peek");
$("#handle").addEventListener("click", () => {
  const s = sheet.dataset.state as SheetState;
  setSheet(s === "peek" ? "half" : s === "half" ? "full" : "peek");
});

// ---------- map ----------

const map = new maplibregl.Map({
  container: "map",
  style: "https://tiles.openfreemap.org/styles/liberty",
  center: [139.767, 35.681],
  zoom: 12,
  attributionControl: false,
});
map.addControl(
  new maplibregl.AttributionControl({
    compact: true,
    customAttribution: '駅と路線: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>（ODbL）',
  }),
  "bottom-right",
);

let mapReady = false;
let pendingRoute: UiOption | null = null;
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

map.on("load", () => {
  // Japanese labels only (the style shows "latin + local" by default).
  for (const layer of map.getStyle().layers ?? []) {
    if (layer.type !== "symbol") continue;
    const tf = map.getLayoutProperty(layer.id, "text-field");
    if (tf && JSON.stringify(tf).includes("name")) {
      map.setLayoutProperty(layer.id, "text-field", ["coalesce", ["get", "name:ja"], ["get", "name:nonlatin"], ["get", "name"]]);
    }
  }
  map.addSource("route", { type: "geojson", data: EMPTY });
  map.addSource("stops", { type: "geojson", data: EMPTY });
  map.addLayer({ id: "ride-casing", type: "line", source: "route", filter: ["==", ["get", "kind"], "ride"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 10 } });
  map.addLayer({ id: "ride", type: "line", source: "route", filter: ["==", ["get", "kind"], "ride"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": 6 } });
  map.addLayer({ id: "walk", type: "line", source: "route", filter: ["==", ["get", "kind"], "walk"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#475569", "line-width": 5, "line-dasharray": [0.1, 1.8] } });
  map.addLayer({ id: "stops", type: "circle", source: "stops", paint: { "circle-radius": 6, "circle-color": "#ffffff", "circle-stroke-color": "#111827", "circle-stroke-width": 2.5 } });
  map.addLayer({
    id: "stops-label", type: "symbol", source: "stops",
    layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 13, "text-offset": [0, 1.2], "text-anchor": "top", "text-allow-overlap": false },
    paint: { "text-color": "#111827", "text-halo-color": "#ffffff", "text-halo-width": 2 },
  });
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
  (map.getSource("route") as maplibregl.GeoJSONSource).setData({ type: "FeatureCollection", features });
  (map.getSource("stops") as maplibregl.GeoJSONSource).setData({ type: "FeatureCollection", features: stopFeatures });
  if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: fitPadding(), maxZoom: 15, duration: 600 });
}

function clearRoute() {
  if (!mapReady) return;
  (map.getSource("route") as maplibregl.GeoJSONSource).setData(EMPTY);
  (map.getSource("stops") as maplibregl.GeoJSONSource).setData(EMPTY);
}

// ---------- origin / destination ----------

let stations: UiPoint[] = [];
const stationByName = new Map<string, UiPoint>();
const chosen: { from: UiPoint | null; to: UiPoint | null } = { from: null, to: null };
const fromInput = $<HTMLInputElement>("#from");
const toInput = $<HTMLInputElement>("#to");
const markers: { from: maplibregl.Marker | null; to: maplibregl.Marker | null } = { from: null, to: null };

function resolve(text: string, which: "from" | "to"): UiPoint | null {
  const t = text.trim();
  if (!t) return null;
  const cur = chosen[which];
  if (cur && cur.name === t) return cur;
  const place = places.find((p) => p.name === t);
  if (place) return place;
  return stationByName.get(t) ?? stationByName.get(t.replace(/駅$/, "")) ?? null;
}

function drawEndpoint(which: "from" | "to") {
  markers[which]?.remove();
  markers[which] = null;
  const p = chosen[which];
  if (!p) return;
  const el = h("div", { class: `pin ${which}` });
  markers[which] = new maplibregl.Marker({ element: el }).setLngLat([p.lon, p.lat]).addTo(map);
}

function setPoint(which: "from" | "to", p: UiPoint | null) {
  chosen[which] = p;
  (which === "from" ? fromInput : toInput).value = p?.name ?? "";
  drawEndpoint(which);
}

for (const [input, which] of [[fromInput, "from"], [toInput, "to"]] as const) {
  input.addEventListener("change", () => {
    chosen[which] = resolve(input.value, which);
    drawEndpoint(which);
  });
}
toInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("#go").click();
});

$("#swap").addEventListener("click", () => {
  const f = chosen.from;
  setPoint("from", chosen.to);
  setPoint("to", f);
});

$("#here").addEventListener("click", () => {
  if (!navigator.geolocation) return alert("この端末では現在地を使えません。");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      setPoint("from", { name: "現在地", lat: pos.coords.latitude, lon: pos.coords.longitude });
      map.flyTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: 15 });
    },
    () => alert("現在地を取得できませんでした。位置情報の許可を確かめてください。"),
    { enableHighAccuracy: true, timeout: 10000 },
  );
});

map.on("click", (e) => {
  const pt = { lat: e.lngLat.lat, lon: e.lngLat.lng };
  const box = h("div", { class: "popup" });
  const popup = new maplibregl.Popup({ closeButton: false, maxWidth: "240px" });
  const bFrom = h("button", { type: "button" }, "ここを出発に");
  const bTo = h("button", { type: "button" }, "ここを到着に");
  const bSave = h("button", { type: "button", class: "ghost" }, "この場所を登録");
  bFrom.onclick = () => { setPoint("from", { name: "地図で選んだ地点（出発）", ...pt }); popup.remove(); expandSearch(); };
  bTo.onclick = () => { setPoint("to", { name: "地図で選んだ地点（到着）", ...pt }); popup.remove(); expandSearch(); };
  bSave.onclick = () => {
    const name = prompt("登録する名前（例: 自宅、職場）")?.trim();
    if (!name) return;
    places = places.filter((p) => p.name !== name).concat({ name, ...pt });
    savePlaces();
    refreshDatalist();
    renderSettings();
    popup.remove();
  };
  box.append(bFrom, bTo, bSave);
  popup.setLngLat(e.lngLat).setDOMContent(box).addTo(map);
});

function refreshDatalist() {
  $("#places").replaceChildren(...places.map((p) => h("option", { value: p.name })), ...stations.map((s) => h("option", { value: s.name })));
}

// ---------- departure / deadline / target ----------

const departMode = $<HTMLSelectElement>("#depart-mode");
const departAt = $<HTMLInputElement>("#depart-at");
const deadlineMode = $<HTMLSelectElement>("#deadline-mode");

function localInputValue(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
departMode.addEventListener("change", () => {
  departAt.hidden = departMode.value !== "at";
  if (departMode.value === "at" && !departAt.value) departAt.value = localInputValue(new Date(Date.now() + 60 * 60000));
});
deadlineMode.addEventListener("change", () => {
  $("#within").hidden = deadlineMode.value !== "within";
  $("#by").hidden = deadlineMode.value !== "by";
});

function departure(): Date | null {
  if (departMode.value !== "at") return new Date();
  const d = new Date(departAt.value);
  return isNaN(d.getTime()) ? null : d;
}

function deadlineMin(dep: Date): number | undefined | "invalid" {
  if (deadlineMode.value === "within") {
    const v = Number($<HTMLInputElement>("#within").value);
    return v > 0 ? v : "invalid";
  }
  if (deadlineMode.value === "by") {
    const v = $<HTMLInputElement>("#by").value;
    if (!v) return "invalid";
    const [hh, mm] = v.split(":").map(Number);
    const t = new Date(dep);
    t.setHours(hh, mm, 0, 0);
    if (t.getTime() <= dep.getTime()) t.setDate(t.getDate() + 1); // e.g. leave 23:30, arrive by 0:30
    return (t.getTime() - dep.getTime()) / 60000;
  }
  return undefined;
}

// ---------- search panel collapse ----------

function collapseSearch(dep: Date) {
  const s = $<HTMLButtonElement>("#summary");
  const when = departMode.value === "now" ? "今すぐ出発" : `${dep.getMonth() + 1}/${dep.getDate()} ${hhmm(dep)} 出発`;
  s.replaceChildren(
    h("span", { class: "sum-route" }, `${chosen.from?.name ?? ""} → ${chosen.to?.name ?? ""}`),
    h("span", { class: "sum-when" }, when),
  );
  s.hidden = false;
  $("#search-panel").hidden = true;
}
function expandSearch() {
  $("#summary").hidden = true;
  $("#search-panel").hidden = false;
}
$("#summary").addEventListener("click", () => {
  expandSearch();
  setSheet("peek");
});

// ---------- worker ----------

const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
let seq = 0;
let lastResult: UiResult | null = null;
let lastDeparture = new Date();
const results = $("#results");
results.append(h("p", { class: "hint" }, "駅と路線のデータを読み込んでいます…"));

worker.onmessage = (e: MessageEvent<FromWorker>) => {
  const m = e.data;
  if (m.type === "ready") {
    stations = m.stations;
    for (const s of stations) stationByName.set(s.name, s);
    refreshDatalist();
    results.replaceChildren(
      h("p", { class: "hint" }, "出発と到着を決めて「検索」。地図をタップすると、その場所を出発・到着にしたり、自宅などとして登録したりできます。"),
    );
    return;
  }
  if (m.type === "error") {
    results.replaceChildren(h("div", { class: "notice error" }, `計算でエラーが出ました: ${m.message}`));
    return;
  }
  if (m.id !== seq) return; // an older search
  lastResult = m;
  render(m);
};

$("#go").addEventListener("click", () => {
  chosen.from = resolve(fromInput.value, "from");
  chosen.to = resolve(toInput.value, "to");
  if (!chosen.from || !chosen.to) {
    alert("出発と到着を、候補の駅名か登録した場所から選ぶか、地図をタップして決めてください。");
    return;
  }
  const dep = departure();
  if (!dep) return alert("出発の日時を確かめてください。");
  const dl = deadlineMin(dep);
  if (dl === "invalid") return alert("到着の期限を確かめてください。");
  const target = Number($<HTMLInputElement>("#target").value) || 0;
  lastDeparture = dep;
  drawEndpoint("from");
  drawEndpoint("to");
  collapseSearch(dep);
  setSheet("half");
  results.replaceChildren(h("p", { class: "hint" }, "探しています…"));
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
    else {
      const pill = h("span", { class: "chip line" }, shortLine(l.line));
      pill.style.background = l.colour;
      pill.style.color = textOn(l.colour);
      box.append(pill);
    }
  });
  return box;
}

function fareBadge(o: UiOption): HTMLElement {
  if (o.fareClass === "same") return h("span", { class: "badge same" }, "同等の運賃");
  return h("span", { class: `badge ${o.fareClass}` }, `${signed(o.fareDiff, "円")}`);
}

function timeline(o: UiOption, dep: Date): HTMLElement {
  const list = h("ol", { class: "timeline" });
  let t = 0;
  const stationRow = (time: number, name: string, end = false) =>
    h("li", { class: `tl-stop ${end ? "end" : ""}` }, h("span", { class: "tl-time" }, hhmm(at(dep, time))), h("span", { class: "tl-dot" }), h("span", { class: "tl-name" }, name));
  const legs = o.legs.filter((l) => l.kind === "ride" || l.min >= 0.5);
  legs.forEach((l, i) => {
    if (l.kind === "walk") {
      list.append(stationRow(t, l.from.name));
      const btn = linkButton("Googleマップ（徒歩）", gmaps(l.fromOrigin ? null : l.from, l.to, "walking"));
      list.append(h("li", { class: "tl-leg walk" }, h("span", { class: "tl-bar" }), h("div", { class: "tl-body" }, h("div", {}, icon("walk"), ` 徒歩 ${fmtDur(l.min)}・約${fmtSteps(l.m / strideM())}`), btn)));
      t += l.min;
    } else {
      const board = t + l.waitMin;
      list.append(stationRow(board, l.from.name));
      const bar = h("span", { class: "tl-bar" });
      bar.style.background = l.colour;
      const pill = h("span", { class: "chip line" }, shortLine(l.line));
      pill.style.background = l.colour;
      pill.style.color = textOn(l.colour);
      const stopsText = `${l.stops.length - 1}駅・約${fmtDur(l.rideMin)}${l.waitMin >= 1 ? `（待ち約${fmtDur(l.waitMin)}）` : ""}`;
      list.append(h("li", { class: "tl-leg ride" }, bar, h("div", { class: "tl-body" }, h("div", {}, pill, " ", stopsText), linkButton("Googleマップ（電車）", gmaps(l.from, l.to, "transit")))));
      t = board + l.rideMin;
    }
    if (i === legs.length - 1) list.append(stationRow(t, l.to.name, true));
  });
  return list;
}

function optionCard(o: UiOption, kind: "pick" | "base" | "other"): HTMLElement {
  const dep = lastDeparture;
  const card = h("article", { class: `card opt ${kind}`, tabindex: "0" });
  const tags = h("div", { class: "tags" });
  if (kind === "base") tags.append(h("span", { class: "tag base" }, "普通のルート"));
  for (const p of o.picks) tags.append(h("span", { class: `tag ${p}` }, PICK_LABEL[p] ?? p));
  if (tags.childElementCount) card.append(tags);
  card.append(
    h("div", { class: "row1" }, h("span", { class: "times" }, `${hhmm(dep)} → ${hhmm(at(dep, o.totalMin))}`), h("span", { class: "dur" }, fmtDur(o.totalMin))),
    routeChips(o),
  );
  const stats = h("div", { class: "stats" });
  if (kind === "base") {
    stats.append(
      h("span", { class: "stat" }, `¥${num(o.fare)}`),
      h("span", { class: "stat" }, `乗換${Math.max(0, o.rides - 1)}回`),
      h("span", { class: "stat" }, `徒歩${fmtDur(o.walkMin)}・約${fmtSteps(o.steps)}`),
    );
  } else {
    stats.append(h("span", { class: "delta" }, signed(o.extraMin, "分")), h("span", { class: "delta steps" }, signed(o.extraSteps, "歩")));
    if (settings.showFare) stats.append(fareBadge(o));
    if (settings.showTransfers) stats.append(h("span", { class: "badge" }, `乗換${o.transfersDiff === 0 ? "±0" : signed(o.transfersDiff, "")}`));
    if (settings.showEfficiency) stats.append(h("span", { class: "badge" }, `${num(o.efficiency)}歩/分`));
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

function otherWays(r: UiResult): HTMLElement {
  const a = chosen.from!;
  const b = chosen.to!;
  const box = h("section", { class: "card ways" }, h("h3", {}, "電車を使わない行き方"));
  box.append(
    h("div", { class: "way" },
      icon("walk", "way-ic"),
      h("div", { class: "way-text" }, h("strong", {}, `全部歩く 約${fmtDur(r.direct.walkMin)}`), h("span", {}, `約${fmtSteps(r.direct.walkMin * settings.cadence)}・0円`)),
      linkButton("Googleマップ", gmaps(null, b, "walking")),
    ),
    h("div", { class: "way" },
      icon("bike", "way-ic"),
      h("div", { class: "way-text" }, h("strong", {}, `自転車 約${fmtDur(r.direct.bikeMin)}`), h("span", {}, "時速15kmの目安")),
      linkButton("Googleマップ", gmaps(null, b, "bicycling")),
    ),
    h("div", { class: "share" },
      h("span", {}, "シェアサイクルの空きを見る"),
      h("div", { class: "share-apps" }, ...SHARE_APPS.map((s) => linkButton(s.name, appLink(s.pkg, s.web), "app"))),
    ),
    h("p", { class: "fine" }, `Googleマップは現在地から案内します（出発地: ${a.name}）。`),
  );
  return box;
}

function render(r: UiResult) {
  clearRoute();
  const out: HTMLElement[] = [];
  const dep = lastDeparture;
  const hour = dep.getHours();
  if (hour >= 23 || hour < 5) {
    out.push(h("div", { class: "notice warn" }, "目安モードは終電・始発を考えていません。夜遅くと朝早くは、各区間の「Googleマップ（電車）」で本当の時刻を確かめてください。"));
  }
  if (r.target && r.baseline) {
    out.push(
      h("div", { class: `notice ${r.target.reached || r.target.baselineReaches ? "" : "warn"}` },
        r.target.reached
          ? `あと${fmtSteps(r.target.steps)}に届く案を、早い順・安い順で出しています。`
          : r.target.baselineReaches
            ? `普通のルートで${fmtSteps(r.target.steps)}に届きます。`
            : `${fmtSteps(r.target.steps)}に届く案はありませんでした（多くて約${fmtSteps(r.target.maxSteps)}）。期限か、設定の「歩く上限」を広げると見つかるかもしれません。`),
    );
  }
  if (!r.baseline) {
    out.push(h("div", { class: "notice" }, "電車を使うルートが見つかりませんでした。駅から遠すぎないか、期限が短すぎないかを確かめてください。"));
  } else {
    out.push(h("h2", { class: "section-title" }, "遠まわり案"));
    if (r.picks.length === 0) out.push(h("p", { class: "hint" }, "条件に合う遠まわりの案はありませんでした。"));
    for (const o of r.picks) out.push(optionCard(o, "pick"));
    out.push(h("h2", { class: "section-title" }, "比べる基準"), optionCard(r.baseline, "base"));
  }
  out.push(otherWays(r));
  const pickedKeys = new Set(r.picks.map((o) => JSON.stringify(o.legs.map((l) => (l.kind === "ride" ? l.from.name + l.to.name : "w")))));
  const others = r.all.filter((o) => !pickedKeys.has(JSON.stringify(o.legs.map((l) => (l.kind === "ride" ? l.from.name + l.to.name : "w")))));
  if (others.length) {
    out.push(h("details", { class: "others" }, h("summary", {}, `ほかの案（${others.length}）`), ...others.map((o) => optionCard(o, "other"))));
  }
  out.push(h("p", { class: "fine" }, `目安モード: 時刻と運賃は駅の間の距離から出したおおよその値です。計算 ${(r.ms / 1000).toFixed(1)} 秒。`));
  results.replaceChildren(...out);
  results.scrollTop = 0;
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
    if (lastResult) render(lastResult);
  });
  return sel;
}
function toggle(label: string, key: keyof Settings): HTMLElement {
  const input = h("input", { type: "checkbox", class: "switch" });
  input.checked = settings[key] as boolean;
  input.addEventListener("change", () => {
    (settings[key] as boolean) = input.checked;
    saveSettings();
    if (lastResult) render(lastResult);
  });
  return h("label", { class: "field toggle" }, h("span", { class: "field-label" }, label), input);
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
          refreshDatalist();
          renderSettings();
        };
        return h("li", {}, h("span", {}, p.name), del);
      }))
    : h("p", { class: "fine" }, "まだありません。地図をタップして「この場所を登録」で足せます。");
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
        field("歩く速さ", selectInput("speed", Object.entries(SPEEDS).map(([k, v]) => [k, v.label]))),
        field("1分あたりの歩数", numberInput("cadence", 60, 180), "歩数計やヘルスコネクトで分かる人は自分の値を。分からなければ110のままで"),
      ),
      h("section", {},
        h("h3", {}, "絞り込みと並べ方"),
        field("運賃の条件", selectInput("fareFilter", [["noHigher", "高くならない（安い・同等）"], ["cheaper", "安くなるものだけ"], ["any", "気にしない"]])),
        field("ほかの案の並べ方", selectInput("sort", [["efficiency", "稼ぎ効率"], ["steps", "歩数が多い順"], ["fare", "運賃が安い順"]])),
      ),
      h("section", {},
        h("h3", {}, "結果に出すもの"),
        toggle("運賃の差", "showFare"),
        toggle("乗り換えの回数", "showTransfers"),
        toggle("稼ぎ効率（1分あたりの歩数）", "showEfficiency"),
      ),
      h("details", { class: "advanced" },
        h("summary", {}, "歩く上限（くわしい設定）"),
        field("駅まで歩く上限（分）", numberInput("maxAccessMin", 5, 90)),
        field("駅から歩く上限（分）", numberInput("maxEgressMin", 5, 90)),
        field("途中で駅の間を歩く上限（分）", numberInput("maxTransferWalkMin", 0, 30)),
      ),
      h("section", {},
        h("h3", {}, "登録した場所"),
        h("p", { class: "fine" }, "この端末のブラウザの中にだけ保存します。"),
        placeList,
      ),
      h("section", { class: "about" },
        h("p", {}, "目安モード: 時刻と運賃は、駅の間の距離から出したおおよその値です。本当の時刻と運賃は、各区間の「Googleマップ」で確かめてください。"),
        h("p", {}, "地図: OpenFreeMap © OpenMapTiles ／ 駅と路線: © OpenStreetMap contributors（ODbL）"),
        h("p", {}, h("a", { href: "privacy.html" }, "プライバシーポリシー")),
        reset,
      ),
    ),
  );
}
renderSettings();
$("#open-settings").addEventListener("click", () => ($("#settings").hidden = false));
$("#settings").addEventListener("click", (e) => {
  if (e.target === $("#settings")) $("#settings").hidden = true;
});
