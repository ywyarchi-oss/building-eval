// 案件與設定存放在瀏覽器（第一版沒有帳號；換裝置看不到，請用「匯出」備份）
import { DEFAULT_SETTINGS } from "./settings.js";

const K_INDEX = "bep.cases", K_CASE = id => "bep.case." + id, K_SET = "bep.settings", K_READ = "bep.lawsRead";
const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch { } }
};

function deepMerge(base, over) {
  if (Array.isArray(base) || typeof base !== "object" || base === null) return over === undefined ? base : over;
  const out = { ...base };
  for (const k of Object.keys(over || {})) out[k] = k in base ? deepMerge(base[k], over[k]) : over[k];
  return out;
}

export const store = {
  settings() { return deepMerge(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), ls.get(K_SET, {})); },
  saveSettings(s) { return ls.set(K_SET, s); },
  resetSettings() { ls.del(K_SET); },
  list() { return ls.get(K_INDEX, []).sort((a, b) => (b.updated || "").localeCompare(a.updated || "")); },
  get(id) { return ls.get(K_CASE(id), null); },
  save(C, summary = {}) {
    C.updated = new Date().toISOString();
    const ok = ls.set(K_CASE(C.id), C);
    const idx = ls.get(K_INDEX, []).filter(x => x.id !== C.id);
    idx.push({ id: C.id, name: C.name, updated: C.updated, place: [C.site.county, C.site.town, C.site.section, C.site.landnos].filter(Boolean).join(" "), ...summary });
    ls.set(K_INDEX, idx);
    return ok;
  },
  remove(id) { ls.del(K_CASE(id)); ls.set(K_INDEX, ls.get(K_INDEX, []).filter(x => x.id !== id)); },
  exportAll() { return { app: "building-eval", exported: new Date().toISOString(), settings: ls.get(K_SET, {}), cases: this.list().map(x => this.get(x.id)).filter(Boolean) }; },
  importAll(data) {
    let n = 0;
    if (data.settings && Object.keys(data.settings).length) ls.set(K_SET, data.settings);
    for (const C of data.cases || (data.id ? [data] : [])) { if (C && C.id) { this.save(C); n++; } }
    return n;
  },
  lawsRead() { return ls.get(K_READ, {}); },
  markLawsRead(map) { ls.set(K_READ, map); }
};
