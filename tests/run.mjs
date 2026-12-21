// 自動驗收測試：node tests/run.mjs
// 驗收案例（需求規格第 14 節）＋計算工具的單元測試
// 若 tests/pdf/ 內有謄本 PDF 且找得到 pdfjs-dist，另外測試 PDF 讀取
import fs from "node:fs";
import path from "node:path";
import * as G from "../web/js/geom.js";
import { compute, newCase, optimizePaths, shiftPath, pathAnchors, pathCorners } from "../web/js/engine.js";
import { edgeNeighbors } from "../web/js/cadastral.js";
import { DEFAULT_SETTINGS } from "../web/js/settings.js";
import { pick, roadOf } from "../web/js/market.js";
import { parseCsv } from "../scripts/lib.mjs";
import { buildExport, standaloneSvg, SCHEMA } from "../web/js/export.js";
import { reportHtml } from "../web/js/report.js";
import { PLAN_AREAS, findPlan, planParkingCount } from "../web/js/zoning.js";

const DIR = path.dirname(new URL(import.meta.url).pathname);
const S = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
let pass = 0, fail = 0;
function ok(name, cond, info = "") { if (cond) { pass++; console.log("  ✓", name); } else { fail++; console.log("  ✗", name, info); } }
const near = (a, b, tol) => Math.abs(a - b) <= tol;

function caseFrom(fx, roles = {}) {
  const C = newCase(S);
  Object.assign(C.site, { county: fx.meta.county, town: fx.meta.town, section: fx.meta.section, landnos: (fx.meta.landnos || []).join(",") });
  C.cad = { W: fx.W, H: fx.H, segs: fx.segs, labels: fx.labels };
  C.parcels = fx.parcels.map(p => ({ no: p.no, poly: p.poly, role: roles[p.no] || "base", edgeLabels: edgeNeighbors(p.poly, fx, fx.parcels.map(q => q.no)).map(x => x.label) }));
  return C;
}
const fx = n => JSON.parse(fs.readFileSync(path.join(DIR, "fixtures", n + ".json"), "utf8"));

console.log("幾何");
ok("矩形面積", G.area([[0, 0], [10, 0], [10, 5], [0, 5]]) === 50);
ok("點在多邊形內", G.inside([1, 1], [[0, 0], [10, 0], [10, 5], [0, 5]]) && !G.inside([11, 1], [[0, 0], [10, 0], [10, 5], [0, 5]]));
ok("凸多邊形重疊", G.overlap([[0, 0], [2, 0], [2, 2], [0, 2]], [[1, 1], [3, 1], [3, 3], [1, 3]]) && !G.overlap([[0, 0], [1, 0], [1, 1], [0, 1]], [[1, 0], [2, 0], [2, 1], [1, 1]]));
const reg = G.makeRegion([[[0, 0], [10, 0], [10, 10], [0, 10]], [[10, 0], [20, 0], [20, 10], [10, 10]]]);
ok("兩宗合併後跨界矩形仍在基地內", reg.contains([[8, 2], [12, 2], [12, 4], [8, 4]]));
ok("凹多邊形：矩形跨過缺口時判定不在內", !G.makeRegion([[[0, 0], [10, 0], [10, 10], [6, 10], [6, 4], [4, 4], [4, 10], [0, 10]]]).contains([[2, 6], [8, 6], [8, 8], [2, 8]]));

console.log("實價登錄與行情");
ok("CSV 引號與逗號", JSON.stringify(parseCsv('a,"b,c","d""e"\n1,2,3')) === JSON.stringify([["a", "b,c", 'd"e'], ["1", "2", "3"]]));
ok("路名擷取", roadOf("彰化縣花壇鄉溪南街280巷12弄1~30號") === "溪南街" && roadOf("花壇鄉中山路二段294之20號") === "中山路二段");
const today = new Date(2026, 10, 30);
const data = { rows: [
  ["花壇鄉", "花壇鄉宮口巷15號", "1150915", 1190, 25.99, 45.79, 33.56, 1.9, 3, "", 0, "宮口巷", "a"],
  ["花壇鄉", "花壇鄉中山路二段294之20號", "1150715", 1080, 20.9, 51.66, 23.34, 34, 4, "", 0, "中山路二段", "b"],
  ["花壇鄉", "花壇鄉光明路61號", "1150815", 550, 11.99, 45.89, 22.57, 44.3, 2, "二親等間交易", 1, "光明路", "c"],
  ["花壇鄉", "花壇鄉中山路一段322號", "1140101", 1200, 24.4, 49.27, 25.3, 40.8, 3, "", 0, "中山路一段", "d"]
] };
let m = pick(data, { town: "花壇鄉", road: "中山路二段", today }, S.market);
ok("同路段優先、排除特殊交易與過期資料", m.list[0].id === "b" && m.count === 2 && !m.list.some(r => r.id === "c" || r.id === "d"));
ok("標題：同路段", m.title === "最接近的同路段成交為 1,080 萬元");
m = pick(data, { town: "花壇鄉", road: "溪南街", today }, S.market);
ok("標題：同鄉鎮中位數", m.title === "同鄉鎮近一年透天成交中位數為 1,135 萬元");
m = pick(data, { town: "埤頭鄉", road: "", today }, S.market);
ok("標題：查無資料", m.title === "周邊近一年無透天厝成交紀錄");

console.log("驗收案例 2：彰化縣花壇鄉溪南段 1434（2026-11-30）");
{
  const F = fx("1434");
  ok("謄本面積 1,828.85 m²", near(F.parcels[0].area, 1828.85, .05), F.parcels[0].area);
  const C = caseFrom(F);
  const labs = C.parcels[0].edgeLabels;
  ok("北側相鄰地號判讀為 1376", labs.includes("1376"));
  ok("東側相鄰判讀含 1433、1433-1、1433-2", ["1433", "1433-1", "1433-2"].every(x => labs.includes(x)));
  C.roads = [{ label: "1376", type: "plan", width: 6, edgeKeys: [] }];
  let R = compute(C, S);
  ok("臨 1376 相接 40.52 m", near(R.contact, 40.52, .05), R.contact);
  ok("自動方案為內通路、6 m 通路（總樓地板 ≥ 1,000 m²）", R.res.plan === "B" && R.W === 6, `${R.res.plan} ${R.W}`);
  ok("後側距地界 1.5 m 時排出 12 戶（戶外 2 車）", R.n === 12 && R.res.mode === "two", `${R.n} ${R.res.mode}`);
  ok("每戶後側退距帶都在地界內", R.units.every(u => u.back));
  ok("法規全部符合", R.checks.every(c => c.ok !== false), JSON.stringify(R.checks.filter(c => c.ok === false)));
  ok("建物從後側地界生成：每戶前院 ≥ 車位深 5.5 m，且建物後側距地界剛好 1.5 m", R.units.every(u => u.yard >= 5.5 - 1e-6) && R.units.some(u => u.yard > 6));
  C.layout.anchor = "front"; R = compute(C, S);
  ok("舊做法（建物緊接車位）：12 戶、前院都是 5.5 m", R.n === 12 && R.units.every(u => Math.abs(u.yard - 5.5) < 1e-6), R.n);
  C.layout.rear = 0; R = compute(C, S);
  ok("舊做法、不留後側退距時：內通路 13 戶；自動加沿建築線 14 戶且法規全符合", compute(C, S, { plan: "B" }).n === 13 && R.n === 14 && R.res.alsoA && R.checks.every(c => c.ok !== false), R.n);
  C.layout.anchor = "rear"; C.layout.rear = 1.5;
  C.layout.park = "in2"; C.layout.yardMin = 3; R = compute(C, S);
  ok("室內停車時前院仍 ≥ 前院最小深度 3 m", R.n > 0 && R.units.every(u => u.yard >= 3 - 1e-6), R.n);
  C.layout.park = "auto"; C.layout.yardMin = 2;
  C.roads = [{ label: "1376", type: "existing", width: 4, laneLength: 100, exits: 1, edgeKeys: [] }];
  R = compute(C, S);
  ok("彰化縣現有巷道 4 m、長 100 m → 退讓至 6 m，基地側退 1 m", near(R.roads[0].sb, 1, 1e-9) && R.roadZoneArea > 38 && R.roadZoneArea < 42, `${R.roads[0].sb} ${R.roadZoneArea}`);
  C.roads = [{ label: "1376", type: "existing", width: 3, laneLength: 30, exits: 1, edgeKeys: [] }];
  R = compute(C, S);
  ok("巷道 3 m、單向 30 m → 退讓至 4 m（退 0.5 m）", near(R.roads[0].sb, .5, 1e-9));
  C.roads = [{ label: "1376", type: "plan", width: 6, edgeKeys: [] }];
  C.layout.plan = "D"; C.layout.paths = [[[45, 27.3], [51, 72]]];
  R = compute(C, S);
  ok("手畫通路：起點接建築線、6 m", R.pathInfo && R.pathInfo[0].conn === "建築線" && R.W === 6, JSON.stringify(R.pathInfo));
  C.layout.pw = 4; R = compute(C, S);
  ok("自訂通路寬 4 m < 法規 → 法規檢討不符", R.checks.find(c => c.item === "私設通路寬度").ok === false);
  C.layout.pw = 0; C.layout.plan = "auto"; C.layout.paths = [];
  C.layout.unitMode = "count"; C.layout.count = 8; R = compute(C, S);
  ok("指定 8 戶時剛好 8 戶", R.n === 8, R.n);
  C.layout.unitMode = "width";
  C.bl = { mode: "draw", lines: [{ a: [24.6, 34.2], b: [64.3, 25.7], flip: false, type: "road" }, { a: [27, 31.5], b: [29.5, 50], flip: false, type: "setback" }] };
  R = compute(C, S);
  ok("手畫兩條建築線：退讓道路不計入基地、退縮建築計入", R.roadZoneArea > 100 && R.setbackArea > 20 && near(R.base, R.ownArea - R.roadZoneArea, 1e-6), `${R.roadZoneArea} ${R.setbackArea}`);
  {
    const bent = [[42.2, 77.3], [49.0, 76.8], [55.6, 75.5], [59.4, 73.9], [61.0, 72.9]];
    C.bl = { mode: "draw", lines: [{ pts: bent, flip: false, type: "setback" }] };
    const Rp = compute(C, S);
    C.bl = { mode: "draw", lines: [{ a: bent[0], b: bent[4], flip: false, type: "setback" }] };
    const Rs = compute(C, S);
    ok("手畫多點建築線（微彎 5 點）：方向相近的段合成基準線，戶數不少於直線", Rp.n >= Rs.n && Rp.n >= 11 && Rp.bls.length === 1, `${Rp.n} vs ${Rs.n}`);
    ok("舊格式（a、b 兩點）仍可讀", Rs.bls.length === 1 && Rs.n > 0);
    const L3 = [[64.9, 25.55], [27.3, 33.5], [30.1, 54.3]];
    C.bl = { mode: "draw", lines: [{ pts: L3, flip: false, type: "setback" }] };
    const Rl = compute(C, S);
    C.bl = { mode: "draw", lines: [{ pts: [L3[0], L3[1]], flip: false, type: "setback" }, { pts: [L3[1], L3[2]], flip: false, type: "setback" }] };
    const R2 = compute(C, S);
    ok("L 形折線：兩條排戶基準線，轉角補滿（退縮面積比分兩條畫大）", Rl.bls.length === 2 && Rl.setbackArea > R2.setbackArea + 3 && Rl.n === R2.n, `${Rl.bls.length} ${Rl.setbackArea.toFixed(1)} ${R2.setbackArea.toFixed(1)} ${Rl.n}/${R2.n}`);
    C.bl = { mode: "draw", lines: [{ pts: L3, flip: true, type: "setback" }] };
    ok("翻轉：整條折線的道路側一起換邊", compute(C, S).setbackArea > 1000);
  }
}

console.log("驗收案例 1：彰化縣埤頭鄉稻香段 555-9（袋地＋私設通路）");
{
  const F = fx("555");
  const a9 = F.parcels.find(p => p.no === "555-9"), a8 = F.parcels.find(p => p.no === "555-8");
  ok("555-9 ≈ 840.95 m²", near(a9.area, 840.95, .1), a9.area);
  ok("555-8 ≈ 348.47 m²", near(a8.area, 348.47, .1), a8.area);
  const C = caseFrom(F, { "555-9": "base", "555-8": "access-buy" });
  Object.assign(C.site, { zone: "商業區", bc: 60, far: 240 });
  // 使用者在圖上點選 555-8 南側三段為臨 606（自動判讀把西段誤判為 613，可在畫面修正）
  C.roads = [{ label: "606", type: "existing", width: 8, edgeKeys: ["555-8:0", "555-8:1", "555-8:2"] }];
  const R = compute(C, S);
  ok("555-9 本身不臨路 → 以 555-8 為通路（袋地）", !!R.pocket);
  ok("與 606 相接約 26.7 m（≥ 2 m）", near(R.contact, 26.7, .2), R.contact);
  ok("通路長度約 60～75 m", R.L >= 60 && R.L <= 75, R.L);
  ok("法定通路寬度 6 m", R.W === 6 && R.Wreq === 6, `${R.W} ${R.Wreq}`);
  ok("555-8 現況寬度約 4.06 m", near(R.pocket.exW, 4.06, .15), R.pocket.exW);
  const d = R.pocket.deficit(R.W);
  ok("555-9 需讓出約 1.94 m", near(d, 1.94, .15), d);
  ok("讓出面積約 127 m²", near(d * R.pocket.f.len, 127, 10), d * R.pocket.f.len);
  ok("排出 11 戶", R.n === 11, R.n);
  ok("總樓地板 > 1,000 m²", R.floorTotal > 1000);
}

console.log("彰化縣地號查詢（縣府 find 回應，2026-12-01 實測格式）");
{
  const resp = JSON.parse(fs.readFileSync(path.join(DIR, "fixtures", "chcg-find-1434.json"), "utf8"));
  const realFetch = globalThis.fetch; let asked = "";
  globalThis.fetch = async u => { asked = u; return { ok: true, json: async () => resp }; };
  const { findParcel } = await import("../web/js/lookup.js");
  const r = await findParcel({ county: "彰化縣", town: "花壇鄉", section: "溪南段", landno: "1434" });
  ok("不使用會被防火牆擋的 where 查詢", asked.includes("/find?") && !asked.includes("where="));
  ok("從全縣同號土地挑出溪南段 1434，登記面積 1,828.85 m²", r.ok && r.regArea === 1828.85);
  ok("帶出非都市土地：特定農業區・甲種建築用地", r.nonurban && r.nonurban.district === "特定農業區" && r.nonurban.landUse === "甲種建築用地");
  const r2 = await findParcel({ county: "彰化縣", town: "花壇鄉", section: "不存在段", landno: "1434" });
  ok("地段不符時回報查無", !r2.ok);
  globalThis.fetch = realFetch;
}

console.log("匯出評估資料（JSON）");
{
  const C = caseFrom(fx("1434"));
  Object.assign(C.site, { zoneType: "nonurban", zone: "特定農業區", bc: 60, far: 240, confirmed: true, road: "溪南街" });
  C.roads = [{ label: "1376", type: "plan", width: 6, edgeKeys: [] }];
  C.market.manual = [{ name: "對面新建案開價", total: 1380, note: "4 房" }];
  const R = compute(C, S);
  const mk = { updated: "2026-11-22", rows: [["花壇鄉", "花壇鄉溪南街1號", "1150915", 1190, 25.99, 45.79, 33.56, 1.9, 3, "", 0, "溪南街", "a"], ["花壇鄉", "花壇鄉中山路二段2號", "1150715", 1080, 20.9, 51.66, 23.34, 34, 4, "", 0, "中山路二段", "b"]] };
  C.market.picks = ["a"];
  const svgEl = { outerHTML: '<svg id="plan" role="img" viewBox="0 0 100 50"><rect fill="var(--bg)"/><polygon fill="color-mix(in srgb,var(--yel) 70%,transparent)"/></svg>', getAttribute: () => "0 0 100 50" };
  const planSvg = standaloneSvg(svgEl);
  const X = buildExport(C, R, S, { marketData: mk, planSvg, url: "https://example.test/" });
  const J = JSON.parse(JSON.stringify(X));
  ok("schema 版本", J.schema === SCHEMA && SCHEMA === "building-eval/1.0");
  ok("戶數與每戶明細一致", J.layout.unitCount === R.n && J.layout.units.length === R.n && R.n === 12, J.layout.unitCount);
  ok("面積同時有 m² 與坪", near(J.site.area.land.m2, 1828.85, .1) && near(J.site.area.land.ping, 1828.85 / 3.305785, .05), JSON.stringify(J.site.area.land));
  ok("法規逐項帶結果文字", J.regulation.items.length === R.checks.length && J.regulation.items.every(i => ["符合", "不符", "待查"].includes(i.result)) && J.regulation.failCount === 0);
  ok("前院資訊", J.layout.frontYard.min >= 5.5 - 1e-6 && J.layout.frontYard.minimumRule === 2);
  ok("行情：只放勾選的案例＋手動案例", J.market.cases.length === 1 && J.market.cases[0].address === "花壇鄉溪南街1號" && J.market.manualCases.length === 1 && J.market.dataUpdated === "2026-11-22");
  ok("財務：成本與損益", J.finance.totalCost > 0 && J.finance.salesHigh >= J.finance.salesLow && J.finance.items.length > 0);
  ok("道路資料", J.roads.length === 1 && J.roads[0].type === "計畫道路" && near(J.roads[0].frontage, 40.52, .05));
  ok("配置圖 SVG 不含 CSS 變數", /^<svg xmlns=/.test(J.images.planSvg) && !/var\(--|color-mix|id="plan"/.test(J.images.planSvg) && /rgba\(255,180,0,0\.70\)/.test(J.images.planSvg) && /width="1600" height="800"/.test(J.images.planSvg), J.images.planSvg);
  ok("結論欄保留空白", J.conclusion === null && J.disclaimer.length > 0);
  const H = reportHtml(X, { url: "https://example.test/" });
  ok("評估報告：各段落都有、含配置圖與計算式", ["評估摘要", "配置示意圖", "基地資料", "臨路與建築線", "配置", "法規檢討", "財務試算", "周邊行情", "總建坪", "花壇鄉溪南街1號"].every(k => H.includes(k)) && H.includes("<svg") && /坪 × [\d.]+ 萬／坪 ＝/.test(H) && !/undefined|NaN/.test(H), H.match(/undefined|NaN/));
}

console.log("沿全部建築線排戶（和中段 131、130-13）");
{
  const C = caseFrom(fx("hezhong-131"));
  Object.assign(C.site, { bc: 60, far: 200 });
  const pts = [[42.84, 31.73], [28.25, 42.55], [26.3, 45.0], [25.91, 47.2], [27.26, 50.92], [47.48, 75.11], [50.55, 78.78]];
  C.bl = { mode: "draw", lines: [{ pts, flip: false, type: "setback" }] };
  const run = o => { Object.assign(C.layout, o); return compute(C, S); };
  const A0 = run({ allLines: 0, plan: "A", park: "in1", anchor: "front", w: 5.1, floors: 3 });
  const A1 = run({ allLines: 1 });
  ok("面積 131＝803.99、130-13＝359.34", near(G.area(C.parcels.find(p => p.no === "131").poly), 803.99, 1) && near(G.area(C.parcels.find(p => p.no === "130-13").poly), 359.34, .5));
  ok("只有主要臨路：沿長邊排 7 戶", A0.n === 7 && !A0.res.extra, A0.n);
  ok("全部建築線：另一條建築線再排 3 戶（共 10 戶）", A1.n === 10 && A1.res.extra === 3, `${A1.n} ${A1.res.extra}`);
  const all = A1.units.map(u => G.shrink(u.c));
  ok("補排的戶彼此不重疊、都在基地內", all.every((q, i) => all.every((r, j) => i === j || !G.overlap(q, r))));
  const Ry = run({ anchor: "rear", park: "two", w: 5.6, floors: 4, yardMax: 8 });
  ok("前院最大深度 8 m：每戶前院 ≤ 8 m，且其他建築線也能排", Ry.units.every(u => u.yard <= 8 + 1e-6) && Ry.res.extra >= 1, `${Ry.n} ${Ry.res.extra}`);
  const Rn = run({ yardMax: 0 });
  ok("前院不限時，建物退到後側地界（前院可大於 8 m）", Rn.units.some(u => u.yard > 8));
}

console.log("袋地＋手畫建築線（稻香段 555-8 臨 606）");
{
  const line = [[45.94, 85.80], [57.04, 86.73], [72.0, 91.1]];
  const C = caseFrom(fx("555"), { "555-9": "base", "555-8": "access-buy" });
  Object.assign(C.site, { bc: 60, far: 240 });
  C.bl = { mode: "draw", lines: [{ pts: line, flip: false, type: "setback" }] };
  const R = compute(C, S);
  ok("建築線只貼著通路地 → 視為袋地、沿 555-8 拉通路", !!R.pocket && R.n === 11, `${!!R.pocket} ${R.n}`);
  const C2 = caseFrom(fx("555"));
  Object.assign(C2.site, { bc: 60, far: 240 });
  C2.bl = { mode: "draw", lines: [{ pts: line, flip: false, type: "setback" }] };
  const R2 = compute(C2, S);
  ok("兩宗都設主基地而排不出時，提示把狹長的 555-8 改成通路地", R2.n === 0 && R2.msgs.some(m => m.t.includes("555-8 是狹長土地")));
}

console.log("手畫通路平移與自動微調");
{
  const C = newCase(S);
  C.parcels = [{ no: "1", poly: [[0, 0], [32, 0], [32, 64], [0, 64]], role: "base", edgeLabels: ["a", "b", "c", "d"] }];
  Object.assign(C.site, { bc: 60, far: 240 });
  C.bl = { mode: "draw", lines: [{ pts: [[32, 0], [32, 64]], flip: false, type: "setback" }] };
  Object.assign(C.layout, { plan: "D", anchor: "front", park: "auto", w: 5.5, floors: 4, allLines: 1, paths: [[[32, 16], [0.5, 16]], [[32, 48], [0.5, 48]]] });
  const n0 = compute(C, S).n, r = optimizePaths(C, S);
  ok("自動微調：戶數增加（手畫位置差一點就少一排）", r.before === n0 && r.after > r.before, `${r.before} → ${r.after}`);
  C.layout.paths = r.paths; const R = compute(C, S);
  ok("微調後通路仍接在建築線上", R.n === r.after && R.pathInfo.every(p => p.conn === "建築線"));
  const C2 = JSON.parse(JSON.stringify(C)); C2.bl.lines = [{ pts: [[30, 0], [34, 64]], flip: false, type: "setback" }]; C2.layout.paths = [[[31, 16], [0.5, 16]]];
  const q = shiftPath(C2.layout.paths[0], 3, pathAnchors(compute(C2, S), C2.layout.paths, 0));
  ok("斜的建築線：平移後起點沿通路方向重新接回建築線", Math.abs(q[0][0] - (30 + 4 * q[0][1] / 64)) < 1e-6 && Math.abs(Math.abs(q[0][1] - 16) - 3) < 1e-6, JSON.stringify(q));
}

console.log("土管要點範本（彰化縣 20 份）");
{
  ok("範本數量與基本數值", PLAN_AREAS.length >= 19 && findPlan("彰化縣", "永靖").zones["住宅區"].join() === "60,200" && findPlan("彰化縣", "高速鐵路彰化車站特定區").zones["第一種住宅區"].join() === "50,140");
  ok("名稱比對取最長：田尾園藝特定區計畫 ≠ 田尾", findPlan("彰化縣", "變更田尾園藝特定區計畫").name === "田尾園藝特定區" && findPlan("彰化縣", "田尾都市計畫").name === "田尾" && findPlan("彰化縣", "員林都市計畫（整體開發單元1～10）").name.includes("整體開發"));
  ok("停車算法：250/150", planParkingCount({ first: 250, step: 150 }, 250) === 1 && planParkingCount({ first: 250, step: 150 }, 251) === 2 && planParkingCount({ first: 250, step: 150 }, 550) === 3 && planParkingCount({ first: 250, step: 150 }, 551) === 4);
  ok("停車算法：高鐵 150 餘 75", planParkingCount({ step: 150, remainder: 75 }, 225) === 1 && planParkingCount({ step: 150, remainder: 75 }, 226) === 2 && planParkingCount({ step: 150, remainder: 75 }, 60) === 1);
  const C = caseFrom(fx("1434"));
  Object.assign(C.site, { county: "彰化縣", zoneType: "urban", planArea: "永靖", zone: "住宅區", bc: 60, far: 200 });
  C.roads = [{ label: "1376", type: "plan", width: 6, edgeKeys: [], setback: null }];
  const R1 = compute(C, S);
  ok("永靖：基地 ≥ 1,000 m² 自動退縮 5 m、停車依土管", R1.planSetback && R1.planSetback.m === 5 && R1.roads[0].setback === 5 && R1.roads[0].setbackAuto && R1.checks.some(c => c.item === "法定停車" && c.law.includes("土管")), R1.roads[0].setback);
  C.roads[0].setback = 2;
  const R2 = compute(C, S);
  ok("手動改退縮 2 m → 法規檢討「土管退縮建築」不符", R2.roads[0].setback === 2 && R2.checks.find(c => c.item === "土管退縮建築").ok === false);
  Object.assign(C.site, { planArea: "二林" }); C.roads[0].setback = null;
  {
    const H = JSON.parse(JSON.stringify(C)); H.roads[0].setback = null;
    Object.assign(H.site, { planArea: "和美都市計畫", zone: "住宅區", bc: 60, far: 200 });
    const RH = compute(H, S);
    ok("和美：住宅區 200%、原公一另列、基地 ≥ 1,000 m² 退縮 5 m", findPlan("彰化縣", "變更和美都市計畫（第四次通盤檢討）").name === "和美都市計畫" && findPlan("彰化縣", "原公一").name.includes("原公一") && findPlan("彰化縣", "和美都市計畫").zones["商業區"].join() === "80,320" && RH.roads[0].setback === 5 && RH.roads[0].setbackAuto, RH.roads[0].setback);
  }
  {
    const names = ["秀水", "社頭", "芬園", "花壇", "芳苑", "埔心", "埔鹽", "高速公路員林交流道附近特定區", "埤頭", "鹿港福興", "溪州", "線西"];
    const run = (plan, zone, dev) => { const H = JSON.parse(JSON.stringify(C)); H.roads[0].setback = null; Object.assign(H.site, { planArea: plan, zone, bc: 60, far: 200, dev: !!dev }); return compute(H, S); };
    ok("彰化新增 12 份土管：範本都找得到", names.every(n => findPlan("彰化縣", n) && findPlan("彰化縣", n).name === n) && findPlan("彰化縣", "變更鹿港福興都市計畫").name === "鹿港福興" && findPlan("彰化縣", "高速公路員林交流道附近特定區計畫").name.includes("員林交流道"));
    ok("彰化新增：住商建蔽容積抽查", findPlan("彰化縣", "線西").zones["商業區"].join() === "80,300" && findPlan("彰化縣", "埔鹽").zones["住宅區"].join() === "60,180" && findPlan("彰化縣", "溪州").zones["商業區"].join() === "80,320" && findPlan("彰化縣", "花壇").zones["住宅區（建蔽率 ≤ 50%）"].join() === "50,180" && findPlan("彰化縣", "八卦山").zones["商業區"].join() === "60,180");
    ok("線西：基地 ≥ 1,000 m² 退 5 m；埤頭非整體開發不退縮", run("線西", "住宅區").roads[0].setback === 5 && run("埤頭", "住宅區").roads[0].setback === 0);
    ok("花壇：停車全區 300 免設、每 120 m²", planParkingCount({ free: 300, step: 120, remainder: 0 }, 300) === 0 && planParkingCount({ free: 300, step: 120, remainder: 0 }, 301) === 1 && planParkingCount({ free: 300, step: 120, remainder: 0 }, 540) === 2 && planParkingCount({ free: 300, step: 120, remainder: 0 }, 541) === 3);
  }
  const R3 = compute(C, S);
  ok("二林：要點未規定退縮 → 0 m、停車依技術規則", !R3.planSetback && R3.roads[0].setback === 0 && !R3.parkRule);
  Object.assign(C.site, { planArea: "員林都市計畫（整體開發單元1～10）", zone: "住宅區" }); C.layout.rear = 1;
  ok("員林整體開發單元：後院 1.5 m 檢討", compute(C, S).checks.find(c => c.item === "後院深度").ok === false);
}

console.log("道路兩側各一條手畫建築線");
{
  const C = caseFrom(fx("1434"));
  Object.assign(C.site, { bc: 60, far: 240 });
  C.bl = { mode: "draw", lines: [{ pts: [[38, 74.6], [62, 71.6]], flip: false, type: "setback" }, { pts: [[38, 78.6], [64, 75.4]], flip: false, type: "setback" }] };
  const R0 = compute(C, S);
  ok("兩條平行線道路側同向 → 提示並指出要翻轉哪一條", R0.sameSide.length === 1 && R0.sameSide[0].flip === 1);
  C.bl.lines[1].flip = true; C.bl.lines.forEach(l => l.type = "road");
  const R1 = compute(C, S);
  ok("面對面：中間為道路（只扣兩線之間），南側土地仍為基地", R1.linePairs.length === 1 && R1.roadZoneArea > 60 && R1.roadZoneArea < 110 && R1.setbackArea === 0, R1.roadZoneArea.toFixed(1));
  ok("主要臨路自動選排得最多者", R1.n === 12 && R1.main.key === "L0", `${R1.n} ${R1.main.key}`);
}

console.log("通路轉角建物面向");
{
  const S = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), C = newCase(S);
  C.parcels = [{ no: "1", poly: [[0, 0], [50, 0], [50, 50], [0, 50]], role: "base", edgeLabels: ["", "", "", ""] }];
  Object.assign(C.site, { bc: 60, far: 240 });
  C.bl = { mode: "draw", lines: [{ pts: [[0, 0], [50, 0]], flip: false, type: "setback" }] };
  Object.assign(C.layout, { plan: "D", anchor: "front", park: "auto", w: 5, floors: 3, paths: [[[18, 0], [18, 32], [50, 32]]] });
  const cs = pathCorners(C.layout.paths);
  ok("L 形通路：找到 1 個內角", cs.length === 1 && cs[0].key === "p0v1");
  const cnt = f => { C.layout.cornerFace = f; const R = compute(C, S), m = {}; R.units.forEach(u => m[u.face] = (m[u.face] || 0) + 1); return { R, m }; };
  const x = cnt({}), y = cnt({ p0v1: "b" });
  ok("轉角改面向第 2 段：轉角戶從第 1 段移到第 2 段", x.m["0:0:-1"] > y.m["0:0:-1"] && y.m["0:1:-1"] > x.m["0:1:-1"] && x.R.res.corners.length === 1, [x.m, y.m]);
  C.layout.paths = [[[18, 0], [18, 48]], [[18, 30], [50, 30]]];
  ok("T 字路口：支線兩側各 1 個轉角", pathCorners(C.layout.paths).length === 2);
  C.layout.paths = [[[18, 0], [18, 32]], [[18, 32], [50, 32]]];
  const e2 = pathCorners(C.layout.paths);
  ok("兩條通路端點相接（分開畫的 L）：1 個內角", e2.length === 1 && e2[0].a.side === -1 && e2[0].b.side === -1, e2);
  const z = cnt({}), z2 = cnt({ [e2[0].key]: "b" });
  ok("分開畫的 L：切換面向後轉角戶換邊", z.m["0:0:-1"] > z2.m["0:0:-1"] && z2.m["1:0:-1"] > z.m["1:0:-1"], [z.m, z2.m]);
}

console.log("配置方式複選（通路＋沿建築線）");
{
  const S = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), C = newCase(S);
  C.parcels = [{ no: "1", poly: [[0, 0], [70, 0], [70, 34], [0, 34]], role: "base", edgeLabels: ["", "", "", ""] }];
  Object.assign(C.site, { bc: 60, far: 240 });
  C.bl = { mode: "draw", lines: [{ pts: [[0, 0], [70, 0]], flip: false, type: "setback" }] };
  Object.assign(C.layout, { anchor: "front", park: "auto", w: 5, floors: 3 });
  const n = (plan, alsoA, extra = {}) => { Object.assign(C.layout, { plan, alsoA, ...extra }); return compute(C, S); };
  const a = n("A", 0), b = n("B", 0), ba = n("B", 1), au = n("auto", 0);
  ok("內通路＋沿建築線：比單選更多戶，且沿建築線的戶不與通路重疊", ba.n > a.n && ba.n > b.n && ba.res.alsoA && ba.res.nLine > 0 && ba.checks.every(c => c.ok !== false), [a.n, b.n, ba.n]);
  ok("自動也比較「內通路＋沿建築線」", au.n === ba.n && au.res.alsoA, au.n);
  const d = n("D", 0, { paths: [[[10, 0], [10, 34]]] }), da = n("D", 1);
  ok("手畫通路＋沿建築線：建築線上剩下的段補排", da.n > d.n && da.res.nLine > 0, [d.n, da.n]);
}

console.log("兩筆地號共線的臨路邊合成一條建築線（和中段 131＋130-13）");
{
  const S = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), C = newCase(S);
  C.parcels = [{ no: "A", poly: [[0, 0], [31.5, 0], [31.5, 20], [0, 20]], role: "base", edgeLabels: ["路", "", "", ""] }, { no: "B", poly: [[31.5, 0], [36.3, 0], [36.3, 20], [31.5, 20]], role: "base", edgeLabels: ["路", "", "", ""] }];
  C.bl = { mode: "auto", lines: [] };
  C.roads = [{ label: "路", type: "plan", width: 6, setback: 0, edgeKeys: ["A:0", "B:0"] }];
  Object.assign(C.layout, { plan: "A", park: "in2", w: 5, anchor: "front" });
  const R = compute(C, S), m = R.bls.find(b => b.keys && b.keys.length === 2);
  ok("A、B 臨路邊合成一條 36.3 m 建築線，排 7 戶（分開時只有 6 戶）", m && Math.abs(m.frontage - 36.3) < .01 && R.n === 7, `${R.bls.map(b => b.frontage.toFixed(1)).join(",")} n=${R.n}`);
}

console.log("手畫通路超出基地自動截掉");
{
  const S = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), C = newCase(S);
  C.parcels = [{ no: "1", poly: [[0, 0], [40, 0], [40, 30], [0, 30]], role: "base", edgeLabels: ["", "", "", ""] }];
  Object.assign(C.site, { bc: 60, far: 240 });
  C.bl = { mode: "draw", lines: [{ pts: [[0, 0], [40, 0]], flip: false, type: "setback" }] };
  Object.assign(C.layout, { plan: "D", anchor: "front", park: "two", w: 5, floors: 3, paths: [[[20, 0], [20, 38]]] });
  const R = compute(C, S);
  ok("通路畫到基地外 8 m：截到地界，長度 30 m、超出 8 m", Math.abs(R.pathInfo[0].len - 30) < .05 && Math.abs(R.res.trim[0] - 8) < .05 && R.res.paths[0][1][1] <= 30 + 1e-6, `${R.pathInfo[0].len} ${R.res.trim[0]}`);
  C.parcels[0].poly = [[0, 0], [40, 0], [40, 40], [0, 30]];   // 上緣斜的：x=20 處 y=35，通路兩側 x=17、23 處 y=34.25、35.75
  Object.assign(C.layout, { pw: 6, paths: [[[20, 0], [20, 50]]] });
  const R2 = compute(C, S);
  ok("斜交地界：通路延伸到較遠一側碰到地界（35.75 m），不留三角缺口", Math.abs(R2.pathInfo[0].len - 35.75) < .05, R2.pathInfo[0].len);
}

console.log("騎樓／無遮簷人行道退縮");
{
  const S = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), C = newCase(S);
  C.parcels = [{ no: "1", poly: [[0, 0], [40, 0], [40, 30], [0, 30]], role: "base", edgeLabels: ["路", "", "", ""] }];
  Object.assign(C.site, { county: "彰化縣", zone: "住宅區", bc: 60, far: 200 });
  Object.assign(C.layout, { plan: "A", anchor: "front", park: "two" });
  const minY = R => Math.min(...R.units.flatMap(u => u.c.map(p => p[1])));
  C.roads = [{ label: "路", type: "plan", width: 6, setback: null, edgeKeys: ["1:0"] }];
  const r6 = compute(C, S);
  C.roads[0].width = 8;
  const r8 = compute(C, S), ck = r8.checks.find(c => c.item.startsWith("騎樓"));
  ok("彰化住宅區臨 8 m 計畫道路：自動退縮 3.75 m（無遮簷人行道），臨 6 m 免設", r6.roads[0].setback === 0 && r8.roads[0].setback === 3.75 && r8.roads[0].setbackWhy === "騎樓／無遮簷人行道" && Math.abs(minY(r8) - 3.75) < 1e-6 && ck.ok === true && r8.zones.some(z => z.label === "無遮簷人行道 3.75 m"), [r6.roads[0].setback, r8.roads[0].setback, minY(r8)]);
  C.roads[0].setback = 2;
  ok("手動改退縮 2 m → 騎樓檢討不符", compute(C, S).checks.find(c => c.item.startsWith("騎樓")).ok === false);
  C.bl = { mode: "draw", lines: [{ pts: [[0, 0], [40, 0]], flip: false, type: "setback", sb: 3.75 }] };
  const rd = compute(C, S);
  ok("手畫建築線填退縮 3.75 m：戶從線往內 3.75 m 起排，騎樓檢討符合", Math.abs(minY(rd) - 3.75) < 1e-6 && rd.checks.find(c => c.item.startsWith("騎樓")).ok === true);
  C.bl = { mode: "auto", lines: [] }; C.roads[0].setback = null;
  C.layout.arcadeType = "arcade"; Object.assign(C.layout, { w: 5, foot: 40 });
  const a0 = compute(C, S);
  ok("騎樓：每戶 40 m²、面寬 5 m → 騎樓後建物 4.25 m 放不下室內車位，騎樓戶自動不設車位", a0.arcShort && Math.abs(a0.arcBehind - 4.25) < 1e-6 && a0.units.some(u => u.arc) && a0.units.filter(u => u.arc).every(u => u.cars === 0), a0.n);
  C.layout.foot = 60; const a1 = compute(C, S), fl = +C.layout.floors;
  ok("騎樓：建築面積含騎樓；一樓騎樓不計總建坪、計入營造面積；只能室內車位", a1.n > 0 && a1.units.every(u => u.arc && u.indoor) && Math.abs(a1.bldA - a1.n * 60) < 1e-6 && Math.abs(a1.floorTotal - (a1.n * 60 * fl - a1.arcA)) < 1e-6 && Math.abs(a1.costFloor - a1.n * 60 * fl) < 1e-6 && a1.zones.some(z => z.label === "騎樓 3.75 m"), [a1.n, a1.res.mode]);
  C.layout.park = "par"; C.layout.w = 5.5; const a2 = compute(C, S);
  ok("騎樓：選戶外 1 車（平行）時，沿騎樓的戶改室內 1 車，選項本身保留", a2.res.mode === "par" && a2.units.filter(u => u.arc).every(u => u.indoor && u.cars === 1) && a2.n > 0, [a2.n, a2.res.mode]);
  C.layout.park = "two"; C.layout.arcPark = "none"; const a3 = compute(C, S);
  ok("騎樓戶選「不設車位」：騎樓戶 0 車", a3.units.filter(u => u.arc).length > 0 && a3.units.filter(u => u.arc).every(u => u.cars === 0));
  C.layout.arcPark = "auto"; C.layout.arcW = 6.5; const a4 = compute(C, S);
  ok("騎樓戶面寬單獨設定：騎樓戶 6.5 m，其他戶維持一般面寬", a4.units.filter(u => u.arc).length > 0 && a4.units.filter(u => u.arc).every(u => Math.abs(u.w - 6.5) < 1e-6) && a4.units.filter(u => !u.arc).every(u => Math.abs(u.w - +C.layout.w) < 1e-6), a4.units.map(u => u.w));
  C.layout.arcW = "";
  Object.assign(C.layout, { foot: 40, w: 5.6 });
  C.layout.arcadeType = "walk";
}

console.log("臺中市土管範本（143 案）");
{
  const S = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  const tc = PLAN_AREAS.filter(p => p.county === "臺中市");
  ok("臺中市範本 143 案、皆有名稱與出處", tc.length === 143 && tc.every(p => p.name && p.src && p.date));
  ok("停車：150 m² 以下免設，超過每 150 m² 1 輛，餘數超過 75 加 1", planParkingCount({ free: 150, step: 150, remainder: 75 }, 150) === 0 && planParkingCount({ free: 150, step: 150, remainder: 75 }, 400) === 2 && planParkingCount({ free: 150, step: 150, remainder: 75 }, 370) === 1);
  const A1 = tc.find(p => p.name.includes("舊有市區及一至五期"));
  const C = newCase(S);
  C.parcels = [{ no: "1", poly: [[0, 0], [40, 0], [40, 30], [0, 30]], role: "base", edgeLabels: ["路", "", "", ""] }];
  Object.assign(C.site, { county: "臺中市", zoneType: "urban", planArea: A1.name, zone: "第二種住宅區", bc: 60, far: 220 });
  C.bl = { mode: "auto", lines: [] };
  Object.assign(C.layout, { plan: "A", anchor: "front", park: "two" });
  C.roads = [{ label: "路", type: "plan", width: 8, setback: null, edgeKeys: ["1:0"] }];
  const r8 = compute(C, S);
  C.roads[0].width = 6; const r6 = compute(C, S);
  ok("臺中舊市區：臨 8 m 計畫道路 → 騎樓／無遮簷人行道 4 m；臨 6 m → 退縮 0.5 m", r8.roads[0].setback === 4 && r8.roads[0].arcade === 4 && r6.roads[0].setback === 0.5 && r6.roads[0].setbackWhy === "土管要點" && A1.zones["第二種住宅區"][0] === 60 && A1.zones["第二種住宅區"][1] === 220, [r8.roads[0].setback, r6.roads[0].setback]);
  const B1 = tc.find(p => p.name.startsWith("豐原都市計畫（土地使用分區管制要點）"));
  Object.assign(C.site, { planArea: B1.name, zone: "第一種住宅區", devArea: false }); C.roads[0].width = 6;
  const b0 = compute(C, S); C.site.devArea = true; const b1 = compute(C, S);
  ok("豐原（臨 6 m 路）：整體開發地區住宅區退縮 5 m，非整體開發不退縮", b0.roads[0].setback === 0 && b1.roads[0].setback === 5, [b0.roads[0].setback, b1.roads[0].setback]);
  const U = tc.find(p => p.name.includes("整體開發地區單元三"));
  Object.assign(C.site, { planArea: U.name, zone: "第一種住宅區", devArea: false }); C.layout.rear = 1.5;
  const u = compute(C, S), ry = u.checks.find(c => c.item === "後院深度");
  ok("整體開發單元三：住宅區退縮 4 m（6 m 前院中 4 m 人行道），後院 3 m 檢討不符（設 1.5 m）", u.roads[0].setback === 4 && ry && ry.ok === false, u.roads[0].setback);
}

console.log("雲端同步（模擬雲端）");
{
  const { store } = await import("../web/js/store.js");
  const { reconcile, createSync } = await import("../web/js/cloud.js");
  const mem = new Map();
  globalThis.localStorage = { getItem: k => mem.has(k) ? mem.get(k) : null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
  const r = reconcile({ a: "2", b: "5", c: "1", x: "1" }, [{ id: "a", updated: "3" }, { id: "b", updated: "4" }, { id: "d", updated: "1" }, { id: "e", updated: "9", deleted: true }, { id: "c", updated: "2", deleted: true }, { id: "t", updated: "2" }], { t: "3" }, true);
  ok("比對：較新者勝、刪除與刪除記錄", r.toLocal.join() === "a,d" && r.toRemote.join() === "b,x" && r.delLocal.join() === "c" && r.delRemote.join() === "t", JSON.stringify(r));
  // 兩台裝置共用一個模擬雲端
  const cloud = new Map(); const subs = [];
  const backend = { put: async d => { cloud.set(d.id, { ...d }); for (const f of subs) f([{ ...d }], false); }, listen: cb => { subs.push(cb); cb([...cloud.values()].map(d => ({ ...d })), true); return () => { } } };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const C = newCase(S, "雲端測試"); store.save(C);                       // 登入前就有的案件
  const sA = createSync({ store, backend, delay: 5 });
  await sleep(20);
  ok("登入後：本機原有案件自動上傳", cloud.has(C.id) && JSON.parse(cloud.get(C.id).data).name === "雲端測試");
  // 換一台裝置（清空本機）→ 下載
  sA.stop(); mem.clear(); subs.length = 0;
  let got = [];
  const sB = createSync({ store, backend, delay: 5, onRemote: ids => got.push(...ids) });
  ok("新裝置：自動下載雲端案件", store.get(C.id) && store.get(C.id).name === "雲端測試" && got.includes(C.id));
  // 同事改了 → 推播到這台
  const D = JSON.parse(cloud.get(C.id).data); D.name = "同事改名"; D.updated = new Date(Date.now() + 60000).toISOString();
  await backend.put({ ...cloud.get(C.id), name: D.name, updated: D.updated, data: JSON.stringify(D) });
  ok("同事修改：這台自動更新", store.get(C.id).name === "同事改名" && store.list()[0].name === "同事改名");
  // 打開案件（不改內容）不上傳
  const before = cloud.get(C.id).updated; store.save(store.get(C.id), { n: 3 }, false); await sleep(20);
  ok("只打開案件：不改更新時間、不上傳", cloud.get(C.id).updated === before && store.list()[0].n === 3);
  // 刪除 → 雲端留刪除記錄，另一台也移除
  store.remove(C.id); await sleep(20);
  ok("刪除：雲端標記已刪除並保留內容、本機移到最近刪除", cloud.get(C.id).deleted === true && JSON.parse(cloud.get(C.id).data).name === "同事改名" && !store.get(C.id) && !(C.id in store.tombs()) && store.trashList()[0].id === C.id);
  // 另一台裝置（清空本機）登入：看得到最近刪除
  sB.stop(); mem.clear(); subs.length = 0;
  const sC = createSync({ store, backend, delay: 5 });
  ok("新裝置：最近刪除也同步過來", !store.get(C.id) && store.trashList().length === 1 && store.trashList()[0].name === "同事改名");
  store.restore(C.id); await sleep(20);
  ok("還原：回到案件列表、雲端恢復", store.get(C.id) && store.trashList().length === 0 && cloud.get(C.id).deleted === false);
  store.remove(C.id); await sleep(20); store.purge(C.id); await sleep(20);
  ok("永久刪除：雲端清掉內容、最近刪除清空", cloud.get(C.id).deleted === true && cloud.get(C.id).data === "" && store.trashList().length === 0);
  // 別台永久刪除 → 這台的最近刪除也拿掉
  const E = newCase(S, "過期測試"); store.save(E); await sleep(20); store.remove(E.id); await sleep(20);
  ok("超過 30 天自動清掉", store.expireTrash(Date.now() + 31 * 864e5).includes(E.id) && store.trashList().length === 0);

  sC.stop();
  // 換別的帳號登入同一台裝置：本機原有（別人的）案件不上傳到新帳號
  {
    const cloud2 = new Map(), subs2 = [];
    const be2 = { put: async d => { cloud2.set(d.id, { ...d }); subs2.forEach(f => f([{ ...d }], false)); }, listen: cb => { subs2.push(cb); cb([], true); return () => { }; } };
    const T = newCase(S, "事務所的案件"); store.save(T);
    const sG = createSync({ store, backend: be2, delay: 5, uploadLocal: false });
    await sleep(20);
    ok("換帳號登入：本機原有案件不上傳到訪客雲端", !cloud2.has(T.id));
    const N = newCase(S, "訪客新案件"); store.save(N); await sleep(20);
    ok("換帳號後新建的案件照常上傳", cloud2.has(N.id) && !cloud2.has(T.id));
    sG.stop();
    const sT = createSync({ store, backend: be2, delay: 5, uploadLocal: true }); await sleep(20);
    ok("下次再登入：先前跳過的別人案件仍不上傳", !cloud2.has(T.id));
    sT.stop();
  }
  delete globalThis.localStorage;
}

console.log("使用分區：依地號範圍面積比例判定");
{
  const { findZone, samplePoints } = await import("../web/js/lookup.js");
  // 細長梯形地號（約 20 m × 90 m），西側邊界有一段很多點的弧線（頂點平均會偏向西側）；西側約 6 m 是道路用地
  const kx = 111320 * Math.cos(23.896 * Math.PI / 180), ky = 110574, o = [120.586, 23.896];
  const ll = ([x, y]) => [o[0] + x / kx, o[1] + y / ky];
  const west = Array.from({ length: 40 }, (_, i) => [3 + Math.sin(i / 39 * Math.PI) * 1.5, 90 - i * 90 / 39]);
  const parcel = [ll([0, 0]), ll([22, 0]), ll([18, 90]), ...west.map(ll)];
  const road = [ll([-10, -5]), ll([6, -5]), ll([6, 95]), ll([-10, 95])];
  const res = [ll([6, -5]), ll([40, -5]), ll([40, 95]), ll([6, 95])];
  const oldCenter = parcel.reduce((s, p) => [s[0] + p[0] / parcel.length, s[1] + p[1] / parcel.length], [0, 0]);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async u => ({ ok: true, json: async () => /esriGeometryEnvelope/.test(u)
    ? { results: [{ attributes: { ZONENAME: "道路用地" }, geometry: { rings: [road] } }, { attributes: { ZONENAME: "住宅區", 建蔽率: "60%" }, geometry: { rings: [res] } }] }
    : { results: [{ attributes: { ZONENAME: ((oldCenter[0] - o[0]) * kx < 6) ? "道路用地" : "住宅區" } }] } });
  const old = await findZone("彰化縣", oldCenter[0], oldCenter[1], "");
  const z = await findZone("彰化縣", oldCenter[0], oldCenter[1], "", [parcel]);
  globalThis.fetch = realFetch;
  ok("舊做法（頂點平均單點）會落在道路用地", old.zone === "道路用地" && old.single);
  ok("新做法：依面積判定為住宅區，並列出跨分區比例", z.zone === "住宅區" && z.shares[0].pct >= 80 && z.shares.some(e => e.zone === "道路用地" && e.pct > 0 && e.pct < 20) && !z.single, JSON.stringify(z.shares));
  ok("取樣點都在地號內", samplePoints([parcel]).length > 20);
}

console.log("加入地號：由謄本地界線圈出宗地");
{
  const { faceAt } = await import("../web/js/cadastral.js");
  const fx = n => JSON.parse(fs.readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url)));
  const H = fx("hezhong-131"), F = fx("555"), K = fx("1434");
  const at = (cad, no) => { const l = cad.labels.find(x => x.t === no); return faceAt(cad, [l.x, l.y]); };
  ok("著色宗地的範圍與圈出的一致（131、130-13、555-8、555-9、1434）", [[H, "131"], [H, "130-13"], [F, "555-8"], [F, "555-9"], [K, "1434"]].every(([c, n]) => { const p = c.parcels.find(x => x.no === n), r = at(c, n); return r && Math.abs(r.area - p.area) < .1 && r.labels.includes(n); }));
  ok("相鄰地號可圈出（130-12、555-1、1-3）", Math.abs(at(H, "130-12").area - 82.4) < .5 && at(F, "555-1").labels.includes("555-1") && Math.abs(at(H, "1-3").area - 89.27) < .1);
  ok("被圖框切到的宗地：用圖框補齊並標示", at(K, "1376").partial === true && at(H, "131").partial === false);
}

console.log("基地邊界尺寸");
{
  const { edgeDims } = await import("../web/js/engine.js");
  // 10 m × 20 m 矩形，其中一角是半徑 5 m 的 1/4 圓弧（切成 12 小段）
  const arc = Array.from({ length: 13 }, (_, k) => { const t = Math.PI / 2 * k / 12; return [5 - 5 * Math.cos(t), 5 - 5 * Math.sin(t)]; });
  const poly = [...arc, [10, 0], [10, 20], [0, 20]];
  const C = newCase(S, "尺寸"); C.parcels = [{ no: "1", poly, role: "base", regArea: "", edgeLabels: poly.map(() => "x") }];
  const D = edgeDims(compute(C, S).bedges), a = D.find(d => d.kind === "arc");
  ok("弧線合成一段並算弧長（R 5 的 1/4 圓 = 7.85 m）", a && Math.abs(a.len - Math.PI * 5 / 2) < .01 && Math.abs(a.r - 5) < .01, a && a.len);
  ok("直線段各自標長度（5、20、10、15 m）", ["5.00", "20.00", "10.00", "15.00"].every(v => D.some(d => d.kind === "line" && d.len.toFixed(2) === v)) && D.length === 5, D.map(d => d.kind + d.len.toFixed(2)).join(","));
}

// 選擇性：直接讀 PDF
const pdfDir = path.join(DIR, "pdf");
const pdfjsPath = process.env.PDFJS || ["node_modules/pdfjs-dist/legacy/build/pdf.mjs", "/opt/npm-tools/node_modules/pdfjs-dist/legacy/build/pdf.mjs"].map(p => path.resolve(p)).find(p => fs.existsSync(p));
if (fs.existsSync(pdfDir) && pdfjsPath) {
  console.log("謄本 PDF 讀取");
  const pdfjs = await import(pdfjsPath);
  const { parseCadastralPdf } = await import("../web/js/cadastral.js");
  for (const f of fs.readdirSync(pdfDir).filter(f => f.endsWith(".pdf"))) {
    const r = await parseCadastralPdf(pdfjs, new Uint8Array(fs.readFileSync(path.join(pdfDir, f))), {});
    ok(`${f}：讀到 ${r.parcels.length} 宗著色土地（${r.parcels.map(p => p.no + " " + p.area).join("、")}）`, r.parcels.length > 0 && r.meta.scale > 0);
  }
}

console.log(`\n通過 ${pass} 項，失敗 ${fail} 項`);
process.exit(fail ? 1 : 0);
