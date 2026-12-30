// QQ阅读活动请求抓取（脱敏版 v4）
// 请求模式：只记录方法、域名+路径、参数名、奖品类参数值、请求头名称。
// 响应模式：只从活动页代码/数据里提取兑换类接口路径和奖品类字段，不记录页面原文。
// 不记录 Cookie、Token、签名等任何凭证值，日志可以截图分享。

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

function pushLog(line) {
  const log = loadLog();
  log.push(line);
  while (log.length > MAX_KEEP) log.shift();
  $persistentStore.write(JSON.stringify(log), STORE_KEY);
  console.log("[QQ阅读抓取]\n" + line);
}

// 响应分析：提取兑换类接口路径（去掉 query，防凭证泄露）和奖品类字段
function analyzeResponse(url, body) {
  const text = typeof body === "string" ? body : "";
  if (!text) return;
  const paths = new Set();
  const pathRe = /(?:https?:\/\/[A-Za-z0-9.\-]+)?(\/[A-Za-z0-9_\-\/]*(?:exchange|redeem|prize|reward|gift|draw|lottery|blind|pool|claim|receive)[A-Za-z0-9_\-\/]*)/gi;
  let m;
  while ((m = pathRe.exec(text)) !== null && paths.size < 25) {
    const p = m[1].replace(/\/+$/, "");
    if (p.length > 3 && !/\.(png|jpg|jpeg|gif|css|svg|woff2?)$/i.test(p)) paths.add(p);
  }
  const fields = new Set();
  const fieldRe = /"(prize\w*|gift\w*|reward\w*|goods\w*|pool\w*)"\s*:\s*"?([\w\-]{1,40})"?/gi;
  while ((m = fieldRe.exec(text)) !== null && fields.size < 25) {
    if (!/(token|sign|key|secret)/i.test(m[1])) fields.add(`${m[1]}=${m[2]}`);
  }
  // 页面引用的 JS 文件名（接口可能在 JS 里，记下文件名方便下一轮定向抓）
  const jsFiles = new Set();
  const jsRe = /([A-Za-z0-9_\-\.]+\.js)/g;
  while ((m = jsRe.exec(text)) !== null && jsFiles.size < 15) jsFiles.add(m[1]);

  // 奖品清单：递归找带 id+名称+state 的对象（prizePage 的 poolReward）
  const prizes = [];
  try {
    const seen = new Set();
    const walk = (node) => {
      if (!node || typeof node !== "object" || prizes.length >= 30) return;
      if (Array.isArray(node)) { node.forEach(walk); return; }
      const name = node.shortName || node.prizeName || node.name;
      if (node.id != null && name && (node.state != null || node.dayLimit != null || node.totalLimit != null)) {
        const key = `${node.id}|${name}`;
        if (!seen.has(key)) {
          seen.add(key);
          prizes.push(`id=${node.id} ${name} state=${node.state} type=${node.type} 每日=${node.dayLimit} 总量=${node.totalLimit}`);
        }
      }
      Object.values(node).forEach(walk);
    };
    walk(JSON.parse(text));
  } catch (e) { /* 不是 JSON 就跳过 */ }
  if (prizes.length) {
    const pline = `${new Date().toLocaleTimeString("zh-CN", { hour12: false })} 奖品清单\n${prizes.join("\n")}`;
    pushLog(pline);
    $notification.post("QQ阅读抓取：奖品清单", "找到 id= 对应50元京东卡那行截图发我", prizes.join("\n").slice(0, 900));
  }

  const line = [
    `${new Date().toLocaleTimeString("zh-CN", { hour12: false })} 响应分析 ${url.split("?")[0]}（${text.length}字符）`,
    paths.size ? `接口路径:\n${[...paths].join("\n")}` : "接口路径: 未找到",
    fields.size ? `奖品字段: ${[...fields].join(", ")}` : "",
    jsFiles.size ? `JS文件: ${[...jsFiles].join(", ")}` : "",
  ].filter(Boolean).join("\n");
  pushLog(line);
  $notification.post("QQ阅读抓取：页面接口分析", url.split("?")[0].replace("https://", ""),
    (paths.size ? [...paths].join("\n") : "未找到兑换类接口路径") + (fields.size ? `\n字段: ${[...fields].join(", ")}` : ""));
}

if (typeof $response !== "undefined" && $response && typeof $request !== "undefined" && $request && $request.url) {
  analyzeResponse($request.url, $response.body);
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
  const line = [
    `${new Date().toLocaleTimeString("zh-CN", { hour12: false })} ${method} ${noQuery}`,
    query ? `query: ${query}` : "",
    body ? `body: ${body}` : "",
    `headers: ${headerNames}`,
  ].filter(Boolean).join("\n");

  const fingerprint = `${method} ${noQuery} ${query.replace(/=<\d+字符>/g, "")} ${body.replace(/=<\d+字符>/g, "")}`;
  const now = Date.now();
  const lastSeen = {};
  try { Object.assign(lastSeen, JSON.parse($persistentStore.read(STORE_KEY + "_seen") || "{}")); } catch (e) {}
  const isDup = lastSeen[fingerprint] && now - lastSeen[fingerprint] < 60000;
  lastSeen[fingerprint] = now;
  $persistentStore.write(JSON.stringify(lastSeen), STORE_KEY + "_seen");

  if (!isDup) {
    pushLog(line);
    if (INTERESTING_PATH.test(noQuery)) {
      const detail = [query ? `query: ${query}` : "", body ? `body: ${body}` : ""].filter(Boolean).join("\n");
      $notification.post("QQ阅读抓取", `${method} ${noQuery.replace("https://", "")}`, detail.slice(0, 500));
    }
  }
  $done({});
} else {
  const log = loadLog();
  if (!log.length) {
    $notification.post("QQ阅读抓取", "还没有记录", "更新模块后打开QQ阅读活动奖品页刷新一次，再回来运行我。");
  } else {
    console.log("[QQ阅读抓取-全部记录]\n" + log.join("\n———\n"));
    log.slice(-6).forEach((line, i, arr) => {
      $notification.post(`QQ阅读抓取 ${i + 1}/${arr.length}`, "", line.slice(0, 700));
    });
  }
  $done({});
}
