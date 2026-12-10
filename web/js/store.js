// 案件與設定存放在瀏覽器；有設定雲端（cloud.js）時，案件另外自動同步到 Firebase
import { DEFAULT_SETTINGS } from "./settings.js";

const K_INDEX = "bep.cases", K_CASE = id => "bep.case." + id, K_SET = "bep.settings", K_READ = "bep.lawsRead", K_TOMB = "bep.deleted";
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
  // touch=false：只更新列表摘要，不改「更新時間」，也不觸發雲端上傳（例：單純打開案件）
  save(C, summary = {}, touch = true) {
    if (touch || !C.updated) C.updated = new Date().toISOString();
    const ok = this.putLocal(C, summary);
    if (ok && touch && this.hooks.save) this.hooks.save(C.id);
    return ok;
  },
  remove(id) {
    this.removeLocal(id);
    const t = ls.get(K_TOMB, {}); t[id] = new Date().toISOString(); ls.set(K_TOMB, t);
    if (this.hooks.remove) this.hooks.remove(id);
  },
  // 以下給雲端同步用：直接寫入本機，不改時間、不觸發上傳
  hooks: { save: null, remove: null },
  index() { return ls.get(K_INDEX, []); },
  entry(id) { return this.index().find(x => x.id === id) || null; },
  putLocal(C, summary = {}) {
    const ok = ls.set(K_CASE(C.id), C);
    if (!ok) return false;
    const old = this.entry(C.id) || {};
    const idx = this.index().filter(x => x.id !== C.id);
    idx.push({ n: old.n, ...summary, id: C.id, name: C.name, updated: C.updated, place: [C.site.county, C.site.town, C.site.section, C.site.landnos].filter(Boolean).join(" ") });
    ls.set(K_INDEX, idx);
    return true;
  },
  removeLocal(id) { ls.del(K_CASE(id)); ls.set(K_INDEX, this.index().filter(x => x.id !== id)); },
  tombs() { return ls.get(K_TOMB, {}); },
  clearTomb(id) { const t = ls.get(K_TOMB, {}); if (id in t) { delete t[id]; ls.set(K_TOMB, t); } },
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
