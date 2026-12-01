// 自動查詢：地號定位、使用分區、行政區
// 來源：彰化縣、臺中市政府的都市計畫地理資訊服務（ArcGIS），國土測繪中心開放 API
// 結果一律標示「自動查得，待確認」；查不到時改手動輸入並提供連結
// ⚠ 第一次部署後要實測：各縣市服務可能改版、擋跨網域（CORS）；擋的話在設定頁填入代理網址（worker/）

export const SOURCES = {
  "彰化縣": {
    parcel: "https://urbangis.chcg.gov.tw/arcgis/rest/services/CHCGMap/LAND/MapServer/0/query",
    zone: "https://urbangis.chcg.gov.tw/arcgis/rest/services/CHCGMap/CITYPLANS/MapServer/19/query",
    site: "https://urbangis.chcg.gov.tw/",
    where: (sec, m, c, town) => [
      `SECNAME='${sec}' AND LANDNO8='${pad4(m)}${pad4(c)}'` + (town ? ` AND TNAME LIKE '%${town}%'` : ""),
      `SECNAME='${sec}' AND LANDNO8='${pad4(m)}${pad4(c)}'`,
      `SECNAME='${sec}' AND LAND_NO='${c && +c ? `${m}-${c}` : m}'`
    ],
    area: a => +a.AREA || null, zoneName: a => a.ZONENAME || a.ZONE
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

export async function findParcel({ county, town, section, landno }, proxy) {
  const src = SOURCES[county];
  if (!src) return { ok: false, why: `${county || "此縣市"}尚未串接地號查詢` };
  const [m, c] = splitLandNo(landno);
  const sec = section.replace(/\s/g, ""), tcore = (town || "").replace(/[鄉鎮市區]$/, "");
  for (const w of src.where(sec, m, c, tcore)) {
    const url = `${src.parcel}?where=${encodeURIComponent(w)}&outFields=*&returnGeometry=true&outSR=4326&f=json`;
    try {
      const j = await get(url, proxy);
      if (j.error) continue;
      const f = (j.features || [])[0];
      if (!f) continue;
      const rings = f.geometry && f.geometry.rings || [];
      const ring = rings[0] || [];
      const ctr = ring.reduce((s, p) => [s[0] + p[0] / ring.length, s[1] + p[1] / ring.length], [0, 0]);
      return { ok: true, attrs: f.attributes, rings, center: ring.length ? ctr : null, regArea: src.area(f.attributes), source: src.parcel.replace(/\/query$/, "") };
    } catch (e) { return { ok: false, why: "連線失敗（" + e.message + "），可能被瀏覽器擋下，請在設定頁填入代理網址或改用手動", err: true }; }
  }
  return { ok: false, why: "查無此地號（地段名稱或地號格式可能不同）" };
}

export async function findZone(county, lon, lat, proxy) {
  const src = SOURCES[county];
  if (!src) return { ok: false, why: `${county || "此縣市"}尚未串接分區查詢` };
  const url = `${src.zone}?geometry=${lon},${lat}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=*&returnGeometry=false&f=json`;
  try {
    const j = await get(url, proxy);
    const f = (j.features || [])[0];
    if (!f) return { ok: true, urban: false, why: "此位置不在都市計畫分區圖內，可能是非都市土地" };
    const a = f.attributes, pick = re => { const k = Object.keys(a).find(k => re.test(k)); return k ? a[k] : null; };
    return { ok: true, urban: true, zone: src.zoneName(a), bc: pick(/建蔽/), far: pick(/容積率|容積$/), plan: pick(/計畫|PLAN/i), attrs: a, source: src.zone.replace(/\/query$/, "") };
  } catch (e) { return { ok: false, why: "連線失敗（" + e.message + "）", err: true }; }
}

export async function findAdmin(lon, lat, proxy) {
  try {
    const x = await get(`https://api.nlsc.gov.tw/other/TownVillagePointQuery/${lon}/${lat}/4326`, proxy, true);
    const t = tag => { const m = x.match(new RegExp(`<${tag}>([^<]*)</${tag}>`)); return m ? m[1] : ""; };
    return { ok: true, county: t("ctyName"), town: t("townName"), section: t("sectName"), village: t("villageName") };
  } catch (e) { return { ok: false, why: e.message }; }
}
