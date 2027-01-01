// 起点月包额度抓取 v1.7
// 只记录红包/月票接口响应里的包字段与疑似额度字段，不记录 Cookie、签名、令牌。
const STORE_KEY = "qidian_monthpacket_capture_v1";
const BOOK_MAP_KEY = "qidian_monthpacket_bookmap_v1";
const SENSITIVE = /signature|sign|token|cookie|qdsign|session|validate|seccode|challenge/i;
const QUOTA_KEY = /^(?!.*(id|time|date|version|type|status)).*$/i;

function isObj(v) { return v && typeof v === "object"; }

function cleanObj(node) {
  const out = {};
  Object.keys(node).forEach(k => {
    if (SENSITIVE.test(k)) return;
    const v = node[k];
    if (v === null || ["number", "boolean"].includes(typeof v)) out[k] = v;
    else if (typeof v === "string" && v.length <= 80) out[k] = v;
    else if (isObj(v) && !Array.isArray(v)) {
      const sub = cleanObj(v);
      if (Object.keys(sub).length) out[k] = sub;
    }
  });
  return out;
}

function walk(node, path, out, depth) {
  if (!isObj(node) || depth > 8) return;
  if (Array.isArray(node)) {
    node.forEach((item, i) => walk(item, path + "[" + i + "]", out, depth + 1));
    return;
  }
  const keys = Object.keys(node);
  if (keys.some(k => /^hongbaoid$/i.test(k))) out.packets.push(cleanObj(node));
  const bookId = node.BookId || node.bookId;
  const bookName = node.BookName || node.bookName;
  if (bookId && bookName) out.bookNames[String(bookId)] = String(bookName);
  if (bookName && !out.firstBookName) out.firstBookName = String(bookName);
  keys.forEach(k => {
    if (SENSITIVE.test(k)) return;
    const v = node[k];
    if (typeof v === "number" && QUOTA_KEY.test(k)) {
      out.quotaFields.push({ key: k, value: v });
    }
    walk(v, path + "." + k, out, depth + 1);
  });
}

function remainValues(record) {
  const vals = [];
  const seen = {};
  function scan(node, depth) {
    if (!isObj(node) || depth > 6) return;
    Object.keys(node).forEach(k => {
      const v = node[k];
      if (typeof v === "number" && /(remain|left|surplus|rest)/i.test(k) && /(count|num|times|quota)/i.test(k) && !/(value|amount|point|coin)/i.test(k)) {
        const key = k + "=" + v;
        if (!seen[key]) { seen[key] = 1; vals.push({ key: k, value: v }); }
      }
      scan(v, depth + 1);
    });
  }
  (record.packets || []).filter(p => Number(p.Type) === 1 && Number(p.HongbaoId) > 0 && Number(p.Status) !== -3)
    .forEach(p => scan(p, 0));
  if (!vals.length) {
    (record.quotaFields || []).forEach(f => {
      if (/(remain|left|surplus|rest)/i.test(f.key) && /(count|num|times|quota)/i.test(f.key) && !/(value|amount|point|coin)/i.test(f.key)) vals.push(f);
    });
  }
  return vals;
}

function summarize(record) {
  const vals = remainValues(record);
  if (!vals.length) {
    const seen = {}; const cand = [];
    (record.quotaFields || []).forEach(f => {
      const s2 = f.key + "=" + f.value;
      if (!seen[s2]) { seen[s2] = 1; cand.push(s2); }
    });
    return "未找到剩余红包次数字段（接口：" + record.endpoint + "）\n候选字段：" + cand.slice(0, 25).join("，");
  }
  const total = vals.reduce((a, f) => a + f.value, 0);
  return "剩余红包次数：" + total + " 次（每日上限 200 次）";
}

function titleOf(record) {
  return record.bookName ? "《" + record.bookName + "》月包额度" : "起点月包额度抓取 v1.7";
}

if (typeof $response !== "undefined" && $response && $response.body) {
  try {
    const url = ($request && $request.url) || "";
    const endpoint = url.split("?")[0].split("/").pop() || "unknown";
    const bookIdMatch = url.match(/[?&]bookId=(\d+)/i);
    const reqBookId = bookIdMatch ? bookIdMatch[1] : null;
    if (/recomticket/i.test(endpoint)) { $done({}); return; } // 推票接口不记录、不弹窗，避免覆盖月包数据
    // 记录最近命中的接口路径，便于定位发红包界面的真实接口
    try {
      const eps = JSON.parse($persistentStore.read(STORE_KEY + "_endpoints") || "[]");
      const fullPath = url.split("?")[0];
      if (eps[eps.length - 1] !== fullPath) eps.push(fullPath);
      $persistentStore.write(JSON.stringify(eps.slice(-30)), STORE_KEY + "_endpoints");
    } catch (e) {}
    const data = JSON.parse($response.body);
    const out = { packets: [], quotaFields: [], bookNames: {}, firstBookName: null };
    walk(data, "$", out, 0);

    let bookMap = {};
    try { bookMap = JSON.parse($persistentStore.read(BOOK_MAP_KEY) || "{}"); } catch (e) {}
    Object.assign(bookMap, out.bookNames);
    $persistentStore.write(JSON.stringify(bookMap), BOOK_MAP_KEY);

    let bookName = null;
    if (reqBookId && bookMap[reqBookId]) bookName = bookMap[reqBookId];
    if (!bookName && out.packets.length) {
      const named = out.packets.find(p => p.BookName);
      if (named) bookName = named.BookName;
    }
    if (!bookName) bookName = out.firstBookName;

    const record = {
      time: new Date().toISOString(),
      endpoint: endpoint,
      bookName: bookName,
      packets: out.packets.slice(0, 30),
      quotaFields: out.quotaFields.slice(0, 60)
    };
    const summary = summarize(record);
    console.log("[起点月包额度抓取 v1.7] " + endpoint + " book=" + (bookName || "?") +
      " packets=" + record.packets.length + " quotaFields=" + record.quotaFields.length);
    if (endpoint === "getHongbaoRankList") { $done({}); } // 排行榜只记书名映射，不弹窗
    else if (!record.packets.length && !record.quotaFields.length) { $done({}); }
    else {
      const dedupeKey = endpoint + "|" + (bookName || "") + "|" + summary;
      let last = {};
      try { last = JSON.parse($persistentStore.read(STORE_KEY + "_dedupe") || "{}"); } catch (e) {}
      $persistentStore.write(JSON.stringify(record), STORE_KEY);
      $persistentStore.write(JSON.stringify(record), STORE_KEY + "_" + endpoint);
      if (last.key === dedupeKey && Date.now() - last.time < 60000) { $done({}); }
      else {
        $persistentStore.write(JSON.stringify({ key: dedupeKey, time: Date.now() }), STORE_KEY + "_dedupe");
        $notification.post(titleOf(record), "月包额度抓取 v1.7", summary);
        $done({});
      }
    }
  } catch (e) {
    $notification.post("起点月包额度抓取 v1.7", "解析失败", String(e).slice(0, 200));
    $done({});
  }
} else {
  const raw = $persistentStore.read(STORE_KEY);
  if (!raw) {
    $notification.post("起点月包额度抓取 v1.7", "暂无记录", "先启用模块，再打开起点发月包/投票界面或排行榜书籍的红包面板。");
  } else {
    const record = JSON.parse(raw);
    $notification.post(titleOf(record), "最近一次 " + record.time, summarize(record));
  }
  $done({});
}
