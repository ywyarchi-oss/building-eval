// 雲端同步：案件自動存到 Firebase Firestore。
// 事務所帳號（TEAM_EMAILS）→ collection "cases"，全團隊共用；
// 訪客（其他 Google 帳號，須在訪客名單 config/access.guests 內）→ guests/{uid}/gcases，只有本人與事務所看得到，事務所只讀。
// 本機（localStorage）仍是主要存放處：離線照常使用，連線後以「更新時間」較新者為準雙向同步。
// 刪除：雲端標記 deleted:true 並保留內容 TRASH_DAYS 天（各裝置的「最近刪除」可還原）；
// 永久刪除或過期後清掉內容（data:""），只留記錄讓其他裝置一併移除。
import { FIREBASE_CONFIG, TEAM_EMAILS } from "./firebase-config.js";
import { TRASH_DAYS } from "./store.js";

const SDK = "https://www.gstatic.com/firebasejs/10.12.2/";
const MAX = 900000;   // Firestore 單筆上限 1 MiB，留點餘裕

// ---------- 純邏輯：比對本機與雲端，決定要做什麼（可單獨測試） ----------
// local：{id: updated}；remote：[{id, updated, deleted}]；tomb：{id: 刪除時間}；full：remote 是否為雲端全部資料
export function reconcile(local, remote, tomb, full) {
  const out = { toLocal: [], toRemote: [], delLocal: [], delRemote: [], clearTomb: [] };
  const seen = new Set();
  for (const r of remote) {
    seen.add(r.id);
    const l = local[r.id], t = tomb[r.id];
    if (r.deleted) {
      if (t) out.clearTomb.push(r.id);
      if (l && l > r.updated) out.toRemote.push(r.id);          // 本機在對方刪除後又改過 → 保留並上傳
      else if (l) out.delLocal.push(r.id);
      continue;
    }
    if (t) {
      if (t >= r.updated) out.delRemote.push(r.id);              // 本機刪除比雲端最後修改晚 → 雲端也刪
      else { out.toLocal.push(r.id); out.clearTomb.push(r.id); } // 別人在刪除後又改過 → 救回來
      continue;
    }
    if (!l || r.updated > l) out.toLocal.push(r.id);
    else if (l > r.updated) out.toRemote.push(r.id);
  }
  if (full) {
    for (const id of Object.keys(local)) if (!seen.has(id) && !tomb[id]) out.toRemote.push(id);
    for (const id of Object.keys(tomb)) if (!seen.has(id)) out.clearTomb.push(id);
  }
  return out;
}

// ---------- 同步器：backend = { put(doc), listen(cb(docs, full)) → 取消函式 } ----------
export function createSync({ store, backend, onRemote = () => { }, onError = () => { }, who = "", whoName = "", uploadLocal = true, delay = 1500 }) {
  const timers = new Map();
  const docOf = id => {
    const C = store.get(id), e = store.entry(id);
    if (!C) return null;
    const data = JSON.stringify(C);
    if (data.length > MAX) { onError({ code: "too-big", id, name: C.name }); return null; }
    return { id, name: C.name || "", place: (e && e.place) || "", n: e && e.n != null ? e.n : null, updated: C.updated, by: who, byName: whoName, deleted: false, data };
  };
  const push = async id => {
    timers.delete(id);
    const d = docOf(id);
    if (d) try { await backend.put(d); } catch (e) { onError(e); }
  };
  const pushDel = async (id, when, keep = true) => {
    const e = store.trash()[id];
    const data = keep && e && e.C ? JSON.stringify(e.C) : "";
    try { await backend.put({ id, name: (e && e.C && e.C.name) || "", updated: when, by: who, deleted: true, data: data.length > MAX ? "" : data }); store.clearTomb(id); } catch (err) { onError(err); }
  };
  const later = id => { clearTimeout(timers.get(id)); timers.set(id, setTimeout(() => push(id), delay)); };
  const apply = (docs, full) => {
    const local = Object.fromEntries(store.index().map(x => [x.id, x.updated || ""]));
    const tomb = store.tombs();
    const byId = new Map(docs.map(d => [d.id, d]));
    const p = reconcile(local, docs, tomb, full);
    if (full) {   // 別的帳號留在本機的案件不上傳
      const fo = store.foreign ? store.foreign() : new Set(), skip = p.toRemote.filter(id => !byId.has(id) && (!uploadLocal || fo.has(id)));
      if (!uploadLocal && store.addForeign) store.addForeign(skip);
      p.toRemote = p.toRemote.filter(id => !skip.includes(id));
    }
    const changed = [];
    const parse = d => { try { return d.data ? JSON.parse(d.data) : null; } catch { return null; } };
    for (const id of p.toLocal) {
      const d = byId.get(id), C = parse(d);
      if (C) { C.updated = d.updated; if (store.putLocal(C, d.n != null ? { n: d.n } : {})) { store.trashDrop(id); changed.push(id); } }
    }
    for (const id of p.delLocal) {
      const d = byId.get(id);
      store.trashPut(id, d.updated, store.get(id) || parse(d), true);
      store.removeLocal(id); changed.push(id);
    }
    for (const id of p.clearTomb) store.clearTomb(id);
    // 最近刪除：跟著雲端（別台刪的放進來、永久刪除的拿掉、過期的清內容）
    const cut = new Date(Date.now() - TRASH_DAYS * 864e5).toISOString();
    for (const d of docs) {
      if (!d.deleted || local[d.id] > d.updated) continue;
      const e = store.trash()[d.id];
      if (!d.data) { if (e && e.synced) { store.trashDrop(d.id); changed.push(d.id); } }
      else if (d.updated < cut) { if (full) pushDel(d.id, d.updated, false); }
      else if (!e || !e.C) { store.trashPut(d.id, d.updated, parse(d), true); changed.push(d.id); }
    }
    for (const id of p.delRemote) pushDel(id, tomb[id]);
    for (const id of p.toRemote) push(id);
    if (changed.length) onRemote(changed);
    return p;
  };
  store.hooks.save = later;
  store.hooks.remove = id => { clearTimeout(timers.get(id)); timers.delete(id); pushDel(id, store.tombs()[id]); };
  store.hooks.purge = (id, at) => pushDel(id, at, false);
  const stop = backend.listen(apply);
  return {
    apply,
    flush() { for (const id of [...timers.keys()]) { clearTimeout(timers.get(id)); push(id); } },
    stop() { this.flush(); store.hooks.save = store.hooks.remove = store.hooks.purge = null; if (stop) stop(); }
  };
}

// ---------- 接上 Firebase ----------
export const cloudEnabled = !!(FIREBASE_CONFIG && FIREBASE_CONFIG.apiKey);
const st = { status: cloudEnabled ? "loading" : "off", user: null, msg: "" };
export const cloudState = () => ({ ...st });
export const isTeamEmail = e => !!e && (TEAM_EMAILS || []).map(x => x.toLowerCase()).includes(String(e).toLowerCase());

let fb = null, sync = null, notify = () => { }, remoteCb = () => { }, repUnsub = null, repCb = () => { };
st.reports = null;   // 問題回報：事務所看全部、訪客看自己的
const set = (status, msg = "") => { st.status = status; st.msg = msg; notify(cloudState()); };
const errMsg = e => e && e.code === "permission-denied" ? (st.role === "guest" ? `這個 Google 帳號（${st.user && st.user.email}）還沒加入訪客名單，請聯絡事務所開通；案件先存在這台裝置` : "這個帳號沒有權限，請改用公司共用的 Google 帳號登入")
  : e && e.code === "too-big" ? `「${e.name}」資料太大，無法上傳雲端（只存在這台裝置）`
  : e && e.code === "unavailable" ? "目前離線，恢復連線後會自動同步"
  : "雲端同步失敗：" + ((e && (e.message || e.code)) || e);

export async function initCloud({ onStatus, onRemote, onReports, store }) {
  notify = onStatus || notify; remoteCb = onRemote || remoteCb; repCb = onReports || repCb;
  if (!cloudEnabled) return;
  try {
    const [app, auth, fs] = await Promise.all(["firebase-app.js", "firebase-auth.js", "firebase-firestore.js"].map(f => import(SDK + f)));
    const a = app.initializeApp(FIREBASE_CONFIG);
    fb = { auth, fs, A: auth.getAuth(a), db: fs.getFirestore(a) };
    auth.getRedirectResult(fb.A).catch(e => set("error", errMsg(e)));
    auth.onAuthStateChanged(fb.A, u => {
      if (sync) { sync.stop(); sync = null; }
      if (repUnsub) { repUnsub(); repUnsub = null; } st.reports = null; repCb(null);
      st.user = u ? { email: u.email, name: u.displayName, uid: u.uid } : null;
      st.role = u ? (isTeamEmail(u.email) ? "team" : "guest") : null;
      if (!u) return set("signedout");
      set("syncing");
      watchReports(u);
      const col = st.role === "team" ? fs.collection(fb.db, "cases") : fs.collection(fb.db, "guests", u.uid, "gcases");
      const owner = store.owner();
      store.setOwner(u.email);
      sync = createSync({
        store, who: u.email, whoName: u.displayName || "", uploadLocal: !owner || owner === u.email,
        onRemote: ids => remoteCb(ids),
        onError: e => { console.warn(e); set(e && e.code === "permission-denied" ? "denied" : "error", errMsg(e)); },
        backend: {
          put: d => fs.setDoc(fs.doc(col, d.id), d),
          listen: cb => {
            let first = true;
            return fs.onSnapshot(col, { includeMetadataChanges: false }, snap => {
              const full = first; first = false;   // 先改旗標：cb 裡的上傳可能同步觸發下一次快照
              const docs = (full ? snap.docs : snap.docChanges().filter(c => c.type !== "removed").map(c => c.doc)).map(x => x.data());
              cb(docs, full);
              if (st.status !== "error" && st.status !== "denied") set("ok");
            }, e => set(e.code === "permission-denied" ? "denied" : "error", errMsg(e)));
          }
        }
      });
    });
    addEventListener("visibilitychange", () => { if (document.hidden && sync) sync.flush(); });
    addEventListener("pagehide", () => sync && sync.flush());
  } catch (e) { console.error(e); set("error", "無法載入雲端元件（網路？）：" + e.message); }
}

// ---------- 事務所專用：訪客案件（只讀）與訪客名單 ----------
export async function listGuestCases() {
  if (!fb || st.role !== "team") return [];
  const snap = await fb.fs.getDocs(fb.fs.collectionGroup(fb.db, "gcases"));
  return snap.docs.map(d => ({ ...d.data(), uid: d.ref.parent.parent.id })).filter(d => !d.deleted && d.data).sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
}
export async function getGuests() {
  if (!fb || st.role !== "team") return [];
  const d = await fb.fs.getDoc(fb.fs.doc(fb.db, "config", "access"));
  return (d.exists() && d.data().guests) || [];
}
export async function setGuests(list) {
  if (!fb || st.role !== "team") return;
  const clean = [...new Set(list.map(e => String(e).trim().toLowerCase()).filter(e => /^[^@\s]+@[^@\s]+$/.test(e)))];
  await fb.fs.setDoc(fb.fs.doc(fb.db, "config", "access"), { guests: clean });
  return clean;
}

// ---------- 問題回報（collection "reports"） ----------
function watchReports(u) {
  const col = fb.fs.collection(fb.db, "reports");
  const q = st.role === "team" ? col : fb.fs.query(col, fb.fs.where("uid", "==", u.uid));
  repUnsub = fb.fs.onSnapshot(q, snap => {
    st.reports = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    repCb(st.reports);
  }, e => { console.warn("reports", e); st.reports = []; repCb(st.reports); });
}
export const MAX_REPORT = MAX;
export async function submitReport(r) {
  if (!fb || !st.user) throw new Error("請先登入");
  const d = { ...r, uid: st.user.uid, email: st.user.email || "", name: st.user.name || "", role: st.role, at: new Date().toISOString(), status: "open", reply: "" };
  const ref = fb.fs.doc(fb.fs.collection(fb.db, "reports"));
  await fb.fs.setDoc(ref, d);
  return ref.id;
}
export async function updateReport(id, patch) {
  if (!fb || st.role !== "team") return;
  await fb.fs.updateDoc(fb.fs.doc(fb.db, "reports", id), patch);
}
export async function deleteReport(id) {
  if (!fb || st.role !== "team") return;
  await fb.fs.deleteDoc(fb.fs.doc(fb.db, "reports", id));
}

export async function cloudSignIn() {
  if (!fb) return;
  const p = new fb.auth.GoogleAuthProvider();
  try { await fb.auth.signInWithPopup(fb.A, p); }
  catch (e) {
    if (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment") return fb.auth.signInWithRedirect(fb.A, p);
    if (e.code !== "auth/popup-closed-by-user" && e.code !== "auth/cancelled-popup-request") set("error", "登入失敗：" + e.message);
  }
}
export async function cloudSignOut() { if (fb) { if (sync) sync.flush(); await fb.auth.signOut(fb.A); } }
