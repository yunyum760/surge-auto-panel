// 起点月包额度抓取 v1.1
// 只记录红包/月票接口响应里的包字段与疑似额度字段，不记录 Cookie、签名、令牌。
const STORE_KEY = "qidian_monthpacket_capture_v1";
const SENSITIVE = /signature|sign|token|cookie|qdsign|session|validate|seccode|challenge/i;
const QUOTA_KEY = /remain|left|quota|amount|value|total|balance|point|coin|reward|num|count/i;

function isObj(v) { return v && typeof v === "object"; }

function walk(node, path, out, depth) {
  if (!isObj(node) || depth > 8) return;
  if (Array.isArray(node)) {
    node.forEach((item, i) => walk(item, path + "[" + i + "]", out, depth + 1));
    return;
  }
  const keys = Object.keys(node);
  const hasPacketId = keys.some(k => /^hongbaoid$/i.test(k));
  if (hasPacketId) {
    const packet = {};
    keys.forEach(k => {
      if (SENSITIVE.test(k)) return;
      const v = node[k];
      if (v === null || ["number", "boolean"].includes(typeof v)) packet[k] = v;
      else if (typeof v === "string" && v.length <= 60) packet[k] = v;
      else if (isObj(v) && !Array.isArray(v)) {
        const sub = {};
        Object.keys(v).forEach(sk => {
          if (SENSITIVE.test(sk)) return;
          const sv = v[sk];
          if (sv === null || ["number", "boolean"].includes(typeof sv)) sub[sk] = sv;
          else if (typeof sv === "string" && sv.length <= 60) sub[sk] = sv;
        });
        if (Object.keys(sub).length) packet[k] = sub;
      }
    });
    out.packets.push(packet);
  }
  keys.forEach(k => {
    if (SENSITIVE.test(k)) return;
    const v = node[k];
    if (typeof v === "number" && QUOTA_KEY.test(k)) {
      out.quotaFields.push(path + "." + k + "=" + v);
    }
    walk(v, path + "." + k, out, depth + 1);
  });
}

function summarize(record) {
  const packets = record.packets || [];
  const month = packets.filter(p => Number(p.Type) === 1);
  const rec = packets.filter(p => Number(p.Type) === 2);
  const alive = p => Number(p.HongbaoId) > 0 && Number(p.Status) !== -3;
  const lines = [];
  lines.push("接口: " + record.endpoint);
  lines.push("包总数 " + packets.length + "（月包 " + month.length + "，推包 " + rec.length + "），疑似可抢月包 " + month.filter(alive).length + " 个");
  month.slice(0, 5).forEach((p, i) => {
    lines.push("月包" + (i + 1) + ": " + JSON.stringify(p).slice(0, 300));
  });
  const quota = (record.quotaFields || []).slice(0, 20);
  if (quota.length) lines.push("疑似额度字段: " + quota.join(" | ").slice(0, 500));
  return lines.join("\n");
}

if (typeof $response !== "undefined" && $response && $response.body) {
  try {
    const url = ($request && $request.url) || "";
    const endpoint = url.split("?")[0].split("/").pop() || "unknown";
    const data = JSON.parse($response.body);
    const out = { packets: [], quotaFields: [] };
    walk(data, "$", out, 0);
    const record = {
      time: new Date().toISOString(),
      endpoint: endpoint,
      packets: out.packets.slice(0, 30),
      quotaFields: Array.from(new Set(out.quotaFields)).slice(0, 60)
    };
    const summary = summarize(record);
    console.log("[起点月包额度抓取 v1.1] " + endpoint + " packets=" + record.packets.length + " quotaFields=" + record.quotaFields.length);
    if (!record.packets.length && !record.quotaFields.length) { $done({}); return; }
    const dedupeKey = endpoint + "|" + summary;
    const last = JSON.parse($persistentStore.read(STORE_KEY + "_dedupe") || "{}");
    $persistentStore.write(JSON.stringify(record), STORE_KEY);
    if (last.key === dedupeKey && Date.now() - last.time < 60000) { $done({}); return; }
    $persistentStore.write(JSON.stringify({ key: dedupeKey, time: Date.now() }), STORE_KEY + "_dedupe");
    $notification.post("起点月包额度抓取 v1.1", endpoint, summary);
  } catch (e) {
    $notification.post("起点月包额度抓取 v1.1", "解析失败", String(e).slice(0, 200));
  }
  $done({});
} else {
  const raw = $persistentStore.read(STORE_KEY);
  if (!raw) {
    $notification.post("起点月包额度抓取 v1.1", "暂无记录", "先启用模块，再打开起点发月包/投票界面或排行榜书籍的红包面板。");
  } else {
    const record = JSON.parse(raw);
    $notification.post("起点月包额度抓取 v1.1", "最近一次 " + record.time, summarize(record));
  }
  $done({});
}
