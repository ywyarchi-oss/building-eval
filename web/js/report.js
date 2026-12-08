// 可閱讀的評估報告（A4）：由匯出資料（buildExport）排版成 HTML，用瀏覽器「列印 → 另存為 PDF」產出 PDF
// 內容與 JSON 匯出同一份資料，欄位說明見 docs/評估資料格式.md

const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const n0 = x => x == null || isNaN(+x) ? "—" : Math.round(+x).toLocaleString("zh-TW");
const n2 = x => x == null || isNaN(+x) ? "—" : (+x).toLocaleString("zh-TW", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ar = a => a ? `${n2(a.ping)} 坪（${n2(a.m2)} m²）` : "—";
const arP = a => a ? `${n2(a.ping)} 坪` : "—";
const range = (lo, hi, u = "萬") => lo == null ? "—" : Math.round(lo) === Math.round(hi) ? `${n0(lo)} ${u}` : `${n0(lo)}～${n0(hi)} ${u}`;
const row = (k, v) => v == null || v === "" ? "" : `<tr><th>${esc(k)}</th><td>${v}</td></tr>`;

export function reportHtml(D, opt = {}) {
  const s = D.site, L = D.layout, Rg = D.regulation, F = D.finance, M = D.market;
  const date = new Date(D.generatedAt), ymd = `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
  const place = [s.county, s.town, s.section ? s.section + "段" : "", (s.landNos || []).length ? s.landNos.join("、") + " 地號" : ""].filter(Boolean).join(" ").replace("段段", "段");
  const fails = Rg.failCount || 0;
  const profitMid = F.profitLow == null ? null : (F.profitLow + F.profitHigh) / 2;

  const kpis = [
    ["可排戶數", `${L.unitCount || 0} 戶`],
    ["總建坪", arP(Rg.summary.totalFloorArea)],
    ["計算用基地面積", arP(s.area.base)],
    ["法規不符", `${fails} 項`, fails > 0],
    ["預估利潤（中位）", profitMid == null ? "—" : `${n0(profitMid)} 萬`, profitMid != null && profitMid < 0, `${range(F.profitLow, F.profitHigh)}`]
  ];

  const parcels = (s.parcels || []).map(p => `<tr><td>${esc(p.no)}</td><td>${esc(p.role)}</td><td class="n">${ar(p.measuredArea)}</td><td class="n">${p.registeredArea ? ar(p.registeredArea) : "—"}</td></tr>`).join("");
  const roads = (D.roads || []).map(r => r.adjacentParcel != null
    ? `<tr><td>${esc(r.adjacentParcel)}</td><td>${esc(r.type || "")}</td><td class="n">${r.width ? n2(r.width) + " m" : "—"}</td><td class="n">${n2(r.frontage)} m</td><td class="n">${r.buildingLineSetback ? n2(r.buildingLineSetback) + " m" : "—"}</td><td class="n">${r.zoningSetback ? n2(r.zoningSetback) + " m" : "—"}</td></tr>`
    : `<tr><td>${esc(r.label)}</td><td colspan="2">${esc(r.outsideTreatment || "")}</td><td class="n">${n2(r.length)} m</td><td class="n">—</td><td class="n">—</td></tr>`).join("");

  const checks = (Rg.items || []).map(c => `<tr class="${c.result === "不符" ? "bad" : ""}"><td>${esc(c.item)}</td><td>${esc(c.rule)}</td><td>${esc(c.design)}</td><td class="res ${c.result === "不符" ? "ng" : c.result === "符合" ? "ok" : "mid"}">${esc(c.result)}</td></tr>`).join("");
  const srcs = [...new Set((Rg.items || []).map(c => c.source).filter(Boolean))];

  const costs = (F.items || []).map(r => `<tr><td>${esc(r.name)}</td><td class="fx">${esc(fxText(r))}</td><td class="n">${n0(r.amount)} 萬</td></tr>`).join("");

  const mk = M && (M.cases || []).length ? `
    <section class="brk-ok"><h2>周邊行情</h2>
      <p class="sub">${esc(M.title || "")}${M.subtitle ? `　${esc(M.subtitle)}` : ""}</p>
      ${M.stats ? `<p>近 ${esc(M.months)} 個月 ${esc(M.area)} 成交 ${n0(M.count)} 筆，單價中位數 <b>${n2(M.stats.unitPriceMedian)} 萬／坪</b>、總價中位數 <b>${n0(M.stats.totalPriceMedian)} 萬</b>${M.stats.newCount ? `；屋齡 ${esc(M.stats.newAgeLimit)} 年內 ${n0(M.stats.newCount)} 筆，單價中位數 ${n2(M.stats.newUnitPriceMedian)} 萬／坪` : ""}。</p>` : ""}
      <table class="t"><thead><tr><th>交易年月</th><th>地址</th><th class="n">總價</th><th class="n">單價</th><th class="n">建坪</th><th class="n">屋齡</th></tr></thead><tbody>
      ${M.cases.map(c => `<tr><td>${esc(c.date)}</td><td>${esc(c.address)}</td><td class="n">${n0(c.totalPrice)} 萬</td><td class="n">${n2(c.unitPrice)}</td><td class="n">${n2(c.buildingPing)}</td><td class="n">${c.age == null ? "—" : esc(c.age)}</td></tr>`).join("")}
      </tbody></table>
      ${(M.manualCases || []).length ? `<p class="sub">手動新增：${M.manualCases.map(m => `${esc(m.name)} ${n0(m.totalPrice)} 萬${m.note ? `（${esc(m.note)}）` : ""}`).join("；")}</p>` : ""}
      <p class="note">資料來源：${esc(M.source || "")}${M.dataUpdated ? `（資料更新 ${esc(M.dataUpdated)}）` : ""}。單價單位：萬元／坪。</p>
    </section>` : "";

  return `<article class="rp">
  <header class="rp-head">
    <div><div class="rp-kicker">${esc(D.case.company || "建築初期評估")}</div><h1>${esc(D.case.name || "未命名案件")}</h1><p class="rp-place">${esc(place)}</p></div>
    <div class="rp-meta">初步評估報告<br>${ymd}</div>
  </header>

  <section><h2>評估摘要</h2>
    <div class="kp">${kpis.map(([k, v, w, sub]) => `<div class="${w ? "w" : ""}"><span>${esc(k)}</span><b>${esc(v)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</div>`).join("")}</div>
    <p class="sum">${esc(L.plan || "")}，${esc(L.parking || "")}，每戶面寬 ${n2(L.unitWidth)} m、建築面積 ${arP(L.unitFootprint)}、${L.floors} 層，每戶約 ${arP(L.perUnitFloorArea)}。${s.landlocked ? `<br><b class="ng">${esc(s.landlocked.note)}</b>` : ""}${fails ? `<br><b class="ng">法規檢討有 ${fails} 項不符，請見「法規檢討」。</b>` : ""}</p>
  </section>

  ${D.images && D.images.planSvg ? `<section class="plan"><h2>配置示意圖</h2><div class="svg">${D.images.planSvg}</div>
    <p class="legend"><i style="background:#e6261f"></i>建築線　<i style="border:2px solid #00a05a"></i>基地地界　<i style="background:rgba(255,180,0,.65)"></i>道路退讓／私設通路　<i style="background:rgba(10,92,255,.25);border:1px solid #0a5cff"></i>透天建物　<i style="border:1px dashed #9aa1a8"></i>車位</p></section>` : ""}

  <section><h2>基地資料</h2>
    <table class="kv"><tbody>
      ${row("坐落", esc(place))}
      ${row("土地使用", esc([s.zoneType, s.planArea, s.zone].filter(Boolean).join("　")) + (s.zoningConfirmed ? "" : `　<span class="mid">（待確認）</span>`))}
      ${row("建蔽率／容積率", `${s.coverageRatio}%／${s.floorAreaRatio}%${s.farBonus ? `（容積獎勵 ${s.farBonus}%）` : ""}`)}
      ${row("土地面積", ar(s.area.land))}
      ${s.area.roadDeduction && s.area.roadDeduction.m2 ? row("道路退讓（不計入基地）", ar(s.area.roadDeduction)) : ""}
      ${row("計算用基地面積", `<b>${ar(s.area.base)}</b>`)}
      ${s.cadastral ? row("地籍圖謄本", esc([s.cadastral.office, s.cadastral.issued ? "核發 " + s.cadastral.issued : "", s.cadastral.scale ? "比例尺 " + s.cadastral.scale : ""].filter(Boolean).join("・"))) : ""}
    </tbody></table>
    ${parcels ? `<table class="t"><thead><tr><th>地號</th><th>用途</th><th class="n">圖面面積</th><th class="n">登記面積</th></tr></thead><tbody>${parcels}</tbody></table>` : ""}
  </section>

  ${roads ? `<section><h2>臨路與建築線</h2>
    <table class="t"><thead><tr><th>臨接</th><th>種類</th><th class="n">路寬</th><th class="n">臨接長度</th><th class="n">建築線退讓</th><th class="n">退縮建築</th></tr></thead><tbody>${roads}</tbody></table>
    <p class="note">建築線方式：${esc(D.buildingLineMode)}；臨路總長 ${n2(D.contactLength)} m。建築線為推估，須申請建築線指示（定）圖確認。</p></section>` : ""}

  <section><h2>配置</h2>
    <table class="kv"><tbody>
      ${row("配置方式", esc(L.plan))}
      ${row("戶數", `<b>${L.unitCount || 0} 戶</b>`)}
      ${row("每戶", `面寬 ${n2(L.unitWidth)} m、建物深 ${n2(L.buildingDepth)} m、建築面積 ${ar(L.unitFootprint)}、${L.floors} 層`)}
      ${row("每戶樓地板", ar(L.perUnitFloorArea))}
      ${row("總建坪", `<b>${ar(Rg.summary.totalFloorArea)}</b>`)}
      ${row("停車", `${esc(L.parking)}；共 ${n0(L.cars)} 車${L.legalParking != null ? `（法定 ${n0(L.legalParking)} 輛）` : ""}`)}
      ${row("建物位置", esc(L.placement) + (L.frontYard && L.frontYard.max > 0 ? `；前院 ${n2(L.frontYard.min)}～${n2(L.frontYard.max)} m` : "") + `；後側退距 ${n2(L.rearSetback)} m`)}
      ${L.arcade ? row("騎樓", `${L.arcade.units} 戶，${ar(L.arcade.area)}；${esc(L.arcade.note)}`) : ""}
      ${L.privateRoad ? row("私設通路", `寬 ${n2(L.privateRoad.width)} m（規定 ≥ ${n2(L.privateRoad.requiredWidth)} m）、長 ${n2(L.privateRoad.length)} m${L.privateRoad.custom ? "（自訂寬度）" : ""}`) : ""}
    </tbody></table>
  </section>

  <section class="brk-ok"><h2>法規檢討</h2>
    <table class="kv"><tbody>
      ${row("建築面積", `${ar(Rg.summary.buildingArea)}；建蔽率 ${n2(Rg.summary.coverageUsedPct)}%（上限 ${ar(Rg.summary.coverageAllowed)}）`)}
      ${row("容積樓地板", `${ar(Rg.summary.farFloorArea)}；容積率 ${n2(Rg.summary.farUsedPct)}%（上限 ${ar(Rg.summary.farAllowed)}）`)}
      ${row("法定空地", ar(Rg.summary.openSpace))}
    </tbody></table>
    <table class="t chk"><thead><tr><th>項目</th><th>規定</th><th>本案</th><th>結果</th></tr></thead><tbody>${checks}</tbody></table>
    ${srcs.length ? `<p class="note">依據：${srcs.map(esc).join("；")}</p>` : ""}
  </section>

  <section><h2>財務試算</h2>
    <table class="t"><thead><tr><th>成本項目</th><th>計算式</th><th class="n">金額</th></tr></thead><tbody>${costs}
      <tr class="tot"><td>總成本</td><td class="fx">每戶約 ${n0(F.costPerUnit)} 萬</td><td class="n">${n0(F.totalCost)} 萬</td></tr></tbody></table>
    <table class="kv"><tbody>
      ${row("售價", `${esc(F.price.mode)} ${n0(F.price.low)}～${n0(F.price.high)}`)}
      ${row("銷售總額", range(F.salesLow, F.salesHigh))}
      ${row("總利潤", `<b class="${F.profitLow < 0 ? "ng" : ""}">${range(F.profitLow, F.profitHigh)}</b>（銷售總額 − 總成本）`)}
      ${row("每戶利潤", range(F.profitPerUnitLow, F.profitPerUnitHigh))}
    </tbody></table>
    <p class="note">金額單位：萬元（新臺幣）；單價：萬元／坪。</p>
  </section>

  ${mk}

  <footer class="rp-foot">${esc(D.disclaimer)}　本報告由建築初期評估系統產生（${ymd}），法規資料檢查日 ${esc(Rg.checkedAt || "")}。${opt.url ? `<br>${esc(opt.url)}` : ""}</footer>
</article>`;
}

// 成本項目計算式（由 basis 與金額組成，例：351.91 坪 × 10 萬／坪 ＝ 3,519 萬）
function fxText(r) {
  const b = String(r.basis || "");
  if (b === "直接輸入") return "直接輸入";
  return `${b.replace(/ 萬$/, " 萬／坪")} ＝ ${n0(r.amount)} 萬`;
}

export const REPORT_CSS = `
#report{position:fixed;inset:0;z-index:200;background:#e9ecee;overflow:auto;-webkit-overflow-scrolling:touch}
#report[hidden]{display:none}
body.rp-open{overflow:hidden}
.rp-bar{position:sticky;top:0;z-index:2;display:flex;gap:8px;align-items:center;justify-content:center;flex-wrap:wrap;padding:10px 12px;background:#16181a;color:#fff;font-size:14px}
.rp-bar span{opacity:.8}
.rp-bar button{min-height:40px;padding:6px 16px;border-radius:8px;border:1px solid #555;background:#2b2f33;color:#fff;font-size:15px;cursor:pointer}
.rp-bar button.pri{background:#0a5cff;border-color:#0a5cff}
.rp{box-sizing:border-box;width:min(210mm,100%);margin:16px auto 40px;padding:16mm 15mm;background:#fff;color:#16181a;font:10.5pt/1.6 "Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif;box-shadow:0 2px 16px rgb(0 0 0/.15);color-scheme:light}
.rp h1{font-size:20pt;line-height:1.25;margin:2px 0 4px}
.rp h2{font-size:12.5pt;margin:0 0 6px;padding-bottom:3px;border-bottom:2px solid #16181a}
.rp section{margin:0 0 7mm}
.rp-head{display:flex;justify-content:space-between;gap:12px;align-items:flex-end;border-bottom:3px solid #16181a;padding-bottom:4mm;margin-bottom:6mm}
.rp-kicker{font-size:9.5pt;color:#5c636a;letter-spacing:.08em}
.rp-place{margin:0;color:#3b4046}
.rp-meta{text-align:right;font-size:9.5pt;color:#5c636a;white-space:nowrap}
.kp{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:0;border:1px solid #c9ced3;border-radius:6px;overflow:hidden}
.kp div{padding:6px 8px;border-right:1px solid #e1e4e7}.kp div:last-child{border-right:0}
.kp span{display:block;font-size:8.5pt;color:#5c636a}.kp b{display:block;font-size:13pt;line-height:1.3;font-variant-numeric:tabular-nums}
.kp .w b{color:#c41d17}.kp small{display:block;font-size:8pt;color:#5c636a;white-space:nowrap}
.sum{margin:6px 0 0}
.rp table{width:100%;border-collapse:collapse;margin:4px 0 6px;font-size:9.5pt}
.rp th,.rp td{padding:4px 6px;border-bottom:1px solid #e1e4e7;text-align:left;vertical-align:top}
.rp .t thead th{background:#f2f4f5;font-weight:600;border-bottom:1px solid #c9ced3}
.rp .kv th{width:30%;font-weight:500;color:#3b4046}
.rp .n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.rp .fx{color:#3b4046;font-variant-numeric:tabular-nums}
.rp tr.tot td{font-weight:700;border-top:1.5px solid #16181a}
.rp .chk td:nth-child(2),.rp .chk td:nth-child(3){font-size:9pt}
.rp .res{font-weight:700;white-space:nowrap}
.rp .ok{color:#087a41}.rp .ng{color:#c41d17}.rp .mid{color:#9a5b00}
.rp tr.bad td{background:#fdf0ef}
.rp .svg{border:1px solid #e1e4e7;border-radius:6px;overflow:hidden}
.rp .svg svg{display:block;width:100%;height:auto;max-height:150mm}
.rp .legend{font-size:8.5pt;color:#5c636a;margin:4px 0 0}
.rp .legend i{display:inline-block;width:12px;height:8px;margin:0 4px 0 0;vertical-align:0;border-radius:1px}
.rp .note,.rp .sub{font-size:8.5pt;color:#5c636a;margin:2px 0}
.rp-foot{margin-top:8mm;padding-top:3mm;border-top:1px solid #c9ced3;font-size:8.5pt;color:#5c636a}
@media(max-width:760px){.rp{margin:0;padding:18px 14px;box-shadow:none;font-size:14px}.kp{grid-template-columns:repeat(2,minmax(0,1fr))}.kp div{border-bottom:1px solid #e1e4e7}.rp-head{flex-direction:column;align-items:flex-start}.rp-meta{text-align:left}.rp .t{display:block;overflow-x:auto}}
@page{size:A4;margin:12mm 12mm 14mm}
@media print{
  html,body{background:#fff!important}
  body.printing>*:not(#report){display:none!important}
  body.printing #report{position:static;overflow:visible;background:#fff}
  body.rp-open{overflow:visible}
  .rp-bar{display:none!important}
  .rp{width:auto;margin:0;padding:0;box-shadow:none;font-size:10pt}
  .kp{grid-template-columns:repeat(5,minmax(0,1fr))}.kp div{border-bottom:0}
  .rp-head{flex-direction:row;align-items:flex-end}.rp-meta{text-align:right}
  .rp .t{display:table}
  .rp section{break-inside:avoid}.rp section.brk-ok{break-inside:auto}
  .rp tr,.rp .kp,.rp .svg{break-inside:avoid}
  .rp h2{break-after:avoid}
}`;
