// 讀取「電子地籍圖謄本」PDF：直接讀向量線條與文字，不需要 AI
// 回傳：謄本資訊、地界線、地號標註、著色（申請）的宗地多邊形；座標單位公尺、y 向下
import { area, inside, segCross, dist, add, sub, mul, lerp } from "./geom.js";

const MM_PER_PT = 25.4 / 72;

export async function parseCadastralPdf(pdfjs, bytes, opt = {}) {
  const doc = await pdfjs.getDocument({ data: bytes, verbosity: 0, cMapUrl: opt.cMapUrl, cMapPacked: true, standardFontDataUrl: opt.standardFontDataUrl }).promise;
  const page = await doc.getPage(opt.page || 1);
  const [vx0, vy0, vx1, vy1] = page.view;
  const ops = await page.getOperatorList();
  const tc = await page.getTextContent();
  const OPS = pdfjs.OPS;

  // 文字
  const texts = tc.items.filter(t => t.str && t.str.trim()).map(t => ({ s: t.str.trim(), x: t.transform[4], y: t.transform[5], w: t.width, h: Math.hypot(t.transform[2], t.transform[3]) || 10 }));
  const all = texts.map(t => t.s).join("\n");
  const meta = { raw: all };
  const mScale = all.match(/比例尺[:：]?\s*1\s*\/\s*(\d+)/);
  meta.scale = mScale ? +mScale[1] : (opt.scale || 500);
  meta.scaleFound = !!mScale;
  const mLoc = all.match(/土地坐落[:：]\s*(\S+?[縣市])(\S+?[鄉鎮市區])(\S+?段(?:\S+?小段)?)([\d\-,、]+)地號/);
  if (mLoc) { meta.county = mLoc[1]; meta.town = mLoc[2]; meta.section = mLoc[3]; meta.landnos = mLoc[4].split(/[,、]/).filter(Boolean); }
  const mOff = all.match(/資料管轄機關[:：]?\s*\n?\s*(\S+地政事務所)/) || all.match(/(\S+地政事務所)/);
  if (mOff) meta.office = mOff[1];
  const mDate = all.match(/(\d{2,3})年(\d{2})月(\d{2})日/);
  if (mDate) meta.date = `${mDate[1]}.${mDate[2]}.${mDate[3]}`;

  // 路徑：追蹤 CTM（save/restore/transform）
  let ctm = [1, 0, 0, 1, 0, 0], fill = null;
  const stack = [];
  const T = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const mulM = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  const strokes = [], fills = [], rects = [];
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i], args = ops.argsArray[i];
    if (fn === OPS.save) stack.push([ctm, fill]);
    else if (fn === OPS.restore) { const s = stack.pop(); if (s) [ctm, fill] = s; }
    else if (fn === OPS.transform) ctm = mulM(ctm, args);
    else if (fn === OPS.paintFormXObjectBegin) { stack.push([ctm, fill]); if (args && args[0]) ctm = mulM(ctm, args[0]); }
    else if (fn === OPS.paintFormXObjectEnd) { const s = stack.pop(); if (s) [ctm, fill] = s; }
    else if (fn === OPS.setFillRGBColor || fn === OPS.setFillGray || fn === OPS.setFillColor) fill = args;
    else if (fn === OPS.constructPath) {
      const paint = args[0];
      const subs = pathToSubpaths(args[1], OPS).map(sp => sp.map(([x, y]) => T(ctm, x, y)));
      if (paint === OPS.fill || paint === OPS.eoFill || paint === OPS.fillStroke || paint === OPS.eoFillStroke) subs.forEach(sp => sp.length >= 3 && fills.push({ pts: sp, color: fill }));
      else if (paint === OPS.stroke || paint === OPS.closeStroke) subs.forEach(sp => { for (let k = 0; k + 1 < sp.length; k++) strokes.push([sp[k], sp[k + 1]]); if (paint === OPS.closeStroke && sp.length > 2) strokes.push([sp[sp.length - 1], sp[0]]); });
      else if (paint === OPS.endPath) subs.forEach(sp => sp.length >= 4 && rects.push(sp));
    }
  }

  // 地圖框：優先用裁切矩形，否則取最大的線條外框
  let frame = null;
  const rectOf = sp => { const xs = sp.map(p => p[0]), ys = sp.map(p => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
  rects.forEach(sp => { const r = rectOf(sp); if (!frame || (r[2] - r[0]) * (r[3] - r[1]) > (frame[2] - frame[0]) * (frame[3] - frame[1])) frame = r; });
  if (!frame) frame = [vx0 + 20, vy0 + 50, vx1 - 20, vy1 - 160];
  const [fx0, fy0, fx1, fy1] = frame;
  const S = MM_PER_PT * meta.scale / 1000;               // 公尺／pt
  const M = ([x, y]) => [+((x - fx0) * S).toFixed(3), +((fy1 - y) * S).toFixed(3)];
  const inFrame = ([x, y]) => x >= fx0 - .5 && x <= fx1 + .5 && y >= fy0 - .5 && y <= fy1 + .5;
  const onFrame = (a, b) => (Math.abs(a[0] - b[0]) < .01 && (Math.abs(a[0] - fx0) < .6 || Math.abs(a[0] - fx1) < .6)) || (Math.abs(a[1] - b[1]) < .01 && (Math.abs(a[1] - fy0) < .6 || Math.abs(a[1] - fy1) < .6));

  const segs = strokes.filter(([a, b]) => inFrame(a) && inFrame(b) && !onFrame(a, b)).map(([a, b]) => [...M(a), ...M(b)]);
  const labels = texts.filter(t => /^\d+(-\d+)?$/.test(t.s) && inFrame([t.x, t.y]))
    .map(t => ({ t: t.s, x: +((t.x + t.w / 2 - fx0) * S).toFixed(3), y: +((fy1 - (t.y + t.h * .35)) * S).toFixed(3) }));

  // 著色宗地
  const parcels = fills.map(f => {
    let P = f.pts.filter(inFrame).map(M);
    P = dedupe(P);
    return P.length >= 3 ? { poly: P, area: +area(P).toFixed(2) } : null;
  }).filter(Boolean);
  parcels.forEach(p => {
    const lab = labels.find(l => inside([l.x, l.y], p.poly)) ;
    // 可能有多個標註落在同一宗：優先挑在申請清單中的
    const cands = labels.filter(l => inside([l.x, l.y], p.poly));
    const pick = cands.find(l => (meta.landnos || []).includes(l.t)) || lab;
    p.no = pick ? pick.t : "";
  });

  return { meta, W: +((fx1 - fx0) * S).toFixed(3), H: +((fy1 - fy0) * S).toFixed(3), segs, labels, parcels, page, viewport: { frame, S } };
}

function pathToSubpaths(data, OPS) {
  // pdf.js 6：args[1] = [Float32Array]，內含 [指令, 座標...]；0=moveTo 1=lineTo 2=curveTo 3=quadTo 4=closePath
  const out = []; let cur = null;
  const arrs = Array.isArray(data) ? data : [data];
  for (const arr of arrs) {
    if (!arr || typeof arr.length !== "number") continue;
    for (let i = 0; i < arr.length;) {
      const c = arr[i];
      if (c === 0) { cur = [[arr[i + 1], arr[i + 2]]]; out.push(cur); i += 3; }
      else if (c === 1) { if (!cur) { cur = []; out.push(cur); } cur.push([arr[i + 1], arr[i + 2]]); i += 3; }
      else if (c === 2) { if (cur) cur.push([arr[i + 5], arr[i + 6]]); i += 7; }
      else if (c === 3) { if (cur) cur.push([arr[i + 3], arr[i + 4]]); i += 5; }
      else if (c === 4) { if (cur && cur.length) { cur.closed = true; } i += 1; }
      else i += 1;
    }
  }
  return out;
}

function dedupe(P) {
  const out = [];
  for (const p of P) if (!out.length || dist(p, out[out.length - 1]) > 0.05) out.push(p);
  while (out.length > 2 && dist(out[0], out[out.length - 1]) < 0.05) out.pop();
  // 共線點保留：相鄰地號可能在共線點換人
  return out;
}

// 判斷每一段地界外側是哪一個地號：從邊外 1 m 的點出發，找「看得到」（中間沒有地界線擋住）的最近標註
export function edgeNeighbors(poly, cad, exclude = []) {
  const segs = cad.segs.map(s => [[s[0], s[1]], [s[2], s[3]]]);
  const labs = cad.labels.filter(l => !exclude.includes(l.t));
  const ccw = signed(poly) > 0;
  return poly.map((a, i) => {
    const b = poly[(i + 1) % poly.length], L = dist(a, b);
    const u = mul(sub(b, a), 1 / L);
    let n = ccw ? [u[1], -u[0]] : [-u[1], u[0]];   // 外側法向（y 向下座標）
    const mid = lerp(a, b, .5);
    if (inside(add(mid, mul(n, .2)), poly)) n = mul(n, -1);
    const tries = [1.2, .6, 2.5];
    for (const d of tries) {
      const q = add(mid, mul(n, d));
      let best = null, bd = Infinity;
      for (const l of labs) {
        const p = [l.x, l.y], dd = dist(q, p);
        if (dd >= bd) continue;
        if (segs.some(([c, e]) => segCross(q, p, c, e))) continue;
        best = l; bd = dd;
      }
      if (best) return { label: best.t, sure: true };
    }
    let best = null, bd = Infinity;
    for (const l of labs) { const dd = dist(add(mid, mul(n, 1.2)), [l.x, l.y]); if (dd < bd) { bd = dd; best = l; } }
    return { label: best ? best.t : "?", sure: false };
  });
}
function signed(P) { let s = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; }

// 謄本沒有著色時：把頁面畫成圖片，讓使用者在圖上點選角點
export async function renderPageImage(page, frame, scalePx = 2) {
  const vp = page.getViewport({ scale: scalePx });
  const canvas = document.createElement("canvas");
  canvas.width = vp.width; canvas.height = vp.height;
  await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
  // 只裁出地圖框
  const [fx0, fy0, fx1, fy1] = frame;
  const H = page.view[3];
  const sx = fx0 * scalePx, sy = (H - fy1) * scalePx, sw = (fx1 - fx0) * scalePx, sh = (fy1 - fy0) * scalePx;
  const c2 = document.createElement("canvas"); c2.width = sw; c2.height = sh;
  c2.getContext("2d").drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
  return c2.toDataURL("image/png");
}

// ---------- 由謄本地界線找出某一點所在的宗地（加入相鄰地號用） ----------
// 地界線在 PDF 裡是一段段線條（有 T 字接頭、交叉、懸空的引線），
// 先在交點切開、端點吸附、去掉懸空線，再沿半邊結構走出所有封閉區塊，取含該點的最小區塊。
export function faceAt(cad, q, opt = {}) {
  const tol = opt.tol || 0.04;
  for (const R of [120, 300, 800]) {
    const f = faceIn(cad, q, R, tol);
    if (f) return f;
  }
  return null;
}
function faceIn(cad, q, R, tol) {
  const box = [q[0] - R, q[1] - R, q[0] + R, q[1] + R];
  // 圖框也當地界：圖面邊緣被切到的宗地才圍得起來（結果標 partial）
  const frame = cad.W && cad.H ? [[[0, 0], [cad.W, 0]], [[cad.W, 0], [cad.W, cad.H]], [[cad.W, cad.H], [0, cad.H]], [[0, cad.H], [0, 0]]] : [];
  const S = cad.segs.map(s => [[s[0], s[1]], [s[2], s[3]]]).concat(frame).filter(([a, b]) =>
    Math.max(a[0], b[0]) >= box[0] && Math.min(a[0], b[0]) <= box[2] && Math.max(a[1], b[1]) >= box[1] && Math.min(a[1], b[1]) <= box[3] && dist(a, b) > tol);
  if (S.length < 3) return null;
  // 1. 每條線上的切點（參數 t）：交點與其他線的端點（T 字接頭）
  const cuts = S.map(() => [0, 1]);
  const bb = S.map(([a, b]) => [Math.min(a[0], b[0]) - tol, Math.min(a[1], b[1]) - tol, Math.max(a[0], b[0]) + tol, Math.max(a[1], b[1]) + tol]);
  const tOn = (p, a, b) => { const d = sub(b, a), L2 = d[0] * d[0] + d[1] * d[1], t = ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / L2; if (t <= 0 || t >= 1) return null; const r = [a[0] + d[0] * t, a[1] + d[1] * t]; return dist(r, p) <= tol ? t : null; };
  for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) {
    const A = bb[i], B = bb[j];
    if (A[2] < B[0] || B[2] < A[0] || A[3] < B[1] || B[3] < A[1]) continue;
    const [a, b] = S[i], [c, d] = S[j];
    const r = sub(b, a), s = sub(d, c), den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) > 1e-12) {
      const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
      if (t > 0 && t < 1 && u > 0 && u < 1) { cuts[i].push(t); cuts[j].push(u); continue; }
    }
    for (const [p, k, x, y] of [[c, i, a, b], [d, i, a, b], [a, j, c, d], [b, j, c, d]]) { const t = tOn(p, x, y); if (t != null) cuts[k].push(t); }
  }
  // 2. 端點吸附成節點
  const V = [], grid = new Map(), key = (x, y) => Math.round(x / tol) + "," + Math.round(y / tol);
  const vid = p => {
    const gx = Math.round(p[0] / tol), gy = Math.round(p[1] / tol);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const k = (gx + dx) + "," + (gy + dy); if (grid.has(k)) { const i = grid.get(k); if (dist(V[i], p) <= tol) return i; } }
    V.push(p); grid.set(key(p[0], p[1]), V.length - 1); return V.length - 1;
  };
  const E = new Set(), adj = new Map();
  const addE = (u, v) => { if (u === v) return; const k = u < v ? u + "_" + v : v + "_" + u; if (E.has(k)) return; E.add(k); (adj.get(u) || adj.set(u, new Set()).get(u)).add(v); (adj.get(v) || adj.set(v, new Set()).get(v)).add(u); };
  S.forEach(([a, b], i) => {
    const ts = [...new Set(cuts[i].map(t => +t.toFixed(6)))].sort((x, y) => x - y);
    const ids = ts.map(t => vid([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]));
    for (let k = 0; k + 1 < ids.length; k++) addE(ids[k], ids[k + 1]);
  });
  // 3. 去掉懸空線（度數 1 的節點反覆刪除）
  const st = [...adj.keys()].filter(v => adj.get(v).size === 1);
  while (st.length) { const v = st.pop(), n = adj.get(v); if (!n || n.size !== 1) continue; const [w] = n; adj.delete(v); const nw = adj.get(w); if (nw) { nw.delete(v); if (nw.size === 1) st.push(w); else if (!nw.size) adj.delete(w); } }
  // 4. 各節點的鄰點依角度排序，沿半邊走出所有區塊
  const ord = new Map();
  for (const [v, n] of adj) ord.set(v, [...n].sort((x, y) => Math.atan2(V[x][1] - V[v][1], V[x][0] - V[v][0]) - Math.atan2(V[y][1] - V[v][1], V[y][0] - V[v][0])));
  const used = new Set();
  let best = null, bestA = Infinity;
  for (const [u0, n0] of ord) for (const v0 of n0) {
    if (used.has(u0 + ">" + v0)) continue;
    const loop = []; let u = u0, v = v0, guard = 0;
    while (guard++ < 5000) {
      used.add(u + ">" + v); loop.push(u);
      const L = ord.get(v), k = L.indexOf(u);
      const w = L[(k - 1 + L.length) % L.length];   // 到 v 後，取緊鄰回頭邊的下一條（同一側）
      u = v; v = w;
      if (u === u0 && v === v0) break;
    }
    if (loop.length < 3) continue;
    const P = loop.map(i => V[i]), A = Math.abs(area(P));
    if (A < 1 || A >= bestA || !inside(q, P)) continue;
    // 外圍邊界（包住所有區塊的那一圈）面積最大，取最小的就不會選到它
    best = P; bestA = A;
  }
  if (!best) return null;
  // 碰到搜尋範圍邊緣的區塊可能沒有封閉，放大範圍再找
  if (best.some(p => p[0] <= box[0] + tol || p[0] >= box[2] - tol || p[1] <= box[1] + tol || p[1] >= box[3] - tol)) return null;
  const P = dedupe(best.map(p => [+p[0].toFixed(3), +p[1].toFixed(3)]));
  const labs = (cad.labels || []).filter(l => inside([l.x, l.y], P));
  const onFrame = !!frame.length && P.some(p => p[0] <= tol || p[1] <= tol || p[0] >= cad.W - tol || p[1] >= cad.H - tol);
  return { poly: P, area: +bestA.toFixed(2), labels: labs.map(l => l.t), partial: onFrame };
}
