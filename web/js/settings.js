// 設定頁的預設值：每一項都附法源與查核日期，使用者可在系統「設定」頁修改
// ⚠ = 待核對（見專案文件「法規預設值與法源清單」）
export const SETTINGS_VERSION = 1;

export const DEFAULT_SETTINGS = {
  version: SETTINGS_VERSION,
  company: "",
  checkedAt: "2026-11-27",
  units: { primary: "ping" },            // ping=坪為主；m2=平方公尺為主
  stall: { w: 2.5, l: 5.5, src: "建築技術規則建築設計施工編第 60 條" },
  unit: { foot: 40, wMin: 4, wMax: 7, w: 5.6, floors: 4, rear: 1.5, anchor: "rear", yardMin: 2, src: "使用者團隊慣例（2026-11-30 後側距地界 1.5 m；2026-12-01 建物從後側地界生成、保留前院）" },
  parkingAutoOrder: ["two", "in2", "par", "one", "in1"],
  indoorParkingExemptFar: true,          // ⚠ 室內停車位不計容積（待核對第 60 條連棟透天規定）
  parking: {
    urban: { exempt: 500, per: 150, src: "建築技術規則建築設計施工編第 59 條（第二類，都市計畫內）" },
    nonurban: { exempt: 500, per: 300, src: "同上（都市計畫外）⚠ 待核對表格原文" },
    basis: "building",                   // building=整棟合計；unit=每戶分別（⚠ 待使用者確認實務認定）
    rule: "§59 表列；都市計畫書另有規定者從其規定"
  },
  privateRoad: {
    widths: [[10, 2], [20, 3], [Infinity, 5]], bigFloor: 1000, bigWidth: 6, minContact: 2,
    src: "建築技術規則建築設計施工編第 2 條；建築法第 42 條"
  },
  balcony: { ratio: 0.125, min: 8, src: "建築技術規則建築設計施工編第 162 條（無共同梯廳住宅）" },
  bonusCap: { urban: 0.2, src: "都市計畫法臺灣省施行細則第 34-3 條（1.2 倍法定容積）" },
  nonurbanCenterline: { half: 3, keepIfWidth: 6, src: "實施區域計畫地區建築管理辦法第 11 條" },
  zoneDefaults: {
    urban: { "住宅區": [60, 200], "商業區": [80, 280], "乙種工業區": [70, 210], "農業區": [10, 0] },
    nonurban: { "甲種建築用地": [60, 240], "乙種建築用地": [60, 240], "丙種建築用地": [40, 120], "丁種建築用地": [70, 300] },
    src: "都市計畫法臺灣省施行細則第 32、34 條；非都市土地使用管制規則第 9 條 ⚠"
  },
  // 現有巷道退讓（各縣市建築管理自治條例）
  counties: {
    "彰化縣": { lane: { kind: "len", short: 4, long: 6, single: 40, double: 80, industrial: 8 }, arcade: { roadMin: 7, depth: 3.75, zones: ["商業區", "住宅區"] }, src: "彰化縣建築管理自治條例第 5、19 條 ⚠" },
    "臺中市": { lane: { kind: "len", short: 4, long: 6, single: 40, double: 80, industrial: 8 }, arcade: { roadMin: 7, depth: 4, zones: ["商業區", "住宅區"] }, src: "臺中市建築管理自治條例第 20 條；臺中市騎樓及無遮簷人行道設置標準 ⚠" },
    "雲林縣": { lane: { kind: "flat", width: 6, industrial: 8 }, arcade: { roadMin: 7, depth: 3.5, zones: ["商業區"], residentialRoadMin: 15 }, src: "雲林縣建築管理自治條例第 5 條；雲林縣騎樓設置標準 ⚠" },
    "苗栗縣": { lane: { kind: "len", short: 4, long: 6, single: 40, double: 80, industrial: 8 }, arcade: null, src: "苗栗縣建築管理自治條例第 6 條 ⚠" },
    "嘉義縣": { lane: { kind: "len", short: 4, long: 6, single: 40, double: 80, industrial: 8, outsideUrban: 6 }, arcade: null, src: "嘉義縣建築管理自治條例第 5 條 ⚠" }
  },
  // 地區範本（都市計畫區退縮、建蔽、容積），等土管要點整理後陸續加入
  planAreas: [
    { county: "彰化縣", name: "彰化市", zones: { "住宅區": [60, 200], "住宅區(註)": [60, 140], "商業區": [80, 280], "乙種工業區": [70, 210] }, note: "整體開發地區：住宅區退 5 m、商業區退 6 m（臨道路 2 m 無遮簷人行步道），其他依自治條例 ⚠ 待官方核對", date: "109.06" },
    { county: "彰化縣", name: "田尾園藝特定區", zones: { "住宅區": [60, 200], "商業區": [80, 320] }, note: "1,000 m² 以上住商及市地重劃區內基地退 4 m ⚠", date: "105.08.05" }
  ],
  market: { months: 12, newAge: 5, list: 10, report: 5, type: "透天厝" },
  finance: {
    items: [
      { id: "land", name: "地價", method: "area", basis: "land", unit: 10 },
      { id: "build", name: "營造", method: "area", basis: "floor", unit: 12 },
      { id: "mgmt", name: "管銷", method: "pct", of: "build", pct: 12 }
    ],
    price: { mode: "unit", lo: 1100, hi: 1250 }
  },
  proxyUrl: "",                          // 選用：Cloudflare Worker 代理網址（政府網站擋跨網域時使用）
  notifyEmail: ""
};

export function laneWidthRequired(settings, county, road, ctx) {
  const c = settings.counties[county];
  if (!c) return null;
  const r = c.lane;
  if (ctx.industrial && r.industrial) return r.industrial;
  if (r.kind === "flat") return r.width;
  if (!ctx.urban && r.outsideUrban) return r.outsideUrban;
  const lim = road.exits === 2 ? r.double : r.single;
  if (road.laneLength == null || road.laneLength === "") return r.long;   // 長度未知時取嚴
  return road.laneLength <= lim ? r.short : r.long;
}

export function privateRoadWidth(settings, L, floor) {
  const s = settings.privateRoad;
  if (floor >= s.bigFloor) return s.bigWidth;
  for (const [lim, w] of s.widths) if (L < lim) return w;
  return s.widths[s.widths.length - 1][1];
}
