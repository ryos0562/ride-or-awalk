// Ride or Awalk ― 遠まわり案内: the page. Search runs in worker.ts.
// Settings and saved places are kept only in this browser (localStorage).

import "leaflet/dist/leaflet.css";
import "./style.css";
import L from "leaflet";
import type { FromWorker, ToWorker, UiLeg, UiOption, UiPoint, UiResult } from "./types.ts";

// ---------- settings and saved places ----------

interface Settings {
  walkSpeedMpm: number;
  strideCm: number;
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
  walkSpeedMpm: 80,
  strideCm: 70,
  maxAccessMin: 45,
  maxEgressMin: 30,
  maxTransferWalkMin: 15,
  fareFilter: "noHigher",
  showFare: true,
  showTransfers: false,
  showEfficiency: true,
  sort: "efficiency",
};

const KEY_SETTINGS = "roa.settings";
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

// ---------- small DOM helpers ----------

type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const c of children) if (c) el.append(c);
  return el;
}
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

const fmtMin = (m: number) => `${Math.max(0, Math.round(m))}分`;
const fmtSteps = (n: number) => `${(Math.round(n / 10) * 10).toLocaleString("ja-JP")}歩`;
const signed = (n: number, unit: string) => `${n >= 0 ? "+" : "−"}${Math.abs(Math.round(n)).toLocaleString("ja-JP")}${unit}`;
const clock = (minFromNow: number) => {
  const d = new Date(Date.now() + minFromNow * 60000);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
};
function fareLabel(o: UiOption): string {
  if (o.fareClass === "same") return "同等の運賃";
  return o.fareDiff < 0 ? `${signed(o.fareDiff, "円")}（安くなる）` : `${signed(o.fareDiff, "円")}（高くなる）`;
}
function gmaps(a: UiPoint, b: UiPoint, mode: "walking" | "transit" | "bicycling"): string {
  return `https://www.google.com/maps/dir/?api=1&origin=${a.lat},${a.lon}&destination=${b.lat},${b.lon}&travelmode=${mode}`;
}
const PICK_LABEL: Record<string, string> = { efficient: "効率が一番", cheapest: "一番安い", mostSteps: "一番歩く", fastest: "一番早い" };

// ---------- layout ----------

$("#app").append(
  h("header", {}, h("h1", {}, "Ride or Awalk"), h("p", { class: "sub" }, "遠まわり案内 ― 歩けば、一本。")),
  h("div", { id: "map" }),
  h(
    "section",
    { class: "card", id: "search" },
    h("div", { class: "field" },
      h("label", { for: "from" }, "出発"),
      h("input", { id: "from", list: "places", placeholder: "駅名・登録した場所", autocomplete: "off" }),
      h("button", { id: "here", type: "button", class: "small" }, "現在地"),
    ),
    h("div", { class: "field" },
      h("label", { for: "to" }, "到着"),
      h("input", { id: "to", list: "places", placeholder: "駅名・登録した場所", autocomplete: "off" }),
      h("button", { id: "swap", type: "button", class: "small", title: "出発と到着を入れ替える" }, "⇅"),
    ),
    h("div", { class: "field" },
      h("label", { for: "deadline-mode" }, "到着の期限"),
      h("select", { id: "deadline-mode" },
        h("option", { value: "none" }, "指定なし（最速＋30分まで）"),
        h("option", { value: "within" }, "○分以内"),
        h("option", { value: "by" }, "○時○分までに"),
      ),
      h("input", { id: "within", type: "number", min: "5", max: "240", value: "45", class: "num", hidden: "" }),
      h("input", { id: "by", type: "time", hidden: "" }),
    ),
    h("div", { class: "field" },
      h("label", { for: "target" }, "あと何歩？"),
      h("input", { id: "target", type: "number", min: "0", step: "500", placeholder: "稼ぎたい歩数（任意）", class: "num wide" }),
    ),
    h("button", { id: "go", type: "button", class: "primary" }, "検索"),
    h("p", { class: "hint" }, "地図をタップすると、その場所を出発・到着にしたり、自宅などとして登録したりできます。"),
  ),
  h("section", { id: "results" }),
  h("details", { class: "card", id: "settings" }, h("summary", {}, "設定")),
  h("footer", {},
    h("p", {}, "目安モード: 時刻と運賃は、駅の間の距離から出したおおよその値です。本当の時刻と運賃は、各区間の「Google マップ」で確かめてください。"),
    h("p", {}, "地図: 国土地理院 ／ 駅と路線: © OpenStreetMap contributors（ODbL） ／ ", h("a", { href: "privacy.html" }, "プライバシーポリシー")),
  ),
  h("datalist", { id: "places" }),
);

// ---------- map ----------

const map = L.map("map", { zoomControl: true }).setView([35.681, 139.767], 12);
L.tileLayer("https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png", {
  maxZoom: 18,
  attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">国土地理院</a>',
}).addTo(map);
const endpointLayer = L.layerGroup().addTo(map);
const routeLayer = L.layerGroup().addTo(map);

// ---------- origin / destination ----------

let stations: UiPoint[] = [];
const stationByName = new Map<string, UiPoint>();
const chosen: { from: UiPoint | null; to: UiPoint | null } = { from: null, to: null };
const fromInput = $<HTMLInputElement>("#from");
const toInput = $<HTMLInputElement>("#to");

function resolve(text: string, which: "from" | "to"): UiPoint | null {
  const t = text.trim();
  if (!t) return null;
  const cur = chosen[which];
  if (cur && cur.name === t) return cur;
  const place = places.find((p) => p.name === t);
  if (place) return place;
  return stationByName.get(t) ?? stationByName.get(t.replace(/駅$/, "")) ?? null;
}

function setPoint(which: "from" | "to", p: UiPoint | null) {
  chosen[which] = p;
  (which === "from" ? fromInput : toInput).value = p?.name ?? "";
  drawEndpoints();
}

function drawEndpoints() {
  endpointLayer.clearLayers();
  if (chosen.from) L.circleMarker([chosen.from.lat, chosen.from.lon], { radius: 8, color: "#0f766e", fillOpacity: 0.9 }).bindTooltip(`出発: ${chosen.from.name}`).addTo(endpointLayer);
  if (chosen.to) L.circleMarker([chosen.to.lat, chosen.to.lon], { radius: 8, color: "#b91c1c", fillOpacity: 0.9 }).bindTooltip(`到着: ${chosen.to.name}`).addTo(endpointLayer);
}

for (const [input, which] of [[fromInput, "from"], [toInput, "to"]] as const) {
  input.addEventListener("change", () => {
    chosen[which] = resolve(input.value, which);
    drawEndpoints();
  });
}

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
      map.setView([pos.coords.latitude, pos.coords.longitude], 15);
    },
    () => alert("現在地を取得できませんでした。位置情報の許可を確かめてください。"),
    { enableHighAccuracy: true, timeout: 10000 },
  );
});

map.on("click", (e: L.LeafletMouseEvent) => {
  const pt = { lat: e.latlng.lat, lon: e.latlng.lng };
  const box = h("div", { class: "popup" });
  const close = () => map.closePopup();
  const bFrom = h("button", { type: "button" }, "ここを出発に");
  const bTo = h("button", { type: "button" }, "ここを到着に");
  const bSave = h("button", { type: "button" }, "この場所を登録");
  bFrom.onclick = () => { setPoint("from", { name: "地図で選んだ地点（出発）", ...pt }); close(); };
  bTo.onclick = () => { setPoint("to", { name: "地図で選んだ地点（到着）", ...pt }); close(); };
  bSave.onclick = () => {
    const name = prompt("登録する名前（例: 自宅、職場）")?.trim();
    if (!name) return;
    places = places.filter((p) => p.name !== name).concat({ name, ...pt });
    savePlaces();
    refreshDatalist();
    renderSettings();
    close();
  };
  box.append(bFrom, bTo, bSave);
  L.popup().setLatLng(e.latlng).setContent(box).openOn(map);
});

function refreshDatalist() {
  const dl = $("#places");
  dl.replaceChildren(...places.map((p) => h("option", { value: p.name })), ...stations.map((s) => h("option", { value: s.name })));
}

// ---------- deadline / target ----------

const deadlineMode = $<HTMLSelectElement>("#deadline-mode");
deadlineMode.addEventListener("change", () => {
  $("#within").hidden = deadlineMode.value !== "within";
  $("#by").hidden = deadlineMode.value !== "by";
});

function deadlineMin(): number | undefined | "invalid" {
  if (deadlineMode.value === "within") {
    const v = Number($<HTMLInputElement>("#within").value);
    return v > 0 ? v : "invalid";
  }
  if (deadlineMode.value === "by") {
    const v = $<HTMLInputElement>("#by").value;
    if (!v) return "invalid";
    const [hh, mm] = v.split(":").map(Number);
    const now = new Date();
    const t = new Date(now);
    t.setHours(hh, mm, 0, 0);
    const diff = (t.getTime() - now.getTime()) / 60000;
    return diff > 0 ? diff : "invalid";
  }
  return undefined;
}

// ---------- worker ----------

const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
let seq = 0;
let lastResult: UiResult | null = null;
const results = $("#results");
results.append(h("div", { class: "card muted" }, "駅と路線のデータを読み込んでいます…"));

worker.onmessage = (e: MessageEvent<FromWorker>) => {
  const m = e.data;
  if (m.type === "ready") {
    stations = m.stations;
    for (const s of stations) stationByName.set(s.name, s);
    refreshDatalist();
    results.replaceChildren();
    return;
  }
  if (m.type === "error") {
    results.replaceChildren(h("div", { class: "card error" }, `計算でエラーが出ました: ${m.message}`));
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
  const dl = deadlineMin();
  if (dl === "invalid") {
    alert("到着の期限を確かめてください（今より後の時刻か、1分以上）。");
    return;
  }
  const target = Number($<HTMLInputElement>("#target").value) || 0;
  drawEndpoints();
  results.replaceChildren(h("div", { class: "card muted" }, "探しています…"));
  const msg: ToWorker = {
    type: "search",
    id: ++seq,
    origin: chosen.from,
    dest: chosen.to,
    options: {
      walkSpeedMpm: settings.walkSpeedMpm,
      maxAccessMin: settings.maxAccessMin,
      maxEgressMin: settings.maxEgressMin,
      maxTransferWalkMin: settings.maxTransferWalkMin,
      deadlineMin: dl,
    },
    rank: { strideM: settings.strideCm / 100, fareFilter: settings.fareFilter, sort: settings.sort, targetSteps: target },
  };
  worker.postMessage(msg);
});

// ---------- results ----------

function summary(o: UiOption): string {
  return o.legs
    .filter((l) => l.kind === "ride" || l.min >= 0.5)
    .map((l) => (l.kind === "walk" ? `🚶${fmtMin(l.min)}` : l.line))
    .join(" › ");
}

function drawRoute(o: UiOption) {
  routeLayer.clearLayers();
  const pts: L.LatLngExpression[] = [];
  for (const l of o.legs) {
    if (l.kind === "walk") {
      if (l.min < 0.5) continue;
      const seg: L.LatLngExpression[] = [[l.from.lat, l.from.lon], [l.to.lat, l.to.lon]];
      L.polyline(seg, { color: "#374151", weight: 4, dashArray: "6 8" }).bindTooltip(`徒歩 ${fmtMin(l.min)}`).addTo(routeLayer);
      pts.push(...seg);
    } else {
      const seg: L.LatLngExpression[] = l.stops.map((s) => [s.lat, s.lon] as L.LatLngTuple);
      L.polyline(seg, { color: l.colour || "#0f766e", weight: 6, opacity: 0.85 }).bindTooltip(l.line).addTo(routeLayer);
      for (const s of [l.from, l.to]) L.circleMarker([s.lat, s.lon], { radius: 5, color: "#111827", fillColor: "#fff", fillOpacity: 1, weight: 2 }).bindTooltip(s.name).addTo(routeLayer);
      pts.push(...seg);
    }
  }
  if (pts.length) map.fitBounds(L.latLngBounds(pts), { padding: [24, 24] });
}

function legView(l: UiLeg, strideM: number): HTMLElement {
  if (l.kind === "walk") {
    return h("li", { class: "leg walk" },
      h("span", {}, `🚶 ${fmtMin(l.min)}・約${fmtSteps(l.m / strideM)}　${l.from.name} → ${l.to.name}`),
      h("a", { href: gmaps(l.from, l.to, "walking"), target: "_blank", rel: "noopener", class: "gm" }, "Googleマップ"),
    );
  }
  const wait = l.waitMin >= 0.5 ? `・待ち 約${fmtMin(l.waitMin)}` : "";
  return h("li", { class: "leg ride" },
    h("span", {}, `🚆 ${l.line}　${l.from.name} → ${l.to.name}（約${fmtMin(l.rideMin)}${wait}）`),
    h("a", { href: gmaps(l.from, l.to, "transit"), target: "_blank", rel: "noopener", class: "gm" }, "時刻を見る"),
  );
}

function optionCard(o: UiOption, kind: "pick" | "base" | "other"): HTMLElement {
  const strideM = settings.strideCm / 100;
  const card = h("div", { class: `card opt ${kind}` });
  if (kind === "pick" && o.picks.length) card.append(h("div", { class: "tags" }, ...o.picks.map((p) => h("span", { class: `tag ${p}` }, PICK_LABEL[p] ?? p))));
  if (kind === "base") {
    card.append(
      h("div", { class: "tags" }, h("span", { class: "tag base" }, "普通のルート")),
      h("div", { class: "headline" }, `${fmtMin(o.totalMin)}・¥${o.fare.toLocaleString("ja-JP")}・乗換${Math.max(0, o.rides - 1)}回`),
      h("div", { class: "meta" }, `徒歩 ${fmtMin(o.walkMin)}・約${fmtSteps(o.steps)}・着 ${clock(o.totalMin)}`),
    );
  } else {
    const meta: string[] = [];
    if (settings.showFare) meta.push(fareLabel(o));
    if (settings.showTransfers) meta.push(`乗換 ${o.transfersDiff === 0 ? "±0" : signed(o.transfersDiff, "")}回`);
    if (settings.showEfficiency) meta.push(`${Math.round(o.efficiency)}歩/分`);
    meta.push(`着 ${clock(o.totalMin)}`);
    card.append(
      h("div", { class: "headline" }, `${signed(o.extraMin, "分")} ／ ${signed(o.extraSteps, "歩")}`),
      h("div", { class: "meta" }, meta.join("・")),
    );
  }
  card.append(h("div", { class: "summary" }, summary(o)));
  const detail = h("ol", { class: "legs", hidden: "" }, ...o.legs.filter((l) => l.kind === "ride" || l.min >= 0.5).map((l) => legView(l, strideM)));
  card.append(detail);
  card.addEventListener("click", (ev) => {
    if ((ev.target as HTMLElement).closest("a")) return;
    const open = detail.hidden;
    document.querySelectorAll<HTMLElement>(".legs").forEach((d) => (d.hidden = true));
    document.querySelectorAll(".opt.selected").forEach((c) => c.classList.remove("selected"));
    if (open) {
      detail.hidden = false;
      card.classList.add("selected");
      drawRoute(o);
      $("#map").scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });
  return card;
}

function render(r: UiResult) {
  routeLayer.clearLayers();
  const out: HTMLElement[] = [];
  if (!r.baseline) {
    out.push(h("div", { class: "card" }, "電車を使うルートが見つかりませんでした。出発地と到着地が駅から遠すぎないか、期限が短すぎないかを確かめてください。"));
  } else {
    if (r.target) {
      out.push(
        h("div", { class: `card note ${r.target.reached ? "" : "warn"}` },
          r.target.reached
            ? `あと${fmtSteps(r.target.steps)}に届く案を出しています。`
            : r.target.baselineReaches
              ? `普通のルートで${fmtSteps(r.target.steps)}に届きます。`
              : `${fmtSteps(r.target.steps)}に届く案はありませんでした（多くて約${fmtSteps(r.target.maxSteps)}）。期限か、設定の「歩く上限」を広げると見つかるかもしれません。`),
      );
    }
    out.push(optionCard(r.baseline, "base"));
    if (r.picks.length === 0) out.push(h("div", { class: "card muted" }, "条件に合う遠まわりの案はありませんでした。"));
    for (const o of r.picks) out.push(optionCard(o, "pick"));
  }
  // Walking or cycling the whole way: hand over to Google Maps.
  if (chosen.from && chosen.to) {
    const a = chosen.from;
    const b = chosen.to;
    const walkText = r.walkAll ? `全部歩くと ${fmtMin(r.walkAll.totalMin)}・約${fmtSteps(r.walkAll.steps)}・運賃0円` : "全部歩く・自転車";
    out.push(
      h("div", { class: "card alt" },
        h("div", {}, walkText),
        h("div", { class: "links" },
          h("a", { href: gmaps(a, b, "walking"), target: "_blank", rel: "noopener", class: "gm" }, "Googleマップで歩く"),
          h("a", { href: gmaps(a, b, "bicycling"), target: "_blank", rel: "noopener", class: "gm" }, "自転車（シェアサイクルなど）"),
        ),
      ),
    );
  }
  const pickedKeys = new Set(r.picks.map((o) => summary(o) + o.totalMin.toFixed(1)));
  const others = r.all.filter((o) => !pickedKeys.has(summary(o) + o.totalMin.toFixed(1)));
  if (others.length) {
    out.push(h("details", { class: "others" }, h("summary", {}, `ほかの案（${others.length}）`), ...others.map((o) => optionCard(o, "other"))));
  }
  out.push(h("p", { class: "muted small" }, `計算 ${(r.ms / 1000).toFixed(1)} 秒`));
  results.replaceChildren(...out);
  const first = r.picks[0] ?? r.baseline;
  if (first) drawRoute(first);
}

// ---------- settings panel ----------

function numberField(label: string, key: keyof Settings, min: number, max: number, step = 1): HTMLElement {
  const input = h("input", { type: "number", min: String(min), max: String(max), step: String(step), value: String(settings[key]), class: "num" });
  input.addEventListener("change", () => {
    const v = Number(input.value);
    if (v >= min && v <= max) {
      (settings[key] as number) = v;
      saveSettings();
    } else input.value = String(settings[key]);
  });
  return h("label", { class: "row" }, h("span", {}, label), input);
}

function checkField(label: string, key: keyof Settings): HTMLElement {
  const input = h("input", { type: "checkbox" });
  input.checked = settings[key] as boolean;
  input.addEventListener("change", () => {
    (settings[key] as boolean) = input.checked;
    saveSettings();
    if (lastResult) render(lastResult);
  });
  return h("label", { class: "row check" }, input, h("span", {}, label));
}

function selectField(label: string, key: keyof Settings, choices: Array<[string, string]>): HTMLElement {
  const sel = h("select", {}, ...choices.map(([v, t]) => h("option", { value: v }, t)));
  sel.value = settings[key] as string;
  sel.addEventListener("change", () => {
    (settings[key] as string) = sel.value;
    saveSettings();
  });
  return h("label", { class: "row" }, h("span", {}, label), sel);
}

function renderSettings() {
  const box = $("#settings");
  const placeList = places.length
    ? h("ul", { class: "places" }, ...places.map((p) => {
        const del = h("button", { type: "button", class: "small" }, "削除");
        del.onclick = () => {
          places = places.filter((x) => x !== p);
          savePlaces();
          refreshDatalist();
          renderSettings();
        };
        return h("li", {}, h("span", {}, p.name), del);
      }))
    : h("p", { class: "muted small" }, "まだありません。地図をタップして「この場所を登録」で足せます。");
  box.replaceChildren(
    h("summary", {}, "設定"),
    h("h3", {}, "絞り込みと並べ方"),
    selectField("運賃の条件", "fareFilter", [["noHigher", "高くならないものだけ（安い・同等）"], ["cheaper", "安くなるものだけ"], ["any", "気にしない"]]),
    selectField("ほかの案の並べ方", "sort", [["efficiency", "稼ぎ効率の順"], ["steps", "歩数の多い順"], ["fare", "運賃の安い順"]]),
    h("h3", {}, "結果に出すもの"),
    checkField("運賃の差", "showFare"),
    checkField("乗り換えの回数", "showTransfers"),
    checkField("稼ぎ効率（1分あたりの歩数）", "showEfficiency"),
    h("h3", {}, "歩き方"),
    numberField("歩く速さ（分速 m）", "walkSpeedMpm", 40, 120),
    numberField("歩幅（cm）", "strideCm", 40, 110),
    numberField("駅まで歩く上限（分）", "maxAccessMin", 5, 90),
    numberField("駅から歩く上限（分）", "maxEgressMin", 5, 90),
    numberField("途中で駅の間を歩く上限（分）", "maxTransferWalkMin", 0, 30),
    h("h3", {}, "登録した場所"),
    h("p", { class: "muted small" }, "この端末のブラウザの中にだけ保存します。"),
    placeList,
    h("button", { type: "button", class: "small", id: "reset" }, "設定を最初に戻す"),
  );
  box.querySelector("#reset")!.addEventListener("click", () => {
    settings = { ...DEFAULTS };
    saveSettings();
    renderSettings();
  });
}
renderSettings();
