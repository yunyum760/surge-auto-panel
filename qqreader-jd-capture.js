// QQ阅读活动请求抓取（脱敏版）
// 只记录：请求方法、域名+路径、参数名、奖品/活动类参数值、请求头名称。
// 不记录 Cookie、Token、签名等任何凭证值，日志可以截图分享。
// 手动运行本脚本（generic）会把最近记录通过通知发出来。

const STORE_KEY = "qqreader_jd_capture_log_v1";
const MAX_KEEP = 30;
const SAFE_VALUE_KEYS = /(prize|gift|reward|item|goods|pool|activity|exchange|redeem|blind|box|level|scene|beast)/i;
const INTERESTING_PATH = /(exchange|prize|reward|gift|activity|anniversary|blind|pool|redeem|draw|lottery|benefit|welfare|point|score|lingshi|stone)/i;

function summarizeParams(pairs) {
  // pairs: [[key, value], ...]
  return pairs.map(([k, v]) => {
    const val = String(v == null ? "" : v);
    if (SAFE_VALUE_KEYS.test(k) && val.length <= 40) return `${k}=${val}`;
    return `${k}=<${val.length}字符>`;
  }).join("&");
}

function parseQuery(url) {
  const q = url.split("?")[1];
  if (!q) return "";
  const pairs = q.split("&").filter(Boolean).map((p) => {
    const i = p.indexOf("=");
    return i < 0 ? [decodeURIComponent(p), ""] : [decodeURIComponent(p.slice(0, i)), decodeURIComponent(p.slice(i + 1))];
  });
  return summarizeParams(pairs);
}

function summarizeBody(body) {
  if (!body) return "";
  const text = typeof body === "string" ? body : "";
  if (!text) return "<非文本body>";
  try {
    const obj = JSON.parse(text);
    if (obj && typeof obj === "object") {
      return summarizeParams(Object.entries(obj).map(([k, v]) => [k, typeof v === "object" ? JSON.stringify(v) : v]));
    }
  } catch (e) { /* 不是 JSON，往下按表单处理 */ }
  if (/^[^=&]+=[^&]*(&[^=&]+=[^&]*)*$/.test(text)) {
    return summarizeParams(text.split("&").map((p) => {
      const i = p.indexOf("=");
      return [decodeURIComponent(p.slice(0, i)), decodeURIComponent(p.slice(i + 1))];
    }));
  }
  return `<body ${text.length}字符，非JSON/表单>`;
}

function loadLog() {
  try { return JSON.parse($persistentStore.read(STORE_KEY) || "[]"); } catch (e) { return []; }
}

if (typeof $request !== "undefined" && $request && $request.url) {
  const url = $request.url;
  const noQuery = url.split("?")[0];
  const query = parseQuery(url);
  const body = summarizeBody($request.body);
  const headerNames = Object.keys($request.headers || {}).join(",");
  const line = [
    `${new Date().toLocaleTimeString("zh-CN", { hour12: false })} ${$request.method || "GET"} ${noQuery}`,
    query ? `query: ${query}` : "",
    body ? `body: ${body}` : "",
    `headers: ${headerNames}`,
  ].filter(Boolean).join("\n");

  const log = loadLog();
  log.push(line);
  while (log.length > MAX_KEEP) log.shift();
  $persistentStore.write(JSON.stringify(log), STORE_KEY);
  console.log("[QQ阅读抓取]\n" + line);

  if (INTERESTING_PATH.test(noQuery) || INTERESTING_PATH.test(query) || INTERESTING_PATH.test(body)) {
    $notification.post("QQ阅读抓取：疑似活动请求", noQuery, (query || body || "").slice(0, 300));
  }
  $done({});
} else {
  // 手动运行：把最近记录发通知，方便截图
  const log = loadLog();
  if (!log.length) {
    $notification.post("QQ阅读抓取", "还没有记录", "启用模块后打开QQ阅读活动页、点一次抢兑，再回来运行我。");
  } else {
    const recent = log.slice(-8).join("\n———\n");
    console.log("[QQ阅读抓取-最近记录]\n" + recent);
    $notification.post(`QQ阅读抓取：最近${Math.min(8, log.length)}条`, "完整记录在脚本日志里", recent.slice(0, 900));
  }
  $done({});
}
