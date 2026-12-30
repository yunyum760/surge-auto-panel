// QQ阅读红包广场提醒 v2.0（自动刷新）
// 手动刷新广场时记录列表请求（只存手机本地）；之后每3分钟自动重放该请求查新包，有新可抢包弹窗。
// 不自动抢。凭证只存在手机 Surge 本地存储，不外传、不写日志。

const SEEN_KEY = "qqreader_redpacket_seen_v1";
const DIAG_KEY = "qqreader_redpacket_diag_v1";
const TPL_KEY = "qqreader_redpacket_templates_v2";
const STATE_KEY = "qqreader_redpacket_state_v2";
const MAX_SEEN = 800;
const DAY = 24 * 60 * 60 * 1000;

function readJSON(key, fallback) {
  try {
    const v = $persistentStore.read(key);
    return v ? JSON.parse(v) : fallback;
  } catch (e) { return fallback; }
}
function writeJSON(key, value) {
  try { $persistentStore.write(JSON.stringify(value), key); } catch (e) {}
}
function pick(obj, names) {
  for (const n of names) {
    if (obj[n] !== undefined && obj[n] !== null && obj[n] !== "") return obj[n];
  }
  return undefined;
}
function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}
function short(v, len) {
  const s = String(v == null ? "" : v).replace(/\s+/g, " ").trim();
  return s.length > (len || 40) ? s.slice(0, len || 40) + "…" : s;
}

function looksLikePacket(obj, urlIsSquare) {
  const keys = Object.keys(obj);
  const keyText = keys.join(",");
  const hasPacketKey = /(hongbao|redpacket|red_packet|redPacket|packetId)/i.test(keyText);
  const id = pick(obj, ["hongbaoId", "hongBaoId", "redPacketId", "redpacketId", "packetId", "hbId", "id"]);
  const book = pick(obj, ["bookName", "BookName", "bookTitle", "title", "name"]);
  const amount = pick(obj, ["totalValue", "totalAmount", "amount", "value", "coin", "coins", "rewardValue", "hongbaoValue", "redPacketValue"]);
  const remain = pick(obj, ["remainCount", "remainingCount", "leftCount", "surplusCount", "remain", "remaining", "left", "surplus", "availableCount"]);
  const status = pick(obj, ["status", "Status", "state", "packetStatus", "hongbaoStatus"]);
  const type = pick(obj, ["type", "Type", "packetType", "hongbaoType", "redPacketType"]);
  const textBlob = [obj.message, obj.hongbaoMessage, obj.redPacketMessage, obj.desc, obj.description, obj.text, obj.conditionText]
    .filter(Boolean).join(" ");

  // 广场接口里带 id+书名/金额的对象，或任何接口里带红包专属字段的对象
  const candidate = hasPacketKey || (urlIsSquare && id !== undefined && (book !== undefined || amount !== undefined));
  if (!candidate) return null;
  // 排除明显不是单个红包的汇总/配置对象
  if (id === undefined && !hasPacketKey) return null;
  if (String(id) === "0") return null;

  const remainN = num(remain);
  const statusText = String(status == null ? "" : status);
  const deadText = /(已抢完|抢光|已结束|已过期|expired|finished|sold.?out)/i.test(textBlob + " " + statusText);
  // 起点同类接口 Status=-3 为已抢完；QQ阅读字段未实测，负数状态一律不当可抢
  const statusN = num(status);
  const dead = deadText || remainN === 0 || (statusN !== undefined && statusN < 0);
  if (dead) return null;

  const createTime = pick(obj, ["createTime", "createdAt", "timeOfCreateHongbao", "sendTime", "startTime", "publishTime"]);
  const sender = pick(obj, ["senderName", "userName", "nickName", "authorName", "creatorName"]);
  const uid = id !== undefined
    ? "id:" + String(id)
    : "h:" + [book, amount, createTime, sender].map((x) => String(x || "")).join("|");
  return { uid, id, book, amount, remain, status, type, createTime, sender, msg: short(textBlob, 60) };
}

function collect(node, urlIsSquare, out, depth) {
  if (!node || typeof node !== "object" || depth > 8 || out.length >= 200) return;
  if (Array.isArray(node)) { node.forEach((x) => collect(x, urlIsSquare, out, depth + 1)); return; }
  const p = looksLikePacket(node, urlIsSquare);
  if (p) out.push(p);
  Object.values(node).forEach((x) => collect(x, urlIsSquare, out, depth + 1));
}

function describe(p) {
  const parts = [];
  if (p.book) parts.push("《" + short(p.book, 30) + "》");
  if (p.amount !== undefined) parts.push(p.amount + "点/币");
  if (p.remain !== undefined) parts.push("剩" + p.remain);
  if (p.type !== undefined) parts.push("Type=" + p.type);
  if (p.status !== undefined) parts.push("Status=" + p.status);
  if (p.msg) parts.push(p.msg);
  return parts.join(" · ") || ("红包 " + p.uid);
}

function saveTemplate() {
  if (!$request || !$request.url) return;
  const headers = {};
  Object.keys($request.headers || {}).forEach((k) => {
    if (!/^(host|content-length|connection|accept-encoding)$/i.test(k)) headers[k] = $request.headers[k];
  });
  const tpl = {
    method: ($request.method || "GET").toUpperCase(),
    url: $request.url,
    headers,
    body: typeof $request.body === "string" && $request.body.length < 10000 ? $request.body : undefined,
    savedAt: Date.now(),
  };
  const list = readJSON(TPL_KEY, []);
  const keyOf = (t) => t.method + " " + t.url.split("?")[0];
  const next = list.filter((t) => keyOf(t) !== keyOf(tpl));
  next.push(tpl);
  while (next.length > 4) next.shift();
  writeJSON(TPL_KEY, next);
}

function processPackets(uniq, source) {
  const now = Date.now();
  const seen = readJSON(SEEN_KEY, {});
  const isFirstRun = Object.keys(seen).length === 0;
  const fresh = uniq.filter((p) => !seen[p.uid]);
  uniq.forEach((p) => { seen[p.uid] = now; });
  Object.keys(seen).forEach((k) => { if (now - seen[k] > 7 * DAY) delete seen[k]; });
  const keys = Object.keys(seen).sort((a, b) => seen[a] - seen[b]);
  while (keys.length > MAX_SEEN) delete seen[keys.shift()];
  writeJSON(SEEN_KEY, seen);
  if (isFirstRun && source === "manual" && uniq.length) {
    $notification.post("QQ阅读红包广场提醒已生效",
      "首次记录 " + uniq.length + " 个可抢包，自动刷新已开启",
      uniq.slice(0, 5).map(describe).join("\n") + "\n之后每3分钟自动查一次，有新包弹窗。");
    return fresh;
  }
  if (fresh.length) {
    $notification.post("QQ阅读有新红包可抢 ×" + fresh.length,
      source === "auto" ? "自动刷新发现，快回红包广场抢" : "快回红包广场抢",
      fresh.slice(0, 8).map(describe).join("\n").slice(0, 900));
  }
  return fresh;
}

function parsePackets(url, body) {
  if (typeof body !== "string" || !body || body.length > 3000000) return null;
  let data;
  try { data = JSON.parse(body); } catch (e) { return null; }
  const urlIsSquare = /(hongbao|redpacket|red_packet|square|packet)/i.test(url.split("?")[0]);
  const packets = [];
  collect(data, urlIsSquare, packets, 0);
  const uniq = [];
  const inResp = {};
  packets.forEach((p) => { if (!inResp[p.uid]) { inResp[p.uid] = 1; uniq.push(p); } });
  return { data, uniq, urlIsSquare };
}

function handleResponse() {
  const url = ($request && $request.url) || "";
  const parsed = parsePackets(url, ($response && $response.body) || "");
  if (!parsed) return;
  const { data, uniq, urlIsSquare } = parsed;
  if (urlIsSquare || uniq.length) {
    saveTemplate();
    const diag = readJSON(DIAG_KEY, []);
    const topKeys = data && typeof data === "object" && !Array.isArray(data) ? Object.keys(data).slice(0, 20).join(",") : typeof data;
    diag.push({ t: Date.now(), path: url.split("?")[0].replace("https://", ""), keys: topKeys, found: uniq.length });
    while (diag.length > 20) diag.shift();
    writeJSON(DIAG_KEY, diag);
  }
  if (uniq.length) processPackets(uniq, "manual");
}

function autoCheck(manual) {
  const templates = readJSON(TPL_KEY, []);
  if (!templates.length) {
    if (manual) $notification.post("QQ阅读红包广场提醒", "还没记录到广场请求", "先打开QQ阅读红包广场刷新一次，之后每3分钟自动查。");
    $done({});
    return;
  }
  let i = 0, okCount = 0, totalFound = 0, freshCount = 0;
  const next = () => {
    if (i >= templates.length) {
      const state = readJSON(STATE_KEY, {});
      state.lastAuto = Date.now(); state.lastOk = okCount; state.lastFound = totalFound;
      writeJSON(STATE_KEY, state);
      if (okCount === 0) {
        const lastWarn = state.lastWarn || 0;
        if (manual || Date.now() - lastWarn > 6 * 60 * 60 * 1000) {
          state.lastWarn = Date.now(); writeJSON(STATE_KEY, state);
          $notification.post("QQ阅读红包自动刷新失败", "凭证可能过期或签名失效", "打开QQ阅读红包广场手动刷新一次更新凭证，之后自动恢复。");
        }
      } else if (manual && freshCount === 0) {
        $notification.post("QQ阅读红包广场提醒", "自动刷新正常", "本次查到可抢包 " + totalFound + " 个，没有新包。每3分钟自动查一次。");
      }
      $done({});
      return;
    }
    const tpl = templates[i++];
    const opts = { url: tpl.url, headers: tpl.headers || {}, timeout: 15 };
    if (tpl.body) opts.body = tpl.body;
    const cb = (error, response, data) => {
      if (!error && response && response.status >= 200 && response.status < 300) {
        const parsed = parsePackets(tpl.url, typeof data === "string" ? data : "");
        if (parsed) {
          okCount++;
          totalFound += parsed.uniq.length;
          if (parsed.uniq.length) freshCount += processPackets(parsed.uniq, "auto").length;
        }
      }
      next();
    };
    if (tpl.method === "POST") $httpClient.post(opts, cb); else $httpClient.get(opts, cb);
  };
  next();
}

const scriptType = (typeof $script !== "undefined" && $script && $script.type) || "";
if (typeof $response !== "undefined" && $response && typeof $request !== "undefined" && $request && $request.url) {
  try { handleResponse(); } catch (e) { console.log("[QQ阅读红包] " + e); }
  $done({});
} else if (scriptType === "cron") {
  try { autoCheck(false); } catch (e) { console.log("[QQ阅读红包] " + e); $done({}); }
} else {
  // 手动运行：立即自动查一次并报告状态
  try { autoCheck(true); } catch (e) { console.log("[QQ阅读红包] " + e); $done({}); }
}
