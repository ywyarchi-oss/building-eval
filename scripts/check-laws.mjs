// 法規異動檢查：比對全國法規資料庫開放資料的「最新異動日期」
// 只通知、不改系統數值；有異動時產生 changes.md，由 GitHub Actions 開 Issue（GitHub 會寄信通知）
// 資料來源：法務部全國法規資料庫 https://law.moj.gov.tw/（政府資料開放授權）
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const DIR = path.join(ROOT, "web/data/laws");
const watch = JSON.parse(fs.readFileSync(path.join(DIR, "watchlist.json"), "utf8"));
const basePath = path.join(DIR, "baseline.json");
const baseline = fs.existsSync(basePath) ? JSON.parse(fs.readFileSync(basePath, "utf8")) : {};
const prevPath = path.join(DIR, "status.json");
const prev = fs.existsSync(prevPath) ? JSON.parse(fs.readFileSync(prevPath, "utf8")) : { items: [] };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "law-"));
function load(kind) {
  const url = `https://law.moj.gov.tw/api/Ch/${kind === "law" ? "Law" : "Order"}/JSON`;
  const zip = path.join(tmp, kind + ".zip");
  execFileSync("curl", ["-sSL", "--retry", "3", "--max-time", "300", "-o", zip, url], { stdio: "inherit" });
  const list = execFileSync("unzip", ["-Z1", zip]).toString().split("\n").filter(n => /\.json$/i.test(n) && !/schema|manifest/i.test(n));
  const txt = execFileSync("unzip", ["-p", zip, list[0]], { maxBuffer: 1 << 30 }).toString("utf8").replace(/^﻿/, "");
  return JSON.parse(txt).Laws || [];
}
const fmt = d => { const s = String(d || "").replace(/\D/g, ""); return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : String(d || ""); };

const pool = {};
for (const kind of ["law", "order"]) { try { pool[kind] = load(kind); console.log(`${kind}: ${pool[kind].length} 部`); } catch (e) { console.log(`${kind} 下載失敗：${e.message}`); pool[kind] = null; } }

const items = [], changes = [];
let newBase = false;
for (const w of watch.laws) {
  const arr = pool[w.kind];
  if (!arr) { items.push({ name: w.name, kind: w.kind, missing: true, baseline: baseline[w.name] || null }); continue; }
  const L = arr.find(x => x.LawName === w.name);
  if (!L) { items.push({ name: w.name, kind: w.kind, missing: true, baseline: baseline[w.name] || null }); continue; }
  const modified = fmt(L.LawModifiedDate);
  if (!baseline[w.name]) { baseline[w.name] = modified; newBase = true; }
  const changed = baseline[w.name] !== modified;
  const item = { name: w.name, kind: w.kind, url: L.LawURL || "", modified, baseline: baseline[w.name], changed, uses: w.uses || "" };
  items.push(item);
  const was = (prev.items || []).find(x => x.name === w.name);
  if (changed && (!was || !was.changed || was.modified !== modified)) changes.push(item);
}

fs.writeFileSync(prevPath, JSON.stringify({ checked: new Date().toISOString().slice(0, 10), source: "法務部全國法規資料庫開放資料", items, manual: watch.manual || [] }, null, 1));
if (newBase) fs.writeFileSync(basePath, JSON.stringify(baseline, null, 1));
if (changes.length) {
  const md = [`系統追蹤的法規有異動（${new Date().toISOString().slice(0, 10)} 檢查）：`, "",
    ...changes.map(c => `- **${c.name}**：最新異動日期 ${c.modified}（系統依據 ${c.baseline}）。影響：${c.uses || "—"}。${c.url ? `[條文](${c.url})` : ""}`), "",
    "處理方式：把這則通知交給 Claude，請它讀新條文、整理「修改前 → 修改後」對照表；確認後更新設定頁，並把 web/data/laws/baseline.json 的日期改成新日期。"].join("\n");
  fs.writeFileSync(path.join(ROOT, "changes.md"), md);
  console.log(md);
} else console.log("沒有新的異動");
fs.rmSync(tmp, { recursive: true, force: true });
