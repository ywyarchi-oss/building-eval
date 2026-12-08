// 匯出評估資料（JSON），交給其他系統產生簡報
// 格式說明見 docs/評估資料格式.md；欄位有變動時要更新 SCHEMA 版本
import * as G from "./geom.js";
import { PARK, PLAN, planName, ROLE, linePts } from "./engine.js";
import { pick as pickMarket, rocText } from "./market.js";

export const SCHEMA = "building-eval/1.0";
const r2 = x => x == null || isNaN(+x) ? null : Math.round(+x * 100) / 100;
const area = m2 => m2 == null ? null : { m2: r2(m2), ping: r2(G.toPing(+m2)) };
const RESULT = v => v === null ? "待查" : v ? "符合" : "不符";
const ROAD_TYPE = { plan: "計畫道路", existing: "現有巷道", nonurban: "非都市道路" };

export function buildExport(C, R, S, opt = {}) {
  const s = C.site, L = C.layout, U = R.units || [];
  const res = R.res || {};
  const landnos = String(s.landnos || "").split(/[,、\s]+/).filter(Boolean);
  const yards = U.map(u => u.yard).filter(v => v != null);
  const fin = R.fin || {};
  const n = R.n || 0;

  // 周邊行情：使用者勾選放進報告的案例＋手動新增
  let market = null;
  if (opt.marketData) {
    const m = pickMarket(opt.marketData, { town: s.town, road: s.road }, S.market);
    const picks = C.market.picks || m.list.slice(0, S.market.report).map(r => r.id);
    market = {
      title: C.market.title || m.title, subtitle: C.market.subtitle || m.subtitle,
      area: s.town, road: s.road || "", months: S.market.months, type: S.market.type,
      count: m.count, sameRoadCount: m.sameRoad,
      stats: { unitPriceMedian: r2(m.stats.unitMedian), totalPriceMedian: r2(m.stats.totalMedian), newUnitPriceMedian: r2(m.stats.newUnitMedian), newCount: m.stats.newCount, newAgeLimit: S.market.newAge },
      cases: m.list.filter(r => picks.includes(r.id)).map(r => ({ date: rocText(r.date), address: r.addr, road: r.road, totalPrice: r.total, unitPrice: r.unit, buildingPing: r.bldg, landPing: r.land, age: r.age, floors: r.floors, note: r.note || "" })),
      source: "內政部不動產交易實價查詢服務網開放資料", dataUpdated: opt.marketData.updated || null
    };
  }
  if (C.market.manual && C.market.manual.length) {
    market = market || { title: C.market.title || "", subtitle: C.market.subtitle || "", cases: [] };
    market.manualCases = C.market.manual.map(m => ({ name: m.name, totalPrice: m.total, unitPrice: m.unit || null, note: m.note || "", source: "使用者手動輸入（開價等）" }));
  }

  return {
    schema: SCHEMA,
    generatedAt: new Date().toISOString(),
    app: { name: "建築初期評估系統", url: opt.url || "" },
    units: { area: "m2 與 ping（坪）並列；1 坪 = 3.305785 m²", length: "m", money: "萬元（新臺幣）", price: "萬元／坪" },
    disclaimer: "初步評估，實際以主管機關核定為準。建築線為推估，須申請建築線指示（定）圖確認。",
    case: { id: C.id, name: C.name, company: S.company || "", updated: C.updated },

    site: {
      county: s.county, town: s.town, section: s.section, landNos: landnos,
      zoneType: s.zoneType === "nonurban" ? "非都市土地" : "都市計畫內",
      planArea: s.planArea || "", zone: s.zone || "",
      coverageRatio: +s.bc || 0, floorAreaRatio: +s.far || 0, farBonus: +s.bonus || 0,
      zoningConfirmed: !!s.confirmed,
      zoningSource: s.lookup ? `自動查得（${s.lookup.src || ""}），${s.confirmed ? "已確認" : "待確認"}` : "手動輸入",
      location: C.geo && C.geo.lat ? { lat: r2(C.geo.lat * 1e4) / 1e4, lon: r2(C.geo.lon * 1e4) / 1e4, aerialTiles: "https://wmts.nlsc.gov.tw/wmts/PHOTO2/default/GoogleMapsCompatible/{z}/{y}/{x}", aerialSource: "內政部國土測繪中心 國土測繪圖資服務雲" } : null,
      cadastral: C.cad && C.cad.meta ? { office: C.cad.meta.office || "", issued: C.cad.meta.date || "", scale: C.cad.meta.scale ? `1/${C.cad.meta.scale}` : "" } : null,
      parcels: (C.parcels || []).map(p => ({ no: p.no, role: ROLE[p.role] || p.role, measuredArea: area(G.area(p.poly)), registeredArea: p.regArea ? area(+p.regArea) : null })),
      area: {
        land: area(R.ownArea), roadDeduction: area(R.roadZoneArea || 0), base: area(R.base),
        setbackIncluded: area(R.setbackArea || 0), privateRoad: area(R.pathArea || 0)
      },
      landlocked: R.pocket ? {
        accessParcel: R.pocket.acc.no, accessRole: ROLE[R.pocket.acc.role] || "",
        existingWidth: r2(R.pocket.exW), requiredWidth: R.W, widenFromBase: r2(R.pocket.deficit(R.W)),
        note: `本案須取得 ${R.pocket.acc.no} 地號始能指定建築線，尚未取得前評估結果不成立`
      } : null
    },

    roads: C.bl.mode === "draw"
      ? (C.bl.lines || []).map((l, i) => { const P = linePts(l); return { label: `手畫建築線 ${i + 1}`, length: r2(P.slice(1).reduce((t, q, j) => t + G.dist(q, P[j]), 0)), points: P.length, outsideTreatment: l.type === "road" ? "退讓道路（不計入基地）" : "退縮建築（計入基地）" }; })
      : (R.roads || []).map(r => ({ adjacentParcel: r.label, type: ROAD_TYPE[r.type] || r.type, width: +r.width || null, plannedWidth: +r.planWidth || null, frontage: r2(r.frontage), buildingLineSetback: r2(r.sb), zoningSetback: +r.setback || 0, basis: r.why || "" })),
    buildingLineMode: C.bl.mode === "draw" ? "手畫" : "依道路推估",
    contactLength: r2(R.contact),

    layout: {
      plan: planName(res.plan, res.alsoA) || res.plan || "",
      parking: PARK[res.mode] ? PARK[res.mode].label : "",
      placement: (L.anchor || "rear") === "rear" ? "建物從後側地界生成（保留前院）" : "建物緊接車位",
      unitCount: n, unitWidth: r2(res.w || L.w), unitFootprint: area(+L.foot), floors: +L.floors,
      buildingDepth: r2(+L.foot / +(res.w || L.w)),
      perUnitFloorArea: area(n ? R.floorTotal / n : 0),
      frontYard: yards.length ? { min: r2(Math.min(...yards)), max: r2(Math.max(...yards)), minimumRule: (L.anchor || "rear") === "rear" ? r2(L.yardMin ?? 2) : null } : null,
      rearSetback: r2(L.rear),
      arcade: R.arcA ? { units: U.filter(u => u.arc).length, area: area(R.arcA), note: "一樓騎樓、二樓以上蓋到建築線；每戶建築面積含騎樓，一樓騎樓不計樓地板與容積、計入營造面積" } : null,
      cars: R.cars, legalParking: R.legalPark,
      privateRoad: R.W ? { width: R.W, requiredWidth: R.Wreq, length: r2(R.L), custom: +L.pw > 0 } : null,
      units: U.map((u, i) => ({ no: i + 1, width: r2(u.w), frontYard: r2(u.yard), cars: u.cars, indoorParking: u.indoor }))
    },

    regulation: {
      checkedAt: S.checkedAt,
      items: (R.checks || []).map(c => ({ item: c.item, rule: c.law, design: c.design, result: RESULT(c.ok), source: c.src || "" })),
      failCount: (R.checks || []).filter(c => c.ok === false).length,
      summary: {
        buildingArea: area(R.bldA), coverageAllowed: area(R.coverMax), coverageUsedPct: r2(R.base ? R.bldA / R.base * 100 : 0),
        totalFloorArea: area(R.floorTotal), farFloorArea: area(R.farFloor), farAllowed: area(R.farMax), farUsedPct: r2(R.base ? R.farFloor / R.base * 100 : 0),
        openSpace: area(R.base - R.bldA)
      }
    },

    market,

    finance: {
      items: (fin.rows || []).map(r => ({ name: r.name, basis: r.basisText, amount: r2(r.value) })),
      totalCost: r2(fin.cost), costPerUnit: r2(fin.perUnitCost),
      price: { mode: C.finance.price.mode === "ping" ? "每坪單價（萬／坪）" : "每戶總價（萬／戶）", low: +C.finance.price.lo, high: +C.finance.price.hi },
      salesLow: r2(fin.lo), salesHigh: r2(fin.hi),
      profitLow: r2(fin.profitLo), profitHigh: r2(fin.profitHi),
      profitPerUnitLow: r2(n ? fin.profitLo / n : null), profitPerUnitHigh: r2(n ? fin.profitHi / n : null)
    },

    conclusion: null,   // 結論／建議：第一版不自動產生，保留給 AI 或使用者補寫

    images: { planSvg: opt.planSvg || null }
  };
}

// 把畫面上的配置圖轉成可單獨使用的 SVG（CSS 變數換成實際顏色）
const PALETTE = { bg: "#ffffff", ink: "#16181a", mute: "#5c636a", line: "#dfe2e5", seg: "#9aa1a8", red: "#e6261f", grn: "#00a05a", yel: "#ffb400", blu: "#0a5cff" };
export function standaloneSvg(svgEl) {
  const hex2rgba = (h, a) => { const n = parseInt(h.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
  let s = svgEl.outerHTML;
  s = s.replace(/color-mix\(in srgb,\s*var\(--(\w+)\)\s*(\d+)%,\s*transparent\)/g, (_, k, p) => hex2rgba(PALETTE[k] || "#000000", (+p / 100).toFixed(2)));
  s = s.replace(/color-mix\(in srgb,\s*var\(--(\w+)\)\s*(\d+)%,\s*var\(--(\w+)\)\)/g, (_, k) => PALETTE[k] || "#000000");
  s = s.replace(/var\(--(\w+)\)/g, (_, k) => PALETTE[k] || "#000000");
  const vb = (svgEl.getAttribute("viewBox") || "0 0 100 100").split(/\s+/).map(Number);
  const W = 1600, H = Math.round(W * vb[3] / vb[2]);
  s = s.replace(/^<svg([^>]*)>/, (m, attrs) => `<svg xmlns="http://www.w3.org/2000/svg"${attrs.replace(/\s(id|class|role|aria-label)="[^"]*"/g, "")} width="${W}" height="${H}" font-family="Noto Sans TC, Microsoft JhengHei, sans-serif">`);
  return s;
}
