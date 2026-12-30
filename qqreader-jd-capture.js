// QQ阅读活动请求抓取（脱敏版 v2）
// 只记录：请求方法、域名+路径、参数名、奖品/活动类参数值、请求头名称。
// 不记录 Cookie、Token、签名等任何凭证值，日志可以截图分享。
// 手动运行本脚本（generic）会把最近记录逐条发通知，完整记录在脚本日志。

const STORE_KEY = "qqreader_jd_capture_log_v2";
const MAX_KEEP = 30;
const SAFE_VALUE_KEYS = /(prize|gift|reward|item|goods|pool|activity|exchange|redeem|blind|box|level|scene|beast|tab|type|id$)/i;
const INTERESTING_PATH = /(exchange|prize|reward|gift|activity|anniversary|blind|pool|redeem|draw|lottery|benefit|welfare|point|score|lingshi|stone|event)/i;

function summarizePairs(pairs) {
  return pairs.map(([k, v]) => {
    const val = String(v == null ? "" : v);
    if (SAFE_VALUE_KEYS.test(k) && val.length <= 40 && !/(token|sign|cookie|uid|uin|key|secret)/i.test(k)) return `${k}=${val}`;
    return `${k}=<${val.length}字符>`;
  }).join("&");
}

function parsePairs(text) {
  return text.split("&").filter(Boolean).map((p) => {
    const i = p.indexOf("=");
    const k = i < 0 ? p : p.slice(0, i);
    const v = i < 0 ? "" : p.slice(i + 1);
    try { return [decodeURIComponent(k), decodeURIComponent(v)]; } catch (e) { return [k, v]; }
  });
}

function summarizeBody(body, contentType) {
  if (!body) return "";
  const text = typeof body === "string" ? body : "";
  if (!text) return "<非文本body>";
  // multipart 表单：只取字段名和短值
  if (/multipart\/form-data/i.test(contentType || "") || text.includes("Content-Disposition: form-data")) {
    const pairs = [];
    const re = /Content-Disposition: form-data; name="([^"]+)"\r?\n\r?\n([^\r\n]*)/g;
    let m;
    while ((m = re.exec(text)) !== null) pairs.push([m[1], m[2]]);
    if (pairs.length) return summarizePairs(pairs);
    return `<multipart ${text.length}字符，未解析出字段>`;
  }
  try {
    const obj = JSON.parse(text);
    if (obj && typeof obj === "object") {
      return summarizePairs(Object.entries(obj).map(([k, v]) => [k, typeof v === "object" ? JSON.stringify(v) : v]));
    }
  } catch (e) { /* 不是 JSON */ }
  if (/^[^=&\s]+=[^&]*(&[^=&\s]+=[^&]*)*$/.test(text)) return summarizePairs(parsePairs(text));
  return `<body ${text.length}字符，非JSON/表单>`;
}

function loadLog() {
  try { return JSON.parse($persistentStore.read(STORE_KEY) || "[]"); } catch (e) { return []; }
}

if (typeof $request !== "undefined" && $request && $request.url) {
  const url = $request.url;
  const noQuery = url.split("?")[0];
  const query = url.includes("?") ? summarizePairs(parsePairs(url.split("?")[1])) : "";
  const headers = $request.headers || {};
  const contentType = headers["Content-Type"] || headers["content-type"] || "";
  const body = summarizeBody($request.body, contentType);
  const headerNames = Object.keys(headers).join(",");
  const method = $request.method || "GET";
  const line = [
    `${new Date().toLocaleTimeString("zh-CN", { hour12: false })} ${method} ${noQuery}`,
    query ? `query: ${query}` : "",
    body ? `body: ${body}` : "",
    `headers: ${headerNames}`,
  ].filter(Boolean).join("\n");

  const log = loadLog();
  // 同一请求（方法+路径+参数名）60秒内不重复记、不重复通知
  const fingerprint = `${method} ${noQuery} ${query.replace(/=<\d+字符>/g, "")} ${body.replace(/=<\d+字符>/g, "")}`;
  const now = Date.now();
  const lastSeen = {};
  try { Object.assign(lastSeen, JSON.parse($persistentStore.read(STORE_KEY + "_seen") || "{}")); } catch (e) {}
  const isDup = lastSeen[fingerprint] && now - lastSeen[fingerprint] < 60000;
  lastSeen[fingerprint] = now;
  $persistentStore.write(JSON.stringify(lastSeen), STORE_KEY + "_seen");

  if (!isDup) {
    log.push(line);
    while (log.length > MAX_KEEP) log.shift();
    $persistentStore.write(JSON.stringify(log), STORE_KEY);
    console.log("[QQ阅读抓取]\n" + line);
    if (INTERESTING_PATH.test(noQuery)) {
      const detail = [query ? `query: ${query}` : "", body ? `body: ${body}` : ""].filter(Boolean).join("\n");
      $notification.post("QQ阅读抓取", `${method} ${noQuery.replace("https://", "")}`, detail.slice(0, 500));
    }
  }
  $done({});
} else {
  const log = loadLog();
  if (!log.length) {
    $notification.post("QQ阅读抓取", "还没有记录", "更新模块后打开QQ阅读活动页、点一次抢兑，再回来运行我。");
  } else {
    console.log("[QQ阅读抓取-全部记录]\n" + log.join("\n———\n"));
    log.slice(-6).forEach((line, i, arr) => {
      $notification.post(`QQ阅读抓取 ${i + 1}/${arr.length}`, "", line.slice(0, 700));
    });
  }
  $done({});
}
