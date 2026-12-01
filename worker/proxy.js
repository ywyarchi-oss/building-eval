// 選用：Cloudflare Worker 代理（免費方案即可）
// 只有在「自動查詢」顯示「連線失敗」（政府網站不允許瀏覽器跨網域讀取）時才需要。
// 部署：Cloudflare 後台 → Workers → 建立 → 把這個檔案的內容貼上 → 部署，
//       把得到的網址（https://xxx.workers.dev）填到系統「設定」頁的「代理網址」。
// 安全：只轉送 *.gov.tw 的 GET 請求，其他一律拒絕。
export default {
  async fetch(req) {
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS" };
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    if (req.method !== "GET") return new Response("只接受 GET", { status: 405, headers: cors });
    const target = new URL(req.url).searchParams.get("url");
    let u;
    try { u = new URL(target); } catch { return new Response("缺少 url 參數", { status: 400, headers: cors }); }
    if (u.protocol !== "https:" && u.protocol !== "http:") return new Response("不支援", { status: 400, headers: cors });
    if (!/(^|\.)gov\.tw$/i.test(u.hostname)) return new Response("只允許政府網站（*.gov.tw）", { status: 403, headers: cors });
    const r = await fetch(u.toString(), { headers: { "User-Agent": "building-eval-proxy" }, cf: { cacheTtl: 3600 } });
    const h = new Headers(r.headers);
    Object.entries(cors).forEach(([k, v]) => h.set(k, v));
    return new Response(r.body, { status: r.status, headers: h });
  }
};
