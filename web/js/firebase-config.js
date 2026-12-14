// Firebase 專案設定（Firebase 主控台 → 專案設定 → 你的應用程式 → firebaseConfig）
// 這段不是密碼；誰能讀寫資料由 Firestore「規則」控制（只允許公司共用帳號）。
// 改成 null = 不啟用雲端同步，案件只存在各自的瀏覽器。
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyAAMVBf3ReymRHFETHmhudVjdfsGJgVmqY",
  authDomain: "building-eval.firebaseapp.com",
  projectId: "building-eval",
  storageBucket: "building-eval.firebasestorage.app",
  messagingSenderId: "239631884849",
  appId: "1:239631884849:web:acd4fddd45ce588efbab10"
};

// 事務所帳號：可讀寫全部案件、看訪客案件、管理訪客名單。其他 Google 帳號一律視為訪客。
export const TEAM_EMAILS = ["ywyarchi@gmail.com"];
