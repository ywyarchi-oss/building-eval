// 建築初期評估系統 — 畫面
import * as G from "./geom.js";
import { compute, newCase, PARK, PLAN, planName, ROLE, optionCombos, optionRow, rankOptions, linePts, pathNormal, shiftPath, pathAnchors, optimizePaths, edgeDims } from "./engine.js";
import { parseCadastralPdf, edgeNeighbors, renderPageImage, faceAt } from "./cadastral.js";
import { store, TRASH_DAYS } from "./store.js";
import { cloudEnabled, cloudState, initCloud, cloudSignIn, cloudSignOut, listGuestCases, getGuests, setGuests, submitReport, updateReport, deleteReport, MAX_REPORT } from "./cloud.js";
import { DEFAULT_SETTINGS } from "./settings.js";
import { findParcel, findZone, findAdmin, MANUAL_LINKS } from "./lookup.js";
import { pick as pickMarket, COUNTY_CODE, rocText } from "./market.js";
import { drawAerial, LAYERS } from "./aerial.js";
import { buildExport, standaloneSvg } from "./export.js";
import { reportHtml, REPORT_CSS } from "./report.js";
import { PLAN_AREAS, findPlan, pickRule, planYard, ruleApplies } from "./zoning.js";

const PDFJS = new URL("vendor/pdfjs/", document.baseURI).href;   // 相對於網頁，而不是這支程式
let pdfjsLib = null;
async function pdfjs() {
  if (!pdfjsLib) { pdfjsLib = await import(PDFJS + "pdf.min.mjs"); pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.mjs"; }
  return pdfjsLib;
}

let S = store.settings();
const A = { view: "list", C: null, R: null, tab: "site", mode: "select", sel: null, cur: null, vb: null, img: null, opts: null, optsBusy: false, mk: {}, laws: null, aer: { layer: "PHOTO2", z: 17 }, lookupMsg: null };
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const f2 = x => (+x || 0).toLocaleString("zh-TW", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const f0 = x => Math.round(+x || 0).toLocaleString("zh-TW");
const ping = m2 => G.toPing(m2);
const areaTxt = m2 => S.units.primary === "m2" ? `${f2(m2)} m²（${f2(ping(m2))} 坪）` : `${f2(ping(m2))} 坪（${f2(m2)} m²）`;
const areaMain = m2 => S.units.primary === "m2" ? `${f2(m2)} m²` : `${f2(ping(m2))} 坪`;
function toast(t) { const d = document.createElement("div"); d.className = "toast"; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 3200); }

// ---------- 存檔 ----------
let saveT = null;
function changed(full = false) {
  recompute();
  if (full) renderCase(); else refreshLive();
  clearTimeout(saveT);
  saveT = setTimeout(() => { saveT = null; if (A.C && !store.save(A.C, { n: A.R && A.R.n })) toast("瀏覽器空間不足，無法存檔。請匯出備份後刪除舊案件。"); }, 400);
}
function recompute() { A.R = A.C ? compute(A.C, S) : null; }

// ---------- 頂列 ----------
function renderTop() {
  const unread = lawUnread();
  const inCase = A.view === "case" && A.C;
  document.body.classList.toggle("incase", !!inCase);
  $("top").innerHTML = `${A.view !== "list" ? `<button class="back" data-act="go-list" aria-label="回案件列表">‹</button>` : ""}
    <h1 class="${inCase ? "desk" : ""}">建築初期評估</h1>
    <div class="case">${inCase ? `<input id="caseName" aria-label="案件名稱" value="${esc(A.C.name)}">` : ""}</div>
    <div class="desk topbtns">
      ${inCase ? `<button class="pri" data-act="report" title="產出可閱讀的評估報告，可列印或存成 PDF">評估報告（PDF）</button><button data-act="export-json" title="產出交給簡報系統的評估資料">匯出 JSON</button>` : ""}
      ${canReport() ? `<button data-act="fb-open">回報問題</button>` : ""}
      <button data-act="go-list">案件列表${openReports() ? `<span class="badge" title="未處理的訪客回報">${openReports()}</span>` : ""}</button>
      <button data-act="go-laws">法規通知${unread ? `<span class="badge">${unread}</span>` : ""}</button>
      <button data-act="go-settings">設定</button>
    </div>
    <button class="mob more" data-act="menu" aria-label="選單" aria-expanded="false">⋯${unread || openReports() ? `<span class="dot"></span>` : ""}</button>`;
}
function openMenu() {
  const unread = lawUnread(), inCase = A.view === "case" && A.C;
  closeMenu();
  const d = document.createElement("div"); d.className = "sheet-wrap"; d.id = "menu";
  d.innerHTML = `<div class="sheet" role="dialog" aria-label="選單">
    ${inCase ? `<button class="pri" data-act="report">評估報告（PDF）</button><button data-act="export-json">匯出評估資料（JSON）</button>` : ""}
    ${canReport() ? `<button data-act="fb-open">回報問題</button>` : ""}
    <button data-act="go-list">案件列表${openReports() ? `<span class="badge">${openReports()}</span>` : ""}</button>
    <button data-act="go-laws">法規通知${unread ? `<span class="badge">${unread}</span>` : ""}</button>
    <button data-act="go-settings">設定</button>
    <button data-act="menu-close" class="ghost">關閉</button></div>`;
  d.addEventListener("click", e => { if (e.target === d) closeMenu(); });
  document.body.appendChild(d);
}
function closeMenu() { const m = $("menu"); if (m) m.remove(); }

// ISO 時間（UTC）→ 本地「YYYY-MM-DD HH:mm」
function localTime(iso) {
  const d = new Date(iso || ""); if (isNaN(d)) return "";
  const z = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`;
}

// ---------- 雲端同步 ----------
function cloudBox() {
  const c = cloudState();
  const who = c.user ? `<span class="note">${esc(c.user.email || "")}</span>` : "";
  const out = c.user ? `<button data-act="cloud-out">登出</button>` : "";
  switch (c.status) {
    case "loading": return `<span class="tag">雲端連線中…</span>`;
    case "signedout": return `<span class="tag auto">尚未登入雲端：案件只存在這台裝置</span><button class="pri" data-act="cloud-in">用 Google 帳號登入</button><span class="note">事務所請用公司帳號；訪客用自己的帳號（需先由事務所開通）</span>`;
    case "syncing": return `<span class="tag">同步中…</span>${who}`;
    case "ok": return c.role === "guest" ? `<span class="tag ok">☁ 已同步</span>${who}${out}` : `<span class="tag ok">☁ 已同步（全團隊共用）</span>${who}${out}`;
    case "denied": return `<span class="tag auto">${esc(c.msg)}</span>${who}${out}`;
    default: return `<span class="tag auto">${esc(c.msg || "雲端同步發生問題")}</span>${who}${c.user ? out : `<button data-act="cloud-in">重新登入</button>`}`;
  }
}
function onCloudStatus() {
  if ($("top") && !(document.activeElement && document.activeElement.id === "caseName")) renderTop();
  const b = $("cloudBox"); if (b) b.innerHTML = cloudBox();
  const t = $("caseTitle"); if (t) t.textContent = listTitle();
  const rw = $("repWrap"); if (rw && !rw.contains(document.activeElement)) rw.innerHTML = reportsHtml();
  const g = $("guestWrap"); if (g) g.innerHTML = guestHtml();
  if (g && isTeamOk() && !A.gc) loadGuestCases();
  if (A.view === "settings") { const k = $("guestAdmin"); if (k) k.outerHTML = guestAdminHtml(); }
}
const isTeamOk = () => { const c = cloudState(); return c.status === "ok" && c.role === "team"; };

// ---------- 訪客案件（事務所只讀）與訪客名單 ----------
// ---------- 問題回報 ----------
// 訪客登入後可回報；事務所在案件列表看到全部回報、可回覆與標記已處理
const FB_TYPES = { bug: "操作問題／錯誤", idea: "建議", other: "其他" };
const canReport = () => { const c = cloudState(); return !!c.user && c.role === "guest"; };
const openReports = () => { const c = cloudState(); return c.role === "team" && c.reports ? c.reports.filter(r => r.status !== "done").length : 0; };
const APP_VER = (() => { try { return new URL(import.meta.url).searchParams.get("v") || "dev"; } catch { return "dev"; } })();
function pageLabel() {
  if (A.view !== "case") return { list: "案件列表", settings: "設定", laws: "法規通知" }[A.view] || A.view;
  const t = TABS.find(x => x[0] === A.tab);
  return "案件・" + (t ? t[1] : A.tab);
}
function openFeedback() {
  closeMenu(); closeFeedback();
  const d = document.createElement("div"); d.className = "sheet-wrap"; d.id = "fbSheet";
  d.innerHTML = `<form class="sheet fbform" role="dialog" aria-label="回報問題" id="fbForm">
    <h3 style="margin:0">回報問題</h3>
    <p class="note" style="margin:0">送出後事務所會收到，處理進度與回覆可在「案件列表」的「我的回報」查看。</p>
    <label>類別</label><div class="seg">${Object.entries(FB_TYPES).map(([k, t], i) => `<label class="radio"><input type="radio" name="fbType" value="${k}" ${i ? "" : "checked"}> ${t}</label>`).join("")}</div>
    <label for="fbText">發生了什麼事？</label>
    <textarea id="fbText" rows="5" required placeholder="例：在配置分頁拉面寬到 5.5 m 後，建物不見了"></textarea>
    <label>截圖（選用）</label><input type="file" id="fbImg" accept="image/*">
    ${A.view === "case" && A.C ? `<label class="radio"><input type="checkbox" id="fbCase" checked> 附上目前案件「${esc(A.C.name)}」的資料，方便事務所重現問題</label>` : ""}
    <p class="note" style="margin:0">會一併附上：目前頁面（${esc(pageLabel())}）、瀏覽器與系統版本。</p>
    <div class="seg"><button class="pri" type="submit" id="fbSend">送出</button><button type="button" data-act="fb-close" class="ghost">取消</button></div></form>`;
  d.addEventListener("click", e => { if (e.target === d) closeFeedback(); });
  document.body.appendChild(d);
  $("fbForm").addEventListener("submit", e => { e.preventDefault(); sendFeedback(); });
  $("fbText").focus();
}
function closeFeedback() { const m = $("fbSheet"); if (m) m.remove(); }
// 截圖縮成長邊 ≤ 1280 px 的 JPEG（雲端單筆上限約 1 MB）
function shrinkImage(file, max = 1280, q = .72) {
  return new Promise((ok, no) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      ok(c.toDataURL("image/jpeg", q));
    };
    img.onerror = () => no(new Error("無法讀取圖片"));
    img.src = url;
  });
}
async function sendFeedback() {
  const text = $("fbText").value.trim();
  if (!text) { toast("請描述遇到的問題"); return; }
  const btn = $("fbSend"); btn.disabled = true; btn.textContent = "送出中…";
  try {
    const r = { type: (document.querySelector('input[name="fbType"]:checked') || {}).value || "bug", text, page: pageLabel(), ver: APP_VER, ua: navigator.userAgent, screen: `${innerWidth}×${innerHeight}`, caseName: A.view === "case" && A.C ? A.C.name : "", caseData: "", image: "" };
    const f = $("fbImg").files[0];
    if (f) { r.image = await shrinkImage(f); if (r.image.length > 600000) r.image = await shrinkImage(f, 960, .55); }
    if ($("fbCase") && $("fbCase").checked && A.C) r.caseData = JSON.stringify(A.C);
    if (r.caseData.length + r.image.length > MAX_REPORT) { r.caseData = ""; r.note = "案件資料太大，未附上"; }
    await submitReport(r);
    closeFeedback(); toast("已送出，謝謝回報！");
  } catch (e) {
    btn.disabled = false; btn.textContent = "送出";
    toast("送出失敗：" + (e.code === "permission-denied" ? "雲端規則還沒開放回報，請聯絡事務所" : e.message));
  }
}
function reportsHtml() {
  const c = cloudState();
  if (c.status !== "ok" || !c.reports) return "";
  if (c.role === "guest") {
    if (!c.reports.length) return "";
    return `<div class="card"><h3>我的回報（${c.reports.length}）</h3>${c.reports.map(r => `<div class="rp-item"><div class="rp-head"><span class="tag ${r.status === "done" ? "ok" : "auto"}">${r.status === "done" ? "已處理" : "處理中"}</span><b>${esc(FB_TYPES[r.type] || r.type)}</b><span class="note">${esc(localTime(r.at))}</span></div>
      <p class="rp-text">${esc(r.text)}</p>${r.reply ? `<p class="rp-reply"><b>事務所回覆：</b>${esc(r.reply)}</p>` : ""}</div>`).join("")}</div>`;
  }
  const all = c.reports, open = all.filter(r => r.status !== "done"), L = A.rpAll ? all : open;
  return `<div class="card rpcard"><h3>訪客回報（未處理 ${open.length}）<span class="note" style="font-weight:400">共 ${all.length} 則</span></h3>
    <div class="seg"><button aria-pressed="${!A.rpAll}" data-act="rp-filter" data-v="0">未處理</button><button aria-pressed="${!!A.rpAll}" data-act="rp-filter" data-v="1">全部</button></div>
    ${!L.length ? `<p class="note">${A.rpAll ? "還沒有回報。" : "沒有未處理的回報。"}</p>` : L.map(r => `<div class="rp-item${r.status === "done" ? " done" : ""}">
      <div class="rp-head"><span class="tag ${r.status === "done" ? "ok" : "auto"}">${r.status === "done" ? "已處理" : "未處理"}</span><b>${esc(FB_TYPES[r.type] || r.type)}</b><span class="note">👤 ${esc(r.name || r.email)}（${esc(r.email)}）・${esc(localTime(r.at))}</span></div>
      <p class="rp-text">${esc(r.text)}</p>
      <p class="note">頁面：${esc(r.page || "—")}${r.caseName ? `・案件：${esc(r.caseName)}` : ""}・版本 ${esc(r.ver || "")}・${esc(r.screen || "")}${r.note ? `・${esc(r.note)}` : ""}</p>
      ${r.image ? `<img class="rp-img${A.rpBig === r.id ? " big" : ""}" src="${esc(r.image)}" alt="回報截圖" data-act="rp-img" data-id="${esc(r.id)}">` : ""}
      <details class="rp-ua"><summary class="note">瀏覽器資訊</summary><p class="note">${esc(r.ua || "")}</p></details>
      ${r.reply ? `<p class="rp-reply"><b>已回覆：</b>${esc(r.reply)}</p>` : ""}
      <div class="rp-acts"><textarea id="rpR-${esc(r.id)}" rows="2" placeholder="回覆訪客（訪客在「我的回報」看得到）">${esc(r.reply || "")}</textarea>
        <div class="seg"><button data-act="rp-reply" data-id="${esc(r.id)}">送出回覆</button>
        <button class="${r.status === "done" ? "" : "pri"}" data-act="rp-done" data-id="${esc(r.id)}">${r.status === "done" ? "重新開啟" : "標為已處理"}</button>
        ${r.caseData ? `<button data-act="rp-case" data-id="${esc(r.id)}">複製附帶案件到事務所</button>` : ""}
        <button class="warn" data-act="rp-del" data-id="${esc(r.id)}">刪除</button></div></div></div>`).join("")}</div>`;
}
function onReports() {
  const w = $("repWrap");
  if (w && w.contains(document.activeElement) && document.activeElement.tagName === "TEXTAREA") A.rpPending = true;   // 正在打回覆：先不重畫
  else if (w) { A.rpPending = false; w.innerHTML = reportsHtml(); }
  if ($("top") && !(document.activeElement && document.activeElement.id === "caseName")) renderTop();
}

document.addEventListener("keydown", e => { if (e.target && e.target.id === "addNo" && e.key === "Enter") { e.preventDefault(); addLotByNo(e.target.value); } });
document.addEventListener("focusout", e => { if (A.rpPending && e.target.closest && e.target.closest("#repWrap")) setTimeout(() => { if (!($("repWrap") || {}).contains?.(document.activeElement) || document.activeElement.tagName !== "TEXTAREA") onReports(); }, 300); });

// 案件列表標題：事務所／訪客分清楚
function listTitle() {
  const c = cloudState(), n = store.list().length;
  return c.status === "ok" && c.role === "team" ? `事務所的案件（${n}）` : c.status === "ok" && c.role === "guest" ? `我的案件（${n}）` : `案件（${n}）`;
}
// 訪客的案件：獨立一張卡片放在事務所案件下面，只讀
function guestHtml() {
  if (!isTeamOk()) return "";
  const G = A.gc || {};
  const by = {};
  (G.list || []).forEach(d => { const k = d.by || d.uid; (by[k] = by[k] || { name: d.byName, email: d.by, list: [] }).list.push(d); });
  return `<div class="card guestcard"><h3>訪客的案件${G.list ? `（${G.list.length}）` : ""}<span class="tag">唯讀・不屬於事務所</span></h3>
    <p class="note">訪客用自己帳號建立的案件。這裡只能看，不會改到訪客的資料；要修改或接手，請按「複製到事務所的案件」。</p>
    ${G.busy ? `<p class="note">載入中…</p>` : G.err ? `<p class="msg bad">${esc(G.err)}</p>` : !G.list ? "" : !G.list.length ? `<p class="note">目前沒有訪客案件。</p>` :
      Object.values(by).map(g => `<div class="gc-who"><b>👤 ${esc(g.name || g.email)}</b><span class="note">${esc(g.email || "")}・${g.list.length} 件</span></div>` + g.list.map(d => `<div class="trashitem gc-item"><div><b>${esc(d.name)}</b><span class="note">${esc(d.place || "尚未輸入地號")}${d.n ? `・${d.n} 戶` : ""}・更新 ${esc(localTime(d.updated))}</span></div>
        <button data-act="gc-copy" data-u="${esc(d.uid)}" data-id="${esc(d.id)}">複製到事務所的案件</button><button data-act="gc-json" data-u="${esc(d.uid)}" data-id="${esc(d.id)}">下載</button></div>`).join("")).join("")}
    <button data-act="gc-load" style="margin-top:8px">${G.list ? "重新整理" : "載入訪客案件"}</button></div>`;
}
async function loadGuestCases() {
  A.gc = { ...(A.gc || {}), busy: true, err: "" }; onCloudStatus();
  try { A.gc = { list: await listGuestCases() }; }
  catch (e) { A.gc = { err: e.code === "permission-denied" ? "雲端規則還沒更新：請依說明把 Firestore 規則換成新版" : "載入失敗：" + (e.message || e) }; }
  onCloudStatus();
}
function guestAdminHtml() {
  if (!isTeamOk()) return `<div id="guestAdmin"></div>`;
  const G = A.guests;
  return `<div class="card" id="guestAdmin"><h3>訪客名單</h3>
    <p class="note">名單裡的 Google 帳號可以登入使用系統；他們的案件存在各自的訪客區，只有本人與事務所看得到，訪客看不到、也改不到事務所的案件。從名單移除後，對方就不能再同步（已存在雲端的訪客案件仍保留）。</p>
    ${G == null ? `<button data-act="gu-load">載入名單</button>` : `${G.length ? `<ul class="glist">${G.map((e, i) => `<li><span>${esc(e)}</span><button class="warn" data-act="gu-del" data-i="${i}">移除</button></li>`).join("")}</ul>` : `<p class="note">目前沒有訪客。</p>`}
    <div class="seg"><input id="guNew" type="email" placeholder="訪客的 Google 帳號 email" style="flex:1;min-width:220px"><button class="pri" data-act="gu-add">加入</button></div>`}</div>`;
}
function onCloudRemote(ids) {
  if (A.view === "list") return renderList();
  if (A.view !== "case" || !A.C || !ids.includes(A.C.id)) return;
  const c = store.get(A.C.id);
  if (!c) return toast("同事刪除了這個案件；若繼續修改，會重新存回雲端");
  const busy = saveT || (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName));
  if (busy) return toast("同事剛更新了這個案件；回列表再打開即可看到最新內容");
  A.C = c; recompute(); renderCase(); toast("已載入同事的最新修改");
}

// ---------- 最近刪除 ----------
function trashHtml() {
  const T = store.trashList();
  if (!T.length) return "";
  const left = at => Math.max(0, Math.ceil(TRASH_DAYS - (Date.now() - new Date(at)) / 864e5));
  return `<details class="trash" id="trashBox"${A.trashOpen ? " open" : ""}><summary>最近刪除（${T.length}）<span class="note">保留 ${TRASH_DAYS} 天，可還原</span></summary>
    ${T.map(t => `<div class="trashitem"><div><b>${esc(t.name)}</b><span class="note">${esc(t.place || "尚未輸入地號")}・刪除於 ${esc(localTime(t.at))}・剩 ${left(t.at)} 天</span></div>
      <button data-act="restore" data-id="${t.id}">還原</button><button class="warn" data-act="purge" data-id="${t.id}">永久刪除</button></div>`).join("")}</details>`;
}

// ---------- 案件列表 ----------
function renderList() {
  const L = store.list();
  $("app").innerHTML = `
  <div class="card"><h3>新案件</h3>
    <div class="drop" id="drop"><p style="margin:0 0 8px">把<b>地籍圖謄本 PDF</b> 拖到這裡，或</p>
    <label style="display:inline-block"><input type="file" id="newPdf" accept="application/pdf" hidden><span class="pri" style="display:inline-block;padding:8px 14px;border-radius:8px;background:var(--acc);color:var(--on-acc);font-weight:700;cursor:pointer">選擇謄本 PDF</span></label>
    <button data-act="new-blank" style="margin-left:6px">不用謄本，先建空白案件</button></div>
    <p class="note">系統直接讀取電子謄本的向量地界與地號，著色的宗地會自動成為基地。</p></div>
  <div class="card"><h3><span id="caseTitle">${listTitle()}</span>${cloudEnabled ? "" : `<span class="tag">只存在這台裝置</span>`}</h3>
    ${cloudEnabled ? `<div id="cloudBox" class="cloudbox">${cloudBox()}</div>` : ""}
    <div class="list">${L.length ? L.map(c => `<div class="caseitem"><button class="ci-open" data-act="open" data-id="${c.id}"><b>${esc(c.name)}</b><span class="note">${esc(c.place || "尚未輸入地號")}${c.n != null ? `・${c.n} 戶` : ""}・更新 ${esc(localTime(c.updated))}</span></button>
      <button class="ci-more" data-act="case-menu" data-id="${c.id}" aria-label="${esc(c.name)} 的更多動作">⋯</button></div>`).join("") : `<p class="note">還沒有案件。</p>`}</div>
    ${trashHtml()}
    <div class="seg" style="margin-top:12px"><button data-act="export">匯出全部（備份）</button><label style="margin:0"><input type="file" id="importFile" accept="application/json" hidden><span style="display:inline-block;border:1px solid var(--line);border-radius:8px;padding:7px 12px;cursor:pointer">匯入備份</span></label></div>
    <p class="note">${cloudEnabled ? "登入雲端後，案件會自動同步到每一台裝置、全團隊共用；匯出備份可另外留存。" : "換電腦或手機時：在舊裝置按「匯出全部」，到新裝置按「匯入備份」。"}</p></div>
  ${cloudEnabled ? `<div id="repWrap">${reportsHtml()}</div><div id="guestWrap">${guestHtml()}</div>` : ""}`;
  if (cloudEnabled && isTeamOk() && !A.gc) loadGuestCases();
  const tb = $("trashBox"); if (tb) tb.addEventListener("toggle", () => { A.trashOpen = tb.open; });
  const drop = $("drop");
  drop.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("on"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("on"));
  drop.addEventListener("drop", e => { e.preventDefault(); drop.classList.remove("on"); const f = e.dataTransfer.files[0]; if (f) newFromPdf(f); });
  $("newPdf").addEventListener("change", e => e.target.files[0] && newFromPdf(e.target.files[0]));
  $("importFile").addEventListener("change", async e => {
    const f = e.target.files[0]; if (!f) return;
    try { const n = store.importAll(JSON.parse(await f.text())); S = store.settings(); toast(`已匯入 ${n} 個案件`); renderList(); } catch { toast("檔案格式不對"); }
  });
}

async function newFromPdf(file) {
  const C = newCase(S, file.name.replace(/\.pdf$/i, ""));
  await loadPdfInto(C, file);
  openCase(C);
}

async function loadPdfInto(C, file) {
  toast("讀取謄本中…");
  try {
    const lib = await pdfjs();
    const r = await parseCadastralPdf(lib, new Uint8Array(await file.arrayBuffer()), { cMapUrl: PDFJS + "cmaps/", standardFontDataUrl: PDFJS + "standard_fonts/" });
    C.cad = { W: r.W, H: r.H, segs: r.segs, labels: r.labels, meta: { ...r.meta, raw: undefined }, file: file.name };
    const m = r.meta;
    if (m.county) Object.assign(C.site, { county: m.county, town: m.town, section: m.section, landnos: (m.landnos || []).join(",") });
    if (m.section && C.name.match(/謄本|^\w{8}-|\.pdf/i) || !C.name || C.name === "新案件") C.name = `${m.section || ""}${(m.landnos || []).join("、")}`.trim() || C.name;
    const nos = r.parcels.map(p => p.no);
    C.parcels = r.parcels.map((p, i) => ({ no: p.no || `宗地${i + 1}`, poly: p.poly, role: "base", regArea: "", edgeLabels: edgeNeighbors(p.poly, r, nos).map(x => x.label) }));
    C.roads = []; C.bl = { mode: "auto", lines: [] }; C.layout.paths = [];
    A.img = null;
    if (!C.parcels.length) {
      A.img = r.segs.length ? null : await renderPageImage(r.page, r.viewport.frame);
      toast("謄本沒有著色的宗地，請在圖上點選基地的角點描出基地");
      A.mode = "trace"; A.cur = [];
    } else toast(`讀到 ${C.parcels.length} 宗土地：${nos.join("、")}`);
    A.vb = null;
  } catch (e) { console.error(e); toast("無法讀取這個 PDF：" + e.message); }
}

function openCase(C) {
  A.C = C; A.view = "case"; A.tab = A.tab || "site"; A.vb = null; A.opts = null;
  if (!C.parcels.length && !A.cur) A.mode = "select";
  recompute(); store.save(C, { n: A.R && A.R.n }, false);
  location.hash = "case";
  render();
}

// ---------- 案件畫面 ----------
function renderCase() {
  const C = A.C, R = A.R;
  $("app").innerHTML = `
    <div class="kpis" id="kpis"></div>
    <div class="main">
      <div class="planbox${A.big ? " big" : ""}" id="planbox">
        <svg id="plan" role="img" aria-label="基地配置圖"></svg>
        <div class="mapkpi" id="mapkpi" aria-live="polite"></div>
        <div class="maphint" id="hint"></div>
        <div class="mapctl">
          <button data-act="zoom-in" aria-label="放大">＋</button><button data-act="zoom-out" aria-label="縮小">－</button><button data-act="zoom-fit" aria-label="全圖">⤢</button>
          <button class="mob" data-act="map-size" aria-label="${A.big ? "縮小地圖" : "放大地圖"}">${A.big ? "▴" : "▾"}</button>
          <button data-act="dims" aria-label="${A.noDims ? "顯示" : "隱藏"}邊界尺寸" aria-pressed="${!A.noDims}" title="邊界尺寸"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><rect x="2.5" y="8" width="19" height="8" rx="1.5"/><path d="M6 8v3M9.5 8v4.5M13 8v3M16.5 8v4.5M20 8v3"/></svg></button>
          <button data-act="legend" aria-label="圖例" aria-pressed="${!!A.legend}">ⓘ</button></div>
        <div class="drawbar" id="drawbar"></div>
        <svg id="loupe" class="loupe" hidden aria-hidden="true"></svg>
        <div class="legend${A.legend ? " show" : ""}"><span><i style="background:var(--red)"></i>推估建築線</span><span><i style="border:2px solid var(--grn)"></i>基地地界</span><span><i style="background:color-mix(in srgb,var(--yel) 65%,transparent)"></i>道路退讓／私設通路</span><span><i style="background:repeating-linear-gradient(45deg,var(--yel) 0 2px,transparent 2px 5px);border:1px solid var(--yel)"></i>退縮建築</span><span><i style="background:color-mix(in srgb,var(--blu) 25%,transparent);border:1px solid var(--blu)"></i>透天建物</span><span><i style="border:1px dashed var(--seg)"></i>車位</span><span><i style="background:color-mix(in srgb,var(--grn) 22%,transparent)"></i>後側退距／前院</span></div>
      </div>
      <div>
        <div class="tabs" role="tablist" aria-label="分頁">${TABS.map(([k, t, ic]) => `<button role="tab" aria-selected="${A.tab === k}" ${A.tab === k ? 'aria-current="page"' : ""} data-act="tab" data-tab="${k}"><svg viewBox="0 0 24 24" aria-hidden="true">${ic}</svg><span>${t}</span></button>`).join("")}</div>
        <div id="panel"></div>
      </div>
    </div>`;
  renderTop();
  renderPanel();
  refreshLive();
  bindPlan();
  syncSticky();
}
// 電腦版：上方數字列與分頁列固定在畫面上方，依實際高度設定位置
let stickyRO = null;
function syncSticky() {
  const top = document.querySelector(".top"), k = $("kpis"); if (!top || !k) return;
  const set = () => {
    const st = document.documentElement.style;
    st.setProperty("--topD", top.offsetHeight + "px");
    st.setProperty("--kpiH", (getComputedStyle(k).display === "none" ? 0 : k.offsetHeight) + "px");
    const f = document.querySelector(".foot"), w = document.querySelector(".wrap");   // 頁尾＋下方留白：地圖扣掉這段，捲到底時才不會被推上去
    st.setProperty("--footH", ((f && f.offsetParent ? f.offsetHeight : 0) + (w ? parseFloat(getComputedStyle(w).paddingBottom) || 0 : 0)) + "px");
  };
  set();
  if (window.ResizeObserver) { if (stickyRO) stickyRO.disconnect(); stickyRO = new ResizeObserver(set); stickyRO.observe(top); stickyRO.observe(k); }
}
function refreshLive() {
  if (A.view !== "case") return;
  renderKpis(); drawPlan(); renderHint();
  const live = document.querySelectorAll("[data-live]");
  live.forEach(el => { const fn = LIVE[el.dataset.live]; if (fn) el.innerHTML = fn(); });
}
function renderKpis() {
  const R = A.R; if (!R || !$("kpis")) return;
  const fin = R.fin || {}, mid = fin.cost != null ? (fin.profitLo + fin.profitHi) / 2 : null;
  if (R.ok && !R.main) { $("kpis").innerHTML = [["—", "可排戶數"], ["—", "總建坪"], [areaMain(R.base), "計算用基地面積"], ["—", "私設通路寬度"], ["—", "法規不符"], ["—", "預估利潤（中位）"]].map(x => `<div class="kpi"><b>${x[0]}</b><span>${x[1]}</span></div>`).join(""); return; }
  const k = [
    [R.ok ? `${R.n} 戶` : "—", "可排戶數", R.ok && !R.n],
    [R.ok && R.n ? `${f2(ping(R.floorTotal))} 坪` : "—", "總建坪"],
    [R.ok ? areaMain(R.base) : "—", "計算用基地面積"],
    [R.ok && R.W ? `${R.W} m` : "—", "私設通路寬度"],
    [R.ok ? `${R.checks.filter(c => c.ok === false).length} 項` : "—", "法規不符", R.ok && R.checks.some(c => c.ok === false)],
    [R.ok && R.n ? `${f0(mid)} 萬` : "—", "預估利潤（中位）", R.ok && R.n && mid < 0]
  ];
  $("kpis").innerHTML = k.filter((x, i) => !(i === 3 && x[0] === "—")).map(x => `<div class="kpi${x[2] ? " warn" : ""}"><b>${x[0]}</b><span>${x[1]}</span></div>`).join("");
  const mk = $("mapkpi");
  if (mk) mk.innerHTML = `<span class="${k[0][2] ? "warn" : ""}"><b>${k[0][0]}</b></span><span>總建坪 <b>${k[1][0]}</b></span><span class="${k[4][2] ? "warn" : ""}">法規不符 <b>${k[4][0]}</b></span><span class="${k[5][2] ? "warn" : ""}">利潤 <b>${k[5][0]}</b></span>`;
}
function renderHint() {
  const h = $("hint"); if (!h) return;
  const n = A.cur ? A.cur.length : 0;
  const t = {
    select: "點地界的邊可設定臨路；拖曳移動、兩指縮放",
    trace: `描繪基地：依序點基地角點（已點 ${n} 點），完成後到「基地」頁按「完成描繪」`,
    bl: n < 2 ? `畫建築線：依序點起點、轉折點、終點（已點 ${n} 點）。手指按住可移動放大鏡，放開才下點` : `已點 ${n} 點。繼續點轉折點，或按「完成這條線」`,
    path: `手畫通路：依序點中心線（已點 ${n} 點），完成後按「完成這條」`,
    addlot: "加入地號：點要納入基地的宗地內部（地界線圍起來的範圍），可連續加入多筆"
  }[A.mode];
  h.textContent = t || "";
  h.hidden = !t || (A.mode === "select" && matchMedia("(max-width:760px)").matches);
  $("plan").classList.toggle("drawing", A.mode !== "select");
  const db = $("drawbar");
  if (db) {
    const bar = {
      bl: [["bl-undo", "↶ 上一點", n > 0 || (A.C.bl.lines || []).length > 0], ["bl-done", "完成這條線", n >= 2, "pri"], ["draw-end", "結束畫線", true]],
      path: [["path-undo", "↶ 上一點", n > 0], ["path-done", "完成這條", n >= 2, "pri"], ["draw-end", "結束", true]],
      trace: [["trace-undo", "↶ 上一點", n > 0], ["trace-done", "完成描繪", n >= 3, "pri"], ["trace-cancel", "取消", true]],
      addlot: [["addlot-undo", "↶ 移除剛加入的", !!(A.added && A.added.length)], ["addlot-done", "完成", true, "pri"]],
      // 選取地界時：在地圖上直接設定，不必捲到下方
      select: A.sels && A.sels.length && A.C.bl.mode === "auto" ? [["edge-road", `臨路（${selGroups().length} 段）`, true, "pri"], ["sel-clear", "清除選取", true]] : null
    }[A.mode];
    db.innerHTML = bar ? bar.map(([a, t2, en, c]) => `<button data-act="${a}" class="${c || ""}" ${en ? "" : "disabled"}>${t2}</button>`).join("") : "";
    db.hidden = !bar;
    db.classList.toggle("top", A.mode === "select");   // 選取地界時放在地圖上方，不擋住要點的邊
  }
}

// ---------- 平面圖 ----------
function fitBox() {
  const C = A.C, pts = C.parcels.flatMap(p => p.poly);
  if (!pts.length) return C.cad ? [0, 0, C.cad.W, C.cad.H] : [0, 0, 60, 60];
  const [x0, y0, x1, y1] = G.bbox(pts), m = Math.max(x1 - x0, y1 - y0) * .18 + 6;
  return [x0 - m, y0 - m, x1 - x0 + 2 * m, y1 - y0 + 2 * m];
}
function drawPlan() {
  const svg = $("plan"); if (!svg) return;
  const C = A.C, R = A.R;
  if (!A.vb) A.vb = A.mode === "trace" && C.cad ? [0, 0, C.cad.W, C.cad.H] : fitBox();
  const [vx, vy, vw, vh] = A.vb, px = vw / (svg.clientWidth || 600);   // 每像素公尺
  const fs = Math.max(px * 11, .6), sw = px;
  const pt = p => `${(+p[0]).toFixed(2)},${(+p[1]).toFixed(2)}`;
  const pg = (P, a) => `<polygon points="${P.map(pt).join(" ")}" ${a}/>`;
  let s = `<defs><pattern id="hatch" width="${px * 6}" height="${px * 6}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="${px * 2}" height="${px * 6}" fill="color-mix(in srgb,var(--yel) 85%,transparent)"/></pattern></defs>`;
  s += `<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="var(--bg)"/>`;
  if (A.img && C.cad) s += `<image href="${A.img}" x="0" y="0" width="${C.cad.W}" height="${C.cad.H}" opacity=".9"/>`;
  if (C.cad) s += C.cad.segs.map(l => `<line x1="${l[0]}" y1="${l[1]}" x2="${l[2]}" y2="${l[3]}" stroke="var(--seg)" stroke-width="${sw * 1.1}"/>`).join("");
  const roleFill = { base: "color-mix(in srgb,var(--grn) 6%,transparent)", merge: "color-mix(in srgb,var(--grn) 6%,transparent)", "access-buy": "color-mix(in srgb,var(--yel) 30%,transparent)", "access-rent": "color-mix(in srgb,var(--yel) 18%,transparent)", ignore: "none" };
  C.parcels.forEach(p => { if (p.role !== "ignore") s += pg(p.poly, `fill="${roleFill[p.role]}" stroke="none"`); });
  if (R && R.ok) {
    R.zones.forEach(z => {
      if (z.type === "road" || z.type === "access" || z.type === "path") s += `<g clip-path="url(#cpAll)">${pg(z.poly, `fill="color-mix(in srgb,var(--yel) ${z.type === "path" ? 55 : 70}%,transparent)" stroke="none"`)}</g>`;
      else if (z.type === "setback") {
        s += `<g clip-path="url(#cpAll)">${pg(z.poly, `fill="url(#hatch)" stroke="none"`)}</g>`;
        // 退縮帶標示（夠長才標）：沿退縮帶方向寫「無遮簷人行道 3.75 m」等
        const [a, b, c2, d] = z.poly, L = G.dist(a, b);
        if (z.label && z.m && L > px * 160) {
          const mid = G.mul(G.add(G.add(a, b), G.add(c2, d)), .25); let ang = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI; if (ang > 90) ang -= 180; if (ang < -90) ang += 180;
          s += `<text x="${mid[0]}" y="${mid[1]}" transform="rotate(${ang} ${mid[0]} ${mid[1]})" text-anchor="middle" dominant-baseline="middle" font-size="${px * 11.5}" font-weight="700" fill="#8a5a00" paint-order="stroke" stroke="var(--bg)" stroke-width="${px * 3}">${esc(z.label)}</text>`;
        }
      }
    });
    s = s.replace("</defs>", `<clipPath id="cpAll">${C.parcels.filter(p => p.role !== "ignore").map(p => pg(p.poly, "")).join("")}</clipPath></defs>`);
  }
  C.parcels.forEach(p => { if (p.role !== "ignore") s += pg(p.poly, `fill="none" stroke="var(--grn)" stroke-width="${sw * 2.4}" stroke-linejoin="round"`); });
  if (R && R.ok) {
    // 建築線
    R.bls.forEach(b => { const w = sw * (R.main && R.main.key === b.key ? 4.5 : 3);
      if (b.pts) { s += `<polyline points="${b.pts.map(pt).join(" ")}" fill="none" stroke="var(--red)" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`; return; }
      const a = b.f.at(0, b.sb), c = b.f.at(b.f.len, b.sb); s += `<line x1="${a[0]}" y1="${a[1]}" x2="${c[0]}" y2="${c[1]}" stroke="var(--red)" stroke-width="${w}" stroke-linecap="round"/>`; });
    // 分戶
    R.units.forEach((u, i) => {
      if (u.back) s += pg(u.back, `fill="color-mix(in srgb,var(--grn) 14%,transparent)" stroke="none"`);
      if (u.indoor && u.yardPoly) s += pg(u.yardPoly, `fill="color-mix(in srgb,var(--grn) 9%,transparent)" stroke="none"`);
      if (!u.indoor) { s += pg(u.park, `fill="color-mix(in srgb,var(--ink) 4%,transparent)" stroke="none"`); u.stalls.forEach(q => s += pg(q, `fill="color-mix(in srgb,var(--ink) 8%,transparent)" stroke="var(--ink)" stroke-width="${sw}" stroke-dasharray="${px * 4} ${px * 3}"`)); }
      s += pg(u.bld, `fill="color-mix(in srgb,var(--blu) 22%,transparent)" stroke="var(--blu)" stroke-width="${sw * 1.4}"`);
      // 騎樓：二樓以上蓋到建築線（虛線框），一樓開放
      if (u.arc) s += pg(u.arc, `fill="color-mix(in srgb,var(--blu) 10%,transparent)" stroke="var(--blu)" stroke-width="${sw * 1.2}" stroke-dasharray="${px * 5} ${px * 3}"`);
      if (u.indoor && u.cars) s += pg(u.park, `fill="color-mix(in srgb,var(--bg) 65%,transparent)" stroke="var(--ink)" stroke-width="${sw}" stroke-dasharray="${px * 4} ${px * 3}"`);
      const c = G.centroid(u.bld);
      s += `<text x="${c[0].toFixed(2)}" y="${(c[1] + fs * .35).toFixed(2)}" font-size="${fs * 1.1}" font-weight="700" text-anchor="middle" fill="var(--blu)">${i + 1}</text>`;
    });
    // 轉角面向：在內角放可點的標記，箭頭為目前建物面向的通路方向
    A.cornerBadges = [];
    if (R.res && R.res.plan === "D" && R.res.corners && A.mode === "select") R.res.corners.forEach((c, i) => {
      const bis = G.add(c.dirA, c.dirB), bl = Math.hypot(...bis) || 1, W2 = (R.W || 6) / 2, pos = G.add(c.at, G.mul(bis, (W2 + 4.5) / bl));
      const fb = (C.layout.cornerFace || {})[c.key] === "b", d = fb ? G.mul(c.dirA, -1) : G.mul(c.dirB, -1), r = px * 15;   // 箭頭指向轉角戶面對的通路
      A.cornerBadges.push({ key: c.key, pos, r });
      s += `<g class="cbadge"><circle cx="${pos[0]}" cy="${pos[1]}" r="${r}" fill="var(--acc)" stroke="var(--bg)" stroke-width="${px * 2}"/>
        <line x1="${pos[0] - d[0] * r * .55}" y1="${pos[1] - d[1] * r * .55}" x2="${pos[0] + d[0] * r * .55}" y2="${pos[1] + d[1] * r * .55}" stroke="var(--on-acc)" stroke-width="${px * 2.4}" stroke-linecap="round"/>
        <path d="M${pos[0] + d[0] * r * .62} ${pos[1] + d[1] * r * .62}L${pos[0] + d[0] * r * .15 - d[1] * r * .38} ${pos[1] + d[1] * r * .15 + d[0] * r * .38}L${pos[0] + d[0] * r * .15 + d[1] * r * .38} ${pos[1] + d[1] * r * .15 - d[0] * r * .38}Z" fill="var(--on-acc)"/>
        <text x="${pos[0] + r * 1.05}" y="${pos[1] - r * .7}" font-size="${px * 13}" font-weight="700" fill="var(--acc)" paint-order="stroke" stroke="var(--bg)" stroke-width="${px * 3}">轉角${i + 1}</text></g>`;
    });
    if (R.res && R.res.paths) R.res.paths.forEach(pp => s += `<polyline points="${pp.map(pt).join(" ")}" fill="none" stroke="var(--ink)" stroke-width="${sw}" stroke-dasharray="${px * 6} ${px * 4}"/>`);
  }
  // 地號標註
  if (C.cad) C.cad.labels.forEach(l => {
    const own = C.parcels.some(p => p.no === l.t);
    s += `<text x="${l.x}" y="${l.y}" font-size="${own ? fs * 1.35 : fs}" font-weight="${own ? 700 : 400}" text-anchor="middle" fill="${own ? "var(--ink)" : "var(--mute)"}" paint-order="stroke" stroke="var(--bg)" stroke-width="${px * 3}">${esc(l.t)}</text>`;
  });
  // 道路示意文字
  // 弧線被切成很多小段時，每段各有一條建築線：同一條路、同一段弧只標一次（標在弧的中間那一段）
  const grpOf = new Map((R && R.bedges || []).map(e => [e.key, e.grp || e.key]));
  const roadGrp = new Map();
  if (R && R.ok) R.bls.filter(b => !b.drawn && b.width).forEach(b => { const k = b.road + "|" + (grpOf.get((b.keys || [b.key])[0]) || b.key); (roadGrp.get(k) || roadGrp.set(k, []).get(k)).push(b); });
  const midBl = bs => { const tot = bs.reduce((t, b) => t + b.f.len, 0); let acc = 0; for (const b of bs) { acc += b.f.len; if (acc >= tot / 2) return b; } return bs[0]; };
  [...roadGrp.values()].map(midBl).forEach(b => {
    const m = b.f.at(b.f.len / 2, -Math.min(b.width, 8) / 2 - b.sb * 0), ang = Math.atan2(b.f.u[1], b.f.u[0]) * 180 / Math.PI, a2 = Math.abs(ang) > 90 ? ang + 180 : ang;
    s += `<text transform="translate(${pt(m)}) rotate(${a2.toFixed(1)})" font-size="${fs}" text-anchor="middle" fill="var(--red)" paint-order="stroke" stroke="var(--bg)" stroke-width="${px * 3}">${esc(b.label)}・${b.width} m</text>`;
  });
  // 選取的邊
  if (A.sels && A.sels.length && R && R.bedges) R.bedges.filter(x => A.sels.includes(x.key)).forEach(e => { s += `<line x1="${e.a[0]}" y1="${e.a[1]}" x2="${e.b[0]}" y2="${e.b[1]}" stroke="var(--blu)" stroke-width="${sw * 7}" stroke-opacity=".45" stroke-linecap="round"/>`; });
  // 手畫中的線
  if (C.bl.mode === "draw") (C.bl.lines || []).forEach((l, i) => { const P = linePts(l); if (P.length < 2) return; P.forEach(q => s += `<circle cx="${q[0]}" cy="${q[1]}" r="${px * 4}" fill="var(--red)"/>`); const k = Math.floor((P.length - 2) / 2), paired = (R && R.linePairs || []).some(pr => pr.includes(i)), m = paired ? G.add(P[0], G.mul(G.sub(P[0], P[1]), fs * 1.2 / G.dist(P[0], P[1]))) : G.lerp(P[k], P[k + 1], .5); s += `<text x="${m[0]}" y="${m[1] - fs * .6}" font-size="${fs}" fill="var(--red)" text-anchor="middle" font-weight="700">${i + 1}${(R && R.linePairs || []).some(pr => pr.includes(i)) ? "" : l.type === "road" ? " 退讓道路" : ""}</text>`; });
  // 道路兩側的建築線：在兩線中間標「道路」
  if (C.bl.mode === "draw" && R && R.linePairs) R.linePairs.forEach(([a, b]) => { const pa = linePts(C.bl.lines[a]), pb = linePts(C.bl.lines[b]); if (pa.length < 2 || pb.length < 2) return;
    const ma = G.lerp(pa[0], pa[pa.length - 1], .5), mb = G.lerp(pb[0], pb[pb.length - 1], .5), m = G.lerp(ma, mb, .5);
    s += `<text x="${m[0]}" y="${m[1] + fs * .35}" font-size="${fs * 1.1}" fill="var(--ink)" text-anchor="middle" font-weight="700" paint-order="stroke" stroke="var(--bg)" stroke-width="${fs * .25}">道路（約 ${f2(G.dist(ma, mb))} m）</text>`; });
  if (A.cur && A.cur.length) {
    const col = A.mode === "path" ? "var(--ink)" : A.mode === "trace" ? "var(--grn)" : "var(--red)";
    s += `<polyline points="${A.cur.map(pt).join(" ")}" fill="none" stroke="${col}" stroke-width="${sw * 2.5}"/>` + A.cur.map(p => `<circle cx="${p[0]}" cy="${p[1]}" r="${px * 4.5}" fill="${col}" stroke="var(--bg)" stroke-width="${px * 1.5}"/>`).join("");
  }
  // 基地邊界尺寸（弧線標弧長）
  if (!A.noDims && R && R.bedges) {
    const fd = fs * .85;
    edgeDims(R.bedges).forEach(d => {
      if (d.len < .3) return;
      let ang = d.ang; if (ang > 90) ang -= 180; if (ang <= -90) ang += 180;
      const q = G.add(d.pos, G.mul(d.n, -fd * 1.05));
      const t = d.kind === "arc" ? `弧長 ${f2(d.len)} m（R ${f2(d.r)}）` : `${f2(d.len)} m`;
      s += `<text class="dim" x="${q[0]}" y="${q[1]}" font-size="${fd}" fill="${d.kind === "arc" ? "var(--blu)" : "var(--ink)"}" text-anchor="middle" dominant-baseline="middle" transform="rotate(${ang.toFixed(2)} ${q[0]} ${q[1]})" paint-order="stroke" stroke="var(--bg)" stroke-width="${fd * .28}" stroke-linejoin="round">${t}</text>`;
    });
  }
  // 比例尺
  const bar = [1, 2, 5, 10, 20, 50].find(v => v / px > 70) || 50;
  s += `<g transform="translate(${vx + px * 14},${vy + vh - px * 18})"><line x1="0" y1="0" x2="${bar}" y2="0" stroke="var(--ink)" stroke-width="${sw * 2}"/><text x="${bar + px * 6}" y="${fs * .35}" font-size="${fs}" fill="var(--ink)">${bar} m</text></g>`;
  svg.setAttribute("viewBox", A.vb.join(" "));
  svg.innerHTML = s;
}

function bindPlan() {
  const svg = $("plan"); if (!svg) return;
  const pts = new Map();   // 目前按著的手指／滑鼠
  let g = null;            // 手勢狀態
  const toM = (x, y) => { const m = svg.getScreenCTM(); if (!m) return null; const q = new DOMPoint(x, y).matrixTransform(m.inverse()); return [q.x, q.y]; };
  const drawing = () => A.mode !== "select";
  const two = () => { const [a, b] = [...pts.values()]; return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) }; };
  svg.addEventListener("pointerdown", e => {
    svg.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) { hideLoupe(); const t = two(); g = { kind: "pinch", vb: A.vb.slice(), ...t, c: toM(t.cx, t.cy) }; return; }
    if (pts.size > 2) return;
    g = { kind: "one", x: e.clientX, y: e.clientY, vb: A.vb.slice(), moved: false, touch: e.pointerType !== "mouse", t0: performance.now(), pan: false };
    // 觸控畫圖：按住先顯示放大鏡與吸附點，放開才下點
    if (g.touch && drawing()) showLoupe(toM(e.clientX, e.clientY), true, e);
  });
  svg.addEventListener("pointermove", e => {
    if (!pts.has(e.pointerId) || !g) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const k = A.vb[2] / svg.clientWidth;
    if (g.kind === "pinch" && pts.size === 2) {
      const t = two(), s2 = g.d / Math.max(t.d, 1);
      const w = g.vb[2] * s2, h = g.vb[3] * s2, k0 = g.vb[2] / svg.clientWidth;
      // 兩指中點下的那一點保持不動，並跟著兩指平移
      const r = svg.getBoundingClientRect(), fx = (t.cx - r.left) / r.width, fy = (t.cy - r.top) / r.height;
      A.vb = [g.c[0] - fx * w, g.c[1] - fy * h, w, h]; void k0;
      svg.setAttribute("viewBox", A.vb.join(" ")); g.moved = true; return;
    }
    if (g.kind !== "one") return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    // 觸控畫圖：按下後立刻快速滑動＝想移動地圖（不下點）；按住停一下再移動＝用放大鏡對位置
    if (g.touch && drawing() && !g.pan) {
      if (performance.now() - g.t0 < 220 && Math.hypot(dx, dy) > 14) { g.pan = true; hideLoupe(); }
      else { showLoupe(toM(e.clientX, e.clientY), true, e); return; }
    }
    if (!g.moved && Math.hypot(dx, dy) < 6) return;
    g.moved = true;
    A.vb = [g.vb[0] - dx * k, g.vb[1] - dy * k, A.vb[2], A.vb[3]];
    svg.setAttribute("viewBox", A.vb.join(" "));
  });
  const up = e => {
    const had = pts.has(e.pointerId); pts.delete(e.pointerId);
    if (!had || !g) return;
    if (g.kind === "pinch") { if (pts.size === 0) { g = null; drawPlan(); } else g = { kind: "done" }; return; }
    if (g.kind === "done") { if (!pts.size) g = null; return; }
    const d = g; g = null; hideLoupe();
    if (e.type === "pointercancel") { drawPlan(); return; }
    if (d.moved || d.pan) { drawPlan(); return; }
    const p = toM(e.clientX, e.clientY); if (p) planClick(p, d.touch);
  };
  svg.addEventListener("pointerup", up); svg.addEventListener("pointercancel", up);
  svg.addEventListener("wheel", e => { e.preventDefault(); const p = toM(e.clientX, e.clientY); if (p) zoom(e.deltaY > 0 ? 1.2 : 1 / 1.2, p); }, { passive: false });
}
// 放大鏡：手指會擋住下點的位置，在地圖左上角放大顯示，十字為實際會下的點（已吸附）
function showLoupe(p, touch, e) {
  const L = $("loupe"), svg = $("plan"); if (!L || !p) return;
  if (e) { const r = svg.getBoundingClientRect(); L.classList.toggle("r", e.clientX - r.left < r.width * .55 && e.clientY - r.top < r.height * .5); }   // 手指在左上時放大鏡移到右邊
  const q = snapPt(p, touch), r = A.vb[2] / 7;
  L.setAttribute("viewBox", `${q[0] - r} ${q[1] - r} ${2 * r} ${2 * r}`);
  if (L.hasAttribute("hidden") || !L.dataset.ready) { L.innerHTML = svg.innerHTML + `<g id="lx"></g>`; L.dataset.ready = 1; }
  const lx = L.querySelector("#lx"), w = r / 12;
  lx.innerHTML = `<circle cx="${q[0]}" cy="${q[1]}" r="${w * 1.4}" fill="none" stroke="var(--blu)" stroke-width="${w / 3}"/><path d="M${q[0] - w * 4} ${q[1]}h${w * 8}M${q[0]} ${q[1] - w * 4}v${w * 8}" stroke="var(--blu)" stroke-width="${w / 4}"/>`;
  L.removeAttribute("hidden");
}
function hideLoupe() { const L = $("loupe"); if (L) { L.setAttribute("hidden", ""); L.dataset.ready = ""; } }
function zoom(k, c) {
  const [x, y, w, h] = A.vb, cx = c ? c[0] : x + w / 2, cy = c ? c[1] : y + h / 2;
  A.vb = [cx - (cx - x) * k, cy - (cy - y) * k, w * k, h * k]; drawPlan();
}
function snapPt(p, touch = false) {
  const C = A.C, px = A.vb[2] / ($("plan").clientWidth || 600), tolV = px * (touch ? 22 : 12), tolE = px * (touch ? 14 : 8);
  const verts = [...C.parcels.flatMap(q => q.poly), ...(C.cad ? C.cad.segs.flatMap(s => [[s[0], s[1]], [s[2], s[3]]]) : []), ...(C.layout.paths || []).flat(), ...(A.cur || [])];
  let best = null, bd = tolV;
  verts.forEach(v => { const d = G.dist(v, p); if (d < bd) { bd = d; best = v; } });
  if (best) return best.slice();
  const edges = [...C.parcels.flatMap(q => q.poly.map((a, i) => [a, q.poly[(i + 1) % q.poly.length]])), ...(C.cad ? C.cad.segs.map(s => [[s[0], s[1]], [s[2], s[3]]]) : []), ...(C.layout.paths || []).flatMap(pp => pp.slice(1).map((b, i) => [pp[i], b]))];
  bd = tolE;
  edges.forEach(([a, b]) => { const r = G.nearestOnSeg(p, a, b), d = G.dist(r, p); if (d < bd) { bd = d; best = r; } });
  return best || p;
}
// 加入地號：沿謄本地界線圈出點到的宗地（或依地號找標註位置），加入土地清單
function addLot(q, want) {
  const C = A.C; if (!C.cad) return;
  const hit = C.parcels.find(p => G.inside(q, p.poly));
  if (hit) { toast(`這裡已經是土地清單裡的「${hit.no}」`); return; }
  const f = faceAt(C.cad, q);
  if (!f) { toast("這個位置找不到封閉的地界，可改用「手動描繪基地」"); return; }
  // 已有土地的內部點落在新圈到的範圍內＝重疊（凹形的地不能只看形心）
  const inner = P => { const c = G.centroid(P); if (G.inside(c, P)) return c; const xs = P.map(v => v[0]), y = P.reduce((t, v) => t + v[1], 0) / P.length; const X = []; P.forEach((a, i) => { const b = P[(i + 1) % P.length]; if ((a[1] > y) !== (b[1] > y)) X.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0])); }); X.sort((u, v) => u - v); return X.length >= 2 ? [(X[0] + X[1]) / 2, y] : [Math.min(...xs), y]; };
  if (C.parcels.some(p => G.inside(inner(p.poly), f.poly))) { toast("圈到的範圍包含已加入的土地，請點別的位置"); return; }
  const no = want || f.labels.find(t => !C.parcels.some(p => p.no === t)) || f.labels[0] || `宗地${C.parcels.length + 1}`;
  const P = { no, poly: f.poly, role: "base", regArea: "", edgeLabels: edgeNeighbors(f.poly, C.cad, [...C.parcels.map(p => p.no), no]).map(x => x.label) };
  if (f.partial) P.partial = true;
  C.parcels.push(P);
  (A.added = A.added || []).push(no);
  const L = String(C.site.landnos || "").split(/[,、，\s]+/).filter(Boolean);
  if (!/^宗地/.test(no) && !L.includes(no)) { L.push(no); C.site.landnos = L.join(","); }
  A.img = null; changed(true);
  toast(`已加入地號 ${no}（圖面 ${areaTxt(f.area)}，用途「基地」，可在土地清單修改）${f.partial ? "。這筆被謄本圖框切到，只算到圖內的部分" : ""}`);
}
function addLotByNo(no) {
  const C = A.C; no = String(no || "").trim();
  if (!no) { toast("請輸入地號"); return; }
  if (C.parcels.some(p => p.no === no)) { toast(`地號 ${no} 已經在土地清單裡`); return; }
  const l = (C.cad.labels || []).find(x => x.t === no);
  if (!l) { toast(`謄本圖上找不到地號 ${no}；可直接在地圖上點那塊地`); return; }
  addLot([l.x, l.y], no);
}

function planClick(p, touch = false) {
  const C = A.C;
  if (A.mode === "addlot") { addLot(p); return; }
  if (A.mode === "select") {
    const R = A.R; if (!R || !R.bedges) return;
    const px = A.vb[2] / ($("plan").clientWidth || 600);
    // 點轉角標記：切換建物面向
    const cb = (A.cornerBadges || []).find(c => G.dist(p, c.pos) < c.r * (touch ? 1.8 : 1.3));
    if (cb) { toggleCorner(cb.key); return; }
    let best = null, bd = px * (touch ? 22 : 12);
    R.bedges.forEach(e => { const d = G.distSeg(p, e.a, e.b); if (d < bd) { bd = d; best = e; } });
    // 複選：點一下加入、再點一下取消；點空白處不清除（手機上誤觸也不會丟失選取）
    if (!best) return;
    // 弧線等連續短邊算同一組，一次選取／取消整組
    const keys = R.bedges.filter(e => e.grp === best.grp).map(e => e.key);
    A.sels = A.sels || [];
    A.sels = keys.every(k => A.sels.includes(k)) ? A.sels.filter(k => !keys.includes(k)) : [...A.sels, ...keys.filter(k => !A.sels.includes(k))];
    A.tab = "bl"; if (C.bl.mode !== "auto") C.bl.mode = "auto"; renderCase();
    return;
  }
  const q = snapPt(p, touch);
  if (A.mode === "bl" && A.cur.length >= 2 && G.dist(q, A.cur[A.cur.length - 1]) < Math.max(.5, A.vb[2] / ($("plan").clientWidth || 600) * 10)) { finishBL(); return; }   // 再點一次最後一點＝完成
  if (A.cur.length && G.dist(q, A.cur[A.cur.length - 1]) < .3) return;
  A.cur.push(q);
  if (A.mode === "bl") { const d = document.querySelector('[data-act="bl-done"]'); if (d) d.disabled = A.cur.length < 2; }
  drawPlan(); renderHint();
}

function finishBL() {
  const C = A.C; if (!C || A.mode !== "bl" || !A.cur) return;
  if (A.cur.length >= 2) C.bl.lines.push({ pts: A.cur, flip: false, type: "setback" });
  A.cur = []; changed(true);
}
document.addEventListener("keydown", e => {
  if (!A.C || A.mode !== "bl" || !A.cur || !A.cur.length || e.target.closest("input,select,textarea")) return;
  if (e.key === "Enter") { e.preventDefault(); finishBL(); }
  else if (e.key === "Escape") { A.cur = []; drawPlan(); renderHint(); }
});

// ---------- 分頁 ----------
const LIVE = {};
function renderPanel() {
  const el = $("panel"); if (!el) return;
  el.innerHTML = ({ site: tabSite, bl: tabBL, lay: tabLay, law: tabLaw, fin: tabFin, mkt: tabMkt, aer: tabAer }[A.tab] || tabSite)();
  if (A.tab === "aer") paintAerial();
  if (A.tab === "mkt") loadMarket();
}
const msgs = () => (A.R && A.R.msgs || []).map(m => `<p class="msg ${m.lv}">${esc(m.t)}</p>`).join("");

function tabSite() {
  const C = A.C, s = C.site, R = A.R;
  const lk = A.lookupMsg;
  const plans = [...PLAN_AREAS, ...(S.planAreas || []).filter(e => !PLAN_AREAS.some(p => p.name === e.name))].filter(p => p.county === s.county);
  const pa = s.zoneType !== "nonurban" ? findPlan(s.county, s.planArea, S.planAreas || []) : null;
  const zoneList = Object.keys(s.zoneType === "nonurban" ? S.zoneDefaults.nonurban : pa && Object.keys(pa.zones).length ? pa.zones : S.zoneDefaults.urban);
  return `${msgs()}
  <div class="card"><h3>地籍圖謄本${C.cad ? `<span class="tag">${esc(C.cad.file || "")}</span>` : ""}</h3>
    ${C.cad && C.cad.meta ? `<p class="note">${esc([C.cad.meta.office, C.cad.meta.date && "核發 " + C.cad.meta.date, "比例尺 1/" + C.cad.meta.scale].filter(Boolean).join("・"))}${C.cad.meta.scaleFound ? "" : "（謄本上找不到比例尺，暫以 1/500 計算）"}</p>` : `<p class="note">還沒有謄本。上傳後系統會讀出地界與地號。</p>`}
    <div class="seg"><label style="margin:0"><input type="file" id="pdfIn" accept="application/pdf" hidden><span style="display:inline-block;border:1px solid var(--line);border-radius:8px;padding:7px 12px;cursor:pointer">${C.cad ? "重新上傳謄本" : "上傳謄本 PDF"}</span></label>
    ${C.cad ? `<button data-act="addlot" ${A.mode === "addlot" ? 'aria-pressed="true"' : ""}>＋ 加入地號</button>` : ""}
    <button data-act="trace">${A.mode === "trace" ? "描繪中…" : "手動描繪基地"}</button>
    ${A.mode === "trace" ? `<button class="pri" data-act="trace-done" ${A.cur && A.cur.length >= 3 ? "" : "disabled"}>完成描繪</button><button data-act="trace-undo">取消上一點</button><button data-act="trace-cancel">取消</button>` : ""}</div>
    ${A.mode === "trace" ? `<p class="msg mid">在地圖上依序點基地的角點（會吸附到地界線端點），點完按「完成描繪」。</p>` : ""}
    ${A.mode === "addlot" ? `<div class="msg mid"><p style="margin:0 0 6px">在地圖上<b>點要加入的宗地內部</b>，系統會沿謄本地界線自動圈出整筆土地；也可以直接輸入地號：</p>
      <div class="seg"><input id="addNo" placeholder="例：131-2" inputmode="text" style="flex:1;min-width:120px"><button class="pri" data-act="addlot-no">加入</button><button data-act="addlot-done">完成</button></div></div>` : ""}
  </div>
  ${C.parcels.length ? `<div class="card"><h3>土地<span class="tag">點選用途</span></h3>
    <div class="items">${C.parcels.map((p, i) => `<div class="item parcel">
      <div class="p-no"><b>${esc(p.no)}</b><span class="note">圖面 ${areaTxt(G.area(p.poly))}${p.partial ? "・只含謄本圖框內的部分" : ""}</span></div>
      <button class="p-del warn" data-act="parcel-del" data-i="${i}" aria-label="刪除 ${esc(p.no)}">刪除</button>
      <div class="p-role"><label>用途</label><select data-f="parcel.role" data-i="${i}">${Object.entries(ROLE).map(([k, t]) => `<option value="${k}" ${p.role === k ? "selected" : ""}>${t}</option>`).join("")}</select></div>
      <div class="p-reg"><label>登記面積 m²</label><input type="number" inputmode="decimal" step="0.01" data-f="parcel.regArea" data-i="${i}" value="${esc(p.regArea)}" placeholder="謄本未載"></div>
    </div>`).join("")}</div>
    <p class="note">基地不臨路（袋地）時：把通路用的鄰地設成「購買作私設通路」或「承租作通路」，系統會檢討通路寬度，不足時從主基地讓出。購買整筆鄰地合併，請選「購買整筆併入」（謄本要一起申請該地號）。</p>
    ${R && R.ok ? `<p class="msg">基地面積 ${areaTxt(R.ownArea)}${R.roadZoneArea > 0 ? `，扣除道路退讓 ${areaTxt(R.roadZoneArea)}，計算用 ${areaTxt(R.base)}` : ""}</p>` : ""}
  </div>` : ""}
  <div class="card"><h3>地段地號<span class="tag ${s.lookup ? "auto" : ""}">${s.lookup ? "自動查得，待確認" : "手動輸入"}</span></h3>
    <div class="g2">
      <div><label>縣市</label><select data-f="site.county"><option value="">請選擇</option>${Object.keys(COUNTY_CODE).map(c => `<option ${s.county === c ? "selected" : ""}>${c}</option>`).join("")}</select></div>
      <div><label>鄉鎮市區</label><input data-f="site.town" value="${esc(s.town)}"></div>
      <div><label>地段</label><input data-f="site.section" value="${esc(s.section)}" placeholder="例：溪南段"></div>
      <div><label>地號（多筆用逗號）</label><input data-f="site.landnos" value="${esc(s.landnos)}" placeholder="例：1434"></div>
    </div>
    <div class="seg" style="margin-top:10px"><button class="pri" data-act="lookup">自動查詢位置與分區</button></div>
    ${lk ? `<div class="msg ${lk.lv}">${lk.html}</div>` : ""}
    <p class="note">目前可自動查詢：彰化縣、臺中市（縣市政府都市計畫地理資訊服務）。其他縣市請手動輸入，可到：${MANUAL_LINKS.map(([t, u]) => `<a href="${u}" target="_blank" rel="noopener">${t}</a>`).join("、")}</p>
  </div>
  <div class="card"><h3>使用分區與強度${s.confirmed ? `<span class="tag ok">已確認</span>` : `<span class="tag auto">待確認</span>`}</h3>
    <div class="seg" style="margin-bottom:8px"><button aria-pressed="${s.zoneType !== "nonurban"}" data-act="set" data-f="site.zoneType" data-v="urban">都市計畫內</button><button aria-pressed="${s.zoneType === "nonurban"}" data-act="set" data-f="site.zoneType" data-v="nonurban">非都市土地</button></div>
    <div class="g2">
      ${s.zoneType !== "nonurban" ? `<div><label>都市計畫區</label><select data-f="site.planArea"><option value="">${plans.length ? "請選擇（或下方手動輸入）" : "此縣市尚無範本"}</option>${(() => { const opt = p => `<option ${pa && pa.name === p.name ? "selected" : ""}>${esc(p.name)}</option>`, gs = [...new Set(plans.map(p => p.group || ""))]; return gs.length > 1 || gs[0] ? gs.map(g => g ? `<optgroup label="${esc(g)}">${plans.filter(p => (p.group || "") === g).map(opt).join("")}</optgroup>` : plans.filter(p => !p.group).map(opt).join("")).join("") : plans.map(opt).join(""); })()}${s.planArea && !pa ? `<option selected>${esc(s.planArea)}</option>` : ""}</select></div>` : ""}
      <div><label>${s.zoneType === "nonurban" ? "使用地類別" : "使用分區"}</label>${s.zoneType !== "nonurban" && pa && Object.keys(pa.zones).length ? `<select data-f="site.zone"><option value="">請選擇</option>${zoneList.map(z => `<option ${s.zone === z ? "selected" : ""}>${esc(z)}</option>`).join("")}${s.zone && !zoneList.includes(s.zone) ? `<option selected>${esc(s.zone)}</option>` : ""}</select>` : `<input list="zlist" data-f="site.zone" value="${esc(s.zone)}"><datalist id="zlist">${zoneList.map(z => `<option>${esc(z)}</option>`).join("")}</datalist>`}</div>
      <div><label>建蔽率 %</label><input type="number" data-f="site.bc" value="${esc(s.bc)}"></div>
      <div><label>容積率 %</label><input type="number" data-f="site.far" value="${esc(s.far)}"></div>
      <div><label>容積獎勵 %（無則 0）</label><input type="number" data-f="site.bonus" value="${esc(s.bonus)}"></div>
      <div><label>都市計畫書停車規定（每戶輛數，0＝依技術規則 §59）</label><input type="number" step="0.5" data-f="site.parkPerUnit" value="${esc(s.parkPerUnit)}"></div>
    </div>
    ${s.zoneType !== "nonurban" ? `<label style="display:flex;gap:8px;align-items:center;margin-top:10px;color:var(--ink)"><input type="checkbox" data-f="site.devArea" ${s.devArea ? "checked" : ""}>位於區段徵收／市地重劃（尚未配地）或 1,000 m² 以上整體開發地區</label>` : ""}
    ${pa ? planBox(pa, s, R) : s.zoneType !== "nonurban" ? `<p class="note">${esc(S.zoneDefaults.src)}。查詢結果僅供參考，正式依據為縣市政府核發之土地使用分區證明。</p>` : `<p class="note">${esc(S.zoneDefaults.src)}</p>`}
    <label style="display:flex;gap:8px;align-items:center;margin-top:8px;color:var(--ink)"><input type="checkbox" data-f="site.confirmed" ${s.confirmed ? "checked" : ""}>我已確認分區、建蔽率、容積率</label>
  </div>`;
}

// 土管範本摘要：適用的退縮、停車規定與疑義
function planBox(pa, s, R) {
  const ctx = R && R.planCtx || { zone: s.zone, dev: !!s.devArea, base: 0 };
  const sb = pickRule(pa.setback, ctx), pk = pickRule(pa.parking, ctx), yd = planYard(pa, s.zone);
  const z = pa.zones[s.zone];
  // 依路寬的退縮規則（臺中）：列出本分區適用的各條
  const roadRules = (pa.setback || []).filter(r => r.when && (r.when.roadMin != null || r.when.roadMax != null) && ruleApplies({ ...r, when: { ...r.when, roadMin: null, roadMax: null } }, ctx));
  const cond = r => r.when.roadMin != null ? `面臨 ${r.when.roadMin} m 以上計畫道路` : `面臨未達 ${r.when.roadMax} m 計畫道路或現有巷道`;
  return `<div class="planbox-info">
    <p class="pi-title"><b>依土管要點</b>：${esc(pa.doc)}${pa.date ? `（${esc(pa.date)}）` : ""}</p>
    <ul>
      <li>${z ? `${esc(s.zone)}：建蔽率 ${z[0]}%、容積率 ${z[1]}%` : s.zone ? `${esc(s.zone)} 不在範本內，請手動輸入建蔽率、容積率` : "請選擇使用分區"}</li>
      ${roadRules.map(r => `<li>退縮（${cond(r)}）：${r.arcade ? `騎樓或 ${r.m} m 無遮簷人行道` : `${r.m} m`}，依各道路路寬自動帶入</li>`).join("")}
      <li>退縮：${sb ? `自道路境界線 ${sb.m} m${sb.note ? `（${esc(sb.note)}）` : ""}${A.C.bl.mode === "draw" ? "；目前是手畫建築線，請把線畫在退縮後的位置，或改用「依道路推估」" : "，已自動帶入「建築線」頁道路"}` : roadRules.length ? "見上方依路寬規定" : (pa.setback || []).length ? "本基地條件不適用要點退縮規定，依建築管理自治條例" : "要點未規定，依建築管理自治條例"}</li>
      <li>停車：${pk ? (pk.free != null ? `${pk.free} m² 以下免設，超過部分每 ${pk.step} m² 1 輛，餘數超過 ${pk.remainder} m² 加 1 輛` : pk.first ? `${pk.first} m² 以下 1 部，超過每 ${pk.step} m² 加 1 部` : `每 ${pk.step} m² 1 部，餘數超過 ${pk.remainder} m² 加 1 部`) + (pk.perUnitMin ? "，且每戶至少 1 部" : "") + (pk.note ? `（${esc(pk.note)}）` : "") : "依建築技術規則第 59 條"}</li>
      ${yd && (yd.front || yd.rear) ? `<li>${[yd.front && `前院 ≥ ${yd.front} m`, yd.rear && `後院 ≥ ${yd.rear} m`].filter(Boolean).join("、")}</li>` : ""}
      ${(pa.notes || []).map(n => `<li>${esc(n)}</li>`).join("")}
    </ul>
    ${(pa.check || []).length ? `<p class="msg mid">⚠ ${pa.check.map(esc).join("；")}</p>` : ""}
    <p class="note">出處：${esc(pa.src)}。初步評估用，正式依據為縣市政府核發之土地使用分區證明與現行計畫書。</p>
  </div>`;
}

// 已選的地界依弧線分組（每組 = 一段直邊，或一整段弧線）
function selGroups() {
  const R = A.R; if (!R || !R.bedges) return [];
  const out = new Map();
  (A.sels || []).forEach(k => { const e = R.bedges.find(x => x.key === k); if (!e) return; if (!out.has(e.grp)) out.set(e.grp, []); out.get(e.grp).push(e); });
  return [...out.entries()].map(([grp, es]) => ({ grp, es, pno: es[0].pno, len: es.reduce((t, e) => t + e.len, 0), arc: es.length > 1 }));
}
function tabBL() {
  const C = A.C, R = A.R;
  const sels = (A.sels || []).map(k => R && R.bedges ? R.bedges.find(e => e.key === k) : null).filter(Boolean);
  const groups = selGroups();
  const sel = groups.length === 1 ? groups[0].es[0] : null;
  const roadOf = key => (C.roads || []).findIndex(r => (r.edgeKeys || []).includes(key));
  const labels = C.cad ? [...new Set(C.cad.labels.map(l => l.t))].sort() : [];
  let h = msgs();
  h += `<div class="card"><h3>建築線</h3>
    <div class="seg"><button aria-pressed="${C.bl.mode === "auto"}" data-act="bl-mode" data-v="auto">依道路推估</button><button aria-pressed="${C.bl.mode === "draw"}" data-act="bl-mode" data-v="draw">手畫建築線</button></div>
    <p class="note">${C.bl.mode === "auto" ? "在地圖上點選臨路的地界，設定道路種類與寬度，系統依法規推估建築線（建築法第 48 條、各縣市建築管理自治條例）。" : "在地圖上依序點起點、轉折點、終點，可畫成折線，也可畫多條；每條線外側只影響它自己長度範圍內的土地。"}</p></div>`;
  if (C.bl.mode === "auto") {
    if (sels.length) {
      const inRoad = sels.filter(e => roadOf(e.key) >= 0).length, tot = sels.reduce((t, e) => t + e.len, 0);
      h += `<div class="pop"><b>已選 ${groups.length} 段地界</b>，共長 ${f2(tot)} m
        <div class="chips">${groups.map(gp => { const e = gp.es[0], ri = roadOf(e.key), is = gp.es.map(x => x.i + 1);
          return `<span class="chip">${esc(gp.pno)} ${gp.arc ? `弧線（第 ${Math.min(...is)}～${Math.max(...is)} 邊，${gp.es.length} 小段）` : `第 ${e.i + 1} 邊`}・${f2(gp.len)} m${ri >= 0 ? `・臨 ${esc(C.roads[ri].label)}` : ""}<button data-act="sel-drop" data-k="${esc(gp.grp)}" aria-label="取消選取">×</button></span>`; }).join("")}</div>
        ${sel ? `<div style="margin-top:8px"><label>外側相鄰地號（系統判讀，可修改）</label><input list="lablist" data-f="edge.label" value="${esc(sel.label)}"><datalist id="lablist">${labels.map(l => `<option>${esc(l)}</option>`).join("")}</datalist></div>` : ""}
        <div class="seg" style="margin-top:10px">
          <button class="pri" data-act="edge-road">${groups.length > 1 ? "這幾段臨同一條路" : "這段臨路"}</button>
          ${(C.roads || []).map((r, k) => sels.every(e => roadOf(e.key) === k) ? "" : `<button data-act="edge-road" data-k="${k}">併入道路「${esc(r.label)}」</button>`).join("")}
          ${inRoad ? `<button data-act="edge-unroad">${groups.length > 1 ? "這幾段" : "這段"}不臨路</button>` : ""}
          <button data-act="sel-clear">清除選取</button></div>
        <p class="note">在地圖上可以連續點選多段地界，再點一次取消；弧線會整段一起選取。${sels.length === 1 ? "只選一段直邊時，同一個相鄰地號的其他邊會一起設定。" : ""}</p></div>`;
    } else h += `<p class="msg mid">在地圖上點選臨路的地界，可以一次點選好幾段。</p>`;
    (C.roads || []).forEach((rd, k) => {
      const info = R && R.roads ? R.roads[k] || {} : {};
      h += `<div class="card"><h3>道路：${esc(rd.label)}<span class="tag">相接 ${f2(info.frontage || 0)} m</span></h3>
        <div class="seg">${[["plan", "計畫道路"], ["existing", "現有巷道"], ["nonurban", "非都市道路"]].map(([v, t]) => `<button aria-pressed="${rd.type === v}" data-act="road-set" data-k="${k}" data-f="type" data-v="${v}">${t}</button>`).join("")}</div>
        <div class="g3" style="margin-top:8px">
          <div><label>${rd.type === "plan" ? "現況路寬 m" : "路寬 m"}</label><input type="number" step="0.1" data-f="road.width" data-k="${k}" value="${esc(rd.width)}"></div>
          ${rd.type === "plan" ? `<div><label>計畫路寬 m</label><input type="number" step="0.1" data-f="road.planWidth" data-k="${k}" value="${esc(rd.planWidth || "")}" placeholder="同現況"></div>` : ""}
          ${rd.type === "existing" ? `<div><label>巷道長度 m</label><input type="number" data-f="road.laneLength" data-k="${k}" value="${esc(rd.laneLength ?? "")}" placeholder="不知道就空白"></div>
          <div><label>出口</label><select data-f="road.exits" data-k="${k}"><option value="1" ${+rd.exits !== 2 ? "selected" : ""}>單向出口</option><option value="2" ${+rd.exits === 2 ? "selected" : ""}>雙向出口</option></select></div>
          <div><label style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-f="road.industrial" data-k="${k}" ${rd.industrial ? "checked" : ""}>位於工業區</label></div>` : ""}
          <div><label>退縮建築 m（土管／騎樓）${rd.setback == null || rd.setback === "" ? `<span class="tag auto">自動</span>` : ""}</label><input type="number" step="0.1" data-f="road.setback" data-k="${k}" value="${rd.setback == null || rd.setback === "" ? "" : esc(rd.setback)}" placeholder="${(() => { const rr = R && R.roads && R.roads[k]; return R && R.planSetback ? `依土管 ${R.planSetback.m}` : rr && rr.arcade ? `無遮簷人行道 ${rr.arcade}` : "0"; })()}"></div>
        </div>
        <p class="note">${esc(info.why || "")}${info.sb > 0 ? `　→ 推估建築線退 ${f2(info.sb)} m` : ""}</p>
        <div class="seg"><button class="warn" data-act="road-del" data-k="${k}">移除這條道路</button></div></div>`;
    });
  } else {
    h += `<div class="card"><h3>手畫建築線</h3>
      ${A.mode === "bl" ? `<p class="msg mid">畫線中：在地圖上點各點，用地圖下方的按鈕完成或結束。</p>` : `<button class="pri" data-act="mode" data-v="bl">${(C.bl.lines || []).length ? "再畫一條建築線" : "開始畫建築線"}</button>`}
      ${(R && R.sameSide || []).map(x => `<div class="msg mid" style="margin-top:10px">建築線 ${x.pair[0] + 1}、${x.pair[1] + 1} 大致平行。<b>兩條線中間是道路嗎？</b><br><button class="pri" style="margin-top:8px" data-act="line-pair" data-a="${x.pair[0]}" data-b="${x.pair[1]}" data-f="${x.flip}">是，中間是道路（不計入基地）</button></div>`).join("")}
      <div class="items" style="margin-top:10px">${(C.bl.lines || []).map((l, i) => { const P = linePts(l), len = P.slice(1).reduce((t, q, j) => t + G.dist(q, P[j]), 0);
        const mate = (R && R.linePairs || []).filter(pr => pr.includes(i)).map(pr => (pr[0] === i ? pr[1] : pr[0]) + 1);
        return `<div class="item line"><div class="l-head"><b class="l-no">${i + 1}</b><span>${f2(len)} m${P.length > 2 ? `<span class="note">・${P.length} 點・${P.length - 2} 個轉折</span>` : ""}${mate.length ? `<span class="note">・與建築線 ${mate.join("、")} 之間為道路</span>` : ""}</span><button class="l-del warn" data-act="line-del" data-i="${i}" aria-label="刪除建築線 ${i + 1}">刪除</button></div>
        <div class="seg"><button aria-pressed="${l.type !== "road"}" data-act="line-type" data-i="${i}" ${l.type !== "road" ? "disabled" : ""}>退縮建築（計入基地）</button><button aria-pressed="${l.type === "road"}" data-act="line-type" data-i="${i}" ${l.type === "road" ? "disabled" : ""}>退讓道路（不計基地）</button><button data-act="line-flip" data-i="${i}">⇄ 翻轉道路側</button></div>
        <div class="row l-sb"><label>往基地內退縮 m<span class="note">（騎樓／無遮簷人行道、土管退縮）</span>${l.sb == null || l.sb === "" ? (R && R.planSetback ? `<span class="tag auto">自動</span>` : "") : ""}</label><input type="number" step="0.05" min="0" inputmode="decimal" data-f="bl.lines.${i}.sb" value="${l.sb == null || l.sb === "" ? "" : esc(l.sb)}" placeholder="${R && R.planSetback ? `依土管 ${R.planSetback.m}` : "0（彰化臨 7 m 以上計畫道路：3.75）"}"></div></div>`; }).join("")}</div>
      ${(C.bl.lines || []).length > 1 ? `<button class="link warn" data-act="bl-clear">全部清除</button>` : ""}
      <p class="note">「退讓道路」：外側土地變成道路，不計入基地面積；「退縮建築」：仍計入基地，但不可蓋建物、不可停車。</p></div>`;
  }
  if (R && R.ok && R.bls.length > 1) {
    h += `<div class="card"><h3>主要臨路（排戶依據）</h3><select data-f="layout.main"><option value="">自動（排最多戶者）</option>${R.bls.filter(b => b.onBuild).map(b => `<option value="${esc(b.key)}" ${C.layout.main === b.key ? "selected" : ""}>${esc(b.label)}（${f2(b.frontage)} m）</option>`).join("")}</select></div>`;
  }
  return h;
}

function tabLay() {
  const C = A.C, L = C.layout, R = A.R;
  const res = R && R.res || {};
  return `${msgs()}
  <div class="card"><h3>分戶</h3>
    <div data-live="layMsg"></div>
    <div class="row"><label>配置方式</label><div class="seg">${Object.entries(PLAN).map(([k, t]) => { const on = L.plan === k || (k === "A" && ["B", "D"].includes(L.plan) && !!+L.alsoA); return `<button aria-pressed="${on}" data-act="plan-pick" data-v="${k}">${on && k !== "auto" ? "✓ " : ""}${t}</button>`; }).join("")}</div><span></span></div>
    <p class="note" style="margin:-4px 0 10px">可複選：「內通路」或「手畫通路」可再加選「沿建築線」，通路兩側排完後，建築線上剩下的段再沿建築線補排。${L.plan === "auto" && res.alsoA ? `目前自動選到：<b>${planName(res.plan, true)}</b>。` : ""}</p>
    ${R && ((R.roads || []).some(r => r.arcade > 0) || (C.bl.mode === "draw" && (C.bl.lines || []).some(l => +l.sb > 0) && (S.counties[C.site.county] || {}).arcade)) && !(R.planSetback) ? `<div class="row"><label>臨路退縮</label><div class="seg"><button aria-pressed="${L.arcadeType !== "arcade"}" data-act="set" data-f="layout.arcadeType" data-v="walk">無遮簷人行道</button><button aria-pressed="${L.arcadeType === "arcade"}" data-act="set" data-f="layout.arcadeType" data-v="arcade">騎樓</button></div><span></span></div>
    <p class="note" style="margin:-4px 0 10px">${L.arcadeType === "arcade" ? `騎樓：一樓前段為騎樓、後面直接是建物，沿騎樓的戶只能設<b>室內車位或不設</b>（其他戶依下方選的車位）；二樓以上蓋到建築線（圖上虛線框）。每戶建築面積已含騎樓；一樓騎樓不計樓地板與容積，但計入營造成本。` : "無遮簷人行道：退縮帶留空，建物從退縮線後面開始。"}</p>` : ""}
    ${L.plan === "D" ? `<div class="pop"><b>手畫私設通路</b>：依序點通路中心線（起點在建築線上，或接在另一條通路上），可轉折、可畫多條。
      <div class="seg" style="margin-top:8px"><button aria-pressed="${A.mode === "path"}" data-act="path-new">新增一條通路</button><button data-act="path-done" ${A.mode === "path" && A.cur && A.cur.length >= 2 ? "" : "disabled"}>完成這條</button><button data-act="path-undo">取消上一點</button><button class="warn" data-act="path-clear">清除通路</button></div>
      <table style="margin-top:6px"><tbody>${(L.paths || []).map((pp, i) => { const pi = (R && R.pathInfo || [])[i] || {}; const n = pathNormal(pp), up = arrowOf(n), dn = arrowOf([-n[0], -n[1]]);
        return `<tr><td><b>通路 ${i + 1}</b></td><td class="n">${f2(pi.len)} m${R && R.res && R.res.trim && R.res.trim[i] > .05 ? `<br><small class="mid">超出基地 ${f2(R.res.trim[i])} m 已截掉</small>` : ""}</td><td>${pi.conn ? `<span class="ok">接${esc(pi.conn)}</span>` : `<span class="ng">未連接</span>`}</td><td><button class="warn" data-act="path-del" data-i="${i}">刪除</button></td></tr>
        <tr class="sub"><td colspan="4"><div class="nudge"><span>平移</span>${[[1, .5], [1, .1], [-1, .1], [-1, .5]].map(([sg, d]) => `<button data-act="path-nudge" data-i="${i}" data-d="${sg * d}" aria-label="通路 ${i + 1} 往${sg > 0 ? up.t : dn.t}移 ${d} m">${sg > 0 ? up.a : dn.a} ${d}</button>`).join("")}</div></td></tr>`; }).join("")}</tbody></table>
      ${R && R.res && R.res.plan === "D" && (R.res.corners || []).length ? `<div class="corners"><b>轉角建物面向</b><p class="note" style="margin:2px 0 8px">通路轉角內側的那幾戶，可選擇面向哪一條通路。也可以直接點地圖上的藍色圓形標記切換，箭頭指的就是轉角戶面對的通路。</p>
        ${R.res.corners.map((c, i) => { const fb = (L.cornerFace || {})[c.key] === "b", la = c.junction ? `通路 ${c.a.pi + 1}` : `通路 ${c.a.pi + 1} 第 ${c.a.si + 1} 段`, lb = c.junction ? `通路 ${c.b.pi + 1}` : `通路 ${c.b.pi + 1} 第 ${c.b.si + 1} 段`;
          return `<div class="row"><label>轉角 ${i + 1}</label><div class="seg"><button aria-pressed="${!fb}" data-act="corner" data-k="${c.key}" data-v="a">${arrowOf(G.mul(c.dirB, -1)).a} 面向${la}</button><button aria-pressed="${fb}" data-act="corner" data-k="${c.key}" data-v="b">${arrowOf(G.mul(c.dirA, -1)).a} 面向${lb}</button></div><span></span></div>`; }).join("")}</div>` : ""}
      ${(L.paths || []).length ? `<button class="pri" data-act="path-opt" style="margin-top:8px">自動微調通路位置（找戶數最多）</button>
      <p class="note">手畫的位置差幾十公分，就可能少排一整排。可用箭頭逐次平移 0.1／0.5 m，或按「自動微調」：每條通路前後各試 3 m，找戶數最多、移動最少的位置。起點會沿通路方向重新接回建築線（或另一條通路）。</p>` : ""}</div>` : ""}
    ${R && ((R.roads || []).some(r => r.arcade > 0) || (C.bl.mode === "draw" && (C.bl.lines || []).some(l => +l.sb > 0) && (S.counties[C.site.county] || {}).arcade)) && !(R.planSetback) && L.arcadeType === "arcade" ? `<div class="row"><label>騎樓戶車位</label><div class="seg"><button aria-pressed="${L.arcPark !== "none"}" data-act="set" data-f="layout.arcPark" data-v="auto">室內（放不下就不設）</button><button aria-pressed="${L.arcPark === "none"}" data-act="set" data-f="layout.arcPark" data-v="none">不設車位</button></div><span></span></div>
    <div class="row"><label>騎樓戶面寬<br>${+L.arcW > 0 ? `<button class="linkbtn" data-act="set" data-f="layout.arcW" data-v="">改回同一般戶</button>` : `<span class="note">（同一般戶）</span>`}</label><input type="range" min="${S.unit.wMin}" max="${Math.max(S.unit.wMax, 10)}" step="0.1" data-f="layout.arcW" value="${+L.arcW > 0 ? L.arcW : L.w}"><output data-live="arcW"></output></div>
    ${R.arcA ? `<p class="note" style="margin:-4px 0 10px">${(() => { const au = R.units.filter(u => u.arc), np = au.filter(u => !u.cars).length, inn = au.length - np; return `沿騎樓 ${au.length} 戶：${inn ? `${inn} 戶一樓室內車位` : ""}${inn && np ? "、" : ""}${np ? `${np} 戶不設車位` : ""}${np && L.arcPark !== "none" && R.arcShort ? `（騎樓後面建物只剩 ${f2(R.arcBehind)} m 深，放不下室內車位 ${f2(S.stall.l)} m）` : ""}。`; })()}</p>` : ""}` : ""}
    ${L.unitMode === "count" ? `<div class="row"><label>戶數</label><input type="number" min="1" data-f="layout.count" value="${esc(L.count)}"><output data-live="countW"></output></div>` : `<div class="row"><label>每戶面寬</label><input type="range" min="${S.unit.wMin}" max="${S.unit.wMax}" step="0.1" data-f="layout.w" value="${L.w}"><output data-live="w"></output></div>`}
    <div class="row"><label>每戶建築面積</label><input type="range" min="28" max="80" step="1" data-f="layout.foot" value="${L.foot}"><output data-live="foot"></output></div>
    <div class="row"><label>樓層</label><div class="seg">${[3, 4, 5].map(n => `<button aria-pressed="${+L.floors === n}" data-act="set" data-f="layout.floors" data-v="${n}">${n} 層</button>`).join("")}</div><span></span></div>
    <div class="row"><label>車位</label><div class="seg"><button aria-pressed="${L.park === "auto"}" data-act="set" data-f="layout.park" data-v="auto">自動</button>${Object.entries(PARK).map(([k, p]) => `<button aria-pressed="${L.park === k}" data-act="set" data-f="layout.park" data-v="${k}">${p.label}</button>`).join("")}</div><span></span></div>
    <details class="adv" ${A.advOpen ? "open" : ""}><summary><b>進階設定</b><span class="note">${[L.unitMode === "count" ? `指定 ${L.count} 戶` : "指定面寬", (L.anchor || "rear") === "rear" ? "保留前院" : "緊接車位", L.allLines != null && !+L.allLines ? "只沿主要臨路" : "全部建築線", `後側 ${f2(L.rear)} m`, +L.pw > 0 ? `通路 ${L.pw} m` : "", +L.balcony > 0 ? `陽臺 ${L.balcony} m²` : ""].filter(Boolean).join("・")}</span></summary>
    <div class="row"><label>分戶方式</label><div class="seg"><button aria-pressed="${L.unitMode !== "count"}" data-act="set" data-f="layout.unitMode" data-v="width">指定面寬</button><button aria-pressed="${L.unitMode === "count"}" data-act="set" data-f="layout.unitMode" data-v="count">指定戶數</button></div><span></span></div>
    <div class="row"><label>建物位置</label><div class="seg"><button aria-pressed="${(L.anchor || "rear") === "rear"}" data-act="set" data-f="layout.anchor" data-v="rear">從後側地界生成（保留前院）</button><button aria-pressed="${L.anchor === "front"}" data-act="set" data-f="layout.anchor" data-v="front">緊接車位</button></div><span></span></div>
    <div class="row"><label>排戶的建築線</label><div class="seg"><button aria-pressed="${L.allLines == null || !!+L.allLines}" data-act="set" data-f="layout.allLines" data-v="1">全部建築線</button><button aria-pressed="${L.allLines != null && !+L.allLines}" data-act="set" data-f="layout.allLines" data-v="0">只有主要臨路</button></div><span></span></div>
    <div class="g3">
      <div><label>後側距地界 m</label><input type="number" step="0.1" min="0" data-f="layout.rear" value="${esc(L.rear)}"></div>
      ${(L.anchor || "rear") === "rear" ? `<div><label>前院最小深度 m</label><input type="number" step="0.5" min="0" data-f="layout.yardMin" value="${esc(L.yardMin ?? 2)}"></div>
      <div><label>前院最大深度 m（空白＝不限）</label><input type="number" step="0.5" min="0" data-f="layout.yardMax" value="${+L.yardMax > 0 ? L.yardMax : ""}" placeholder="不限"></div>` : ""}
      <div><label>私設通路寬度 m（空白＝依法規）</label><input type="number" step="0.5" min="0" data-f="layout.pw" value="${+L.pw > 0 ? L.pw : ""}" placeholder="自動"></div>
      <div><label>陽臺 m²／層／戶</label><input type="number" step="0.5" min="0" data-f="layout.balcony" value="${esc(L.balcony || 0)}"></div>
    </div>
    </details>
  </div>
  ${savedCard()}
  <div class="card"><h3>方案比較</h3>
    <p class="note">系統用每種配置方式（沿建築線、內通路${(A.C.layout.paths || []).length ? "、手畫通路" : ""}）× 車位方式 × 面寬（${S.unit.wMin}～${S.unit.wMax} m 取樣）× 3／4 層試排，依「法規全部符合 → 利潤」排序；每種配置方式至少列出最好的 2 個。</p>
    <button class="pri" data-act="opts" ${A.optsBusy ? "disabled" : ""}>${A.optsBusy ? "計算中…" : "產生方案比較"}</button>
    <div id="opts">${optsTable()}</div>
  </div>`;
}
LIVE.w = () => `${(+A.C.layout.w).toFixed(1)} m`;
LIVE.arcW = () => `${(+A.C.layout.arcW > 0 ? +A.C.layout.arcW : +A.C.layout.w).toFixed(1)} m`;
LIVE.foot = () => `${A.C.layout.foot} m²`;
LIVE.countW = () => A.R && A.R.res && A.R.res.w ? `面寬 ${(+A.R.res.w).toFixed(1)} m` : "";
LIVE.layMsg = () => {
  const R = A.R, L = A.C.layout; if (!R || !R.ok) return "";
  const U = R.units, res = R.res || {};
  if (!U.length && R.hasArcade && R.arcBehind < 1) return `<p class="msg bad">排不下：騎樓深 ${f2(+L.foot / +L.w - R.arcBehind)} m 含在每戶建築面積內，騎樓後面的建物只剩 ${f2(R.arcBehind)} m 深。請加大每戶建築面積、縮小面寬，或改選「無遮簷人行道」。</p>`;
  if (!U.length) return `<p class="msg bad">排不下：每戶需深 ${f2(+L.foot / +L.w + Math.max(S.stall.l, (L.anchor || "rear") === "rear" ? +(L.yardMin ?? 2) : 0) + +L.rear)} m 以上（前院＋建物＋後側退距）。可縮小每戶面積、改一樓室內停車，或調整建築線／通路。</p>`;
  const ind = U[0].indoor, left = +L.foot - U[0].cars * S.stall.w * S.stall.l;
  return `<p class="msg ${res.mode === "two" ? "" : "mid"}">排出 <b>${U.length} 戶</b>（${planName(res.plan, res.alsoA)}${res.nLine ? `，其中沿建築線 ${res.nLine} 戶` : ""}），${PARK[res.mode] ? PARK[res.mode].label : ""}，${(L.anchor || "rear") === "rear" ? `建物從後側地界（退 ${f2(L.rear)} m）往通路生成，前院深 <b>${f2(Math.min(...U.map(u => u.yard)))}～${f2(Math.max(...U.map(u => u.yard)))} m</b>` : `每戶深 ${f2(U[0].d)} m`}，建物深 ${f2(+L.foot / +L.w)} m${R.arcA ? `${(() => { const wA = +L.arcW > 0 ? +L.arcW : +L.w; return `；騎樓戶面寬 ${f2(wA)} m、建物深 ${f2(+L.foot / wA)} m（含騎樓 ${f2(Math.max(...R.bls.map(b => b.arcade || 0)))} m）`; })()}` : ""}。
    <br>總建坪 <b>${f2(ping(R.floorTotal))} 坪</b>（${f2(R.floorTotal)} m²）＝ 每戶 ${f2(ping(R.floorTotal / U.length))} 坪 × ${U.length} 戶（建築面積 ${f2(+L.foot)} m²${+L.balcony ? `＋陽臺 ${f2(+L.balcony)} m²` : ""} × ${L.floors} 層）。${R.arcA ? `<br>其中 <b>${U.filter(u => u.arc).length} 戶有騎樓</b>，一樓騎樓共 ${f2(R.arcA)} m²：含在每戶建築面積內；不計總建坪與容積，計入營造面積。` : ""}
    ${res.extra - (res.nLine || 0) > 0 ? `<br>其中 <b>${res.extra - (res.nLine || 0)} 戶</b>沿其他建築線排列（主要臨路以外）。` : ""}
    ${res.nA != null && res.nB != null ? `<br>同條件下：沿建築線 ${res.nA} 戶、內通路 ${res.nB} 戶。` : ""}
    ${R.W ? `<br>私設通路寬 ${R.W} m、長 ${f2(R.L)} m${R.pathArea ? `，約 ${areaTxt(R.pathArea)}` : ""}。` : ""}
    ${ind ? `<br>一樓扣除車位後室內約剩 <b>${f2(left)} m²</b>。` : ""}
    ${A.C.layout.unitMode === "count" && U.length < +L.count ? `<br><span class="ng">只排得下 ${U.length} 戶</span>` : ""}</p>`;
};
// ---------- 已存的配置方案（同一案件內存多個「配置」分頁的設定，隨時切換回來看） ----------
const clone = o => JSON.parse(JSON.stringify(o));
const sameLay = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const SV_MEMO = new Map();
function savedCalc(L) {
  const k = A.C.id + "|" + A.C.updated + "|" + JSON.stringify(L);
  if (!SV_MEMO.has(k)) { if (SV_MEMO.size > 40) SV_MEMO.clear(); try { SV_MEMO.set(k, compute({ ...A.C, layout: clone(L) }, S)); } catch { SV_MEMO.set(k, null); } }
  return SV_MEMO.get(k);
}
function miniPlan(R, id) {
  const P = A.C.parcels.filter(p => p.role !== "ignore");
  if (!P.length) return "";
  const [x0, y0, x1, y1] = G.bbox(P.flatMap(p => p.poly)), m = Math.max(x1 - x0, y1 - y0) * .04 + 1;
  const pt = p => `${(+p[0]).toFixed(1)},${(+p[1]).toFixed(1)}`, pg = (Q, a) => `<polygon points="${Q.map(pt).join(" ")}" ${a}/>`;
  const sw = Math.max(x1 - x0, y1 - y0) / 160;
  let s = `<defs><clipPath id="${id}">${P.map(p => pg(p.poly, "")).join("")}</clipPath></defs>`;
  s += P.map(p => pg(p.poly, `fill="color-mix(in srgb,var(--grn) 7%,transparent)" stroke="none"`)).join("");
  if (R && R.ok) {
    s += `<g clip-path="url(#${id})">${R.zones.filter(z => ["road", "access", "path"].includes(z.type)).map(z => pg(z.poly, `fill="color-mix(in srgb,var(--yel) 65%,transparent)" stroke="none"`)).join("")}</g>`;
    s += R.units.map(u => pg(u.bld, `fill="color-mix(in srgb,var(--blu) 25%,transparent)" stroke="var(--blu)" stroke-width="${sw}"`)).join("");
  }
  s += P.map(p => pg(p.poly, `fill="none" stroke="var(--grn)" stroke-width="${sw * 1.6}" stroke-linejoin="round"`)).join("");
  return `<svg class="sv-mini" viewBox="${x0 - m} ${y0 - m} ${x1 - x0 + 2 * m} ${y1 - y0 + 2 * m}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${s}</svg>`;
}
function savedStats(R, L) {
  if (!R || !R.ok || !R.n) return `<p class="note">排不下</p>`;
  const fin = R.fin || {}, mid = fin.cost != null ? (fin.profitLo + fin.profitHi) / 2 : null, bad = R.checks.filter(c => c.ok === false).length;
  const w = R.res && R.res.w ? +R.res.w : +L.w;
  return `<dl class="o-stats"><div><dt>戶數</dt><dd>${R.n} 戶</dd></div><div><dt>總建坪</dt><dd>${f2(ping(R.floorTotal))} 坪</dd></div><div><dt>面寬</dt><dd>${f2(w)} m</dd></div><div><dt>樓層</dt><dd>${L.floors} 層</dd></div><div><dt>利潤中位</dt><dd${mid < 0 ? ' class="ng"' : ""}>${mid == null ? "—" : f0(mid) + " 萬"}</dd></div><div><dt>法規</dt><dd>${bad ? `<span class="ng">${bad} 項不符</span>` : "符合"}</dd></div></dl>
    <p class="note">${esc(planName(R.res.plan, R.res.alsoA).replace(/（.*）/, ""))}・${PARK[R.res.mode] ? esc(PARK[R.res.mode].label) : ""}</p>`;
}
function savedCard() {
  const C = A.C, list = C.saved || [], cur = C.layout;
  const prev = C.savedPrev && !list.some(v => sameLay(v.layout, C.savedPrev.layout)) && !sameLay(C.savedPrev.layout, cur) ? C.savedPrev : null;
  const isSaved = list.some(v => sameLay(v.layout, cur));
  return `<div class="card"><h3>已存的配置方案${list.length ? `（${list.length}）` : ""}</h3>
    <p class="note">把目前「配置」分頁的設定（配置方式、面寬、樓層、車位、手畫通路等）存起來，改出下一個方案後可以切換回來比較。數字用目前的基地、建築線與財務設定即時計算。</p>
    <button class="pri" data-act="sv-add" ${isSaved ? "disabled" : ""}>${isSaved ? "目前的配置已存過" : "＋ 把目前配置存成新方案"}</button>
    ${prev ? `<p class="msg mid">切換前的配置還沒存（${esc(localTime(prev.at))}）：<button data-act="sv-back">切回去</button> <button data-act="sv-keep">存成方案</button></p>` : ""}
    ${list.length ? `<ol class="opts saved">${list.map((v, i) => { const on = sameLay(v.layout, cur), R = savedCalc(v.layout); return `<li class="opt${on ? " best" : ""}">
      <div class="sv-top">${miniPlan(R, "svc" + i)}<div class="sv-body">
        <div class="sv-name"><input class="sv-name-in" data-i="${i}" value="${esc(v.name)}" aria-label="方案名稱">${on ? `<span class="tag ok">目前</span>` : ""}</div>
        <p class="note">存於 ${esc(localTime(v.at))}</p>
        ${savedStats(R, v.layout)}</div></div>
      <div class="sv-acts">${on ? "" : `<button class="pri" data-act="sv-load" data-i="${i}">切換到這個方案</button>`}${on ? "" : `<button data-act="sv-update" data-i="${i}">用目前配置覆蓋</button>`}<button class="warn" data-act="sv-del" data-i="${i}">刪除</button></div></li>`; }).join("")}</ol>` : ""}
  </div>`;
}

function optsTable() {
  if (!A.opts) return "";
  if (!A.opts.length) return `<p class="note">沒有排得下的方案。</p>`;
  // 一個方案一張卡片：標題＋利潤／關鍵數字／套用，手機上不必左右捲動
  return `<ol class="opts">${A.opts.map((o, i) => `<li class="opt${i === 0 ? " best" : ""}">
    <div class="o-head"><span class="o-rank">${i + 1}</span><div class="o-title"><b>${planName(o.plan, o.alsoA).replace(/（.*）/, "")}</b><span>${esc(PARK[o.park].label)}</span>${o.okAll ? "" : `<span class="ng">法規不符</span>`}</div>
      <div class="o-profit"><small>利潤中位</small><b>${f0(o.profit)} 萬</b></div></div>
    <dl class="o-stats"><div><dt>戶數</dt><dd>${o.n} 戶</dd></div><div><dt>面寬</dt><dd>${o.w} m</dd></div><div><dt>樓層</dt><dd>${o.floors} 層</dd></div><div><dt>每戶</dt><dd>${f2(o.perPing)} 坪</dd></div><div><dt>建蔽</dt><dd>${f2(o.cover)}%</dd></div><div><dt>容積</dt><dd>${f2(o.farPct)}%</dd></div></dl>
    <button data-act="opt-apply" data-i="${i}">套用這個方案</button></li>`).join("")}</ol>`;
}

function tabLaw() {
  const R = A.R; if (!R || !R.ok) return msgs();
  const ok = v => v === null ? `<span class="tbd">待查</span>` : v ? `<span class="ok">符合</span>` : `<span class="ng">不符</span>`;
  return `${msgs()}<div class="card"><h3>法規檢討<span class="tag">預設值查核 ${esc(S.checkedAt)}</span></h3>
    <div class="scroll"><table class="stack"><thead><tr><th>項目</th><th>法規</th><th>設計</th><th>結果</th></tr></thead><tbody>
    ${R.checks.map(c => `<tr><td class="it">${esc(c.item)}<div class="note">${esc(c.src || "")}</div></td><td data-l="法規">${esc(c.law)}</td><td data-l="設計">${esc(c.design)}</td><td class="res">${ok(c.ok)}</td></tr>`).join("")}
    </tbody></table></div>
    <p class="note">⚠ 表示預設值待核對（見設定頁）。建築線為推估，須申請建築線指示（定）圖確認。初步評估，實際以主管機關核定為準。</p></div>
    <div class="card"><h3>面積</h3><table><tbody>
      <tr><td>土地面積（圖面）</td><td class="n">${areaTxt(R.ownArea)}</td></tr>
      ${R.roadZoneArea ? `<tr><td>道路退讓（不計入基地）</td><td class="n">−${areaTxt(R.roadZoneArea)}</td></tr>` : ""}
      <tr><td><b>計算用基地面積</b></td><td class="n"><b>${areaTxt(R.base)}</b></td></tr>
      ${R.setbackArea ? `<tr><td>退縮建築區（計入基地）</td><td class="n">${areaTxt(R.setbackArea)}</td></tr>` : ""}
      ${R.pathArea ? `<tr><td>私設通路</td><td class="n">${areaTxt(R.pathArea)}</td></tr>` : ""}
      <tr><td>建築面積</td><td class="n">${areaTxt(R.bldA)}</td></tr>
      <tr><td>總樓地板（含陽臺）</td><td class="n">${areaTxt(R.floorTotal)}</td></tr>
      <tr><td>容積樓地板</td><td class="n">${areaTxt(R.farFloor)}</td></tr>
    </tbody></table></div>`;
}

function tabFin() {
  const C = A.C, F = C.finance, R = A.R;
  const fin = R && R.fin;
  return `<div class="card"><h3>成本項目<span class="tag">可新增、刪除、改名</span></h3>
    <div class="costs">
    ${F.items.map((it, i) => `<div class="cost">
      <div class="c-name"><label>項目</label><input data-f="fin.name" data-i="${i}" value="${esc(it.name)}"></div>
      <div class="c-amt"><label>金額</label><b data-live="fin${i}">${fin ? f0(fin.rows[i] && fin.rows[i].value) + " 萬" : ""}</b></div>
      <div class="c-fx" data-live="finFx${i}">${costFx(fin && fin.rows[i])}</div>
      <button class="c-del warn" data-act="fin-del" data-i="${i}" aria-label="刪除 ${esc(it.name)}">刪除</button>
      <div class="c-meth"><label>算法</label><select data-f="fin.method" data-i="${i}"><option value="area" ${it.method === "area" ? "selected" : ""}>坪數 × 單價</option><option value="pct" ${it.method === "pct" ? "selected" : ""}>某項目的 %</option><option value="fixed" ${it.method === "fixed" ? "selected" : ""}>直接輸入金額</option></select></div>
      ${it.method === "area" ? `<div class="c-p1"><label>坪數依據</label><select data-f="fin.basis" data-i="${i}"><option value="land" ${it.basis !== "floor" ? "selected" : ""}>土地坪數</option><option value="floor" ${it.basis === "floor" ? "selected" : ""}>總樓地板坪數</option></select></div><div class="c-p2"><label>單價（萬／坪）</label><input type="number" inputmode="decimal" step="0.1" data-f="fin.unit" data-i="${i}" value="${esc(it.unit)}"></div>`
        : it.method === "pct" ? `<div class="c-p1"><label>依據項目</label><select data-f="fin.of" data-i="${i}">${F.items.filter(x => x.method !== "pct").map(x => `<option value="${x.id}" ${it.of === x.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></div><div class="c-p2"><label>百分比（%）</label><input type="number" inputmode="decimal" step="0.5" data-f="fin.pct" data-i="${i}" value="${esc(it.pct)}"></div>`
        : `<div class="c-p1 wide"><label>金額（萬）</label><input type="number" inputmode="decimal" data-f="fin.amount" data-i="${i}" value="${esc(it.amount || 0)}"></div>`}
    </div>`).join("")}
    </div>
    <div class="seg" style="margin-top:8px"><button data-act="fin-add">新增項目</button>${C.parcels.some(p => p.role === "access-buy") ? `<button data-act="fin-add-pocket" data-v="buy">加入通路土地取得費</button>` : ""}${C.parcels.some(p => p.role === "access-rent") ? `<button data-act="fin-add-pocket" data-v="rent">加入通路租金</button>` : ""}</div>
    <p class="note">單價單位：萬元／坪；金額單位：萬元。</p></div>
  <div class="card"><h3>售價</h3>
    <div class="seg"><button aria-pressed="${F.price.mode === "unit"}" data-act="set" data-f="finance.price.mode" data-v="unit">每戶總價</button><button aria-pressed="${F.price.mode === "ping"}" data-act="set" data-f="finance.price.mode" data-v="ping">每坪單價</button></div>
    <div class="g2" style="margin-top:8px"><div><label>下限（${F.price.mode === "ping" ? "萬／坪" : "萬／戶"}）</label><input type="number" data-f="finance.price.lo" value="${esc(F.price.lo)}"></div><div><label>上限（${F.price.mode === "ping" ? "萬／坪" : "萬／戶"}）</label><input type="number" data-f="finance.price.hi" value="${esc(F.price.hi)}"></div></div>
  </div>
  <div class="card"><h3>結果</h3><div data-live="finRes"></div></div>`;
}
LIVE.finRes = () => {
  const R = A.R; if (!R || !R.ok || !R.fin) return "";
  const f = R.fin, n = R.n, pr = A.C.finance.price;
  return `<table><tbody>
    <tr><td>總成本</td><td class="n">${f0(f.cost)} 萬<div class="fx">${f.rows.map(r => `${esc(r.name)} ${f0(r.value)}`).join(" ＋ ")}</div></td></tr>
    <tr><td>每戶成本</td><td class="n">${f0(f.perUnitCost)} 萬<div class="fx">${f0(f.cost)} 萬 ÷ ${n} 戶；每戶約 ${f2(f.perUnitPing)} 坪</div></td></tr>
    <tr><td>銷售總額</td><td class="n">${f0(f.lo)}～${f0(f.hi)} 萬<div class="fx">${pr.mode === "ping" ? `${n} 戶 × ${f2(f.perUnitPing)} 坪 × ${f2(pr.lo)}～${f2(pr.hi)} 萬／坪` : `${n} 戶 × ${f0(pr.lo)}～${f0(pr.hi)} 萬／戶`}</div></td></tr>
    <tr><td><b>總利潤</b></td><td class="n"><b class="${f.profitLo < 0 ? "ng" : ""}">${f0(f.profitLo)}～${f0(f.profitHi)} 萬</b><div class="fx">銷售總額 − 總成本 ${f0(f.cost)} 萬</div></td></tr>
    <tr><td>每戶利潤</td><td class="n">${n ? `${f0(f.profitLo / n)}～${f0(f.profitHi / n)} 萬<div class="fx">總利潤 ÷ ${n} 戶</div>` : "—"}</td></tr></tbody></table>`;
};
for (let i = 0; i < 30; i++) {
  LIVE["fin" + i] = () => { const r = A.R && A.R.fin && A.R.fin.rows[i]; return r ? f0(r.value) + " 萬" : ""; };
  LIVE["finFx" + i] = () => costFx(A.R && A.R.fin && A.R.fin.rows[i]);
}
// 成本項目的計算式，例：土地 351.91 坪 × 10 萬／坪 ＝ 3,519 萬
function costFx(r) {
  if (!r || !r.fx) return "";
  const x = r.fx, eq = ` ＝ <b>${f0(r.value)} 萬</b>`;
  if (x.kind === "area") return `${x.qtyName} ${f2(x.qty)} 坪 × ${f2(x.unit)} 萬／坪${eq}`;
  if (x.kind === "pct") return `${esc(x.refName)} ${f0(x.refVal)} 萬 × ${x.pct}%${eq}`;
  return `直接輸入${eq}`;
}

// ---------- 行情 ----------
function tabMkt() {
  const C = A.C, code = COUNTY_CODE[C.site.county];
  return `<div class="card"><h3>周邊行情<span class="tag">內政部實價登錄</span></h3>
    <div class="g2"><div><label>鄉鎮市區</label><input data-f="site.town" value="${esc(C.site.town)}"></div><div><label>臨路路名（同路段優先，例：溪南街）</label><input data-f="site.road" value="${esc(C.site.road || "")}"></div></div>
    <div id="mktBody">${code ? `<p class="note">載入中…</p>` : `<p class="msg mid">請先在「基地」頁選擇縣市。</p>`}</div></div>
    <div class="card"><h3>手動新增（新建案開價等）</h3>
      <ul class="deals">${(C.market.manual || []).map((m, i) => `<li class="deal"><div class="d-body">
        <div class="d-top"><b class="d-name">${esc(m.name)}</b><b class="d-total">${f0(m.total)} 萬</b></div>
        ${m.unit || m.note ? `<div class="d-addr">${m.unit ? `${f2(m.unit)} 萬/坪` : ""}${m.unit && m.note ? "・" : ""}${esc(m.note || "")}</div>` : ""}
        <button class="link warn" data-act="mk-del" data-i="${i}">刪除</button></div></li>`).join("")}</ul>
      <div class="g3" style="margin-top:8px"><div><label>名稱／地址</label><input id="mkName"></div><div><label>總價（萬）</label><input id="mkTotal" type="number"></div><div><label>單價（萬／坪）</label><input id="mkUnit" type="number" step="0.01"></div></div>
      <div style="margin-top:8px"><label>備註（例：開價、含車位、有增建）</label><input id="mkNote"></div>
      <button style="margin-top:8px" data-act="mk-add">加入</button>
      <p class="note">591 等民間網站不自動抓取，開價請在這裡手動輸入。</p></div>`;
}
// ---------- 匯出評估資料（給簡報系統） ----------
// 匯出資料（JSON 與報告共用）：載入行情、擷取配置圖
async function gatherExport() {
  const C = A.C, R = A.R; if (!C || !R) return null;
  const code = COUNTY_CODE[C.site.county];
  if (code && !(code in A.mk)) {
    try { const r = await fetch(`data/plvr/${code}.json`, { cache: "no-cache" }); A.mk[code] = r.ok ? await r.json() : null; } catch { A.mk[code] = null; }
  }
  let planSvg = null;
  const svg = $("plan");
  if (svg && C.parcels.length) {
    const keep = { vb: A.vb, mode: A.mode };
    A.vb = fitBox(); A.mode = "print"; drawPlan();   // print：不畫轉角標記等操作用元件
    try { planSvg = standaloneSvg(svg); } catch { planSvg = null; }
    A.vb = keep.vb; A.mode = keep.mode; drawPlan();
  }
  try { return buildExport(C, R, S, { marketData: code ? A.mk[code] : null, planSvg, url: location.href.split("#")[0].split("?")[0] }); }
  catch (err) { console.error(err); return null; }
}
// ---------- 評估報告（A4，列印或存成 PDF） ----------
async function openReport() {
  const C = A.C; if (!C || !A.R) return;
  if (!A.R.ok) { toast("請先完成基地與建築線，才能產出報告"); return; }
  toast("報告產生中…");
  const D = await gatherExport();
  if (!D) { toast("報告產生失敗：資料不完整，請先完成基地與配置"); return; }
  // 報告中的配置圖：不要固定寬高，隨版面縮放
  if (D.images && D.images.planSvg) D.images.planSvg = D.images.planSvg.replace(/\swidth="\d+"\sheight="\d+"/, "");
  // 報告裡的圖另用一組 id：列印時畫面上的地圖會隱藏，共用 id 的裁切範圍會失效（通路會畫出地界外）
  if (D.images && D.images.planSvg) D.images.planSvg = D.images.planSvg.replace(/id="(cpAll|hatch)"/g, 'id="rp-$1"').replace(/url\(#(cpAll|hatch)\)/g, "url(#rp-$1)");
  if (!$("reportCss")) { const st = document.createElement("style"); st.id = "reportCss"; st.textContent = REPORT_CSS; document.head.appendChild(st); }
  let box = $("report");
  if (!box) { box = document.createElement("div"); box.id = "report"; box.setAttribute("role", "dialog"); box.setAttribute("aria-label", "評估報告"); document.body.appendChild(box); }
  const d = new Date(), ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  box.dataset.title = `評估報告_${String(C.name || "未命名").replace(/[\\/:*?"<>|]/g, "_")}_${ymd}`;
  box.innerHTML = `<div class="rp-bar"><button class="pri" data-act="report-print">列印／存成 PDF</button><button data-act="report-close">關閉</button><span>列印視窗的「目的地」選「另存為 PDF」即可存檔</span></div>${reportHtml(D, { url: D.app.url })}`;
  box.hidden = false; box.scrollTop = 0; document.body.classList.add("rp-open");
}
function printReport() {
  const box = $("report"); if (!box) return;
  const t = document.title; document.title = box.dataset.title || t;   // 存 PDF 時的預設檔名
  document.body.classList.add("printing");
  const done = () => { document.body.classList.remove("printing"); document.title = t; window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  try { window.print(); } catch (e) { toast("這個視窗不能列印，請在正式網站使用"); }
  setTimeout(done, 60000);
}
async function exportJson() {
  const C = A.C, R = A.R; if (!C || !R) return;
  const code = COUNTY_CODE[C.site.county];
  if (code && !(code in A.mk)) {
    try { const r = await fetch(`data/plvr/${code}.json`, { cache: "no-cache" }); A.mk[code] = r.ok ? await r.json() : null; } catch { A.mk[code] = null; }
  }
  // 配置圖：暫時切到整塊基地的視角、一般模式，畫完再還原
  let planSvg = null;
  const svg = $("plan");
  if (svg && C.parcels.length) {
    const keep = { vb: A.vb, mode: A.mode };
    A.vb = fitBox(); A.mode = "select"; drawPlan();
    try { planSvg = standaloneSvg(svg); } catch { planSvg = null; }
    A.vb = keep.vb; A.mode = keep.mode; drawPlan();
  }
  let data;
  try { data = buildExport(C, R, S, { marketData: code ? A.mk[code] : null, planSvg, url: location.href.split("#")[0] }); }
  catch (err) { console.error(err); toast("匯出失敗：資料不完整，請先完成基地與配置"); return; }
  const d = new Date(), ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const name = `評估資料_${String(C.name || "未命名").replace(/[\\/:*?"<>|]/g, "_")}_${ymd}.json`;
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  const warn = [];
  if (!data.layout.unitCount) warn.push("目前排不出任何一戶");
  if (!data.site.zoningConfirmed) warn.push("使用分區尚未確認");
  if (data.site.landlocked) warn.push("袋地尚未取得通路");
  toast(warn.length ? `已匯出，但${warn.join("、")}` : `已匯出 ${name}`);
}

async function loadMarket() {
  const C = A.C, code = COUNTY_CODE[C.site.county], box = $("mktBody"); if (!code || !box) return;
  if (!(code in A.mk)) {
    try { const r = await fetch(`data/plvr/${code}.json`, { cache: "no-cache" }); A.mk[code] = r.ok ? await r.json() : null; } catch { A.mk[code] = null; }
  }
  const data = A.mk[code];
  if (!$("mktBody")) return;
  if (!data) { $("mktBody").innerHTML = `<p class="msg mid">系統還沒有 ${esc(C.site.county)} 的實價登錄資料。部署後由排程自動下載（每月 3 次）；也可以在 GitHub 的 Actions 手動執行「更新實價登錄」。</p>`; return; }
  const m = pickMarket(data, { town: C.site.town, road: C.site.road }, S.market);
  if (C.market.picks == null || C.market.picksFor !== m.list.map(r => r.id).join()) { C.market.picks = m.list.slice(0, S.market.report).map(r => r.id); C.market.picksFor = m.list.map(r => r.id).join(); }
  const title = C.market.title || m.title, sub = C.market.subtitle || m.subtitle;
  const mx = Math.max(1, ...m.list.map(r => r.unit));
  $("mktBody").innerHTML = `
    <div class="g2" style="margin-top:8px"><div><label>標題（系統產生，可修改）</label><input data-f="market.title" value="${esc(title)}"></div><div><label>副標</label><input data-f="market.subtitle" value="${esc(sub)}"></div></div>
    <button style="margin-top:6px" data-act="mk-regen">重新產生標題</button>
    <div class="kpis" style="grid-template-columns:repeat(3,minmax(0,1fr));margin-top:14px">
      <div class="kpi"><b>${m.count} 筆</b><span>${esc(C.site.town)}近 ${S.market.months} 個月透天（同路段 ${m.sameRoad} 筆）</span></div>
      <div class="kpi"><b>${f2(m.stats.unitMedian)}</b><span>建坪單價中位（萬／坪）</span></div>
      <div class="kpi"><b>${m.stats.newCount ? f2(m.stats.newUnitMedian) : "—"}</b><span>屋齡 ${S.market.newAge} 年內單價中位（${m.stats.newCount} 筆）</span></div></div>
    <p class="note" style="margin-top:12px">勾選的案例會放進報告。綠色標籤為屋齡 ${S.market.newAge} 年內的新屋。每筆下方的長條為建坪單價，直線是全部案例的單價中位數（${f2(m.stats.unitMedian)} 萬/坪）。</p>
    <ul class="deals">${m.list.map(r => { const isNew = r.age != null && r.age <= S.market.newAge;
      return `<li class="deal${isNew ? " new" : ""}"><label class="d-pick"><input type="checkbox" data-act="mk-pick" data-id="${esc(r.id)}" ${C.market.picks.includes(r.id) ? "checked" : ""} aria-label="放進報告"></label>
      <div class="d-body">
        <div class="d-top"><span class="d-date">${rocText(r.date)}</span>${isNew ? `<span class="d-tag">新屋</span>` : ""}<b class="d-total">${f0(r.total)} 萬</b></div>
        <div class="d-addr">${esc(String(r.addr).replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)))}</div>
        <div class="d-stats"><span><small>建坪單價</small><b>${f2(r.unit)}</b> 萬/坪</span><span><small>建坪</small><b>${f2(r.bldg)}</b></span><span><small>地坪</small><b>${f2(r.land)}</b></span><span><small>屋齡</small><b>${r.age != null ? r.age : "—"}</b>${r.age != null ? " 年" : ""}</span></div>
        ${(() => { const md = m.stats.unitMedian || 0, d = md ? (r.unit - md) / md * 100 : 0;
          return md ? `<div class="d-cmp"><div class="bar cmp ${d >= 0 ? "hi" : "lo"}"><i style="width:${(r.unit / mx * 100).toFixed(1)}%"></i><s style="left:${(md / mx * 100).toFixed(1)}%" title="中位數"></s></div>
          <span class="${d >= 0 ? "hi" : "lo"}">${Math.abs(d) < 0.5 ? "≈ 中位" : `${d > 0 ? "高於" : "低於"}中位 ${Math.abs(d).toFixed(0)}%`}</span></div>` : ""; })()}
        ${r.note ? `<div class="note d-note">${esc(r.note)}</div>` : ""}
      </div></li>`; }).join("") || `<li class="note">查無資料</li>`}</ul>
    ${m.stats.newCount ? `<button style="margin-top:8px" data-act="mk-price" data-lo="${m.stats.newUnitMin}" data-hi="${m.stats.newUnitMax}">用新屋單價帶入售價（${f2(m.stats.newUnitMin)}～${f2(m.stats.newUnitMax)} 萬／坪）</button>` : ""}
    <p class="note">資料：內政部不動產交易實價查詢服務網開放資料，系統整理日期 ${esc(data.updated || "")}。已排除親友、員工等特殊關係交易。門牌為去識別化區段，以路名比對接近程度。</p>`;
}

// ---------- 航照 ----------
function tabAer() {
  const g = A.C.geo;
  return `<div class="card"><h3>周邊航照（半徑 500 m）</h3>
    <div class="seg">${Object.entries(LAYERS).map(([k, l]) => `<button aria-pressed="${A.aer.layer === k}" data-act="aer-layer" data-v="${k}">${l.name}</button>`).join("")}<button data-act="aer-z" data-v="-1">縮小</button><button data-act="aer-z" data-v="1">放大</button></div>
    <div id="aerBox" style="margin-top:10px">${g ? "" : `<p class="msg mid">還不知道基地位置。請到「基地」頁按「自動查詢」，或在下面輸入座標。</p>`}</div>
    <div class="g2" style="margin-top:8px"><div><label>座標（緯度, 經度），可從國土測繪圖資服務雲複製</label><input id="llIn" placeholder="24.0287, 120.5711" value="${g ? `${g.lat.toFixed(6)}, ${g.lon.toFixed(6)}` : ""}"></div><div style="align-self:end"><button data-act="aer-set">定位</button></div></div></div>`;
}
function paintAerial() {
  const g = A.C.geo, el = $("aerBox"); if (!g || !el) return;
  drawAerial(el, { lon: g.lon, lat: g.lat, rings: g.rings || [], layer: A.aer.layer, z: A.aer.z });
}

// ---------- 法規通知 ----------
async function loadLaws() {
  if (A.laws) return A.laws;
  try { const r = await fetch("data/laws/status.json", { cache: "no-cache" }); A.laws = r.ok ? await r.json() : { items: [] }; } catch { A.laws = { items: [] }; }
  return A.laws;
}
function lawUnread() {
  if (!A.laws) return 0;
  const rd = store.lawsRead();
  return (A.laws.items || []).filter(x => x.changed && rd[x.name] !== x.modified).length;
}
function renderLaws() {
  const L = A.laws || { items: [] }, rd = store.lawsRead();
  $("app").innerHTML = `<div class="card"><h3>法規異動通知<span class="tag">最近檢查 ${esc(L.checked || "尚未執行")}</span></h3>
    <p class="note">系統每週比對全國法規資料庫的「最新異動日期」。發現異動只通知，不會自動改設定；請把異動的法規告訴 Claude，整理「修改前 → 修改後」對照後再更新設定頁。</p>
    <div class="scroll"><table><thead><tr><th>法規</th><th>系統依據版本</th><th>最新異動日期</th><th>狀態</th></tr></thead><tbody>
    ${(L.items || []).map(x => `<tr><td>${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}</a>` : esc(x.name)}</td><td>${esc(x.baseline || "—")}</td><td>${esc(x.modified || "—")}</td><td>${x.missing ? `<span class="tbd">查無</span>` : x.changed ? (rd[x.name] === x.modified ? `<span class="tbd">已讀，待更新</span>` : `<span class="ng">有異動</span>`) : `<span class="ok">無異動</span>`}</td></tr>`).join("") || `<tr><td colspan="4" class="note">還沒有檢查紀錄（部署後每週一自動執行）。</td></tr>`}
    </tbody></table></div>
    <button style="margin-top:10px" data-act="laws-read">全部標為已讀</button>
    <h3 style="margin-top:18px">縣市法規（需人工定期查看）</h3>
    <ul>${(L.manual || []).map(m => `<li>${m.url ? `<a href="${esc(m.url)}" target="_blank" rel="noopener">${esc(m.name)}</a>` : esc(m.name)}</li>`).join("")}</ul></div>`;
}

// ---------- 設定 ----------
function renderSettings() {
  const s = S;
  $("app").innerHTML = `<div class="card"><h3>一般</h3><div class="g2">
    <div><label>公司名稱（報告封面）</label><input data-s="company" value="${esc(s.company)}"></div>
    <div><label>面積主要單位</label><select data-s="units.primary"><option value="ping" ${s.units.primary === "ping" ? "selected" : ""}>坪（附 m²）</option><option value="m2" ${s.units.primary === "m2" ? "selected" : ""}>m²（附坪）</option></select></div>
    <div><label>代理網址（選用，政府網站擋跨網域時使用）</label><input data-s="proxyUrl" value="${esc(s.proxyUrl)}" placeholder="https://xxx.workers.dev"></div>
    <div><label>預設值查核日期</label><input data-s="checkedAt" value="${esc(s.checkedAt)}"></div></div></div>
  <div class="card"><h3>分戶與車位預設</h3><div class="g3">
    <div><label>車位寬 m</label><input type="number" step="0.1" data-s="stall.w" value="${s.stall.w}"></div><div><label>車位長 m</label><input type="number" step="0.1" data-s="stall.l" value="${s.stall.l}"></div>
    <div><label>每戶建築面積 m²</label><input type="number" data-s="unit.foot" value="${s.unit.foot}"></div><div><label>面寬下限 m</label><input type="number" step="0.1" data-s="unit.wMin" value="${s.unit.wMin}"></div><div><label>面寬上限 m</label><input type="number" step="0.1" data-s="unit.wMax" value="${s.unit.wMax}"></div><div><label>後側距地界 m</label><input type="number" step="0.1" data-s="unit.rear" value="${s.unit.rear}"></div><div><label>前院最小深度 m</label><input type="number" step="0.5" data-s="unit.yardMin" value="${s.unit.yardMin ?? 2}"></div>
    <div><label>新案件的建物位置</label><select data-s="unit.anchor"><option value="rear" ${(s.unit.anchor || "rear") === "rear" ? "selected" : ""}>從後側地界生成（保留前院）</option><option value="front" ${s.unit.anchor === "front" ? "selected" : ""}>緊接車位</option></select></div></div>
    <p class="note">車位尺寸：${esc(s.stall.src)}</p></div>
  <div class="card"><h3>法規預設值</h3><div class="g3">
    <div><label>停車：都市計畫內免設 m²</label><input type="number" data-s="parking.urban.exempt" value="${s.parking.urban.exempt}"></div><div><label>都市計畫內每幾 m² 一輛</label><input type="number" data-s="parking.urban.per" value="${s.parking.urban.per}"></div>
    <div><label>停車計算方式 ⚠</label><select data-s="parking.basis"><option value="building" ${s.parking.basis === "building" ? "selected" : ""}>整棟合計</option><option value="unit" ${s.parking.basis === "unit" ? "selected" : ""}>每戶分別</option></select></div>
    <div><label>都市計畫外免設 m²</label><input type="number" data-s="parking.nonurban.exempt" value="${s.parking.nonurban.exempt}"></div><div><label>都市計畫外每幾 m² 一輛 ⚠</label><input type="number" data-s="parking.nonurban.per" value="${s.parking.nonurban.per}"></div>
    <div><label>室內停車不計容積 ⚠</label><select data-s="indoorParkingExemptFar"><option value="true" ${s.indoorParkingExemptFar ? "selected" : ""}>是</option><option value="false" ${!s.indoorParkingExemptFar ? "selected" : ""}>否</option></select></div>
    <div><label>私設通路：總樓地板達幾 m² 需 6 m</label><input type="number" data-s="privateRoad.bigFloor" value="${s.privateRoad.bigFloor}"></div><div><label>陽臺免計比例</label><input type="number" step="0.005" data-s="balcony.ratio" value="${s.balcony.ratio}"></div><div><label>容積獎勵上限（比例）</label><input type="number" step="0.05" data-s="bonusCap.urban" value="${s.bonusCap.urban}"></div></div>
    <p class="note">${esc(s.parking.urban.src)}；${esc(s.privateRoad.src)}；${esc(s.balcony.src)}；${esc(s.bonusCap.src)}</p></div>
  <div class="card"><h3>縣市規定與都市計畫區範本（進階）</h3>
    <p class="note">現有巷道退讓、騎樓、各都市計畫區建蔽率／容積率。格式為 JSON；整理好的土管要點請交給 Claude 轉成這裡的格式。</p>
    <label>縣市規定</label><textarea id="jsCounties" rows="8" style="font-family:monospace;font-size:13px">${esc(JSON.stringify(s.counties, null, 1))}</textarea>
    <label style="margin-top:8px">自訂都市計畫區範本（內建 ${PLAN_AREAS.length} 個彰化縣、臺中市範本以外；名稱相同時以內建為準）</label><textarea id="jsPlans" rows="8" style="font-family:monospace;font-size:13px">${esc(JSON.stringify(s.planAreas, null, 1))}</textarea>
    <div class="seg" style="margin-top:8px"><button class="pri" data-act="set-json">儲存進階設定</button><button class="warn" data-act="set-reset">全部恢復預設值</button></div></div>
  ${guestAdminHtml()}
  <div class="card"><h3>資料備份</h3><div class="seg"><button data-act="export">匯出全部（案件＋設定）</button></div></div>`;
}

// ---------- 事件 ----------
function setPath(obj, path, v) { const ks = path.split("."); let o = obj; ks.slice(0, -1).forEach(k => o = o[k]); o[ks[ks.length - 1]] = v; }
function getPath(obj, path) { return path.split(".").reduce((o, k) => o && o[k], obj); }
const num = v => v === "" ? "" : isNaN(+v) ? v : +v;
// 分頁（手機版在最下方，附圖示）
const TABS = [
  ["site", "基地", '<path d="M4 7l7-3 9 4-2 11-12 1z"/>'],
  ["bl", "建築線", '<path d="M3 18L21 6"/><path d="M6 21l15-10" stroke-dasharray="2 2.5"/>'],
  ["lay", "配置", '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>'],
  ["law", "法規", '<path d="M7 3h8l4 4v14H7z"/><path d="M10 13l2 2 4-4"/>'],
  ["fin", "財務", '<circle cx="12" cy="12" r="8.5"/><path d="M14.5 9.2c-.5-.8-1.4-1.2-2.5-1.2-1.5 0-2.6.8-2.6 2s1.2 1.6 2.6 2 2.6.8 2.6 2-1.1 2-2.6 2c-1.2 0-2.1-.5-2.6-1.3M12 6.5v11"/>'],
  ["mkt", "行情", '<path d="M3 20h18"/><path d="M4 16l5-5 4 3 7-8"/><path d="M15 6h5v5"/>'],
  ["aer", "航照", '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M4 18l6-5 4 3 3-2 4 3"/>']
];
function toggleCorner(key) {
  const L = A.C.layout; L.cornerFace = { ...(L.cornerFace || {}) };
  L.cornerFace[key] = L.cornerFace[key] === "b" ? "a" : "b"; changed(true);
}
// 地圖上的方向箭頭（地圖 y 軸向下）
function arrowOf(v) {
  const k = ((Math.round(Math.atan2(-v[1], v[0]) / (Math.PI / 4)) % 8) + 8) % 8;
  return { a: "→↗↑↖←↙↓↘"[k], t: ["右", "右上", "上", "左上", "左", "左下", "下", "右下"][k] };
}
// 進階設定展開狀態（重新繪製時保留）
document.addEventListener("toggle", e => { if (e.target.matches && e.target.matches("details.adv")) A.advOpen = e.target.open; }, true);
// 手機畫圖時把地圖放大，並捲到地圖
function bigForDraw() { if (matchMedia("(max-width:760px)").matches) { A.big = true; requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "smooth" })); } }

document.addEventListener("click", async e => {
  const b = e.target.closest("[data-act]"); if (!b || b.tagName === "INPUT") return;
  const act = b.dataset.act, C = A.C;
  if (b.closest("#menu") && act !== "menu-close" && !(act === "del" && !b.dataset.armed)) closeMenu();
  switch (act) {
    case "menu": openMenu(); return;
    case "case-menu": {
      const c = store.get(b.dataset.id); if (!c) return; closeMenu();
      const d = document.createElement("div"); d.className = "sheet-wrap"; d.id = "menu";
      d.innerHTML = `<div class="sheet" role="dialog" aria-label="案件動作"><p class="sheet-title">${esc(c.name)}</p>
        <button data-act="open" data-id="${c.id}">開啟</button><button data-act="dup" data-id="${c.id}">複製一份</button>
        <button class="warn" data-act="del" data-id="${c.id}">刪除這個案件（${TRASH_DAYS} 天內可還原）</button><button data-act="menu-close" class="ghost">取消</button></div>`;
      d.addEventListener("click", e => { if (e.target === d) closeMenu(); });
      document.body.appendChild(d); return;
    }
    case "menu-close": closeMenu(); return;
    case "map-size": A.big = !A.big; renderCase(); return;
    case "legend": A.legend = !A.legend; document.querySelector(".legend").classList.toggle("show", A.legend); b.setAttribute("aria-pressed", A.legend); return;
    case "draw-end":
      if (A.mode === "bl") { if (A.cur && A.cur.length >= 2) C.bl.lines.push({ pts: A.cur, flip: false, type: "setback" }); }
      else if (A.mode === "path") { if (A.cur && A.cur.length >= 2) C.layout.paths.push(A.cur); }
      A.mode = "select"; A.cur = null; A.big = false; changed(true); return;
    case "go-list": A.view = "list"; A.C = null; location.hash = ""; render(); return;
    case "go-settings": A.view = "settings"; render(); if (isTeamOk() && A.guests == null) getGuests().then(g => { A.guests = g; onCloudStatus(); }).catch(() => { }); return;
    case "cloud-in": cloudSignIn(); return;
    case "cloud-out": cloudSignOut(); A.gc = null; A.guests = null; return;
    case "gc-load": loadGuestCases(); return;
    case "fb-open": if (!canReport()) { toast("請先登入"); return; } openFeedback(); return;
    case "fb-close": closeFeedback(); return;
    case "rp-filter": A.rpAll = b.dataset.v === "1"; onReports(); return;
    case "rp-img": A.rpBig = A.rpBig === b.dataset.id ? null : b.dataset.id; onReports(); return;
    case "rp-reply": case "rp-done": case "rp-del": case "rp-case": {
      const r = (cloudState().reports || []).find(x => x.id === b.dataset.id); if (!r) return;
      const fail = e => toast("失敗：" + (e.code === "permission-denied" ? "雲端規則還沒開放回報" : e.message));
      if (act === "rp-reply") { const v = ($("rpR-" + r.id).value || "").trim(); updateReport(r.id, { reply: v, repliedAt: new Date().toISOString() }).then(() => toast(v ? "已送出回覆" : "已清除回覆")).catch(fail); }
      if (act === "rp-done") updateReport(r.id, { status: r.status === "done" ? "open" : "done" }).catch(fail);
      if (act === "rp-del") { if (!confirmDel(b)) return; deleteReport(r.id).then(() => toast("已刪除回報")).catch(fail); }
      if (act === "rp-case") {
        let K; try { K = JSON.parse(r.caseData); } catch { toast("案件資料讀取失敗"); return; }
        K.id = "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); K.name = `${K.name || "案件"}（回報 ${r.name || r.email}）`;
        store.save(K); if (A.view === "list") renderList(); toast(`已複製到事務所的案件：「${K.name}」`);
      }
      return;
    }
    case "gc-copy": case "gc-json": {
      const d = ((A.gc || {}).list || []).find(x => x.uid === b.dataset.u && x.id === b.dataset.id); if (!d) return;
      let G0; try { G0 = JSON.parse(d.data); } catch { toast("資料讀取失敗"); return; }
      if (act === "gc-json") { const blob = new Blob([JSON.stringify(G0, null, 1)], { type: "application/json" }); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${G0.name || "訪客案件"}.json`; a.click(); return; }
      G0.id = "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      G0.name = `${G0.name || "案件"}（訪客 ${d.byName || d.by || ""}）`;
      store.save(G0); renderList(); toast(`已複製到事務所的案件：「${G0.name}」`); return;
    }
    case "gu-load": getGuests().then(g => { A.guests = g; onCloudStatus(); }).catch(e => toast("載入失敗：" + (e.code === "permission-denied" ? "雲端規則還沒更新" : e.message))); return;
    case "gu-add": case "gu-del": {
      const g = [...(A.guests || [])];
      if (act === "gu-add") { const e = ($("guNew").value || "").trim().toLowerCase(); if (!/^[^@\s]+@[^@\s]+$/.test(e)) { toast("請輸入正確的 email"); return; } g.push(e); }
      else { if (!confirmDel(b)) return; g.splice(+b.dataset.i, 1); }
      setGuests(g).then(v => { A.guests = v; onCloudStatus(); toast(act === "gu-add" ? "已加入訪客名單" : "已移除"); }).catch(e => toast("儲存失敗：" + (e.code === "permission-denied" ? "雲端規則還沒更新" : e.message)));
      return;
    }
    case "go-laws": A.view = "laws"; await loadLaws(); render(); return;
    case "new-blank": openCase(newCase(S)); return;
    case "open": { const c = store.get(b.dataset.id); if (c) { A.tab = "site"; A.mode = "select"; A.cur = null; A.sels = []; A.lookupMsg = null; openCase(c); } return; }
    case "dup": { const c = store.get(b.dataset.id); if (c) { const d = JSON.parse(JSON.stringify(c)); d.id = newCase(S).id; d.name += "（複製）"; store.save(d); renderList(); } return; }
    case "del": if (confirmDel(b)) { store.remove(b.dataset.id); closeMenu(); renderList(); toast(`已移到「最近刪除」，${TRASH_DAYS} 天內可還原`); } return;
    case "restore": { const c = store.restore(b.dataset.id); renderList(); if (c) toast(`已還原「${c.name}」`); return; }
    case "purge": if (confirmDel(b)) { store.purge(b.dataset.id); renderList(); toast("已永久刪除"); } return;
    case "export": { const blob = new Blob([JSON.stringify(store.exportAll(), null, 1)], { type: "application/json" }); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `建築評估備份-${new Date().toISOString().slice(0, 10)}.json`; a.click(); return; }
    case "export-json": await exportJson(); return;
    case "report": closeMenu(); await openReport(); return;
    case "report-print": printReport(); return;
    case "report-close": { const r = $("report"); if (r) { r.hidden = true; r.innerHTML = ""; } document.body.classList.remove("rp-open"); return; }
    case "tab": A.tab = b.dataset.tab; if (A.mode !== "trace") { A.mode = "select"; A.cur = null; A.big = false; } renderCase(); if (matchMedia("(max-width:760px)").matches) window.scrollTo({ top: 0 }); return;
    case "zoom-in": zoom(1 / 1.3); return;
    case "zoom-out": zoom(1.3); return;
    case "zoom-fit": A.vb = null; drawPlan(); return;
    case "dims": A.noDims = !A.noDims; b.setAttribute("aria-pressed", String(!A.noDims)); b.setAttribute("aria-label", (A.noDims ? "顯示" : "隱藏") + "邊界尺寸"); drawPlan(); return;
    case "plan-pick": {
      // 配置方式可複選：自動、沿建築線單選；內通路／手畫通路（兩者擇一）可再加「沿建築線」
      const L = C.layout, v = b.dataset.v, cur = L.plan, also = !!+L.alsoA, road = ["B", "D"].includes(cur);
      if (v === "auto") { L.plan = "auto"; L.alsoA = 0; }
      else if (v === "A") { if (road) L.alsoA = also ? 0 : 1; else { L.plan = "A"; L.alsoA = 0; } }
      else if (cur === v) { if (also) { L.plan = "A"; L.alsoA = 0; } else return; }   // 取消通路：剩沿建築線（若有勾）
      else { L.alsoA = cur === "A" || (road && also) ? 1 : 0; L.plan = v; }
      if (L.plan !== cur) { A.mode = L.plan === "D" ? "path" : "select"; A.cur = L.plan === "D" && !(L.paths || []).length ? [] : null; }
      changed(true); return;
    }
    case "set": { setPath(C, b.dataset.f, num(b.dataset.v)); if (b.dataset.f === "layout.plan") { A.mode = b.dataset.v === "D" ? "path" : "select"; A.cur = b.dataset.v === "D" && !(C.layout.paths || []).length ? [] : null; } changed(true); return; }
    case "addlot": if (A.mode === "addlot") { A.mode = "select"; renderCase(); return; } A.mode = "addlot"; A.cur = null; A.added = []; A.vb = C.cad ? [0, 0, C.cad.W, C.cad.H] : A.vb; renderCase(); return;
    case "addlot-no": addLotByNo(($("addNo") || {}).value); return;
    case "addlot-done": A.mode = "select"; A.added = []; A.vb = null; renderCase(); return;
    case "addlot-undo": { const no = (A.added || []).pop(); const i = C.parcels.findIndex(p => p.no === no); if (i >= 0) { C.parcels.splice(i, 1); const L = String(C.site.landnos || "").split(/[,、，\s]+/).filter(x => x && x !== no); C.site.landnos = L.join(","); A.img = null; changed(true); toast(`已移除 ${no}`); } return; }
    case "trace": A.mode = "trace"; A.cur = []; A.vb = C.cad ? [0, 0, C.cad.W, C.cad.H] : A.vb; renderCase(); return;
    case "trace-undo": if (A.cur) A.cur.pop(); renderCase(); return;
    case "trace-cancel": A.mode = "select"; A.cur = null; A.vb = null; renderCase(); return;
    case "trace-done": {
      const poly = A.cur.slice(); A.mode = "select"; A.cur = null;
      const cad = C.cad || { segs: [], labels: [] };
      const inLab = cad.labels.find(l => G.inside([l.x, l.y], poly));
      C.parcels.push({ no: inLab ? inLab.t : `宗地${C.parcels.length + 1}`, poly, role: "base", regArea: "", edgeLabels: edgeNeighbors(poly, cad, C.parcels.map(p => p.no)).map(x => x.label) });
      A.vb = null; A.img = null; changed(true); return;
    }
    case "parcel-del": C.parcels.splice(+b.dataset.i, 1); changed(true); return;
    case "lookup": await doLookup(); return;
    case "bl-mode": C.bl.mode = b.dataset.v; A.mode = b.dataset.v === "draw" ? "bl" : "select"; if (A.mode === "bl") bigForDraw(); A.cur = b.dataset.v === "draw" ? [] : null; changed(true); return;
    case "mode": A.mode = b.dataset.v; A.cur = []; bigForDraw(); renderCase(); return;
    case "edge-road": {
      const es = (A.sels || []).map(k => A.R.bedges.find(x => x.key === k)).filter(Boolean); if (!es.length) return;
      const e = es[0];
      // 指定併入的道路；否則找相同地號的道路，沒有就新增一條
      let rd = b.dataset.k != null ? C.roads[+b.dataset.k] : null;
      if (!rd) {
        const cnt = {}; es.forEach(x => { if (x.label !== "?") cnt[x.label] = (cnt[x.label] || 0) + x.len; });
        const lab = Object.keys(cnt).sort((a, b2) => cnt[b2] - cnt[a])[0] || e.label;
        rd = C.roads.find(r => r.label === lab);
        if (!rd) { rd = { label: lab, type: C.site.zoneType === "nonurban" ? "nonurban" : "plan", width: 6, setback: null, exits: 1, edgeKeys: [] }; C.roads.push(rd); }
      }
      const same = es.length === 1 ? A.R.bedges.filter(x => x.label === e.label && x.label !== "?").map(x => x.key) : [];
      rd.edgeKeys = [...new Set([...rd.edgeKeys, ...(same.length ? same : es.map(x => x.key))])];
      C.roads.forEach(r => { if (r !== rd) r.edgeKeys = r.edgeKeys.filter(k => !rd.edgeKeys.includes(k)); });
      C.roads = C.roads.filter(r => r.edgeKeys.length);
      changed(true); return;
    }
    case "edge-unroad": C.roads.forEach(r => r.edgeKeys = r.edgeKeys.filter(k => !(A.sels || []).includes(k))); C.roads = C.roads.filter(r => r.edgeKeys.length); changed(true); return;
    case "sel-drop": { const gk = A.R.bedges.filter(e => e.grp === b.dataset.k).map(e => e.key); A.sels = (A.sels || []).filter(k => !gk.includes(k)); renderCase(); return; }
    case "sel-clear": A.sels = []; renderCase(); return;
    case "road-set": C.roads[+b.dataset.k][b.dataset.f] = b.dataset.v; changed(true); return;
    case "road-del": C.roads.splice(+b.dataset.k, 1); changed(true); return;
    case "bl-done": finishBL(); return;
    case "bl-undo": if (A.cur && A.cur.length) A.cur.pop(); else if (C.bl.lines.length) { A.mode = "bl"; A.cur = linePts(C.bl.lines.pop()).slice(0, -1); } changed(true); return;
    case "bl-clear": C.bl.lines = []; A.cur = A.mode === "bl" ? [] : null; changed(true); return;
    case "line-pair": { const f = C.bl.lines[+b.dataset.f]; f.flip = !f.flip; [+b.dataset.a, +b.dataset.b].forEach(i => C.bl.lines[i].type = "road"); changed(true); toast("已設為道路兩側：中間為道路，不計入基地面積"); return; }
    case "line-type": { const l = C.bl.lines[+b.dataset.i]; l.type = l.type === "road" ? "setback" : "road"; changed(true); return; }
    case "line-flip": { const l = C.bl.lines[+b.dataset.i]; l.flip = !l.flip; changed(true); return; }
    case "line-del": C.bl.lines.splice(+b.dataset.i, 1); changed(true); return;
    case "path-new": bigForDraw(); if (A.cur && A.cur.length >= 2 && A.mode === "path") C.layout.paths.push(A.cur); A.mode = "path"; A.cur = []; changed(true); return;
    case "path-done": if (A.cur && A.cur.length >= 2) C.layout.paths.push(A.cur); A.mode = "select"; A.cur = null; A.big = false; changed(true); return;
    case "path-undo": if (A.cur && A.cur.length) A.cur.pop(); else if (A.cur) { A.cur = null; A.mode = "select"; } else C.layout.paths.pop(); changed(true); return;
    case "path-clear": C.layout.paths = []; A.cur = A.mode === "path" ? [] : null; changed(true); return;
    case "corner": { const L = C.layout; L.cornerFace = { ...(L.cornerFace || {}), [b.dataset.k]: b.dataset.v }; changed(true); return; }
    case "path-del": C.layout.paths.splice(+b.dataset.i, 1); changed(true); return;
    case "path-nudge": { const i = +b.dataset.i, ps = C.layout.paths; ps[i] = shiftPath(ps[i], +b.dataset.d, pathAnchors(A.R, ps, i)); changed(true); return; }
    case "path-opt": {
      b.disabled = true; b.textContent = "計算中…";
      setTimeout(() => {
        const r = optimizePaths(C, S);
        if (r.after > r.before) { C.layout.paths = r.paths; changed(true); toast(`通路微調後由 ${r.before} 戶增加到 ${r.after} 戶（${r.moved.map((d, i) => d ? `通路 ${i + 1} 移 ${f2(Math.abs(d))} m` : "").filter(Boolean).join("、")}）`); }
        else { renderCase(); toast(`目前位置已是最多戶數（${r.before} 戶），不需要移動`); }
      }, 30);
      return;
    }
    case "opts": await runOptions(); return;
    case "sv-add": case "sv-keep": {
      C.saved = C.saved || [];
      const L = act === "sv-keep" ? C.savedPrev.layout : C.layout;
      const used = new Set(C.saved.map(v => v.name)); let k = 0; while (used.has("方案 " + String.fromCharCode(65 + k % 26) + (k >= 26 ? Math.floor(k / 26) + 1 : ""))) k++;
      const name = "方案 " + String.fromCharCode(65 + k % 26) + (k >= 26 ? Math.floor(k / 26) + 1 : "");
      C.saved.push({ id: "s" + Date.now().toString(36), name, at: new Date().toISOString(), layout: clone(L) });
      if (act === "sv-keep") C.savedPrev = null;
      changed(true); toast(`已存成「${name}」，可在下方改名`); return;
    }
    case "sv-load": {
      const v = C.saved[+b.dataset.i]; if (!v) return;
      if (!C.saved.some(x => sameLay(x.layout, C.layout))) C.savedPrev = { at: new Date().toISOString(), layout: clone(C.layout) };
      C.layout = clone(v.layout); changed(true); toast(`已切換到「${v.name}」`); return;
    }
    case "sv-back": { if (!C.savedPrev) return; const L = C.savedPrev.layout; C.savedPrev = C.saved.some(x => sameLay(x.layout, C.layout)) ? null : { at: new Date().toISOString(), layout: clone(C.layout) }; C.layout = clone(L); changed(true); toast("已切回切換前的配置"); return; }
    case "sv-update": { const v = C.saved[+b.dataset.i]; if (!v || sameLay(v.layout, C.layout)) return; if (!confirmDel(b)) return; v.layout = clone(C.layout); v.at = new Date().toISOString(); changed(true); toast(`已用目前配置覆蓋「${v.name}」`); return; }
    case "sv-del": { if (!confirmDel(b)) return; const [v] = C.saved.splice(+b.dataset.i, 1); changed(true); toast(`已刪除「${v.name}」`); return; }
    case "opt-apply": { const o = A.opts[+b.dataset.i]; Object.assign(C.layout, { park: o.park, w: o.w, floors: o.floors, unitMode: "width", plan: ["A", "B", "D"].includes(o.plan) ? o.plan : C.layout.plan, alsoA: o.alsoA ? 1 : 0 }); changed(true); toast("已套用方案"); return; }
    case "fin-add": C.finance.items.push({ id: "i" + Date.now().toString(36), name: "新項目", method: "fixed", amount: 0 }); changed(true); return;
    case "fin-add-pocket": C.finance.items.push(b.dataset.v === "buy" ? { id: "acc" + Date.now().toString(36), name: "通路土地取得費", method: "fixed", amount: 0 } : { id: "rent" + Date.now().toString(36), name: "通路租金（年租 × 年數）", method: "fixed", amount: 0 }); changed(true); return;
    case "fin-del": C.finance.items.splice(+b.dataset.i, 1); changed(true); return;
    case "mk-regen": C.market.title = ""; C.market.subtitle = ""; changed(true); return;
    case "mk-price": { C.finance.price = { mode: "ping", lo: +(+b.dataset.lo).toFixed(2), hi: +(+b.dataset.hi).toFixed(2) }; A.tab = "fin"; changed(true); toast("已把新屋單價帶入售價（每坪單價）"); return; }
    case "mk-add": { const name = $("mkName").value.trim(), total = +$("mkTotal").value; if (!name || !total) { toast("請填名稱與總價"); return; } C.market.manual.push({ name, total, unit: +$("mkUnit").value || 0, note: $("mkNote").value }); changed(true); return; }
    case "mk-del": C.market.manual.splice(+b.dataset.i, 1); changed(true); return;
    case "aer-layer": A.aer.layer = b.dataset.v; renderCase(); return;
    case "aer-z": A.aer.z = Math.max(14, Math.min(19, A.aer.z + +b.dataset.v)); renderCase(); return;
    case "aer-set": { const m = $("llIn").value.match(/(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)/); if (!m) { toast("格式：緯度, 經度"); return; } let lat = +m[1], lon = +m[2]; if (lat > 90) [lat, lon] = [lon, lat]; C.geo = { ...(C.geo || {}), lat, lon }; changed(true); return; }
    case "laws-read": { const rd = store.lawsRead(); (A.laws.items || []).forEach(x => { if (x.changed) rd[x.name] = x.modified; }); store.markLawsRead(rd); render(); return; }
    case "set-json": try { S.counties = JSON.parse($("jsCounties").value); S.planAreas = JSON.parse($("jsPlans").value); store.saveSettings(S); toast("已儲存"); } catch (err) { toast("格式錯誤：" + err.message); } return;
    case "set-reset": if (confirmDel(b)) { store.resetSettings(); S = store.settings(); renderSettings(); toast("已恢復預設值"); } return;
  }
});
function confirmDel(b) {
  if (b.dataset.armed) return true;
  b.dataset.armed = "1"; const t = b.textContent; b.textContent = "再按一次確認"; setTimeout(() => { delete b.dataset.armed; b.textContent = t; }, 2500); return false;
}
document.addEventListener("change", e => {
  const t = e.target;
  if (t.id === "caseName" && A.C) { A.C.name = t.value; changed(); return; }
  if (t.classList.contains("sv-name-in") && A.C) { const v = (A.C.saved || [])[+t.dataset.i]; if (v) { v.name = t.value.trim() || v.name; changed(); } return; }
  if (t.id === "pdfIn" && t.files[0]) { loadPdfInto(A.C, t.files[0]).then(() => changed(true)); return; }
  if (t.dataset.act === "mk-pick") { const id = t.dataset.id, p = A.C.market.picks; if (t.checked) p.push(id); else p.splice(p.indexOf(id), 1); changed(); return; }
  if (t.dataset.s) { let v = t.value; v = v === "true" ? true : v === "false" ? false : num(v); setPath(S, t.dataset.s, v); store.saveSettings(S); toast("已儲存設定"); return; }
  const f = t.dataset.f; if (!f || !A.C) return;
  applyField(t, f); changed(true);
});
// 手機：拉桿只有「橫向拖曳」才改數值；上下滑動頁面時手指碰到拉桿不會改到
(() => {
  let gd = null;
  const isRange = t => t instanceof HTMLInputElement && t.type === "range";
  document.addEventListener("pointerdown", e => {
    if (e.pointerType === "mouse" || !isRange(e.target)) return;
    gd = { t: e.target, x: e.clientX, y: e.clientY, v: e.target.value, ok: false, id: e.pointerId, done: false };
  }, true);
  document.addEventListener("pointermove", e => {
    if (!gd || gd.ok || gd.done || e.pointerId !== gd.id) return;
    const dx = Math.abs(e.clientX - gd.x), dy = Math.abs(e.clientY - gd.y);
    if (dx > 10 && dx > dy * 1.5) gd.ok = true;
  }, true);
  const end = e => {
    if (!gd || e.pointerId !== gd.id || gd.done) return;
    const g = gd; g.done = true; if (!g.ok) g.t.value = g.v;
    setTimeout(() => { if (gd === g) gd = null; }, 400);
  };
  document.addEventListener("pointerup", end, true); document.addEventListener("pointercancel", end, true);
  const block = e => { if (gd && e.target === gd.t && !gd.ok) { e.stopImmediatePropagation(); gd.t.value = gd.v; } };
  document.addEventListener("input", block, true); document.addEventListener("change", block, true);
})();
document.addEventListener("input", e => {
  const t = e.target; if (t.type !== "range" || !t.dataset.f || !A.C) return;
  applyField(t, t.dataset.f); changed(false);
});
function applyField(t, f) {
  const C = A.C, v = t.type === "checkbox" ? t.checked : num(t.value), i = +t.dataset.i, k = +t.dataset.k;
  if (f.startsWith("parcel.")) C.parcels[i][f.slice(7)] = v;
  else if (f.startsWith("road.")) C.roads[k][f.slice(5)] = f === "road.exits" ? +v : v;
  else if (f.startsWith("fin.")) { const it = C.finance.items[i]; it[f.slice(4)] = v; if (f === "fin.method" && v === "pct" && !it.of) it.of = (C.finance.items.find(x => x.method !== "pct") || {}).id; }
  else if (f === "edge.label") {
    const gs = selGroups(); if (gs.length !== 1) return;
    const p = C.parcels.find(q => q.no === gs[0].pno); if (p) { p.edgeLabels = p.edgeLabels || []; gs[0].es.forEach(e => { p.edgeLabels[e.i] = String(v); }); }
  }
  else if (f === "layout.pw") C.layout.pw = +v || 0;
  else setPath(C, f, v);
  if (f.startsWith("site.") && ["site.county", "site.town", "site.section", "site.landnos"].includes(f)) C.site.lookup = null;
  if (f === "site.planArea" || f === "site.zone") {
    const pa = findPlan(C.site.county, C.site.planArea, S.planAreas || []);
    const z = pa && pa.zones[C.site.zone] || (C.site.zoneType === "nonurban" ? S.zoneDefaults.nonurban : S.zoneDefaults.urban)[C.site.zone];
    if (z) { C.site.bc = z[0]; C.site.far = z[1]; }
  }
}

// ---------- 自動查詢 ----------
async function doLookup() {
  const C = A.C, s = C.site, no = String(s.landnos || "").split(/[,、\s]+/).filter(Boolean)[0];
  if (!s.county || !s.section || !no) { A.lookupMsg = { lv: "bad", html: "請先填縣市、地段、地號。" }; renderCase(); return; }
  A.lookupMsg = { lv: "mid", html: "查詢中…" }; renderCase();
  const r = await findParcel({ county: s.county, town: s.town, section: s.section, landno: no }, S.proxyUrl);
  if (!r.ok) { A.lookupMsg = { lv: "bad", html: `地號查詢：${esc(r.why)}。請手動輸入分區與強度。` }; renderCase(); return; }
  const [lon, lat] = r.center;
  C.geo = { lon, lat, rings: r.rings, src: r.source };
  if (r.regArea) { const p = C.parcels.find(q => q.no === no); if (p && !p.regArea) p.regArea = r.regArea; }
  let html = `地號定位成功（${lat.toFixed(5)}, ${lon.toFixed(5)}）${r.regArea ? `，登記面積 ${f2(r.regArea)} m²` : ""}。`;
  const nu = r.nonurban;
  const z = nu ? { ok: true, urban: false, skip: true } : await findZone(s.county, lon, lat, S.proxyUrl, r.rings);
  if (nu) {
    s.zoneType = "nonurban"; s.zone = nu.landUse || s.zone; s.planArea = "";
    const d = S.zoneDefaults.nonurban[nu.landUse];
    if (d) { s.bc = d[0]; s.far = d[1]; }
    html += `<br>非都市土地：<b>${esc(nu.district)}・${esc(nu.landUse || "未編定")}</b>${nu.landClass ? `（地目：${esc(nu.landClass)}）` : ""}${d ? `，建蔽 ${d[0]}%／容積 ${d[1]}%（非都市土地使用管制規則第 9 條上限，地方可能調降）` : "，請手動輸入建蔽率、容積率"}${nu.value ? `。公告土地現值 ${f0(nu.value)} 元／m²（約 ${f2(nu.value * 3.305785 / 10000)} 萬／坪）` : ""}。`;
  }
  else if (z.ok && z.urban) {
    s.zoneType = "urban"; if (z.zone) s.zone = String(z.zone); if (z.plan) s.planArea = String(z.plan);
    if (z.bc) s.bc = parseFloat(z.bc); if (z.far) s.far = parseFloat(z.far);
    if (!z.bc || !z.far) { const pa = findPlan(s.county, s.planArea, S.planAreas || []); const d = pa && pa.zones[s.zone] || S.zoneDefaults.urban[s.zone]; if (d) { if (!z.bc) s.bc = d[0]; if (!z.far) s.far = d[1]; } }
    const mix = (z.shares || []).filter((e, i) => i > 0 && e.pct >= 3);
    html += `<br>使用分區：<b>${esc(z.zone)}</b>${z.shares ? `（約占地號 ${z.shares[0].pct}%）` : ""}${z.plan ? `（${esc(z.plan)}）` : ""}${z.bc ? `，建蔽 ${esc(z.bc)}` : ""}${z.far ? `，容積 ${esc(z.far)}` : ""}。`;
    if (mix.length || z.outside >= 3) html += `<br><b>⚠ 地號跨分區</b>：${mix.map(e => `${esc(e.zone)} 約 ${e.pct}%`).concat(z.outside >= 3 ? [`分區圖外 約 ${z.outside}%`] : []).join("、")}。若含道路用地等公共設施用地，該部分不能建築，請以土地使用分區證明核對。`;
    if (z.single) html += `<br>（只用地號中心一點查詢，地號細長或不規則時可能落到隔壁分區）`;
    html += `<details><summary>原始資料</summary><pre style="white-space:pre-wrap;font-size:12px">${esc(JSON.stringify(z.attrs, null, 1))}</pre></details>`;
  } else if (z.ok && !z.skip) { s.zoneType = "nonurban"; html += `<br>${esc(z.why)}，請手動選擇使用分區與使用地類別。`; }
  else if (!z.ok) html += `<br>分區查詢：${esc(z.why)}`;
  s.lookup = { at: new Date().toISOString(), src: r.source }; s.confirmed = false;
  A.lookupMsg = { lv: "mid", html: html + `<br>以上為自動查得，請確認後勾選「我已確認」。正式依據為土地使用分區證明。` };
  changed(true);
}

// ---------- 方案比較 ----------
async function runOptions() {
  const C = A.C, combos = optionCombos(C, S), rows = [];
  A.optsBusy = true; renderPanel();
  for (let i = 0; i < combos.length; i++) {
    rows.push(optionRow(C, S, combos[i]));
    if (i % 3 === 2) { const b = document.querySelector('[data-act="opts"]'); if (b) b.textContent = `計算中…（${i + 1}／${combos.length}）`; await new Promise(r => setTimeout(r, 0)); }
  }
  A.opts = rankOptions(rows); A.optsBusy = false;
  recompute(); renderPanel();
}

// ---------- 主畫面切換 ----------
function render() {
  renderTop();
  if (A.view === "case" && A.C) renderCase();
  else if (A.view === "settings") renderSettings();
  else if (A.view === "laws") renderLaws();
  else renderList();
}
window.addEventListener("resize", () => { if (A.view === "case") drawPlan(); });
window.addEventListener("hashchange", () => { if (!location.hash && A.view === "case") { A.view = "list"; A.C = null; render(); } });
loadLaws().then(() => renderTop());
store.expireTrash();
render();
initCloud({ store, onStatus: onCloudStatus, onRemote: onCloudRemote, onReports });
