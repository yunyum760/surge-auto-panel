// QQ阅读红包广场提醒 v2.6（自动刷新+严格检测+只报刷新间隔内新包）
// 手动刷新广场时记录列表请求（只存手机本地）；之后11:30-次日3:00每5分钟、3:01-11:30每10分钟自动重放该请求查新包，有新可抢包弹窗。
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


function parsePacketTime(obj) {
  const raw = pick(obj, ["createTime","createdAt","create_time","created_time","timeOfCreateHongbao","sendTime","publishTime","startTime","hongbaoTime","packetTime","time","date","createDate","publishDate"]);
  if (raw !== undefined) {
    const n = num(raw);
    if (n !== undefined && n > 0) return n < 100000000000 ? n * 1000 : n;
    const str = String(raw).trim();
    let m = str.match(/(\d+)\s*(秒|分钟|分|小时|天)前/);
    if (m) {
      const unit = { "秒": 1000, "分钟": 60000, "分": 60000, "小时": 3600000, "天": 86400000 }[m[2]];
      return Date.now() - Number(m[1]) * unit;
    }
    if (/刚刚|刚才/.test(str)) return Date.now();
    const parsed = Date.parse(str.replace(/-/g, "/"));
    if (!isNaN(parsed)) return parsed;
  }
  const ago = pick(obj, ["minutesAgo","minuteAgo","agoMinutes"]);
  if (ago !== undefined && num(ago) !== undefined) return Date.now() - num(ago) * 60000;
  const agoSec = pick(obj, ["secondsAgo","secondAgo","agoSeconds","ageSeconds"]);
  if (agoSec !== undefined && num(agoSec) !== undefined) return Date.now() - num(agoSec) * 1000;
  return undefined;
}
function refreshWindowMs(now) {
  const d = new Date(now);
  const mins = d.getHours() * 60 + d.getMinutes();
  const interval = (mins > 180 && mins <= 690) ? 10 : 3;
  return (interval + 1) * 60000; // 间隔 + 1分钟宽限，防执行延迟/时钟偏差
}

function sampleFields(obj) {
  return Object.keys(obj)
    .filter((k) => !/(token|sign|cookie|uid|uin|userId|avatar|url|secret|key)/i.test(k))
    .slice(0, 25)
    .map((k) => {
      const v = obj[k];
      const val = (v && typeof v === "object") ? (Array.isArray(v) ? "[数组" + v.length + "]" : "{对象}") : short(v, 30);
      return k + "=" + val;
    }).join(", ");
}

// 返回 {packet} 可抢 / {dead:1} 已抢完 / {unknown:1} 无法确认（不提醒，只记字段校准）
function looksLikePacket(obj, urlIsSquare) {
  const keys = Object.keys(obj);
  const keyText = keys.join(",");
  const hasPacketKey = /(hongbao|redpacket|red_packet|redPacket|packetId)/i.test(keyText);
  const id = pick(obj, ["hongbaoId", "hongBaoId", "redPacketId", "redpacketId", "packetId", "hbId", "id"]);
  const book = pick(obj, ["bookName", "BookName", "bookTitle", "title", "name"]);
  const amount = pick(obj, ["totalValue", "totalAmount", "amount", "value", "coin", "coins", "rewardValue", "hongbaoValue", "redPacketValue"]);
  const remain = pick(obj, ["remainCount", "remainingCount", "leftCount", "surplusCount", "remain", "remaining", "left", "surplus", "availableCount", "restCount", "stock", "inventory", "remainAmount", "remainingAmount", "leftAmount", "surplusAmount", "restAmount"]);
  const status = pick(obj, ["status", "Status", "state", "packetStatus", "hongbaoStatus"]);
  const type = pick(obj, ["type", "Type", "packetType", "hongbaoType", "redPacketType"]);
  const candidate = hasPacketKey || (urlIsSquare && id !== undefined && (book !== undefined || amount !== undefined));
  if (!candidate) return null;
  if (id === undefined && !hasPacketKey) return null;
  if (String(id) === "0") return null;

  const allText = keys.map((k) => (typeof obj[k] === "string" ? obj[k] : "")).join(" ");
  let dead = /(已抢完|抢光了|已领完|领完了|手慢了|已结束|已过期|已失效|抢完了|没有了|expired|finished|sold.?out|all.?grabbed)/i.test(allText);
  let alive = /(可抢|可领取|立即领取|去抢|抢红包)/.test(allText);
  keys.forEach((k) => {
    const v = obj[k];
    const n = num(v);
    if (/(remain|left|surplus|rest|stock|inventory)/i.test(k) && n !== undefined) {
      if (n <= 0) dead = true; else alive = true;
    }
    if (/(isFinish|finished|isEnd|ended|isExpired|expired|isOver|allGrabbed|isGrabbedAll)/i.test(k) && (v === true || n === 1)) dead = true;
    if (/(canGrab|canReceive|canOpen|grabbable|isAvailable|available)/i.test(k)) {
      if (v === false || n === 0) dead = true;
      if (v === true || n === 1) alive = true;
    }
  });
  const total = num(pick(obj, ["totalCount", "count", "totalNum", "packetCount"]));
  const got = num(pick(obj, ["receivedCount", "grabbedCount", "claimedCount", "receiveCount", "grabCount"]));
  if (total !== undefined && got !== undefined && total > 0) {
    if (got >= total) dead = true; else alive = true;
  }
  const expire = num(pick(obj, ["expireTime", "expiredTime", "endTime", "deadline"]));
  if (expire !== undefined && expire > 0) {
    const ms = expire < 100000000000 ? expire * 1000 : expire;
    if (ms < Date.now()) dead = true;
  }
  const statusN = num(status);
  if (statusN !== undefined && statusN < 0) dead = true;
  if (dead) return { dead: 1, sample: sampleFields(obj) };
  if (!alive) return { unknown: 1, sample: sampleFields(obj) };

  const createTime = pick(obj, ["createTime", "createdAt", "timeOfCreateHongbao", "sendTime", "startTime", "publishTime"]);
  const sender = pick(obj, ["senderName", "userName", "nickName", "authorName", "creatorName"]);
  const uid = id !== undefined
    ? "id:" + String(id)
    : "h:" + [book, amount, createTime, sender].map((x) => String(x || "")).join("|");
  return { packet: { uid, id, book, amount, remain, status, type, createTime, sender, ts: parsePacketTime(obj), msg: short(allText, 60) } };
}

function collect(node, urlIsSquare, out, depth, stats) {
  if (!node || typeof node !== "object" || depth > 8) return;
  if (Array.isArray(node)) { node.forEach((x) => collect(x, urlIsSquare, out, depth + 1, stats)); return; }
  const r = looksLikePacket(node, urlIsSquare);
  if (r) {
    if (r.packet && out.length < 200) out.push(r.packet);
    if (r.dead) stats.dead++;
    if (r.unknown) stats.unknown++;
    if (r.unknown && r.sample) stats.sample = r.sample; else if (!stats.sample && (r.sample || r.packet)) stats.sample = r.sample || sampleFields(node);
  }
  Object.values(node).forEach((x) => collect(x, urlIsSquare, out, depth + 1, stats));
}

function describe(p) {
  const parts = [];
  if (p.book) parts.push("《" + short(p.book, 30) + "》");
  if (p.amount !== undefined) parts.push(p.amount + "点/币");
  if (p.remain !== undefined) parts.push("剩" + p.remain);
  if (p.type !== undefined) parts.push("Type=" + p.type);
  if (p.status !== undefined) parts.push("Status=" + p.status);
  if (p.ts) parts.push(Math.max(0, Math.round((Date.now() - p.ts) / 60000)) + "分钟前发");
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
  const windowMs = refreshWindowMs(now);
  const inWindow = fresh.filter((p) => p.ts && p.ts <= now + 60000 && now - p.ts <= windowMs);
  const oldCount = uniq.filter((p) => p.ts && now - p.ts > windowMs).length;
  const noTimeCount = uniq.filter((p) => !p.ts).length;
  if (isFirstRun && source === "manual" && uniq.length) {
    $notification.post("QQ阅读红包广场提醒已生效",
      "首次记录，刷新间隔内可抢包 " + inWindow.length + " 个",
      (inWindow.slice(0, 5).map(describe).join("\n") || "当前没有间隔内的新包，旧包不提醒。") + "\n之后只报刷新间隔内新发的包。");
    return { notified: inWindow, oldCount, noTimeCount };
  }
  if (inWindow.length) {
    $notification.post("QQ阅读有新红包可抢 ×" + inWindow.length,
      source === "auto" ? "自动刷新发现，快回红包广场抢" : "快回红包广场抢",
      inWindow.slice(0, 8).map(describe).join("\n").slice(0, 900));
  }
  return { notified: inWindow, oldCount, noTimeCount };
}

function parsePackets(url, body) {
  if (typeof body !== "string" || !body || body.length > 3000000) return null;
  let data;
  try { data = JSON.parse(body); } catch (e) { return null; }
  const urlIsSquare = /(hongbao|redpacket|red_packet|square|packet)/i.test(url.split("?")[0]);
  const packets = [];
  const stats = { dead: 0, unknown: 0, sample: "" };
  collect(data, urlIsSquare, packets, 0, stats);
  const uniq = [];
  const inResp = {};
  packets.forEach((p) => { if (!inResp[p.uid]) { inResp[p.uid] = 1; uniq.push(p); } });
  return { data, uniq, urlIsSquare, stats };
}

function handleResponse() {
  const url = ($request && $request.url) || "";
  const parsed = parsePackets(url, ($response && $response.body) || "");
  if (!parsed) return;
  const { data, uniq, urlIsSquare, stats } = parsed;
  if (urlIsSquare || uniq.length) {
    saveTemplate();
    const diag = readJSON(DIAG_KEY, []);
    const topKeys = data && typeof data === "object" && !Array.isArray(data) ? Object.keys(data).slice(0, 20).join(",") : typeof data;
    diag.push({ t: Date.now(), path: url.split("?")[0].replace("https://", ""), keys: topKeys, found: uniq.length, dead: stats.dead, unknown: stats.unknown, sample: stats.sample });
    while (diag.length > 20) diag.shift();
    writeJSON(DIAG_KEY, diag);
  }
  if (uniq.length) processPackets(uniq, "manual");
}

function autoCheck(manual) {
  const templates = readJSON(TPL_KEY, []);
  if (!templates.length) {
    if (manual) $notification.post("QQ阅读红包广场提醒", "还没记录到广场请求", "先打开QQ阅读红包广场刷新一次，之后11:30-次日3:00每5分钟、3:01-11:30每10分钟自动查。");
    $done({});
    return;
  }
  let i = 0, okCount = 0, totalFound = 0, freshCount = 0, deadCount = 0, unknownCount = 0, oldCount = 0, noTimeCount = 0, sample = "";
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
        const tplPaths = templates.map((t) => t.url.split("?")[0].replace("https://", "")).join("\n");
        $notification.post("QQ阅读红包广场提醒", "自动刷新正常", ("本次可抢包 " + totalFound + " 个，间隔内新包 " + freshCount + " 个，旧包 " + oldCount + " 个，无时间字段 " + noTimeCount + " 个，已抢完 " + deadCount + " 个，无法确认 " + unknownCount + " 个（旧包/无时间不提醒）。" + "\n已记录接口: " + tplPaths + (unknownCount && sample ? "\n字段样本截图发我校准: " + sample : "")).slice(0, 900));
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
          deadCount += parsed.stats.dead; unknownCount += parsed.stats.unknown;
          if (!sample) sample = parsed.stats.sample;
          if (parsed.uniq.length) { const r = processPackets(parsed.uniq, "auto"); freshCount += r.notified.length; oldCount += r.oldCount; noTimeCount += r.noTimeCount; }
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
  const nowD = new Date();
  const mins = nowD.getHours() * 60 + nowD.getMinutes();
  // 3:01-11:30 每10分钟查一次，其余时间每5分钟
  if (mins > 180 && mins <= 690 && nowD.getMinutes() % 10 !== 0) { $done({}); }
  else { try { autoCheck(false); } catch (e) { console.log("[QQ阅读红包] " + e); $done({}); } }
} else {
  // 手动运行：立即自动查一次并报告状态
  try { autoCheck(true); } catch (e) { console.log("[QQ阅读红包] " + e); $done({}); }
}
