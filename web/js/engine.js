// 計算核心：基地 → 建築線與退縮 → 分戶與車位 → 法規檢討 → 財務
// 純計算，不碰畫面；網頁與自動測試共用
import * as G from "./geom.js";
import { laneWidthRequired, privateRoadWidth } from "./settings.js";
import { findPlan, pickRule, planParkingCount, planYard } from "./zoning.js";

export const PARK = {
  two: { label: "戶外 2 車", cars: 2, kind: "out" },
  in2: { label: "一樓室內 2 車", cars: 2, kind: "in" },
  par: { label: "戶外 1 車（平行）", cars: 1, kind: "par" },
  one: { label: "戶外 1 車（垂直）", cars: 1, kind: "out" },
  in1: { label: "一樓室內 1 車", cars: 1, kind: "in" }
};
export const PLAN = { auto: "自動（戶數多者）", A: "沿建築線排列", B: "內通路兩側排列", D: "手畫通路" };
// 方案名稱（含複選）：例「內通路＋沿建築線」
export function planName(plan, alsoA) { const t = { A: "沿建築線", B: "內通路", D: "手畫通路" }; return alsoA && plan !== "A" ? `${t[plan]}＋沿建築線` : (PLAN[plan] || ""); }
export const ROLE = { base: "主基地", merge: "購買整筆併入", "access-buy": "購買作私設通路", "access-rent": "承租作通路", ignore: "不使用" };

// 車位模式的幾何需求
function parkGeom(k, st) {
  const L = st.l, W = st.w;
  switch (k) {
    case "two": return { p: L, minW: 2 * W, cars: 2 };
    case "one": return { p: L, minW: W, cars: 1 };
    case "par": return { p: W, minW: L, cars: 1, parallel: true };
    case "in2": return { p: 0, minW: 2 * W, cars: 2, indoor: true };
    case "in1": return { p: 0, minW: W, cars: 1, indoor: true };
    case "none": return { p: 0, minW: 0, cars: 0, indoor: true };   // 不設車位（騎樓戶可選）
  }
}

// ---------- 主程式 ----------
export function compute(C, S, over = {}) {
  const lay = { ...C.layout, ...over };
  const stall = S.stall;
  const parcels = C.parcels || [];
  const roleIs = (...r) => parcels.filter(p => r.includes(p.role));
  const build = roleIs("base", "merge"), access = roleIs("access-buy", "access-rent");
  const own = roleIs("base", "merge", "access-buy"), all = roleIs("base", "merge", "access-buy", "access-rent");
  const R = { ok: false, msgs: [], checks: [], zones: [], bls: [], units: [], roads: [] };
  if (!build.length) { R.msgs.push({ lv: "bad", t: "還沒有指定主基地。請先在「基地」頁上傳謄本或描繪基地。" }); return R; }

  const buildR = G.makeRegion(build.map(p => p.poly));
  const allR = G.makeRegion(all.map(p => p.poly));
  const ownArea = own.reduce((s, p) => s + G.area(p.poly), 0);
  const regArea = own.reduce((s, p) => s + (+p.regArea || G.area(p.poly)), 0);
  R.ownArea = ownArea; R.regArea = regArea;

  // 外圍地界邊（含通路地），附相鄰地號
  const bedges = [];
  all.forEach(p => p.poly.forEach((a, i) => {
    const b = p.poly[(i + 1) % p.poly.length], L = G.dist(a, b); if (L < 0.05) return;
    const mid = G.lerp(a, b, .5), u = G.mul(G.sub(b, a), 1 / L);
    let n = [-u[1], u[0]];
    if (!G.inside(G.add(mid, G.mul(n, .1)), p.poly)) n = G.mul(n, -1);          // n 指向該宗地內
    const out = G.add(mid, G.mul(n, -.08));
    if (all.some(q => q !== p && G.inside(out, q.poly))) return;               // 與基地其他宗地共用的邊
    const lab = (p.edgeLabels && p.edgeLabels[i]) || "?";
    bedges.push({ key: `${p.no}:${i}`, pno: p.no, i, a, b, len: L, n, label: lab, onBuild: ["base", "merge"].includes(p.role), role: p.role });
  }));
  // 弧線分組：連續的短邊（< 2.5 m，例如圓弧被切成很多小段）合成一組 grp，點一下就整段選取
  const byP = {}; bedges.forEach(e => { e.grp = e.key; (byP[e.pno] = byP[e.pno] || []).push(e); });
  Object.values(byP).forEach(es => {
    const n = all.find(p => p.no === es[0].pno).poly.length, at = new Map(es.map(e => [e.i, e])), short = i => at.has(i) && at.get(i).len < 2.5, seen = new Set();
    for (const e of es) {
      if (!short(e.i) || seen.has(e.i)) continue;
      let s0 = e.i; for (let k = 0; k < n && short((s0 - 1 + n) % n) && (s0 - 1 + n) % n !== e.i; k++) s0 = (s0 - 1 + n) % n;
      const run = []; for (let j = s0, k = 0; k < n && short(j) && !seen.has(j); k++, j = (j + 1) % n) { run.push(at.get(j)); seen.add(j); }
      if (run.length >= 2) run.forEach(r => { r.grp = run[0].key; r.grpN = run.length; });
    }
  });
  R.bedges = bedges;

  // ---------- 建築線 ----------
  const zones = [];      // {type:'road'|'setback'|'access'|'path', poly(凸), label}
  const bls = [];
  const urban = C.site.zoneType !== "nonurban";
  // 土管要點範本（都市計畫區）
  const plan = urban ? findPlan(C.site.county, C.site.planArea, S.planAreas || []) : null;
  const pctx = { zone: C.site.zone, dev: !!C.site.devArea, base: R.ownArea };
  const sbRule = plan ? pickRule(plan.setback, pctx) : null;
  R.plan = plan; R.planCtx = pctx; R.planSetback = sbRule;
  if (C.bl.mode === "draw") {
    const frontOf = f => { let fr = 0; for (let j = 0; j < 200; j++) if (allR.inside(f.at(f.len * (j + .5) / 200, .02))) fr += f.len / 200; return fr; };
    const Ps = (C.bl.lines || []).map(l => framePoly(l, all.map(p => p.poly), frontOf));
    R.linePairs = facingPairs(Ps);
    R.sameSide = sameSidePairs(Ps).filter(x => !R.linePairs.some(pr => pr[0] === x.pair[0] && pr[1] === x.pair[1]));
    (C.bl.lines || []).forEach((l, k) => {
      const P = Ps[k];
      if (!P) return;
      const z = l.type === "road" ? "road" : "setback";
      // 建築線往基地內退縮（土管要點或騎樓／無遮簷人行道）：手動輸入，未輸入時套用土管要點
      const lsb = l.sb == null || l.sb === "" ? (sbRule ? sbRule.m : 0) : +l.sb || 0;
      const lArc = lsb > 0 && !sbRule && urban && lay.arcadeType === "arcade" && !!(S.counties[C.site.county] || {}).arcade;
      if (lsb > 0) P.segs.forEach(g2 => zones.push({ type: "setback", poly: [g2.at(0, 0), g2.at(g2.len, 0), g2.at(g2.len, lsb), g2.at(0, lsb)], label: `${lArc ? "騎樓" : "退縮"} ${lsb} m`, m: lsb, arcade: lArc }));
      // 道路兩側各畫一條建築線（道路側互相面對）時，外側區域只到對面那條線為止
      const opp = R.linePairs.filter(pr => pr.includes(k)).map(pr => Ps[pr[0] === k ? pr[1] : pr[0]].main);
      P.zones.forEach(q => { let o = q; opp.forEach(f => { if (o.length > 2) o = G.clip(o, p => -f.loc(p)[1]); }); if (o.length > 2) zones.push({ type: z, poly: o, label: `建築線 ${k + 1}` }); });
      // 每一組「方向相近的連續段」是一條排戶基準線
      P.frames.forEach((f, r) => {
        const multi = P.frames.length > 1, segs = P.segs.slice(f.run[0], f.run[1] + 1);
        // 手畫建築線是否貼著主基地（只貼著通路地時，主基地視為袋地，經通路地連接）
        let onB = 0; segs.forEach(g2 => { for (let j = 0; j < 40; j++) { const q = g2.at(g2.len * (j + .5) / 40, 0); if (buildR.inside(G.add(q, G.mul(g2.n, .3)))) onB += g2.len / 40; } });
        bls.push({ key: multi ? `L${k}-${r + 1}` : `L${k}`, f, sb: 0, t0: lsb, setback: lsb, arcade: lArc ? lsb : 0, frontage: f.frontage, onBuild: onB >= 2 || !access.length, drawn: true, idx: k, segs,
          pts: [segs[0].e0, ...segs.map(g => g.e1)],
          label: `建築線 ${k + 1}${multi ? `（第 ${f.run[0] + 1}${f.run[1] > f.run[0] ? `～${f.run[1] + 1}` : ""} 段）` : P.segs.length > 1 ? `（${P.segs.length} 段合成）` : ""}` });
      });
    });
  } else {
    (C.roads || []).forEach((rd, k) => {
      const es = bedges.filter(e => rd.edgeKeys && rd.edgeKeys.length ? rd.edgeKeys.includes(e.key) : e.label === rd.label);
      const sbInfo = roadSetback(rd, C, S, urban);
      // 退縮建築：手動輸入 → 土管要點 → 縣市騎樓／無遮簷人行道（面臨規定寬度以上計畫道路）
      // 這條道路適用的土管退縮規則（可依路寬；arcade＝騎樓或無遮簷人行道，可選騎樓）
      const rr = plan ? pickRule(plan.setback, { ...pctx, roadW: +rd.planWidth || +rd.width || 0, lane: rd.type !== "plan" }) : null;
      const sbR = rr && !rr.arcade ? rr : null;
      const manual = !(rd.setback == null || rd.setback === ""), arcM = urban && !sbR ? (rr && rr.arcade ? rr.m : arcadeDepth(C, S, rd)) : 0;
      const back = manual ? +rd.setback || 0 : sbR ? sbR.m : arcM;
      const why = manual ? "手動輸入" : sbR ? "土管要點" : arcM ? "騎樓／無遮簷人行道" : "";
      // 騎樓（2026-12-08）：須設騎樓的道路、使用者選「騎樓」時，二樓以上蓋到建築線，一樓為騎樓
      const isArc = !sbR && arcM > 0 && back > 0 && lay.arcadeType === "arcade";
      const zl = isArc ? `騎樓 ${back} m` : !manual && !sbR && arcM ? `無遮簷人行道 ${arcM} m` : `退縮建築 ${back} m`;
      R.roads.push({ ...rd, ...sbInfo, setback: back, setbackAuto: !manual, setbackWhy: why, arcade: arcM, sbRule: sbR, frontage: es.reduce((s, e) => s + e.len, 0), edges: es.map(e => e.key) });
      es.forEach(e => {
        const f = G.lineFrame(e.a, e.b, e.n);
        const sb = sbInfo.sb;
        if (sb > 0) zones.push({ type: "road", poly: [f.at(0, -300), f.at(f.len, -300), f.at(f.len, sb), f.at(0, sb)], label: "道路退讓" });
        if (back > 0) zones.push({ type: "setback", poly: [f.at(0, sb), f.at(f.len, sb), f.at(f.len, sb + back), f.at(0, sb + back)], label: zl, m: back, arcade: isArc });
      });
      // 同一條道路上、首尾相接且共線的地界邊（例：兩筆地號接在一起的臨路邊）合成一條建築線，排戶時可跨地號連續排（2026-12-08）
      const sb = sbInfo.sb;
      for (const ch of collinearChains(es)) {
        const a0 = ch[0].a, b0 = ch[ch.length - 1].b, main = ch.reduce((x, y) => (y.len > x.len ? y : x));
        const f = G.lineFrame(a0, b0, ch[0].n), len = ch.reduce((t, e) => t + e.len, 0);
        bls.push({ key: main.key, keys: ch.map(e => e.key), f, sb, t0: sb + back, arcade: isArc ? back : 0, frontage: len, onBuild: ch.some(e => e.onBuild), road: k, label: rd.label, width: +rd.width || 0 });
      }
    });
  }
  R.bls = bls;
  R.contact = bls.reduce((s, b) => s + b.frontage, 0);

  // 主要臨路線：使用者指定，否則取主基地上最長者
  let main = null, pocket = null;
  const cand = bls.filter(b => b.onBuild);
  if (cand.length) {
    main = cand.find(b => b.key === lay.main) || cand.reduce((a, b) => (b.frontage > a.frontage ? b : a));
  } else if (bls.length && access.length) {
    // 袋地：主基地不臨路，經通路地連接
    pocket = pocketAccess(build, access, bls, stall);
    if (pocket) main = pocket.main;
  }
  R.main = main; R.pocket = pocket;
  if (!bls.length) R.msgs.push({ lv: "bad", t: C.bl.mode === "draw" ? "請在圖上畫出建築線。" : "還沒指定臨路的邊。請在圖上點選臨路的地界，或改用「手畫建築線」。" });
  else if (!main) R.msgs.push({ lv: "bad", t: "主基地沒有臨路，也沒有指定通路地。請把相鄰地號設為「購買作私設通路」或「承租作通路」，或手畫建築線。" });

  // ---------- 分戶 ----------
  const polyEdges = P => P.map((a, i) => [a, P[(i + 1) % P.length]]);
  const raySegs = [...buildR.edges, ...allR.edges, ...zones.flatMap(z => polyEdges(z.poly))];
  const ctx = { buildR, allR, zones, bls, stall, rear: +lay.rear || 0, anchor: lay.anchor || "rear", yardMin: lay.yardMin == null ? 2 : +lay.yardMin, yardMax: +lay.yardMax || 0, raySegs };
  const run = (k, W, w) => {
    const g = parkGeom(k, stall); const ww = w ?? +lay.w;
    if (!g || ww < g.minW - 1e-9) return null;
    if (g.indoor && +lay.foot / ww < stall.l) return null;
    const o = { ...lay, w: ww };
    if (pocket) return { plan: "A", ...layA(ctx, pocket.frame(W), o, g, pocket.t0(W)) };
    const plan = lay.plan;
    // 其他建築線也排戶（2026-12-01）：主要臨路排完後，依基地內長度由長到短沿其他建築線補排，不與已排的戶、通路重疊
    const others = (lay.allLines != null && !+lay.allLines) ? [] : bls.filter(b2 => b2.onBuild && b2 !== main).sort((x, y) => y.frontage - x.frontage);
    const more = (r, blocks = [], withMain = false) => {
      const lines = withMain ? [main, ...others] : others;
      if (!r || !lines.length) return r;
      const add = fillOthers(ctx, lines, o, g, r.units, blocks);
      return { ...r, units: [...r.units, ...add], extra: add.length, nLine: withMain ? add.filter(u => u.blKey === main.key).length : 0 };
    };
    // 複選（2026-12-08）：內通路／手畫通路＋沿建築線，通路兩側先排，主要臨路線上剩下的段再沿建築線補排
    const alsoA = !!+lay.alsoA;
    if (plan === "D") {
      // 手畫通路超出基地的部分自動截掉（通路整個寬度都要在基地內）
      const tp = trimPaths(lay.paths || [], ctx.allR, W), PS = tp.paths;
      const d = { ...layD(ctx, o, g, W, PS, lay.cornerFace || {}), trim: tp.cut }, r1 = more(d, d.polys, alsoA);
      if (!alsoA) return { plan: "D", alsoA, ...r1 };
      // 另一種順序：先沿主要臨路建築線排，再排通路兩側（轉角、斜向通路時，建築線上常可多排），取戶數多者
      const line = fillOthers(ctx, [main], o, g, [], d.polys), d2 = { ...layD(ctx, o, g, W, PS, lay.cornerFace || {}, line), trim: tp.cut };
      const r2 = more({ ...d2, units: [...line, ...d2.units] }, d2.polys);
      const pick = r2.units.length > r1.units.length ? { ...r2, nLine: line.length, lineFirst: true } : r1;
      return { plan: "D", alsoA, ...pick };
    }
    const A = plan === "B" ? null : more(layA(ctx, main.f, o, g, main.t0, main.arcade));
    const B0 = plan === "A" ? null : layB(ctx, main, o, g, W);
    const B = B0 && more(B0, B0.road ? [B0.road.poly] : []);
    // 內通路＋沿建築線：通路位置會影響建築線上剩下的長度，取幾個候選位置（含靠兩端）重算，留戶數最多者
    const BA = () => {
      if (!B0 || !B0.road) return null;
      const cs = [...(B0.cands || [])].sort((x, y) => y.units.length - x.units.length || x.yardSum - y.yardSum);
      const pick = [...cs.slice(0, 6), ...cs.filter(c => c.edge)];
      let best = null;
      for (const c of new Set(pick)) { const r = more(c, [c.road.poly], true); if (!best || r.units.length > best.units.length || (r.units.length === best.units.length && c.yardSum < best.yardSum)) best = { ...r, yardSum: c.yardSum }; }
      return best;
    };
    if (plan === "A") return { plan: "A", ...A, nA: A.units.length };
    if (plan === "B") { const X = alsoA ? BA() || B : B; return { plan: "B", alsoA: alsoA && X !== B, ...X, nB: B.units.length }; }
    const X = BA(), best = [{ plan: "A", ...A }, { plan: "B", ...B }, ...(X ? [{ plan: "B", alsoA: true, ...X }] : [])].reduce((p, q) => q.units.length > p.units.length ? q : p);
    return { ...best, nA: A.units.length, nB: B.units.length, nBA: X ? X.units.length : 0 };
  };
  R.hasArcade = bls.some(b => b.arcade > 0);
  const pickMode = (W, w) => {
    if (lay.park !== "auto") { const r = run(lay.park, W, w); return r ? { mode: lay.park, ...r } : { mode: lay.park, units: [], bad: true, plan: lay.plan }; }
    let best = null;
    for (const k of S.parkingAutoOrder) { const r = run(k, W, w); if (r && r.units.length >= 2) return { mode: k, ...r }; if (r && (!best || r.units.length > best.units.length)) best = { mode: k, ...r }; }
    return best || { mode: "two", units: [], plan: lay.plan };
  };
  let W = +lay.pw > 0 ? +lay.pw : S.privateRoad.bigWidth, L = 0, Wreq = 0, res = { units: [], plan: lay.plan, mode: "two" };
  // 主要臨路未指定且有多條時：各試一次，取排得最多戶者（例：道路兩側各一條建築線，較長那條不一定排得多）
  if (main && !pocket && !cand.some(b => b.key === lay.main) && cand.length > 1) {
    let best = null;
    for (const c of [...cand].sort((x, y) => y.frontage - x.frontage).slice(0, 4)) { main = c; const r = pickMode(W); const n = r.units.length; if (!best || n > best.n) best = { n, c }; }
    main = best.c; R.main = main; R.mainAuto = true;
  }
  const floorsOf = n => n * (+lay.foot) * (+lay.floors);
  if (main) {
    for (let it = 0; it < 4; it++) {
      if (lay.unitMode === "count" && +lay.count > 0) res = byCount(pickMode, W, +lay.count, S);
      else res = pickMode(W);
      L = accessLength(res, main, pocket, lay, W);
      Wreq = L > 0 ? privateRoadWidth(S, L, floorsOf(res.units.length)) : 0;
      if (+lay.pw > 0 || !L || Wreq === W) break;
      W = Wreq;
    }
  }
  R.W = (res.plan === "B" || res.plan === "D" || pocket) ? W : 0;
  R.Wreq = Wreq; R.L = L; R.res = res; R.units = res.units || [];
  // 排不出戶時：若主基地中有狹長土地（平均寬 < 8 m、長度 > 寬的 4 倍），多半是通往道路的通路地，提示改設用途
  if (main && !R.units.length && build.length > 1) {
    const narrow = build.filter(p => { let L = 0; p.poly.forEach(a => p.poly.forEach(b => { L = Math.max(L, G.dist(a, b)); })); const w = G.area(p.poly) / L; return w < 8 && L > 4 * w; });
    narrow.forEach(p => R.msgs.push({ lv: "mid", t: `${p.no} 是狹長土地（平均寬約 ${(G.area(p.poly) / Math.max(...p.poly.flatMap(a => p.poly.map(b => G.dist(a, b))))).toFixed(1)} m），看起來是通往道路的通路。請到「基地」頁把 ${p.no} 的用途改成「購買作私設通路」或「承租作通路」，系統會沿它拉通路並計算需從主基地讓出的寬度；或在「配置」改用「手畫通路」。` }));
  }
  if (res.paths) R.pathInfo = res.pathInfo;
  // 通路區域
  if (pocket) zones.push(...pocket.zones(W));
  if (res.road) zones.push({ type: "path", poly: res.road.poly, label: "私設通路" });
  if (res.polys) res.polys.forEach(q => zones.push({ type: "path", poly: q, label: "私設通路" }));
  R.zones = zones;

  // ---------- 面積 ----------
  const ownPolys = own.map(p => p.poly);
  const roadQ = zones.filter(z => z.type === "road").map(z => z.poly);
  const backQ = zones.filter(z => z.type === "setback").map(z => z.poly);
  const pathQ = zones.filter(z => z.type === "path" || z.type === "access").map(z => z.poly);
  const key = JSON.stringify([roadQ, backQ, pathQ, ownPolys.length]);
  if (!compute._cache || compute._cache.key !== key) {
    const inAny = Q => p => Q.some(q => G.inside(p, q));
    compute._cache = {
      key,
      road: roadQ.length ? G.gridArea(ownPolys, inAny(roadQ)) : 0,
      back: backQ.length ? G.gridArea(ownPolys, p => !roadQ.some(q => G.inside(p, q)) && inAny(backQ)(p)) : 0,
      path: pathQ.length ? G.gridArea(ownPolys, p => !roadQ.some(q => G.inside(p, q)) && inAny(pathQ)(p)) : 0
    };
  }
  const zA = compute._cache;
  R.roadZoneArea = zA.road; R.setbackArea = zA.back; R.pathArea = zA.path + (pocket ? access.filter(p => p.role === "access-buy").reduce((s, p) => s + G.area(p.poly), 0) : 0);
  R.base = ownArea - zA.road;

  // ---------- 樓地板與法規 ----------
  const n = R.units.length, foot = +lay.foot, floors = +lay.floors;
  const bal = +lay.balcony || 0;
  const balEx = Math.min(bal, Math.max(S.balcony.ratio * foot, S.balcony.min));
  const inA = R.units.reduce((s, u) => s + (u.indoor ? u.cars * stall.w * stall.l : 0), 0);
  // 騎樓（使用者 2026-12-08 確認）：每戶建築面積已含騎樓；一樓騎樓不計樓地板與容積（技術規則第 162 條），但計入營造面積；騎樓上方不適用陽臺免計
  const arcA = R.units.reduce((s, u) => s + (u.arcA || 0), 0);
  R.n = n; R.bldA = n * foot; R.arcA = arcA;
  if (R.hasArcade) { const d = Math.max(...bls.map(b => b.arcade || 0)); R.arcBehind = foot / (+lay.arcW > 0 ? +lay.arcW : +lay.w || 1) - d; R.arcShort = R.arcBehind < stall.l - 1e-6; R.arcNoPark = R.units.filter(u => u.arc && !u.cars).length; }
  R.floorTotal = n * (foot + bal) * floors - arcA;                           // 總樓地板（含陽臺；不含一樓騎樓）
  R.costFloor = R.floorTotal + arcA;                                         // 營造面積（含一樓騎樓）
  R.inA = inA;
  R.farFloor = n * (foot + (bal - balEx)) * floors - arcA - (S.indoorParkingExemptFar ? inA : 0);
  R.cars = R.units.reduce((s, u) => s + u.cars, 0);
  const bc = (+C.site.bc || 0) / 100, far = (+C.site.far || 0) / 100, bonus = (+C.site.bonus || 0) / 100;
  R.coverMax = R.base * bc; R.farBase = R.base * far; R.farMax = R.farBase * (1 + bonus);
  // 法定停車
  const pk = urban ? S.parking.urban : S.parking.nonurban;
  const pf = n * foot * floors - inA;
  const req1 = a => a <= pk.exempt ? 0 : Math.ceil((a - pk.exempt) / pk.per);
  let legalPark, parkLaw, parkSrc = pk.src;
  const pRule = plan ? pickRule(plan.parking, pctx) : null;
  if (+C.site.parkPerUnit > 0) { legalPark = Math.ceil(n * +C.site.parkPerUnit); parkLaw = `都市計畫書：每戶 ${C.site.parkPerUnit} 輛`; }
  else if (pRule) {
    legalPark = S.parking.basis === "unit" ? n * planParkingCount(pRule, pf / Math.max(n, 1)) : planParkingCount(pRule, pf);
    if (pRule.perUnitMin) legalPark = Math.max(legalPark, n);
    parkLaw = `土管：${pRule.free != null ? `${pRule.free} m² 以下免設，超過部分每 ${pRule.step} m² 1 輛，餘數超過 ${pRule.remainder} m² 加 1` : pRule.first ? `${pRule.first} m² 以下 1 部，超過每 ${pRule.step} m² 加 1` : `每 ${pRule.step} m² 1 部，餘數超過 ${pRule.remainder} m² 加 1`}${pRule.perUnitMin ? "，且每戶至少 1" : ""}；${S.parking.basis === "unit" ? "每戶" : "整棟"}計 ⚠`;
    parkSrc = `${plan.doc}（${plan.src}）`;
  } else { legalPark = S.parking.basis === "unit" ? n * req1(pf / Math.max(n, 1)) : req1(pf); parkLaw = `${S.parking.basis === "unit" ? "每戶" : "整棟"}計 ⚠`; }
  R.legalPark = legalPark; R.parkRule = pRule;

  const ck = (item, law, design, ok, src) => R.checks.push({ item, law, design, ok, src });
  const f2 = x => (+x).toFixed(2);
  ck("與建築線連接長度", `≥ ${S.privateRoad.minContact} m`, `${f2(R.contact)} m`, R.contact >= S.privateRoad.minContact, "建築技術規則建築設計施工編第 2 條");
  if (R.W) ck("私設通路寬度", `≥ ${Wreq} m（長 ${f2(L)} m${R.floorTotal >= S.privateRoad.bigFloor ? "，總樓地板 ≥ 1,000 m²" : ""}）`, `${W} m${+lay.pw > 0 ? "（自訂）" : ""}`, W >= Wreq, S.privateRoad.src);
  if (res.plan === "D" && res.pathInfo) ck("通路連接", "須接建築線或其他通路", res.pathInfo.map((p, i) => `通路 ${i + 1}：${p.conn ? "接" + p.conn : "未連接"}`).join("；"), res.pathInfo.every(p => p.conn), "建築技術規則建築設計施工編第 1 條第 38 款");
  if (pocket) ck("通路地現況寬度", `需 ${W} m`, `約 ${f2(pocket.exW)} m${pocket.deficit(W) > 0 ? `，由主基地讓出 ${f2(pocket.deficit(W))} m` : ""}`, true, "建築技術規則建築設計施工編第 2 條");
  ck("建蔽率", `${f2(R.coverMax)} m²（${C.site.bc}%）`, `${f2(R.bldA)} m²（${f2(R.base ? R.bldA / R.base * 100 : 0)}%）`, R.bldA <= R.coverMax + 1e-6, urban ? "都市計畫法臺灣省施行細則第 32 條／土管要點" : "非都市土地使用管制規則第 9 條");
  ck("容積率", `${f2(R.farMax)} m²（${C.site.far}%${bonus ? ` + 獎勵 ${C.site.bonus}%` : ""}）`, `${f2(R.farFloor)} m²（${f2(R.base ? R.farFloor / R.base * 100 : 0)}%）${inA && S.indoorParkingExemptFar ? `；已扣室內停車 ${f2(inA)} m² ⚠` : ""}${bal ? `；陽臺每層免計 ${f2(balEx)} m²／戶` : ""}`, R.farFloor <= R.farMax + 1e-6, "建築技術規則建築設計施工編第 161、162 條");
  if (bonus) ck("容積獎勵上限", `≤ ${S.bonusCap.urban * 100}%（1.2 倍法定容積）`, `${C.site.bonus}%`, bonus <= S.bonusCap.urban + 1e-9, S.bonusCap.src);
  ck("法定停車", `${legalPark} 輛（${parkLaw}）`, `${R.cars} 輛`, R.cars >= legalPark, parkSrc);
  if (plan) {
    const roadsSb = (R.roads || []).map(r => +r.setback || 0);
    const roadRules = (R.roads || []).filter(r => r.sbRule);
    if (roadRules.length && C.bl.mode !== "draw" && !(sbRule && roadRules.every(r => r.sbRule === sbRule))) ck("土管退縮建築", roadRules.map(r => `${r.label}：≥ ${r.sbRule.m} m${r.sbRule.note ? `（${r.sbRule.note}）` : ""}`).join("；"), roadRules.map(r => `${r.label}：${+r.setback || 0} m`).join("；"), roadRules.every(r => (+r.setback || 0) >= r.sbRule.m - 1e-9), `${plan.doc}（${plan.src}）`);
    else if (sbRule && C.bl.mode !== "draw") ck("土管退縮建築", `自道路境界線 ≥ ${sbRule.m} m${sbRule.note ? `（${sbRule.note}）` : ""}`, roadsSb.length ? roadsSb.map((v, i) => `${R.roads[i].label}：${v} m`).join("；") : "尚未設定臨路", roadsSb.length ? roadsSb.every(v => v >= sbRule.m - 1e-9) : null, `${plan.doc}（${plan.src}）`);
    const yd = planYard(plan, C.site.zone);
    if (yd && yd.rear) ck("後院深度", `≥ ${yd.rear} m`, `後側距地界 ${(+lay.rear || 0).toFixed(2)} m`, (+lay.rear || 0) >= yd.rear - 1e-9, `${plan.doc}（${plan.src}）`);
    if (yd && yd.front) { const fy = R.units.length ? Math.min(...R.units.map(u => u.yard)) : 0; const sbMin = (R.roads || []).length ? Math.min(...R.roads.map(r => +r.setback || 0)) : 0;
      ck("前院深度", `≥ ${yd.front} m`, R.units.length ? `建物前空地最小 ${fy.toFixed(2)} m（不含道路退縮${sbMin ? ` ${sbMin} m` : ""}）` : "—", !R.units.length ? null : fy >= yd.front - 1e-9 ? true : sbMin > 0 && fy + sbMin >= yd.front - 1e-9 ? null : false, `${plan.doc}（${plan.src}）`); }
  }
  if (+lay.rear > 0) ck("建物後側距地界", `≥ ${f2(lay.rear)} m`, "每戶後側均已留設", true, S.unit.src);
  ck("退縮地、通路內停車", "不得設置", "車位均在退縮地與通路以外", true, "彰化縣都市設計審議原則／團隊規則");
  const arc = arcadeCheck(C, S, R);
  if (arc) ck("騎樓／無遮簷人行道", arc.law, arc.design, arc.ok, arc.src);
  ck("法定空地", "基地面積 − 建築面積", `${f2(R.base - R.bldA)} m²`, true, "建築技術規則建築設計施工編第 1 條");

  // ---------- 財務 ----------
  R.fin = finance(C, R);
  R.ok = true;
  return R;
}

// ---------- 建築線推估 ----------
export function roadSetback(rd, C, S, urban) {
  const w = +rd.width || 0;
  if (rd.type === "plan") {
    const plan = +rd.planWidth || w;
    return { sb: Math.max(0, (plan - w) / 2), req: plan, why: plan > w ? `計畫道路寬 ${plan} m，現況 ${w} m：以中心線往基地側量 ${plan / 2} m 推估` : "計畫道路：建築線 = 道路境界線（推估）" };
  }
  if (!urban || rd.type === "nonurban") {
    const N = S.nonurbanCenterline;
    return w >= N.keepIfWidth ? { sb: 0, req: w, why: `道路寬 ≥ ${N.keepIfWidth} m，免退讓` } : { sb: Math.max(0, N.half - w / 2), req: 2 * N.half, why: `非都市土地：自道路中心線退讓 ${N.half} m（${N.src}）` };
  }
  const req = laneWidthRequired(S, C.site.county, rd, { urban, industrial: !!rd.industrial });
  if (req == null) return { sb: 0, req: w, why: `${C.site.county || "此縣市"}沒有現有巷道範本，請手畫建築線或於設定頁新增`, unknown: true };
  return w >= req ? { sb: 0, req, why: `現有巷道寬 ${w} m ≥ ${req} m，免退讓` } : { sb: (req - w) / 2, req, why: `現有巷道應退讓至合計 ${req} m：均等退讓，基地側退 ${((req - w) / 2).toFixed(2)} m` };
}

// 手畫建築線的點（舊資料是 a、b 兩點）
export const linePts = l => l.pts || (l.a && l.b ? [l.a, l.b] : []);
// 手畫建築線（可多點折線）：整條線的道路側一致
//  zones：道路側區域（凸多邊形），轉折處接合
//  frames：排戶基準線。連續、方向相近（與弦線夾角 ≤ 25°）的段合成一條直線，放在這幾段最靠基地內的位置
export function framePoly(l, polys, frontOf) {
  const pts = linePts(l), segs = [];
  for (let k = 0; k + 1 < pts.length; k++) if (G.dist(pts[k], pts[k + 1]) >= .5) segs.push([pts[k], pts[k + 1]]);
  if (!segs.length) return null;
  // 預設：沿線兩側、深 30 m 範圍內土地面積較大的一側是基地內
  let vote = 0;
  segs.forEach(([a, b]) => {
    const len = G.dist(a, b), u = G.mul(G.sub(b, a), 1 / len), nL = [-u[1], u[0]];
    const band = sg => polys.reduce((t, P) => {
      let o = G.clip(P, p => G.dot(G.sub(p, a), u));
      for (const f of [p => len - G.dot(G.sub(p, a), u), p => sg * G.dot(G.sub(p, a), nL), p => 30 - sg * G.dot(G.sub(p, a), nL)]) if (o.length > 2) o = G.clip(o, f);
      return t + (o.length > 2 ? G.area(o) : 0);
    }, 0);
    vote += band(1) - band(-1);
  });
  let sg = vote >= 0 ? 1 : -1; if (l.flip) sg = -sg;
  const fs = segs.map(([a, b]) => { const u = G.mul(G.sub(b, a), 1 / G.dist(a, b)); return G.lineFrame(a, b, G.mul([-u[1], u[0]], sg)); });
  const fr = frontOf || (() => 0);
  fs.forEach(f => f.frontage = fr(f));
  const zs = fs.map(f => [f.at(0, 0), f.at(f.len, 0), f.at(f.len, -300), f.at(0, -300)]), wedges = [];
  for (let k = 0; k + 1 < fs.length; k++) {
    const f1 = fs[k], f2 = fs[k + 1], c = f1.at(f1.len, 0), turn = G.dot(f2.u, f1.n);
    if (turn < -1e-9) { zs[k] = G.clip(zs[k], p => -f2.loc(p)[1]); zs[k + 1] = G.clip(zs[k + 1], p => -f1.loc(p)[1]); }   // 往道路側轉：互相截掉重疊
    else if (turn > 1e-9) wedges.push([c, f1.at(f1.len, -300), f2.at(0, -300)]);                                        // 往基地側轉：補轉角
  }
  const runs = [], cos25 = Math.cos(25 * Math.PI / 180);
  for (let i = 0; i < fs.length;) {
    let j = i;
    while (j + 1 < fs.length) {
      const a = fs[i].e0, b = fs[j + 1].e1, u = G.mul(G.sub(b, a), 1 / G.dist(a, b));
      if (fs.slice(i, j + 2).every(f => G.dot(f.u, u) >= cos25)) j++; else break;
    }
    runs.push([i, j]); i = j + 1;
  }
  const frames = runs.map(([i, j]) => {
    const part = fs.slice(i, j + 1), frontage = part.reduce((s2, f) => s2 + f.frontage, 0);
    if (i === j) return Object.assign(fs[i], { run: [i, j], frontage });
    const a = fs[i].e0, b = fs[j].e1, u = G.mul(G.sub(b, a), 1 / G.dist(a, b));
    const n = G.mul([-u[1], u[0]], G.dot([-u[1], u[0]], fs[i].n) >= 0 ? 1 : -1);
    const t0 = Math.max(...part.flatMap(f => [f.e0, f.e1]).map(p => G.dot(G.sub(p, a), n)));
    return Object.assign(G.lineFrame(G.add(a, G.mul(n, t0)), G.add(b, G.mul(n, t0)), n), { run: [i, j], frontage });
  });
  return { segs: fs, zones: [...zs, ...wedges].filter(z => z.length > 2), frames, main: frames.reduce((a2, b2) => b2.frontage > a2.frontage ? b2 : a2, frames[0]), len: fs.reduce((s2, f) => s2 + f.len, 0) };
}

// 兩條手畫建築線是否面對面（道路側互相朝向對方、大致平行、彼此在對方的道路側）→ 中間是道路
export function facingPairs(Ps) {
  const out = [];
  for (let i = 0; i < Ps.length; i++) for (let j = i + 1; j < Ps.length; j++) {
    const A = Ps[i] && Ps[i].main, B = Ps[j] && Ps[j].main; if (!A || !B) continue;
    if (G.dot(A.n, B.n) > -0.8) continue;                                   // 道路側需相對（夾角 > 約 145°）
    const bm = B.at(B.len / 2, 0), am = A.at(A.len / 2, 0);
    if (A.loc(bm)[1] < 0 && B.loc(am)[1] < 0 && -A.loc(bm)[1] < 60) out.push([i, j]);
  }
  return out;
}
// 兩條線大致平行、道路側同向（使用者可能想表示「中間是道路」）→ 回傳需翻轉的線
export function sameSidePairs(Ps) {
  const out = [];
  for (let i = 0; i < Ps.length; i++) for (let j = i + 1; j < Ps.length; j++) {
    const A = Ps[i] && Ps[i].main, B = Ps[j] && Ps[j].main; if (!A || !B) continue;
    if (G.dot(A.n, B.n) < 0.8) continue;
    const bm = B.at(B.len / 2, 0), d = A.loc(bm)[1];
    if (Math.abs(d) < 1 || Math.abs(d) > 60) continue;
    out.push({ pair: [i, j], flip: d < 0 ? j : i });                       // B 在 A 的道路側 → 翻轉 B；否則翻轉 A
  }
  return out;
}

// ---------- 袋地：經通路地連接建築線 ----------
function pocketAccess(build, access, bls, stall) {
  const shared = [];
  build.forEach(p => p.poly.forEach((a, i) => {
    const b = p.poly[(i + 1) % p.poly.length], L = G.dist(a, b); if (L < .5) return;
    const mid = G.lerp(a, b, .5), u = G.mul(G.sub(b, a), 1 / L); let n = [-u[1], u[0]];
    if (!G.inside(G.add(mid, G.mul(n, .1)), p.poly)) n = G.mul(n, -1);
    const acc = access.find(q => G.inside(G.add(mid, G.mul(n, -.1)), q.poly));
    if (acc) shared.push({ a, b, n, L, acc });
  }));
  if (!shared.length) return null;
  const e = shared.reduce((x, y) => (y.L > x.L ? y : x));
  const f = G.lineFrame(e.a, e.b, e.n);
  // 通路地現況寬度：沿共用邊取樣，往通路地內量到對側地界的距離，取中位數
  const ws = [];
  for (let k = 1; k < 10; k++) {
    const o = f.at(f.len * k / 10, -0.02), d = G.mul(f.n, -1), far = G.add(o, G.mul(d, 200));
    let best = Infinity;
    e.acc.poly.forEach((a, i) => {
      const b = e.acc.poly[(i + 1) % e.acc.poly.length], r = G.sub(far, o), q = G.sub(b, a), den = G.crs(r, q);
      if (Math.abs(den) < 1e-12) return;
      const t = G.crs(G.sub(a, o), q) / den, u = G.crs(G.sub(a, o), r) / den;
      if (t > 1e-4 && u >= 0 && u <= 1) best = Math.min(best, t * 200);
    });
    if (best < 200) ws.push(best);
  }
  ws.sort((a, b) => a - b);
  const exW = ws.length ? ws[ws.length >> 1] : G.area(e.acc.poly) / e.L;
  const accBl = bls.filter(b => b.key.startsWith(e.acc.no + ":"));
  const entry = accBl.length ? accBl.reduce((x, y) => (y.frontage > x.frontage ? y : x)) : bls[0];
  const deficit = W => Math.max(0, W - exW);
  return {
    acc: e.acc, exW, f, entry, deficit,
    main: { key: "pocket", f, t0: 0, frontage: e.L, pocket: true },
    frame: () => f,
    t0: W => deficit(W),
    zones: W => deficit(W) > 0 ? [{ type: "access", poly: [f.at(0, -1), f.at(f.len, -1), f.at(f.len, deficit(W)), f.at(0, deficit(W))], label: "通路拓寬" }] : []
  };
}

// 通路長度：自建築線起算至最遠一戶出入口
function accessLength(res, main, pocket, lay, W) {
  const U = res.units || [];
  if (pocket) {
    if (!U.length) return 0;
    const e = pocket.entry.f, ent = e.at(e.len / 2, pocket.entry.sb || 0);
    return Math.max(...U.map(u => G.dist(ent, u.door)));
  }
  if (res.plan === "B" && res.road) return res.road.len;
  if (res.plan === "D" && res.pathInfo) return Math.max(0, ...res.pathInfo.map(p => p.L));
  return 0;
}

// ---------- 單戶 ----------
// 從 o 沿 dir 射出，碰到任一線段的最近距離（太近的忽略，避免起點剛好壓在線上）
function rayHit(o, dir, segs) {
  let best = Infinity;
  for (const [a, b] of segs) {
    const q = G.sub(b, a), den = G.crs(dir, q);
    if (Math.abs(den) < 1e-12) continue;
    const t = G.crs(G.sub(a, o), q) / den, u = G.crs(G.sub(a, o), dir) / den;
    if (t > 0.05 && u >= -1e-9 && u <= 1 + 1e-9) best = Math.min(best, t);
  }
  return best;
}
// 一戶。P(x, y)：x 沿臨接面（0～w）、y 往深處。
// anchor = "rear"（預設，2026-12-01 規則）：建物從後側地界（退 rear）往通路生成，前院留在通路側，前院 ≥ 最小深度與車位深度
// anchor = "front"：建物緊接在車位後面（舊做法）
function makeUnit(P, g, w, b, stall, rear, ctx, extraSegs = []) {
  let yard = g.p;
  if (ctx && ctx.anchor === "rear") {
    // 先用最小前院的戶快速檢查（不需射線）：連最小的都放不下，往後退的也一定放不下
    const dmin = Math.max(g.p, ctx.yardMin) + b, c0 = [P(0, 0), P(w, 0), P(w, dmin), P(0, dmin)];
    if (!ctx.buildR.contains(c0)) return null;
    const s0 = G.shrink(c0); if (ctx.zones.some(z => G.overlap(s0, z.poly))) return null;
    const o0 = P(0, 0), v = G.sub(P(0, 1), o0), dir = G.mul(v, 1 / Math.hypot(...v));
    const segs = [...ctx.raySegs, ...extraSegs];
    let D = Infinity;
    for (const x of [0.02, w / 4, w / 2, 3 * w / 4, w - 0.02]) D = Math.min(D, rayHit(P(x, 0), dir, segs));
    if (!isFinite(D)) return null;
    yard = D - rear - b;
    if (yard < Math.max(g.p, ctx.yardMin) - 1e-6) return null;
    if (ctx.yardMax > 0) yard = Math.min(yard, Math.max(ctx.yardMax, g.p, ctx.yardMin));   // 前院最大深度（0＝不限）
  }
  const d = yard + b;
  const c = [P(0, 0), P(w, 0), P(w, d), P(0, d)];
  const box = (x, cw, ch, y0 = 0) => [P(x, y0), P(x + cw, y0), P(x + cw, y0 + ch), P(x, y0 + ch)];
  const cw = g.cars * stall.w;
  // 室內車位在建物一樓前段；戶外車位在前院靠通路側
  const park = g.indoor ? box((w - cw) / 2, cw, stall.l, yard) : [c[0], c[1], P(w, yard), P(0, yard)];
  const stalls = g.indoor ? [] : g.parallel ? [box((w - stall.l) / 2, stall.l, stall.w)] : Array.from({ length: g.cars }, (_, k) => box((w - cw) / 2 + k * stall.w, stall.w, stall.l));
  return {
    c, park, stalls, cars: g.cars, indoor: !!g.indoor, yard,
    yardPoly: yard > 0.05 ? [c[0], c[1], P(w, yard), P(0, yard)] : null,
    bld: [P(0, yard), P(w, yard), c[2], c[3]],
    back: rear > 0 ? [P(0, d), P(w, d), P(w, d + rear), P(0, d + rear)] : null,
    door: P(w / 2, 0), w, d
  };
}
function unitOK(ctx, u, extra = []) {
  if (!u) return false;
  if (!ctx.buildR.contains(u.c)) return false;
  const s = G.shrink(u.c);
  if (ctx.zones.some(z => G.overlap(s, z.poly))) return false;
  if (extra.some(q => G.overlap(s, q))) return false;
  if (u.back && !ctx.allR.contains(u.back)) return false;
  return true;
}

// 把首尾相接、方向相同（夾角 < 約 0.5°）且同側臨路的邊串成一條；其他邊各自一條
function collinearChains(es) {
  const left = [...es], out = [], dir = e => G.mul(G.sub(e.b, e.a), 1 / (e.len || 1));
  const same = (e1, e2) => { const u = dir(e1), v = dir(e2); return Math.abs(u[0] * v[1] - u[1] * v[0]) < 0.009 && G.dot(u, v) > 0 && G.dot(e1.n, e2.n) > 0.99; };
  while (left.length) {
    const ch = [left.shift()];
    for (let grew = true; grew;) {
      grew = false;
      for (let i = 0; i < left.length; i++) {
        const e = left[i];
        if (G.dist(e.a, ch[ch.length - 1].b) < 0.05 && same(ch[ch.length - 1], e)) { ch.push(e); left.splice(i, 1); grew = true; break; }
        if (G.dist(e.b, ch[0].a) < 0.05 && same(e, ch[0])) { ch.unshift(e); left.splice(i, 1); grew = true; break; }
      }
    }
    out.push(ch);
  }
  return out;
}
// 方案 A：沿建築線排列
// 騎樓戶面寬（使用者 2026-12-08：騎樓戶面寬與一般戶不同）：未填時同一般戶
const arcWidth = o => +o.arcW > 0 ? +o.arcW : +o.w;
function layA(ctx, f, o, g, t0, arc = 0) {
  if (arc) o = { ...o, w: arcWidth(o) };
  // 騎樓戶：每戶建築面積含騎樓，騎樓後面的建物深 = 建物深 − 騎樓深；不夠放一樓室內車位就不排
  const b = +o.foot / +o.w - arc, out = [], cx = arc ? { ...ctx, anchor: "front" } : ctx;
  if (arc) g = arcGeom(g, ctx.stall, +o.w, b, o.arcPark);
  if (arc && b < 1) return { units: out };   // 騎樓後面幾乎沒有建物
  for (let s = 0; s + +o.w <= f.len + 1e-6;) {
    const P = (x, y) => f.at(s + x, t0 + y), u = makeUnit(P, g, +o.w, b, ctx.stall, ctx.rear, cx);
    if (unitOK(ctx, u, out.map(v => v.c))) { if (arc) addArcade(u, P, +o.w, arc); out.push(u); s += +o.w; } else s += 0.1;
  }
  return { units: out };
}
// 騎樓戶：建物前方的騎樓（一樓開放、二樓以上蓋到建築線）
// 騎樓戶的車位：一樓騎樓後面直接是建物，只能室內車位（戶外 2 車／2 車室內 → 室內 2 車；1 車 → 室內 1 車；面寬不夠放 2 車時改 1 車）
// arcPark：auto＝室內放得下就設、放不下就不設；none＝一律不設（使用者 2026-12-08：騎樓可不配停車位）
function arcGeom(g, stall, w, behind, arcPark) {
  if (arcPark === "none" || behind < stall.l - 1e-6) return parkGeom("none", stall);
  if (g.indoor) return g;
  const g2 = parkGeom("in2", stall), g1 = parkGeom("in1", stall);
  return g.cars >= 2 && w >= g2.minW - 1e-9 ? g2 : g1;
}
function addArcade(u, P, w, d) { u.arc = [P(0, -d), P(w, -d), P(w, 0), P(0, 0)]; u.arcA = w * d; }
// 沿其他建築線補排：已排的戶與通路都當成障礙（建物從後側往前生成時，射線也會碰到它們）
function fillOthers(ctx, lines, o, g, placed, blocks) {
  const w0 = +o.w, wA = arcWidth(o), out = [];
  const edges = P => P.map((a, i) => [a, P[(i + 1) % P.length]]);
  for (const bl of lines) {
    const f = bl.f, w = bl.arcade ? wA : w0, b = +o.foot / w;
    for (let s = 0; s + w <= f.len + 1e-6;) {
      const obst = [...placed, ...out].map(v => v.c), segs = [...obst, ...blocks].flatMap(edges);
      const bb = bl.arcade ? b - bl.arcade : b; if (bl.arcade && bb < 1) break;   // 騎樓戶：建物深扣騎樓
      const P = (x, y) => f.at(s + x, bl.t0 + y), u = makeUnit(P, bl.arcade ? arcGeom(g, ctx.stall, w, bb, o.arcPark) : g, w, bb, ctx.stall, ctx.rear, bl.arcade ? { ...ctx, anchor: "front" } : ctx, segs);
      if (unitOK(ctx, u, [...obst, ...blocks.map(q => G.shrink(q))]) && !(u.back && [...obst].some(q => G.overlap(G.shrink(u.back), q)))) { if (bl.arcade) addArcade(u, P, w, bl.arcade); u.line = bl.label; u.blKey = bl.key; out.push(u); s += w; } else s += 0.1;
    }
  }
  return out;
}
// 方案 B：由建築線垂直拉一條私設通路，兩側排戶
function layB(ctx, main, o, g, W) {
  const f = main.f, b = +o.foot / +o.w, w = +o.w;
  let best = { units: [], road: null, yardSum: Infinity }; const cands = [];
  for (let c = W / 2; c <= f.len - W / 2 + 1e-6; c += 0.5) {
    const units = []; let tmax = 0;
    const roadRect = t => [f.at(c - W / 2, main.sb), f.at(c + W / 2, main.sb), f.at(c + W / 2, t), f.at(c - W / 2, t)];
    // 通路最遠能伸到哪裡（通路越長越難被包住，用二分法找一次，不必每一步都檢查）
    const fits = t => ctx.buildR.contains(roadRect(t)) || ctx.allR.contains(roadRect(t));
    let lo = main.t0 + w, hi;
    if (!fits(lo)) continue;
    for (hi = lo + 1; hi < 400 && fits(hi); hi += 1) lo = hi;   // 每 1 m 往前找第一個放不下的位置
    while (hi - lo > 0.02) { const m = (lo + hi) / 2; if (fits(m)) lo = m; else hi = m; }
    const tEnd = lo;
    for (const side of [1, -1]) {
      const sA = c + side * W / 2;
      for (let t = main.t0; t + w <= tEnd + 1e-9;) {
        const u = makeUnit((x, y) => f.at(sA + side * y, t + x), g, w, b, ctx.stall, ctx.rear, ctx);
        const road = roadRect(t + w);
        if (unitOK(ctx, u, [...units.map(v => v.c), G.shrink(road)])) { units.push(u); tmax = Math.max(tmax, t + w); t += w; } else t += 0.1;
      }
    }
    // 戶數相同時，選前院總和較小（較緊湊）的通路位置
    const yardSum = units.reduce((t2, u) => t2 + u.yard, 0);
    const cand = { yardSum, units, road: { c, len: tmax - main.sb, poly: roadRect(tmax) } };
    if (units.length) cands.push(cand);
    if (units.length > best.units.length || (units.length && units.length === best.units.length && yardSum < best.yardSum - 1e-6)) best = cand;
  }
  // 靠兩端的通路位置（給「內通路＋沿建築線」用：通路靠邊，建築線上留下最長的一段）
  if (cands.length) { cands[0].edge = true; cands[cands.length - 1].edge = true; }
  return { ...best, cands };
}
// 方案 D：手畫私設通路（可轉折、可多條）
export function pathPolys(paths, W) {
  const out = [];
  paths.forEach(pp => { for (let i = 0; i + 1 < pp.length; i++) {
    const a = pp[i], b = pp[i + 1], L = G.dist(a, b); if (L < .01) continue;
    const u = G.mul(G.sub(b, a), 1 / L), n = [-u[1], u[0]], h = W / 2;
    const a2 = i > 0 ? G.sub(a, G.mul(u, h)) : a, b2 = i + 2 < pp.length ? G.add(b, G.mul(u, h)) : b;
    out.push([G.add(a2, G.mul(n, h)), G.add(b2, G.mul(n, h)), G.sub(b2, G.mul(n, h)), G.sub(a2, G.mul(n, h))]);
  } });
  return out;
}
// 手畫通路的轉角：兩段通路夾出的內角區域，建物可面向其中任一段
//  每個轉角 { key, at, a, b }，a、b 為 { pi, si, side }（通路、段、哪一側）；預設 a 先排（a 段優先）
export function pathCorners(pathsIn, W = 6) {
  const paths = pathsIn.filter(p => p.length >= 2), out = [];
  const segU = (pp, i) => { const d = G.sub(pp[i + 1], pp[i]), L = Math.hypot(...d) || 1; return [d[0] / L, d[1] / L]; };
  const cr = (u, v) => u[0] * v[1] - u[1] * v[0];
  paths.forEach((pp, pi) => {
    for (let k = 1; k + 1 < pp.length; k++) {        // 同一條通路的轉折點：內側
      const u1 = segU(pp, k - 1), u2 = segU(pp, k), c = cr(u1, u2);
      if (Math.abs(c) < 0.26) continue;                // 轉角小於約 15° 不算
      const side = c > 0 ? 1 : -1;
      out.push({ key: `p${pi}v${k}`, at: pp[k], a: { pi, si: k - 1, side }, b: { pi, si: k, side }, dirA: [-u1[0], -u1[1]], dirB: u2 });
    }
  });
  // 兩條通路的端點接在一起（分兩次畫成 L 形）：內側一個轉角
  const tolE = Math.max(1.2, W * .8), ends = pp => [[0, 0, 1], [pp.length - 1, pp.length - 2, -1]], Lj = new Set();
  paths.forEach((pp, pi) => ends(pp).forEach(([ei, si, sg]) => paths.forEach((qq, qi) => { if (qi <= pi) return; ends(qq).forEach(([ej, sj, sh]) => {
    if (G.dist(pp[ei], qq[ej]) >= tolE) return;
    const us = segU(pp, si), uq = segU(qq, sj);
    const u1 = [-us[0] * sg, -us[1] * sg], u2 = [uq[0] * sh, uq[1] * sh];   // u1：沿 pp 走向接點；u2：從接點沿 qq 離開
    const c = cr(u1, u2); if (Math.abs(c) < 0.26) return;
    const bis = G.add([-u1[0], -u1[1]], u2), sideOf = u => G.dot([-u[1], u[0]], bis) > 0 ? 1 : -1;
    Lj.add(`${pi}:${ei}`); Lj.add(`${qi}:${ej}`);
    out.push({ key: `e${pi}${ei ? "z" : "a"}${qi}${ej ? "z" : "a"}`, at: G.mul(G.add(pp[ei], qq[ej]), .5), a: { pi, si, side: sideOf(us) }, b: { pi: qi, si: sj, side: sideOf(uq) }, dirA: [-u1[0], -u1[1]], dirB: u2 });
  }); })));
  paths.forEach((pp, ci) => {                          // 支線接到另一條通路：兩側各一個轉角
    [[0, 0], [pp.length - 1, pp.length - 2]].forEach(([end, si]) => {
      const e = pp[end]; if (Lj.has(`${ci}:${end}`)) return;
      for (let pj = 0; pj < paths.length; pj++) if (pj !== ci) for (let k = 0; k + 1 < paths[pj].length; k++) {
        const q = paths[pj]; if (G.distSeg(e, q[k], q[k + 1]) >= 1.2) continue;
        if (G.dist(e, q[k]) < 1.2 || G.dist(e, q[k + 1]) < 1.2) continue;   // 接在轉折點的不算 T 字路口
        if ((k === 0 && G.dist(e, q[0]) < tolE) || (k === q.length - 2 && G.dist(e, q[q.length - 1]) < tolE)) continue;
        const uc = segU(pp, si), away = end === 0 ? uc : [-uc[0], -uc[1]];
        const up = segU(q, k), np = [-up[1], up[0]], ps = G.dot(np, away) > 0 ? 1 : -1;
        for (const cs of [1, -1]) {
          const ncs = [-uc[1] * cs, uc[0] * cs], dA = G.dot(up, ncs) > 0 ? up : [-up[0], -up[1]];   // 支線該側沿主通路的方向
          out.push({ key: `j${ci}e${end ? 1 : 0}s${cs > 0 ? "L" : "R"}`, at: e, a: { pi: pj, si: k, side: ps }, b: { pi: ci, si, side: cs }, dirA: dA, dirB: away, junction: true });
        }
        return;
      }
    });
  });
  return out;
}
// 手畫通路截到基地內：沿通路取樣，最後一個「通路還有一部分在基地內」的位置之後截掉（只截尾端超出的部分）
export function trimPaths(paths, region, W) {
  const cut = [];
  const out = paths.map(pp => {
    if (!pp || pp.length < 2) { cut.push(0); return pp; }
    const segs = pp.slice(1).map((b, i) => { const a = pp[i], L = G.dist(a, b); return { a, b, L, u: L ? G.mul(G.sub(b, a), 1 / L) : [1, 0] }; });
    const total = segs.reduce((t, q) => t + q.L, 0);
    const at = d => { let r = d; for (let i = 0; i < segs.length; i++) { const q = segs[i]; if (r <= q.L || i === segs.length - 1) return { p: G.add(q.a, G.mul(q.u, Math.min(r, q.L))), u: q.u, i }; r -= q.L; } };
    // 通路是矩形：截到「通路兩側與中心線都離開基地」的位置，斜交地界時通路會補滿到地界；超出地界的部分畫面與面積都裁到基地內
    const ok = d => { const { p, u } = at(d), n = [-u[1], u[0]], h = W / 2; return region.inside(p) || region.inside(G.add(p, G.mul(n, h))) || region.inside(G.sub(p, G.mul(n, h))); };
    let last = -1; for (let d = 0; d <= total + 1e-9; d += .2) if (ok(Math.min(d, total))) last = Math.min(d, total);
    if (last < 0 || total - last < .05) { cut.push(0); return pp; }
    let lo = last, hi = Math.min(total, last + .2);
    while (hi - lo > .01) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; }
    const e = at(lo), q = [...pp.slice(0, e.i + 1), e.p];
    cut.push(total - lo);
    return q.filter((p, i) => i === 0 || G.dist(p, q[i - 1]) > 1e-6);
  });
  return { paths: out, cut };
}
function layD(ctx, o, g, W, pathsIn, faces = {}, pre = []) {
  const paths = pathsIn.filter(p => p.length >= 2), polys = pathPolys(paths, W), units = [];
  const edgesOf = P => P.map((a, i) => [a, P[(i + 1) % P.length]]);
  const pathSegs = [...polys, ...pre.map(v => v.c)].flatMap(edgesOf);   // pre：先排好的戶（例：先沿建築線排），當作障礙
  const b = +o.foot / +o.w, w = +o.w;
  // 排列順序：依通路、段、側；轉角選「面向 b 段」時，把 b 段該側移到 a 段該側之前
  const id = r => `${r.pi}:${r.si}:${r.side}`;
  let order = []; paths.forEach((pp, pi) => { for (let si = 0; si + 1 < pp.length; si++) for (const side of [1, -1]) order.push({ pi, si, side }); });
  const corners = pathCorners(paths, W);
  corners.forEach(c => {
    const ia = order.findIndex(r => id(r) === id(c.a)), ib = order.findIndex(r => id(r) === id(c.b));
    const wantB = faces[c.key] === "b", bFirst = ib < ia;
    if (wantB !== bFirst) { const [r] = order.splice(ib, 1); const ia2 = order.findIndex(x => id(x) === id(c.a)); order.splice(wantB ? ia2 : ia2 + 1, 0, r); }
  });
  for (const { pi, si, side } of order) {
    const pp = paths[pi], a = pp[si], c = pp[si + 1], L = G.dist(a, c); if (L < w) continue;
    const u = G.mul(G.sub(c, a), 1 / L), n = [-u[1], u[0]];
    for (let x = 0; x + w <= L + 1e-6;) {
      const P = (xx, yy) => G.add(G.add(a, G.mul(u, x + xx)), G.mul(n, side * (W / 2 + yy)));
      const un = makeUnit(P, g, w, b, ctx.stall, ctx.rear, ctx, pathSegs);
      if (unitOK(ctx, un, [...polys.map(q => G.shrink(q)), ...pre.map(v => v.c), ...units.map(v => v.c)]) && !(un.back && pre.some(v => G.overlap(G.shrink(un.back), v.c)))) { un.face = id({ pi, si, side }); units.push(un); x += w; } else x += .1;
    }
  }
  // 連接檢查：起點或終點在建築線上，或接到另一條通路
  const plen = pp => pp.slice(1).reduce((s, p, i) => s + G.dist(p, pp[i]), 0);
  const onBL = p => ctx.bls.some(bl => (bl.segs || [bl.f]).some(f => { const [s, t] = f.loc(p); const sb = bl.segs ? 0 : bl.sb; return Math.abs(t - sb) < .8 && s > -.8 && s < f.len + .8; }));
  const pathInfo = paths.map((pp, i) => {
    const s0 = pp[0], e0 = pp[pp.length - 1];
    if (onBL(s0) || onBL(e0)) return { conn: "建築線", len: plen(pp) };
    for (let j = 0; j < paths.length; j++) if (j !== i) for (let k = 0; k + 1 < paths[j].length; k++)
      if (G.distSeg(s0, paths[j][k], paths[j][k + 1]) < 1.2 || G.distSeg(e0, paths[j][k], paths[j][k + 1]) < 1.2) return { conn: "通路 " + (j + 1), parent: j, len: plen(pp) };
    return { conn: null, len: plen(pp) };
  });
  pathInfo.forEach(p => { p.L = p.parent != null ? p.len + pathInfo[p.parent].len : p.len; });
  return { units, polys, paths, pathInfo, corners };
}

// ---------- 手畫通路微調 ----------
// 通路整體方向（起點→終點）的法線，平移用
export function pathNormal(pp) { const u = G.sub(pp[pp.length - 1], pp[0]), L = Math.hypot(...u) || 1; return [-u[1] / L, u[0] / L]; }
// 把通路平移 d 公尺（沿法線），原本接在建築線或其他通路上的端點，沿第一（最後）段的方向延伸或縮短，重新接回去
export function shiftPath(pp, d, anchorSegs) {
  const n = pathNormal(pp), q = pp.map(p => G.add(p, G.mul(n, d)));
  const snap = (p, toward) => {
    const u = G.sub(p, toward), L = Math.hypot(...u); if (L < 1e-9) return p;
    const dir = G.mul(u, 1 / L); let best = null, bd = Infinity;
    for (const [a, b] of anchorSegs) {
      const e = G.sub(b, a), den = dir[0] * e[1] - dir[1] * e[0]; if (Math.abs(den) < 1e-9) continue;
      const w = G.sub(a, toward), t = (w[0] * e[1] - w[1] * e[0]) / den, s2 = (w[0] * dir[1] - w[1] * dir[0]) / den;
      const el = Math.hypot(...e), ext = 1 / el;                 // 線段兩端各容許延伸 1 m
      if (t > 0 && s2 >= -ext && s2 <= 1 + ext && Math.abs(t - L) < Math.abs(bd - L)) { bd = t; best = G.add(toward, G.mul(dir, t)); }
    }
    return best && Math.abs(bd - L) < 8 ? best : p;
  };
  const near = (p, tol) => anchorSegs.some(([a, b]) => G.distSeg(p, a, b) < tol);
  if (near(pp[0], 1.2)) q[0] = snap(q[0], q[1]);
  if (near(pp[pp.length - 1], 1.2)) q[q.length - 1] = snap(q[q.length - 1], q[q.length - 2]);
  return q;
}
// 手畫通路接得上的線：建築線各段，及其他通路
export function pathAnchors(R, paths, k) {
  const segs = [];
  (R.bls || []).forEach(bl => (bl.segs || [bl.f]).forEach(f => { const sb = bl.segs ? 0 : bl.sb; segs.push([f.at(0, sb), f.at(f.len, sb)]); }));
  paths.forEach((pp, j) => { if (j !== k) for (let i = 0; i + 1 < pp.length; i++) segs.push([pp[i], pp[i + 1]]); });
  return segs;
}
// 自動微調：每條通路沿法線前後移動（先 0.5 m 再 0.1 m），找戶數最多、移動最少的位置；全部建築線、面寬等設定不變
export function optimizePaths(C, S, range = 3) {
  const paths = (C.layout.paths || []).map(pp => pp.map(p => p.slice()));
  const score = ps => { const R = compute({ ...C, layout: { ...C.layout, paths: ps } }, S); return { n: R.n, bad: R.checks.filter(c => c.ok === false).length, R }; };
  const base = score(paths); let cur = base, moved = paths.map(() => 0);
  const better = (a, b, da, db) => a.n !== b.n ? a.n > b.n : a.bad !== b.bad ? a.bad < b.bad : Math.abs(da) < Math.abs(db) - 1e-9;
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 0; k < paths.length; k++) {
      const orig = paths[k], anchors = pathAnchors(cur.R, paths, k);
      let best = { s: cur, d: 0, pp: orig };
      const tryD = d => { const pp = shiftPath(orig, d, anchors); const ps = paths.slice(); ps[k] = pp; const sc = score(ps); if (better(sc, best.s, moved[k] + d, moved[k] + best.d)) best = { s: sc, d, pp }; };
      for (let d = -range; d <= range + 1e-9; d += 0.5) if (Math.abs(d) > 1e-9) tryD(+d.toFixed(2));
      const c0 = best.d; for (let d = c0 - 0.4; d <= c0 + 0.4 + 1e-9; d += 0.1) if (Math.abs(d - c0) > 1e-9 && Math.abs(d) > 1e-9) tryD(+d.toFixed(2));
      if (best.d) { paths[k] = best.pp; moved[k] += best.d; cur = best.s; }
    }
  }
  return { paths, before: base.n, after: cur.n, moved };
}

// 指定戶數：找出排得下 N 戶的最大面寬
function byCount(pickMode, W, N, S) {
  let best = null;
  for (let w = S.unit.wMax; w >= S.unit.wMin - 1e-9; w = +(w - 0.1).toFixed(2)) {
    const r = pickMode(W, w);
    if (r.units.length >= N) { best = { ...r, units: r.units.slice(0, N), w }; break; }
    if (!best || r.units.length > best.units.length) best = { ...r, w };
  }
  return best;
}

// ---------- 騎樓 ----------
// 這條道路須設騎樓或無遮簷人行道時，回傳深度（m）；不需要回傳 0
export function arcadeDepth(C, S, rd) {
  const c = S.counties[C.site.county];
  if (!c || !c.arcade || rd.type !== "plan") return 0;
  const a = c.arcade, zone = C.site.zone || "", w = +rd.planWidth || +rd.width || 0;
  let need = a.zones.some(z => zone.includes(z)) && w >= a.roadMin;
  if (a.residentialRoadMin && zone.includes("住宅")) need = w >= a.residentialRoadMin;
  return need ? a.depth : 0;
}
function arcadeCheck(C, S, R) {
  if (C.site.zoneType === "nonurban") return null;
  const c = S.counties[C.site.county];
  if (!c || !c.arcade) return null;
  const a = c.arcade, zone = C.site.zone || "";
  if (R.planSetback) return null;   // 土管要點另有退縮規定者從其規定（由「土管退縮建築」檢討）
  if (C.bl.mode === "draw") {
    // 手畫建築線沒有路寬資料：提醒使用者自行判斷並填退縮
    if (!a.zones.some(z => zone.includes(z))) return null;
    const sbs = (C.bl.lines || []).map(l => +l.sb || 0), okAll = sbs.length && sbs.every(v => v >= a.depth - 1e-9);
    return { law: `${zone}面臨 ${a.residentialRoadMin && zone.includes("住宅") ? a.residentialRoadMin : a.roadMin} m 以上計畫道路：應設騎樓或無遮簷人行道 ${a.depth} m`, design: okAll ? `各建築線已退縮 ≥ ${a.depth} m` : `手畫建築線無路寬資料；若面臨該寬度以上計畫道路，請在建築線填「退縮 ${a.depth} m」`, ok: okAll ? true : null, src: c.src };
  }
  const roads = (C.roads || []).filter(r => r.type === "plan");
  if (!roads.length) return { law: `面臨 ${a.roadMin} m 以上計畫道路須設（深 ${a.depth} m）`, design: "未臨計畫道路", ok: true, src: c.src };
  const need = (R.roads || []).filter(r => r.arcade > 0 || arcadeDepth(C, S, r) > 0);
  if (!need.length) { const wmax = Math.max(...roads.map(r => +r.planWidth || +r.width || 0)); return { law: `面臨 ${a.roadMin} m 以上計畫道路須設`, design: `計畫道路 ${wmax} m，免設`, ok: true, src: c.src }; }
  const ok = need.every(r => (+r.setback || 0) >= a.depth - 1e-9);
  return { law: `${zone}面臨 ${need.map(r => `${r.label}（${+r.planWidth || +r.width} m）`).join("、")} 計畫道路：應設騎樓或無遮簷人行道 ${a.depth} m`, design: need.map(r => `${r.label}：${C.layout.arcadeType === "arcade" ? "騎樓" : "無遮簷人行道"} ${(+r.setback || 0).toFixed(2)} m${r.setbackAuto ? "（自動）" : ""}`).join("；"), ok, src: c.src };
}

// ---------- 財務（萬元） ----------
export function finance(C, R) {
  const items = C.finance.items || [], out = {};
  const landPing = G.toPing(R.ownArea || 0), floorPing = G.toPing(R.costFloor || R.floorTotal || 0);
  const rows = [];
  // 先算非百分比，再算百分比（可互相引用一層）
  const val = it => {
    if (it.method === "area") return (it.basis === "floor" ? floorPing : landPing) * (+it.unit || 0);
    if (it.method === "fixed") return +it.amount || 0;
    if (it.method === "pct") { const ref = items.find(x => x.id === it.of); return ref && ref.method !== "pct" ? val(ref) * (+it.pct || 0) / 100 : 0; }
    return 0;
  };
  items.forEach(it => {
    const v = val(it); out[it.id] = v;
    const ref = it.method === "pct" ? items.find(x => x.id === it.of) : null;
    // 計算式用的數值（畫面組成「351.91 坪 × 10 萬／坪 ＝ 3,519 萬」）
    const fx = it.method === "area" ? { kind: "area", qty: it.basis === "floor" ? floorPing : landPing, qtyName: it.basis === "floor" ? (R.arcA ? "總樓地板＋一樓騎樓" : "總樓地板") : "土地", unit: +it.unit || 0 }
      : it.method === "pct" ? { kind: "pct", refName: ref ? ref.name : "?", refVal: ref && ref.method !== "pct" ? val(ref) : 0, pct: +it.pct || 0 }
      : { kind: "fixed" };
    rows.push({ ...it, value: v, fx, basisText: it.method === "area" ? `${fx.qty.toFixed(2)} 坪 × ${it.unit} 萬` : it.method === "pct" ? `${fx.refName} × ${it.pct}%` : "直接輸入" });
  });
  const cost = rows.reduce((s, r) => s + r.value, 0);
  const n = R.n || 0, pr = C.finance.price;
  const perUnitPing = G.toPing(n ? R.floorTotal / n : 0);
  const lo = pr.mode === "ping" ? n * perUnitPing * (+pr.lo || 0) : n * (+pr.lo || 0);
  const hi = pr.mode === "ping" ? n * perUnitPing * (+pr.hi || 0) : n * (+pr.hi || 0);
  return { rows, cost, lo, hi, profitLo: lo - cost, profitHi: hi - cost, perUnitPing, perUnitCost: n ? cost / n : 0 };
}

// ---------- 自動方案比較（逐一計算，讓畫面不卡住） ----------
export function optionCombos(C, S) {
  const ws = [...new Set([+C.layout.w, 5, 6, 7].filter(w => w >= S.unit.wMin && w <= S.unit.wMax))];
  const out = [];
  // 每種配置方式都試（不受案件目前選的配置方式限制）；有手畫通路時也試手畫通路
  const plans = [["A", 0], ["B", 0], ["B", 1], ...((C.layout.paths || []).length ? [["D", 0], ["D", 1]] : [])];
  for (const [plan, alsoA] of plans) for (const park of ["two", "in2", "par", "one", "in1"]) for (const w of ws) for (const floors of [3, 4]) out.push({ plan, alsoA, park, w, floors, unitMode: "width" });
  return out;
}
export function optionRow(C, S, combo) {
  const R = compute(C, S, combo);
  if (!R.ok || !R.n) return null;
  return { ...combo, plan: R.res.plan, alsoA: R.res.alsoA ? 1 : 0, n: R.n, cars: R.cars, cover: R.base ? R.bldA / R.base * 100 : 0, farPct: R.base ? R.farFloor / R.base * 100 : 0, okAll: R.checks.every(c => c.ok !== false), profit: (R.fin.profitLo + R.fin.profitHi) / 2, perPing: R.fin.perUnitPing };
}
export function rankOptions(rows, max = 12) {
  const seen = new Set();
  const all = rows.filter(Boolean).sort((a, b) => (b.okAll - a.okAll) || (b.profit - a.profit) || (b.w - a.w))
    .filter(o => { const k = [o.plan, o.alsoA, o.park, o.floors, o.n].join(); if (seen.has(k)) return false; seen.add(k); return true; });
  // 每種配置方式至少保留最好的 2 個，避免前 12 名全是同一種
  const keep = new Set(), per = {};
  all.forEach(o => { const pk = o.plan + (o.alsoA ? "+A" : ""); per[pk] = (per[pk] || 0) + 1; if (per[pk] <= 2) keep.add(o); });
  for (const o of all) { if (keep.size >= max) break; keep.add(o); }
  return all.filter(o => keep.has(o)).slice(0, Math.max(max, keep.size));
}

// ---------- 新案件 ----------
export function newCase(S, name = "新案件") {
  return {
    v: 1, id: "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name, created: new Date().toISOString(), updated: new Date().toISOString(),
    site: { county: "", town: "", section: "", landnos: "", zoneType: "urban", planArea: "", zone: "住宅區", bc: 60, far: 200, bonus: 0, parkPerUnit: 0, lookup: null, confirmed: false, road: "" },
    cad: null, parcels: [],
    bl: { mode: "auto", lines: [] },
    roads: [],
    layout: { plan: "auto", park: "auto", w: S.unit.w, foot: S.unit.foot, floors: S.unit.floors, rear: S.unit.rear, anchor: S.unit.anchor || "rear", yardMin: S.unit.yardMin ?? 2, yardMax: 0, allLines: 1, pw: 0, paths: [], unitMode: "width", count: 10, balcony: 0, main: null },
    finance: JSON.parse(JSON.stringify(S.finance)),
    market: { picks: null, manual: [], title: "", subtitle: "" },
    geo: null
  };
}

// ---------- 基地邊界尺寸 ----------
// 每段地界邊標長度；連續短邊（弧線被切成小段，同一個 grp）合成一段：
// 點都落在同一個圓上 → 用圓弧長 R×θ；不是圓 → 用折線總長。
export function edgeDims(bedges) {
  const groups = new Map();
  (bedges || []).forEach(e => { const k = e.pno + "|" + (e.grp || e.key); (groups.get(k) || groups.set(k, []).get(k)).push(e); });
  const out = [];
  for (const es of groups.values()) {
    es.sort((x, y) => x.i - y.i);
    // 跨過多邊形起點的弧：讓順序接續（前一段的 b ＝ 下一段的 a）
    for (let k = 0; k < es.length; k++) { const rot = es.slice(k).concat(es.slice(0, k)); if (rot.every((e, j) => !j || G.dist(rot[j - 1].b, e.a) < 1e-6)) { es.splice(0, es.length, ...rot); break; } }
    const pts = [es[0].a, ...es.map(e => e.b)], poly = es.reduce((s, e) => s + e.len, 0);
    const n0 = es.reduce((s, e) => G.add(s, e.n), [0, 0]), nl = Math.hypot(...n0) || 1, n = [n0[0] / nl, n0[1] / nl];
    // 標註位置：折線長度的一半處
    let acc = 0, pos = G.lerp(es[0].a, es[0].b, .5), dir = G.sub(es[0].b, es[0].a);
    for (const e of es) { if (acc + e.len >= poly / 2) { pos = G.lerp(e.a, e.b, (poly / 2 - acc) / e.len); dir = G.sub(e.b, e.a); break; } acc += e.len; }
    const d = { keys: es.map(e => e.key), kind: "line", len: poly, pos, n, ang: Math.atan2(dir[1], dir[0]) * 180 / Math.PI, a: pts[0], b: pts[pts.length - 1] };
    if (es.length >= 2) {
      const c = circum(pts[0], pts[Math.floor(pts.length / 2)], pts[pts.length - 1]);
      if (c) {
        const r = G.dist(c, pts[0]), tol = Math.max(.05, r * .01);
        if (pts.every(p => Math.abs(G.dist(c, p) - r) <= tol)) {
          let th = 0; for (let k = 1; k < pts.length; k++) { let t = Math.atan2(pts[k][1] - c[1], pts[k][0] - c[0]) - Math.atan2(pts[k - 1][1] - c[1], pts[k - 1][0] - c[0]); while (t > Math.PI) t -= 2 * Math.PI; while (t < -Math.PI) t += 2 * Math.PI; th += Math.abs(t); }
          Object.assign(d, { kind: "arc", len: r * th, r, chord: G.dist(pts[0], pts[pts.length - 1]), poly });
        } else d.kind = "poly";
      } else d.kind = "line";
    }
    out.push(d);
  }
  return out;
}
function circum(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-9) return null;
  const A2 = a[0] ** 2 + a[1] ** 2, B2 = b[0] ** 2 + b[1] ** 2, C2 = c[0] ** 2 + c[1] ** 2;
  return [(A2 * (b[1] - c[1]) + B2 * (c[1] - a[1]) + C2 * (a[1] - b[1])) / d, (A2 * (c[0] - b[0]) + B2 * (a[0] - c[0]) + C2 * (b[0] - a[0])) / d];
}
