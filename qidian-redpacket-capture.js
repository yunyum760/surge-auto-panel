// 起点红包广场请求抓取（脱敏版 v4）
// 目的：确认红包列表/抢红包走哪个接口、参数里有没有签名类字段、响应里红包对象长什么样。
// 只记录：方法、域名+路径、参数名（红包类参数才记值）、请求头名称、响应 JSON 的字段结构。
// 不记录 Cookie、Token、签名、QIMEI、用户 ID 等任何凭证/身份值，日志可以截图分享。

const STORE_KEY = "qidian_redpacket_capture_log_v2";
const MAX_KEEP = 40;
// 只对这些参数记值（红包本身的属性），其余一律只记长度
const SAFE_VALUE_KEYS = /^(bookid|hongbaoid|banid|pn|pz|packetid|redpacketid|redid|type|packettype|votetype|tickettype|amount|count|num|total|remain|left|status|state|page|pagesize|sort|tab|channel|source)$/i;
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

// 安全值展示：数字/布尔直接记，字符串只记名称/类型/状态类短值，其余只记长度
function safeValue(k, v) {
  if (/(userid|uid|nick|avatar|url|token|cookie|qimei|session|sign)/i.test(k)) return `${k}=<${String(v == null ? "" : v).length}字符>`;
  if (v == null) return `${k}=null`;
  if (typeof v === "number" || typeof v === "boolean") return `${k}=${v}`;
  if (typeof v === "string") {
    if (!SENSITIVE_KEYS.test(k) && /(name|title|type|status|state|desc|time|date|hongbaoid|bookid)/i.test(k) && v.length <= 30) return `${k}=${v}`;
    return `${k}=<${v.length}字符>`;
  }
  if (Array.isArray(v)) return `${k}=[${v.length}项]`;
  return `${k}={${Object.keys(v).join(",")}}`;
}

// 响应结构树：字段名+类型，数组只展开第一个元素
function structure(node, depth) {
  if (depth > 4 || node == null || typeof node !== "object") return "";
  if (Array.isArray(node)) return node.length ? `[${node.length}项] ${structure(node[0], depth + 1)}` : "[0项]";
  return Object.entries(node).map(([k, v]) => {
    if (v != null && typeof v === "object") return `${k}:${structure(v, depth + 1)}`;
    return safeValue(k, v);
  }).join(" | ");
}

// 响应分析 v2：完整路径进正文，红包对象按 hongBaoId 识别并全字段脱敏展示
function analyzeResponse(url, body) {
  const text = typeof body === "string" ? body : "";
  const path = url.split("?")[0].replace("https://magev6.if.qidian.com", "");
  if (!text) return;
  let root = null;
  try { root = JSON.parse(text); } catch (e) { /* 非 JSON */ }
  if (!root || typeof root !== "object") {
    pushLog(`${timeNow()} 响应v4 ${path}（${text.length}字符，非JSON）`);
    return;
  }
  // GetSquareV2 列表：紧凑摘要（状态分布+字段名+数值字段），避免通知截断
  if (/GetSquareV2/i.test(path)) {
    const list = [];
    const collect = (node, depth) => {
      if (!node || typeof node !== "object" || depth > 8) return;
      if (Array.isArray(node)) { node.forEach((n) => collect(n, depth + 1)); return; }
      if (Object.keys(node).some((k) => /^hongbaoid$/i.test(k))) list.push(node);
      Object.values(node).forEach((v) => collect(v, depth + 1));
    };
    collect(root, 0);
    const qtype = (url.match(/[?&]type=(\d+)/) || [])[1] || "?";
    const dist = (key) => {
      const m = {};
      list.forEach((o) => { const v = o[key]; m[v] = (m[v] || 0) + 1; });
      return Object.entries(m).map(([k, v]) => `${k}:${v}`).join(" ");
    };
    const first = list[0] || {};
    const numeric = Object.entries(first)
      .filter(([k, v]) => typeof v === "number" && !/(id|time)/i.test(k))
      .map(([k, v]) => `${k}=${v}`).join(" ");
    const ages = list.map((o) => o.TimeOfCreateHongbao).filter((t) => typeof t === "number")
      .map((t) => Math.round((Date.now() - t) / 1000));
    const line = [
      `${timeNow()} 列表v4 type=${qtype} 共${list.length}个`,
      `Status分布: ${dist("Status")}`,
      `Type分布: ${dist("Type")}`,
      ages.length ? `最新包年龄: ${Math.min(...ages)}秒 最旧: ${Math.max(...ages)}秒` : "",
      `字段名: ${Object.keys(first).join(",")}`,
      `首包数值: ${numeric}`,
      list.slice(0, 3).map((o) => `${o.BookName || ""} Type=${o.Type} Status=${o.Status}`).join("\n"),
    ].filter(Boolean).join("\n");
    pushLog(line);
    $notification.post("起点红包抓取v4：列表", `type=${qtype} 共${list.length}个`, line.slice(0, 950));
    return;
  }
  const packets = [];
  const seen = new Set();
  const walk = (node, depth) => {
    if (!node || typeof node !== "object" || depth > 8 || packets.length >= 8) return;
    if (Array.isArray(node)) { node.slice(0, 30).forEach((n) => walk(n, depth + 1)); return; }
    const keys = Object.keys(node);
    if (keys.some((k) => /^hongbaoid$/i.test(k))) {
      const desc = keys.filter((k) => !/(token|cookie|qimei|userid|uid|avatar|url|nick)/i.test(k))
        .map((k) => safeValue(k, node[k])).join(" ");
      if (!seen.has(desc)) { seen.add(desc); packets.push(desc); }
    }
    Object.values(node).forEach((v) => walk(v, depth + 1));
  };
  walk(root, 0);
  const resultBits = [];
  ["Result", "result", "Code", "code", "Message", "message", "Msg", "msg"].forEach((k) => {
    if (root[k] != null && typeof root[k] !== "object") resultBits.push(`${k}=${String(root[k]).slice(0, 40)}`);
  });
  const line = [
    `${timeNow()} 响应v4 ${path}（${text.length}字符）`,
    resultBits.length ? `结果: ${resultBits.join(" ")}` : "",
    `结构: ${structure(root, 0).slice(0, 900)}`,
    packets.length ? `红包对象(${packets.length}):\n${packets.join("\n")}` : "红包对象: 未找到",
  ].filter(Boolean).join("\n");
  pushLog(line);
  $notification.post("起点红包抓取v4：响应", resultBits.join(" "),
    (`${path}\n` + (packets.length ? packets.slice(0, 4).join("\n") : `结构: ${structure(root, 0)}`)).slice(0, 950));
}

if (typeof $response !== "undefined" && $response && typeof $request !== "undefined" && $request && $request.url) {
  const rp = $request.url.split("?")[0];
  if (INTERESTING_PATH.test(rp) && !/reddot/i.test(rp)) analyzeResponse($request.url, $response.body);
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
  const interesting = INTERESTING_PATH.test(noQuery) && !/reddot/i.test(noQuery);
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
      const detail = [`${method} ${noQuery.replace("https://magev6.if.qidian.com", "")}`, query ? `query: ${query}` : "", body ? `body: ${body}` : "", `headers: ${headerNames}`].filter(Boolean).join("\n");
      $notification.post("起点红包抓取v4", method, detail.slice(0, 950));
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
