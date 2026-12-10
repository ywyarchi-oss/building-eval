// 自動查詢：地號定位、使用分區、行政區
// 來源：彰化縣、臺中市政府的都市計畫地理資訊服務（ArcGIS），國土測繪中心開放 API
// 結果一律標示「自動查得，待確認」；查不到時改手動輸入並提供連結
// ⚠ 第一次部署後要實測：各縣市服務可能改版、擋跨網域（CORS）；擋的話在設定頁填入代理網址（worker/）

import { inside, distSeg, centroid } from "./geom.js";

export const SOURCES = {
  "彰化縣": {
    // 縣府防火牆會擋 query?where=…（2026-12-01 實測），改用 find：以 8 碼地號找全縣同號土地，再比對地段
    find: "https://urbangis.chcg.gov.tw/arcgis/rest/services/CHCGMap/LAND/MapServer/find",
    findField: "LANDNO8", findLayer: 0, secField: "SECNAME", townField: "TNAME",
    identify: "https://urbangis.chcg.gov.tw/arcgis/rest/services/CHCGMap/CITYPLANS/MapServer/identify", identifyLayer: 19,
    parcel: "https://urbangis.chcg.gov.tw/arcgis/rest/services/CHCGMap/LAND/MapServer/0/query",
    zone: "https://urbangis.chcg.gov.tw/arcgis/rest/services/CHCGMap/CITYPLANS/MapServer/19/query",
    site: "https://urbangis.chcg.gov.tw/",
    where: (sec, m, c, town) => [
      `SECNAME='${sec}' AND LANDNO8='${pad4(m)}${pad4(c)}'` + (town ? ` AND TNAME LIKE '%${town}%'` : ""),
      `SECNAME='${sec}' AND LANDNO8='${pad4(m)}${pad4(c)}'`,
      `SECNAME='${sec}' AND LAND_NO='${c && +c ? `${m}-${c}` : m}'`
    ],
    area: a => +a.AREA || null, zoneName: a => a.ZONENAME || a.ZONE,
    // 地籍圖層自帶非都市土地使用分區（AA11）與使用地類別（AA12）、地目（AA08）、公告土地現值（AA16，元/m²）
    nonurban: a => a.AA11 ? { district: a.AA11, landUse: a.AA12 || "", landClass: a.AA08 || "", value: +a.AA16 || null } : null
  },
  "臺中市": {
    parcel: "https://mcgbm.taichung.gov.tw/arcgis/rest/services/urpd_tccgupMap/MapServer/1/query",
    zone: "https://mcgbm.taichung.gov.tw/arcgis/rest/services/URBAN97/MapServer/1/query",
    site: "https://mcgbm.taichung.gov.tw/",
    where: (sec, m, c) => [
      `landdesc='${sec}' AND landmon='${pad4(m)}' AND landchild='${pad4(c)}'`,
      `landdesc='${sec}' AND landmon='${m}' AND landchild='${+c || 0}'`,
      `landdesc='${sec}' AND landmon=${+m} AND landchild=${+c || 0}`
    ],
    area: () => null,
    zoneName: a => { const k = Object.keys(a).find(k => /分區|ZONE/i.test(k)); return k ? a[k] : ""; }
  }
};
export const MANUAL_LINKS = [
  ["全國土地使用分區資料查詢系統", "https://luz.tcd.gov.tw/web/"],
  ["國土測繪圖資服務雲", "https://maps.nlsc.gov.tw/"],
  ["彰化縣都市計畫地理資訊", "https://urbangis.chcg.gov.tw/"],
  ["臺中市都市計畫查詢", "https://mcgbm.taichung.gov.tw/"],
  ["雲林縣城鄉發展資訊服務網", "http://urbangis.yunlin.gov.tw/YLCITYGIS/GISMAP.aspx"]
];
const pad4 = v => String(+v || 0).padStart(4, "0");

async function get(url, proxy, asText = false) {
  const tries = proxy ? [url, proxy + (proxy.includes("?") ? "&" : "?") + "url=" + encodeURIComponent(url)] : [url];
  let err;
  for (const u of tries) {
    try {
      const r = await fetch(u, { mode: "cors" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return asText ? await r.text() : await r.json();
    } catch (e) { err = e; }
  }
  throw err;
}

export function splitLandNo(no) { const [m, c] = String(no).split("-"); return [m, c || "0"]; }

const pickSection = (list, src, sec, town) => {
  const norm = x => String(x || "").replace(/\s/g, "");
  let c = list.filter(f => norm(f.attributes[src.secField]) === sec);
  if (c.length > 1 && town) c = c.filter(f => norm(f.attributes[src.townField]).includes(town));
  return c[0] || null;
};
// 地號中心：用面積形心（頂點平均會偏向頂點密集的那一側，例如弧形路邊）
const ringsCenter = rings => { const r = (rings || [])[0] || []; return r.length ? centroid(r) : null; };

export async function findParcel({ county, town, section, landno }, proxy) {
  const src = SOURCES[county];
  if (!src) return { ok: false, why: `${county || "此縣市"}尚未串接地號查詢` };
  const [m, c] = splitLandNo(landno);
  const sec = section.replace(/\s/g, ""), tcore = (town || "").replace(/[鄉鎮市區]$/, "");
  if (src.find) {
    const url = `${src.find}?searchText=${pad4(m)}${pad4(c)}&contains=false&searchFields=${src.findField}&layers=${src.findLayer}&returnGeometry=true&sr=4326&f=json`;
    try {
      const j = await get(url, proxy);
      if (j.error) return { ok: false, why: "縣府服務回傳錯誤：" + (j.error.message || "") };
      const f = pickSection(j.results || [], src, sec, tcore);
      if (!f) return { ok: false, why: `查無「${sec}」${landno} 地號（全縣同號 ${(j.results || []).length} 筆，地段名稱不符）` };
      const rings = f.geometry && f.geometry.rings || [];
      return { ok: true, attrs: f.attributes, rings, center: ringsCenter(rings), regArea: src.area(f.attributes), nonurban: src.nonurban ? src.nonurban(f.attributes) : null, source: src.find.replace(/\/find$/, "") };
    } catch (e) { return { ok: false, why: "連線失敗（" + e.message + "），請在設定頁填入代理網址或改用手動", err: true }; }
  }
  for (const w of src.where(sec, m, c, tcore)) {
    const url = `${src.parcel}?where=${encodeURIComponent(w)}&outFields=*&returnGeometry=true&outSR=4326&f=json`;
    try {
      const j = await get(url, proxy);
      if (j.error) continue;
      const f = (j.features || [])[0];
      if (!f) continue;
      const rings = f.geometry && f.geometry.rings || [];
      return { ok: true, attrs: f.attributes, rings, center: ringsCenter(rings), regArea: src.area(f.attributes), nonurban: null, source: src.parcel.replace(/\/query$/, "") };
    } catch (e) { return { ok: false, why: "連線失敗（" + e.message + "），可能被瀏覽器擋下，請在設定頁填入代理網址或改用手動", err: true }; }
  }
  return { ok: false, why: "查無此地號（地段名稱或地號格式可能不同）" };
}

// 地號範圍內取樣點：經緯度換成公尺後打格網，只取在地號內、離邊界 ≥ inset 公尺的點
// （地籍圖與分區圖常有 1～2 m 誤差，邊緣的點容易落到隔壁的道路）
export function samplePoints(rings, n = 24, inset = 1.5) {
  const R = (rings || [])[0] || [];
  if (R.length < 3) return [];
  const lat0 = R.reduce((s, p) => s + p[1], 0) / R.length, kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110574;
  const M = R.map(p => [p[0] * kx, p[1] * ky]);
  const xs = M.map(p => p[0]), ys = M.map(p => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const step = Math.max(x1 - x0, y1 - y0) / n;
  const near = q => M.some((a, i) => distSeg(q, a, M[(i + 1) % M.length]) < inset);
  const out = [], loose = [];
  for (let x = x0 + step / 2; x < x1; x += step) for (let y = y0 + step / 2; y < y1; y += step) {
    const q = [x, y];
    if (!inside(q, M)) continue;
    (near(q) ? loose : out).push([x / kx, y / ky]);
  }
  return out.length >= 3 ? out : out.concat(loose);   // 很窄的地號：邊緣點也用
}

// 各分區占地號的比例：features = [{ attrs, rings }]（rings 為經緯度），回傳依比例排序
export function zoneShares(points, features, nameOf) {
  if (!points.length) return [];
  const cnt = new Map();
  for (const q of points) {
    const f = features.find(f => (f.rings || []).reduce((c, r) => inside(q, r) ? !c : c, false));
    const k = f ? nameOf(f.attrs) || "（未命名）" : null;
    if (k === null) continue;
    const e = cnt.get(k) || { zone: k, n: 0, attrs: f.attrs };
    e.n++; cnt.set(k, e);
  }
  return [...cnt.values()].map(e => ({ zone: e.zone, pct: Math.round(e.n / points.length * 100), attrs: e.attrs })).sort((a, b) => b.pct - a.pct);
}

// 使用分區：有地號範圍時，抓範圍內所有分區圖形，依面積比例判定（不再只看一個點）
export async function findZone(county, lon, lat, proxy, rings) {
  const src = SOURCES[county];
  if (!src) return { ok: false, why: `${county || "此縣市"}尚未串接分區查詢` };
  const pts = samplePoints(rings);
  const pack = (a, extra = {}) => {
    const pick = re => { const k = Object.keys(a).find(k => re.test(k)); return k ? a[k] : null; };
    return { ok: true, urban: true, zone: src.zoneName(a), bc: pick(/建蔽/), far: pick(/容積率|容積$/), plan: pick(/計畫|PLAN/i), attrs: a, ...extra };
  };
  if (pts.length) {
    const R = rings[0], xs = R.map(p => p[0]), ys = R.map(p => p[1]);
    const env = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].join(",");
    const url = src.identify
      ? `${src.identify}?geometry=${env}&geometryType=esriGeometryEnvelope&sr=4326&layers=all:${src.identifyLayer}&tolerance=0&mapExtent=${env}&imageDisplay=400,400,96&returnGeometry=true&f=json`
      : `${src.zone}?geometry=${env}&geometryType=esriGeometryEnvelope&inSR=4326&outSR=4326&spatialRel=esriSpatialRelIntersects&outFields=*&returnGeometry=true&f=json`;
    try {
      const j = await get(url, proxy);
      const feats = (j.results || j.features || []).map(f => ({ attrs: f.attributes, rings: f.geometry && f.geometry.rings }));
      if (feats.some(f => f.rings && f.rings.length)) {
        const sh = zoneShares(pts, feats, src.zoneName);
        if (!sh.length) return { ok: true, urban: false, why: "此位置不在都市計畫分區圖內，可能是非都市土地" };
        const inPlan = sh.reduce((s, e) => s + e.pct, 0);
        return pack(sh[0].attrs, { shares: sh.map(({ zone, pct }) => ({ zone, pct })), outside: Math.max(0, 100 - inPlan), source: (src.identify || src.zone) });
      }
    } catch (e) { /* 改用單點查詢 */ }
  }
  // 沒有地號範圍（或服務不給圖形）：退回單點查詢
  const d = 0.0005;
  const url = src.identify
    ? `${src.identify}?geometry=${lon},${lat}&geometryType=esriGeometryPoint&sr=4326&layers=all:${src.identifyLayer}&tolerance=0&mapExtent=${lon - d},${lat - d},${lon + d},${lat + d}&imageDisplay=400,400,96&returnGeometry=false&f=json`
    : `${src.zone}?geometry=${lon},${lat}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=*&returnGeometry=false&f=json`;
  try {
    const j = await get(url, proxy);
    const f = (j.results || j.features || [])[0];
    if (!f) return { ok: true, urban: false, why: "此位置不在都市計畫分區圖內，可能是非都市土地" };
    return pack(f.attributes, { single: true, source: src.zone.replace(/\/query$/, "") });
  } catch (e) { return { ok: false, why: "連線失敗（" + e.message + "）", err: true }; }
}

export async function findAdmin(lon, lat, proxy) {
  try {
    const x = await get(`https://api.nlsc.gov.tw/other/TownVillagePointQuery/${lon}/${lat}/4326`, proxy, true);
    const t = tag => { const m = x.match(new RegExp(`<${tag}>([^<]*)</${tag}>`)); return m ? m[1] : ""; };
    return { ok: true, county: t("ctyName"), town: t("townName"), section: t("sectName"), village: t("villageName") };
  } catch (e) { return { ok: false, why: e.message }; }
}
