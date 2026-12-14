// 案件與設定存放在瀏覽器；有設定雲端（cloud.js）時，案件另外自動同步到 Firebase
import { DEFAULT_SETTINGS } from "./settings.js";

const K_INDEX = "bep.cases", K_CASE = id => "bep.case." + id, K_SET = "bep.settings", K_READ = "bep.lawsRead", K_TOMB = "bep.deleted", K_TRASH = "bep.trash";
export const TRASH_DAYS = 30;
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
  // 刪除 → 移到「最近刪除」，保留 TRASH_DAYS 天可還原
  remove(id) {
    const C = this.get(id);
    this.removeLocal(id);
    this.trashPut(id, new Date().toISOString(), C, false);
    if (this.hooks.remove) this.hooks.remove(id);
  },
  restore(id) {
    const e = this.trash()[id];
    if (!e || !e.C) return null;
    this.trashDrop(id);
    this.save(e.C);
    return e.C;
  },
  // 永久刪除：本機移除，並通知雲端清掉內容
  purge(id) {
    const e = this.trash()[id];
    this.trashDrop(id);
    if (e && this.hooks.purge) this.hooks.purge(id, e.at);
  },
  // 以下給雲端同步用：直接寫入本機，不改時間、不觸發上傳
  hooks: { save: null, remove: null, purge: null },
  // 這台裝置上的案件屬於哪個雲端帳號（換帳號登入時，不把別人的本機案件傳到新帳號）
  owner() { return ls.get("bep.owner", null); },
  setOwner(email) { ls.set("bep.owner", email); },
  // 別的帳號留在這台裝置的案件 id：之後登入任何帳號都不自動上傳（使用者自己修改後才會上傳）
  foreign() { return new Set(ls.get("bep.foreign", [])); },
  addForeign(ids) { if (ids.length) ls.set("bep.foreign", [...new Set([...ls.get("bep.foreign", []), ...ids])]); },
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
  // 最近刪除：{id: {at 刪除時間, C 案件內容, synced 是否已通知雲端}}
  trash() {
    const t = ls.get(K_TRASH, {}), old = ls.get(K_TOMB, null);
    if (old) { for (const [id, at] of Object.entries(old)) if (!t[id]) t[id] = { at, C: null, synced: false }; ls.set(K_TRASH, t); ls.del(K_TOMB); }
    return t;
  },
  trashPut(id, at, C, synced = true) { const t = this.trash(); t[id] = { at, C: C || (t[id] && t[id].C) || null, synced }; ls.set(K_TRASH, t); },
  trashDrop(id) { const t = this.trash(); if (id in t) { delete t[id]; ls.set(K_TRASH, t); } },
  trashList() {
    return Object.entries(this.trash()).filter(([, e]) => e.C).map(([id, e]) => ({ id, at: e.at, name: e.C.name, place: [e.C.site.county, e.C.site.town, e.C.site.section, e.C.site.landnos].filter(Boolean).join(" ") })).sort((a, b) => b.at.localeCompare(a.at));
  },
  // 超過保留天數的自動清掉（回傳清掉的 id）
  expireTrash(now = Date.now()) {
    const t = this.trash(), cut = new Date(now - TRASH_DAYS * 864e5).toISOString(), gone = [];
    for (const [id, e] of Object.entries(t)) if (e.at < cut && e.C) {
      if (e.synced) delete t[id]; else e.C = null;   // 還沒通知雲端的只丟內容、保留刪除記錄
      gone.push(id);
    }
    if (gone.length) ls.set(K_TRASH, t);
    return gone;
  },
  // 給雲端同步：尚未通知雲端的刪除
  tombs() { return Object.fromEntries(Object.entries(this.trash()).filter(([, e]) => !e.synced).map(([id, e]) => [id, e.at])); },
  clearTomb(id) { const t = this.trash(); if (t[id]) { t[id].synced = true; ls.set(K_TRASH, t); } },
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
