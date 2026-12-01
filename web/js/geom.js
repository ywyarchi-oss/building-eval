// 幾何工具：所有座標單位為公尺，y 軸向下（與 SVG 相同）
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
export const mul = (a, k) => [a[0] * k, a[1] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
export const crs = (a, b) => a[0] * b[1] - a[1] * b[0];
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

export function signedArea(P) {
  let s = 0;
  for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return s / 2;
}
export const area = P => Math.abs(signedArea(P));

export function centroid(P) {
  let x = 0, y = 0, A = 0;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length], c = a[0] * b[1] - b[0] * a[1];
    x += (a[0] + b[0]) * c; y += (a[1] + b[1]) * c; A += c;
  }
  if (Math.abs(A) < 1e-9) return P.reduce((s, p) => [s[0] + p[0] / P.length, s[1] + p[1] / P.length], [0, 0]);
  return [x / (3 * A), y / (3 * A)];
}

export function inside(p, P) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const a = P[i], b = P[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

// 線段 ab 與 cd 是否「真正交叉」（端點相接不算）
export function segCross(a, b, c, d) {
  const r = sub(b, a), s = sub(d, c), q = crs(r, s);
  if (Math.abs(q) < 1e-12) return false;
  const t = crs(sub(c, a), s) / q, u = crs(sub(c, a), r) / q;
  return t > 1e-6 && t < 1 - 1e-6 && u > 1e-6 && u < 1 - 1e-6;
}

export function distSeg(p, a, b) {
  const v = sub(b, a), L2 = dot(v, v);
  if (L2 < 1e-12) return dist(p, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), v) / L2));
  return dist(p, add(a, mul(v, t)));
}
export function nearestOnSeg(p, a, b) {
  const v = sub(b, a), L2 = dot(v, v);
  if (L2 < 1e-12) return a.slice();
  const t = Math.max(0, Math.min(1, dot(sub(p, a), v) / L2));
  return add(a, mul(v, t));
}

// 以半平面 f(p) >= 0 切割多邊形（Sutherland–Hodgman）
export function clip(P, f) {
  const out = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length], fa = f(a), fb = f(b);
    if (fa >= 0) out.push(a);
    if ((fa >= 0) !== (fb >= 0)) { const t = fa / (fa - fb); out.push(add(a, mul(sub(b, a), t))); }
  }
  return out;
}

// 兩個凸多邊形是否重疊（分離軸定理）；只碰到邊不算重疊
export function overlap(A, B) {
  for (const Q of [A, B]) for (let i = 0; i < Q.length; i++) {
    const e = sub(Q[(i + 1) % Q.length], Q[i]), ax = [-e[1], e[0]];
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const p of A) { const v = dot(p, ax); a0 = Math.min(a0, v); a1 = Math.max(a1, v); }
    for (const p of B) { const v = dot(p, ax); b0 = Math.min(b0, v); b1 = Math.max(b1, v); }
    const tol = 1e-6 * Math.hypot(...ax);
    if (a1 <= b0 + tol || b1 <= a0 + tol) return false;
  }
  return true;
}

// 往中心縮 d 公尺（避免剛好壓在線上的誤判）
export function shrink(R, d = 0.03) {
  const g = R.reduce((s, p) => [s[0] + p[0] / R.length, s[1] + p[1] / R.length], [0, 0]);
  return R.map(p => { const v = sub(p, g), l = Math.hypot(...v); return l < 1e-9 ? p : add(g, mul(v, (l - d) / l)); });
}

export function bbox(points) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  return [x0, y0, x1, y1];
}

// 沿線段建立局部座標：s 沿線、t 為法向（n 指向 inward）
export function lineFrame(a, b, n) {
  const len = dist(a, b), u = mul(sub(b, a), 1 / len);
  let nn = n || [-u[1], u[0]];
  return {
    e0: a, e1: b, len, u, n: nn,
    at: (s, t) => add(add(a, mul(u, s)), mul(nn, t)),
    loc: p => [dot(sub(p, a), u), dot(sub(p, a), nn)]
  };
}

// 多宗土地組成的區域：判斷點是否在內、矩形是否完全在內
export function makeRegion(polys) {
  const edges = [];
  polys.forEach((P, pi) => P.forEach((a, i) => {
    const b = P[(i + 1) % P.length], L = dist(a, b);
    if (L < 1e-6) return;
    const mid = lerp(a, b, .5), u = mul(sub(b, a), 1 / L), n = [-u[1], u[0]];
    // 外側取樣點落在其他宗地內 → 內部共用邊
    const o1 = add(mid, mul(n, .05)), o2 = add(mid, mul(n, -.05));
    const shared = polys.some((Q, qi) => qi !== pi && (inside(o1, Q) || inside(o2, Q)));
    if (!shared) edges.push([a, b]);
  }));
  const inR = p => polys.some(P => inside(p, P));
  return {
    polys, edges, inside: inR,
    area: polys.reduce((s, P) => s + area(P), 0),
    contains(R) {
      const S = shrink(R);
      if (!S.every(inR)) return false;
      for (let i = 0; i < S.length; i++) for (const [a, b] of edges) if (segCross(S[i], S[(i + 1) % S.length], a, b)) return false;
      return true;
    }
  };
}

// 以網格估算面積（處理重疊與凹多邊形）
export function gridArea(polysIn, test, g = 0.25) {
  const pts = polysIn.flat();
  if (!pts.length) return 0;
  const [x0, y0, x1, y1] = bbox(pts);
  let A = 0;
  for (let x = x0 + g / 2; x < x1; x += g) for (let y = y0 + g / 2; y < y1; y += g) {
    const p = [x, y];
    if (polysIn.some(P => inside(p, P)) && test(p)) A += g * g;
  }
  return A;
}

export const M2_PER_PING = 3.305785;
export const toPing = m2 => m2 / M2_PER_PING;
