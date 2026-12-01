// 周邊行情：從系統定期下載的實價登錄資料（data/plvr/*.json）篩選，標題依規則產生（不用 AI）
export const COUNTY_CODE = { "臺北市": "A", "臺中市": "B", "基隆市": "C", "臺南市": "D", "高雄市": "E", "新北市": "F", "宜蘭縣": "G", "桃園市": "H", "嘉義市": "I", "新竹縣": "J", "苗栗縣": "K", "南投縣": "M", "彰化縣": "N", "新竹市": "O", "雲林縣": "P", "嘉義縣": "Q", "屏東縣": "T", "花蓮縣": "U", "臺東縣": "V", "金門縣": "W", "澎湖縣": "X", "連江縣": "Z" };
// 資料列欄位（與 scripts/update-plvr.mjs 一致）
export const COLS = ["town", "addr", "date", "total", "unit", "bldg", "land", "age", "floors", "note", "special", "road", "id"];

export function roadOf(addr = "") {
  const s = addr.replace(/^.*?[鄉鎮市區]/, "");
  const m = s.match(/^(.+?(?:路|街|大道|巷(?=\d|$)))(?:([一二三四五六七八九十\d]+段))?/);
  return m ? m[1] + (m[2] || "") : "";
}
const rocToDate = d => { const s = String(d).padStart(7, "0"); return new Date(+s.slice(0, 3) + 1911, +s.slice(3, 5) - 1, +s.slice(5, 7) || 1); };
export const rocText = d => { const s = String(d).padStart(7, "0"); return `${+s.slice(0, 3)}/${s.slice(3, 5)}`; };
const median = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function pick(data, q, set) {
  const rows = (data && data.rows || []).map(r => Object.fromEntries(COLS.map((c, i) => [c, r[i]])));
  const today = q.today || new Date();
  const from = new Date(today); from.setMonth(from.getMonth() - (set.months || 12));
  const road = (q.road || "").trim();
  const inTown = rows.filter(r => r.town === q.town && rocToDate(r.date) >= from && !r.special);
  const score = r => (road && r.road && r.road.startsWith(road) ? 2 : 0) + (r.age != null && r.age <= (set.newAge || 5) ? 1 : 0);
  const list = inTown.sort((a, b) => score(b) - score(a) || rocToDate(b.date) - rocToDate(a.date)).slice(0, set.list || 10);
  const sameRoad = road ? inTown.filter(r => r.road && r.road.startsWith(road)) : [];
  const fmt = x => Math.round(x).toLocaleString("zh-TW");
  let title, kind;
  if (sameRoad.length) { const r = sameRoad.sort((a, b) => rocToDate(b.date) - rocToDate(a.date))[0]; title = `最接近的同路段成交為 ${fmt(r.total)} 萬元`; kind = "road"; }
  else if (inTown.length) { title = `同鄉鎮近一年透天成交中位數為 ${fmt(median(inTown.map(r => r.total)))} 萬元`; kind = "town"; }
  else { title = "周邊近一年無透天厝成交紀錄"; kind = "none"; }
  const subtitle = kind === "none" ? "請手動補充鄰近鄉鎮或開價案例" : `比較${road || q.town}近期交易，預留房數、車位與裝修條件的價差`;
  const fresh = inTown.filter(r => r.age != null && r.age <= (set.newAge || 5));
  return {
    list, title, subtitle, kind, count: inTown.length, sameRoad: sameRoad.length,
    stats: {
      unitMedian: median(inTown.map(r => r.unit)), totalMedian: median(inTown.map(r => r.total)),
      newUnitMedian: median(fresh.map(r => r.unit)), newCount: fresh.length,
      newUnitMin: fresh.length ? Math.min(...fresh.map(r => r.unit)) : 0, newUnitMax: fresh.length ? Math.max(...fresh.map(r => r.unit)) : 0
    },
    updated: data && data.updated
  };
}
