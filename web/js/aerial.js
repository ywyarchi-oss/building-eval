// 航照底圖：國土測繪中心 WMTS 圖磚（免申請），以基地為中心顯示半徑 500 m
// 資料來源標示：內政部國土測繪中心，國土測繪圖資服務雲 https://maps.nlsc.gov.tw/
export const LAYERS = {
  PHOTO2: { name: "正射影像", url: "https://wmts.nlsc.gov.tw/wmts/PHOTO2/default/GoogleMapsCompatible/{z}/{y}/{x}" },
  EMAP: { name: "電子地圖", url: "https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}" }
};
const R = 6378137;
export const lonlatToPx = (lon, lat, z) => {
  const s = 256 * 2 ** z, x = (lon + 180) / 360 * s;
  const sin = Math.sin(lat * Math.PI / 180), y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * s;
  return [x, y];
};
export const metersPerPx = (lat, z) => 2 * Math.PI * R * Math.cos(lat * Math.PI / 180) / (256 * 2 ** z);

// 在 el 裡畫出地圖；rings = 縣市服務回傳的地界（經緯度），可為空
export function drawAerial(el, { lon, lat, rings = [], radius = 500, layer = "PHOTO2", z = 17 }) {
  const Wd = el.clientWidth || 600, Hd = Math.round(Wd * 0.75);
  const [cx, cy] = lonlatToPx(lon, lat, z);
  const x0 = cx - Wd / 2, y0 = cy - Hd / 2;
  const t0x = Math.floor(x0 / 256), t1x = Math.floor((x0 + Wd) / 256), t0y = Math.floor(y0 / 256), t1y = Math.floor((y0 + Hd) / 256);
  let html = `<div class="aer" style="position:relative;width:100%;height:${Hd}px;overflow:hidden;background:#cfd6d2">`;
  for (let tx = t0x; tx <= t1x; tx++) for (let ty = t0y; ty <= t1y; ty++) {
    const u = LAYERS[layer].url.replace("{z}", z).replace("{x}", tx).replace("{y}", ty);
    html += `<img alt="" src="${u}" loading="lazy" style="position:absolute;left:${(tx * 256 - x0).toFixed(1)}px;top:${(ty * 256 - y0).toFixed(1)}px;width:256px;height:256px">`;
  }
  const rpx = radius / metersPerPx(lat, z);
  const poly = rings.map(r => r.map(([lo, la]) => { const [px, py] = lonlatToPx(lo, la, z); return `${(px - x0).toFixed(1)},${(py - y0).toFixed(1)}`; }).join(" "));
  html += `<svg style="position:absolute;inset:0;width:100%;height:100%" viewBox="0 0 ${Wd} ${Hd}" aria-hidden="true">
    <circle cx="${Wd / 2}" cy="${Hd / 2}" r="${rpx.toFixed(1)}" fill="none" stroke="#fff" stroke-width="2" stroke-dasharray="8 6"/>
    ${poly.map(p => `<polygon points="${p}" fill="rgba(230,38,31,.25)" stroke="#e6261f" stroke-width="2.5"/>`).join("")}
    ${poly.length ? "" : `<circle cx="${Wd / 2}" cy="${Hd / 2}" r="7" fill="#e6261f" stroke="#fff" stroke-width="2"/>`}
    <g transform="translate(${Wd - 130},${Hd - 22})"><rect width="120" height="16" rx="3" fill="rgba(0,0,0,.55)"/><line x1="8" y1="8" x2="${8 + 100 / metersPerPx(lat, z)}" y2="8" stroke="#fff" stroke-width="2"/><text x="${14 + 100 / metersPerPx(lat, z)}" y="12" fill="#fff" font-size="10">100 m</text></g>
  </svg></div>
  <p class="note">半徑 500 m（白色虛線）。來源：內政部國土測繪中心，國土測繪圖資服務雲 https://maps.nlsc.gov.tw/</p>`;
  el.innerHTML = html;
}
