// 下載內政部實價登錄開放資料，整理成網頁用的小檔案（web/data/plvr/<縣市代碼>.json）
// 在 GitHub Actions 定期執行（每月 2、12、22 日）；也可在自己電腦執行：node scripts/update-plvr.mjs
// 資料來源：內政部不動產交易實價查詢服務網 https://plvr.land.moi.gov.tw/DownloadOpenData（政府資料開放授權）
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { parseCsv, roadOf } from "./lib.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, "web/data/config.json"), "utf8"));
const OUT = path.join(ROOT, "web/data/plvr");
const BASE = "https://plvr.land.moi.gov.tw";
const M2P = 3.305785;

function curl(url, file) {
  // 官方網站憑證鏈較特殊，用系統 curl 下載最穩定
  execFileSync("curl", ["-sSL", "--retry", "3", "--max-time", "180", "-A", "Mozilla/5.0 (building-eval)", "-o", file, url], { stdio: "inherit" });
  return fs.readFileSync(file);
}
const isCsv = buf => buf.length > 1000 && !/^\s*</.test(buf.slice(0, 200).toString("utf8")) && buf.slice(0, 600).toString("utf8").includes("鄉鎮市區");

function seasons(now = new Date(), n = 5) {
  let y = now.getFullYear() - 1911, q = Math.floor(now.getMonth() / 3) + 1;
  const out = [];
  for (let i = 0; i < n; i++) { out.push(`${y}S${q}`); q--; if (!q) { q = 4; y--; } }
  return out;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "plvr-"));
const zipCache = {};
function fromZip(zipUrl, inner) {
  if (!(zipUrl in zipCache)) {
    const f = path.join(tmp, "z" + Object.keys(zipCache).length + ".zip");
    try { curl(zipUrl, f); zipCache[zipUrl] = fs.readFileSync(f).slice(0, 2).toString() === "PK" ? f : null; } catch { zipCache[zipUrl] = null; }
  }
  if (!zipCache[zipUrl]) return null;
  for (const name of [inner.toLowerCase(), inner]) {
    try { const b = execFileSync("unzip", ["-p", zipCache[zipUrl], name], { maxBuffer: 1 << 28 }); if (isCsv(b)) return b; } catch { }
  }
  return null;
}

function getCsv(code, season) {
  const file = `${code}_lvr_land_A.csv`;
  const url = season ? `${BASE}/DownloadSeason?season=${season}&fileName=${file}` : `${BASE}/Download?fileName=${file}`;
  try { const b = curl(url, path.join(tmp, `${code}-${season || "now"}.csv`)); if (isCsv(b)) return b; } catch { }
  const zurl = season ? `${BASE}/DownloadSeason?season=${season}&type=zip&fileName=lvr_landcsv.zip` : `${BASE}/Download?type=zip&fileName=lvr_landcsv.zip`;
  return fromZip(zurl, file);
}

const rocDate = s => { s = String(s || "").replace(/\D/g, "").padStart(7, "0"); return new Date(+s.slice(0, 3) + 1911, (+s.slice(3, 5) || 1) - 1, +s.slice(5, 7) || 1); };
const SPECIAL = /親友|員工|特殊關係|二親等|親屬|債權債務|急買急賣|法拍|標讓售|共有人|關係人/;

const cutoff = new Date(); cutoff.setMonth(cutoff.getMonth() - (CFG.months || 13));
fs.mkdirSync(OUT, { recursive: true });
const summary = [];
for (const code of CFG.counties) {
  const rows = new Map(); let files = 0;
  for (const season of [null, ...seasons()]) {
    const buf = getCsv(code, season);
    if (!buf) { console.log(`  ${code} ${season || "本期"}：沒有資料（可能尚未發布）`); continue; }
    files++;
    const table = parseCsv(buf.toString("utf8").replace(/^﻿/, ""));
    const head = table[0], ix = n => head.indexOf(n);
    const I = { town: ix("鄉鎮市區"), target: ix("交易標的"), addr: ix("土地位置建物門牌"), land: ix("土地移轉總面積平方公尺"), date: ix("交易年月日"), floors: ix("總樓層數"), type: ix("建物型態"), done: ix("建築完成年月"), bldg: ix("建物移轉總面積平方公尺"), total: ix("總價元"), unit: ix("單價元平方公尺"), parkP: ix("車位總價元"), note: ix("備註"), id: ix("編號") };
    let n = 0;
    for (const r of table.slice(1)) {
      if (!r[I.town] || /^The villages/i.test(r[I.town])) continue;
      if (!String(r[I.type] || "").startsWith(CFG.type || "透天厝")) continue;
      if (!String(r[I.target] || "").includes("建物")) continue;
      const d = rocDate(r[I.date]); if (d < cutoff) continue;
      const total = +r[I.total] / 1e4, bldgP = +r[I.bldg] / M2P, landP = +r[I.land] / M2P;
      const unit = +r[I.unit] > 0 ? +r[I.unit] * M2P / 1e4 : (bldgP ? total / bldgP : 0);
      const done = String(r[I.done] || "").replace(/\D/g, "");
      const age = done.length >= 5 ? Math.max(0, +((d - rocDate(done)) / 31557600000).toFixed(1)) : null;
      const note = String(r[I.note] || "").trim();
      const id = r[I.id] || `${code}${r[I.date]}${r[I.addr]}${r[I.total]}`;
      rows.set(id, [r[I.town], r[I.addr], String(r[I.date]).replace(/\D/g, ""), +total.toFixed(1), +unit.toFixed(2), +bldgP.toFixed(2), +landP.toFixed(2), age, +r[I.floors] ? r[I.floors] : String(r[I.floors] || ""), note.slice(0, 120), SPECIAL.test(note) ? 1 : 0, roadOf(r[I.addr]), id]);
      n++;
    }
    console.log(`  ${code} ${season || "本期"}：透天 ${n} 筆`);
  }
  if (!files) { console.log(`${code}：全部下載失敗，保留舊檔`); continue; }
  const list = [...rows.values()].sort((a, b) => b[2].localeCompare(a[2]));
  const out = { updated: new Date().toISOString().slice(0, 10), source: "內政部不動產交易實價查詢服務網開放資料", months: CFG.months, cols: ["town", "addr", "date", "total", "unit", "bldg", "land", "age", "floors", "note", "special", "road", "id"], rows: list };
  fs.writeFileSync(path.join(OUT, `${code}.json`), JSON.stringify(out));
  summary.push(`${code}: ${list.length} 筆`);
}
console.log("完成：" + summary.join("、"));
fs.rmSync(tmp, { recursive: true, force: true });
