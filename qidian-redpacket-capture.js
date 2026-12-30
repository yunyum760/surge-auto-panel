// 起点红包广场请求抓取（脱敏版 v1）
// 目的：确认红包列表/抢红包走哪个接口、参数里有没有签名类字段、响应里红包对象长什么样。
// 只记录：方法、域名+路径、参数名（红包类参数才记值）、请求头名称、响应 JSON 的字段结构。
// 不记录 Cookie、Token、签名、QIMEI、用户 ID 等任何凭证/身份值，日志可以截图分享。

const STORE_KEY = "qidian_redpacket_capture_log_v1";
const MAX_KEEP = 40;
// 只对这些参数记值（红包本身的属性），其余一律只记长度
const SAFE_VALUE_KEYS = /^(bookid|packetid|redpacketid|redid|type|packettype|votetype|tickettype|amount|count|num|total|remain|left|status|state|page|pagesize|sort|tab|channel|source)$/i;
const SENSITIVE_KEYS = /(token|sign|cookie|uid|uin|userid|qimei|device|imei|idfa|key|secret|session|auth|password|captcha|verify)/i;
const INTERESTING_PATH = /(red|packet|hongbao|reward|bonus|vote|ticket|welfare|benefit|gift)/i;

function summarizePairs(pairs) {
  return pairs.map(([k, v]) => {
    const val = String(v == null ? "" : v);
    if (SAFE_VALUE_KEYS.test(k) && !SENSITIVE_KEYS.test(k) && val.length <= 30) return `${k}=${val}`;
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

function pushLog(line) {
  const log = loadLog();
  log.push(line);
  while (log.length > MAX_KEEP) log.shift();
  $persistentStore.write(JSON.stringify(log), STORE_KEY);
  console.log("[起点红包抓取]\n" + line);
}

function timeNow() {
  return new Date().toLocaleTimeString("zh-CN", { hour12: false });
}

// 响应分析：只提取字段结构和红包类对象的属性名/安全值，不记原文
function analyzeResponse(url, body) {
  const text = typeof body === "string" ? body : "";
  if (!text) return;
  let root = null;
  try { root = JSON.parse(text); } catch (e) { /* 非 JSON */ }
  if (!root || typeof root !== "object") {
    pushLog(`${timeNow()} 响应 ${url.split("?")[0]}（${text.length}字符，非JSON）`);
    return;
  }
  const topKeys = Object.keys(root).join(",");
  // 找疑似红包对象：同时带 id 类字段和金额/数量/类型类字段
  const packets = [];
  const seen = new Set();
  const walk = (node, depth) => {
    if (!node || typeof node !== "object" || depth > 8 || packets.length >= 12) return;
    if (Array.isArray(node)) { node.slice(0, 30).forEach((n) => walk(n, depth + 1)); return; }
    const keys = Object.keys(node);
    const hasId = keys.some((k) => /(packet|red).*id$|^id$/i.test(k));
    const hasAmount = keys.some((k) => /(amount|coin|point|total|remain|count|num)/i.test(k));
    if (hasId && hasAmount) {
      const desc = keys
        .filter((k) => !SENSITIVE_KEYS.test(k))
        .map((k) => {
          const v = node[k];
          if (v != null && typeof v !== "object" && (SAFE_VALUE_KEYS.test(k) || /(amount|coin|remain|total|count|type|status)/i.test(k)) && String(v).length <= 30) return `${k}=${v}`;
          return k;
        }).join(" ");
      if (!seen.has(desc)) { seen.add(desc); packets.push(desc); }
    }
    Object.values(node).forEach((v) => walk(v, depth + 1));
  };
  walk(root, 0);
  // 结果类字段（抢红包成功/失败判断用），只记字段名和短状态值
  const resultBits = [];
  ["Result", "result", "Code", "code", "Message", "message", "Msg", "msg"].forEach((k) => {
    if (root[k] != null && typeof root[k] !== "object") resultBits.push(`${k}=${String(root[k]).slice(0, 40)}`);
  });
  const line = [
    `${timeNow()} 响应 ${url.split("?")[0]}（${text.length}字符）`,
    `顶层字段: ${topKeys}`,
    resultBits.length ? `结果: ${resultBits.join(" ")}` : "",
    packets.length ? `疑似红包对象(${packets.length}):\n${packets.join("\n")}` : "疑似红包对象: 未找到",
  ].filter(Boolean).join("\n");
  pushLog(line);
  $notification.post("起点红包抓取：响应分析", url.split("?")[0].replace("https://", ""),
    (resultBits.join(" ") + (packets.length ? `\n${packets.slice(0, 5).join("\n")}` : "\n未找到红包对象")).slice(0, 800));
}

if (typeof $response !== "undefined" && $response && typeof $request !== "undefined" && $request && $request.url) {
  if (INTERESTING_PATH.test($request.url.split("?")[0])) analyzeResponse($request.url, $response.body);
  $done({});
} else if (typeof $request !== "undefined" && $request && $request.url) {
  const url = $request.url;
  const noQuery = url.split("?")[0];
  const query = url.includes("?") ? summarizePairs(parsePairs(url.split("?")[1])) : "";
  const headers = $request.headers || {};
  const contentType = headers["Content-Type"] || headers["content-type"] || "";
  const body = summarizeBody($request.body, contentType);
  const headerNames = Object.keys(headers).join(",");
  const method = $request.method || "GET";
  const interesting = INTERESTING_PATH.test(noQuery);
  // 不相关请求只记一行路径（帮确认红包广场到底走哪个域名/路径），不刷通知
  const line = interesting ? [
    `${timeNow()} ${method} ${noQuery}`,
    query ? `query: ${query}` : "",
    body ? `body: ${body}` : "",
    `headers: ${headerNames}`,
  ].filter(Boolean).join("\n") : `${timeNow()} ${method} ${noQuery}`;

  const fingerprint = `${method} ${noQuery} ${query.replace(/=<\d+字符>/g, "")} ${body.replace(/=<\d+字符>/g, "")}`;
  const now = Date.now();
  const lastSeen = {};
  try { Object.assign(lastSeen, JSON.parse($persistentStore.read(STORE_KEY + "_seen") || "{}")); } catch (e) {}
  const isDup = lastSeen[fingerprint] && now - lastSeen[fingerprint] < 30000;
  lastSeen[fingerprint] = now;
  $persistentStore.write(JSON.stringify(lastSeen), STORE_KEY + "_seen");

  if (!isDup) {
    pushLog(line);
    if (interesting) {
      const detail = [query ? `query: ${query}` : "", body ? `body: ${body}` : "", `headers: ${headerNames}`].filter(Boolean).join("\n");
      $notification.post("起点红包抓取", `${method} ${noQuery.replace("https://", "")}`, detail.slice(0, 700));
    }
  }
  $done({});
} else {
  const log = loadLog();
  if (!log.length) {
    $notification.post("起点红包抓取", "还没有记录", "启用模块后打开起点红包广场刷新一次、点抢一个红包，再回来运行我。");
  } else {
    console.log("[起点红包抓取-全部记录]\n" + log.join("\n———\n"));
    // 优先发带 query/headers 的详细记录和响应分析
    const detailed = log.filter((l) => l.includes("query:") || l.includes("响应 ") || l.includes("body:"));
    const show = (detailed.length ? detailed : log).slice(-6);
    show.forEach((line, i, arr) => {
      $notification.post(`起点红包抓取 ${i + 1}/${arr.length}`, "", line.slice(0, 800));
    });
  }
  $done({});
}
