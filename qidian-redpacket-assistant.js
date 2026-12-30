// 起点红包广场助手 v3.1（点书自动查包版）
// 1) 红包广场：可抢包排最前、已抢完沉底、留言标注包龄，新可抢包通知。
// 2) 每日红包榜：记录榜单书名映射（榜单本身只有昨日发包总点数，无剩余状态）。
// 3) 点进一本书（推荐票/月票接口触发）时自动补查一次该书红包列表，
//    直接通知有没有推票包/月票包；打开红包页时也会判定并记入汇总。
// 不后台轮询、不自动抢包、不绕验证。数据只存手机本地。

const SEEN_KEY = "qidian_rp_seen_v1";
const SUMMARY_KEY = "qidian_rp_summary_v1";
const BOOKMAP_KEY = "qidian_rp_bookmap_v1";
const CHECKED_KEY = "qidian_rp_checked_v1";
const ATTEMPT_KEY = "qidian_rp_attempt_v1";
const VERSION = "v3.1";
const DEAD = -3;

function readJSON(key, fallback) {
  try { const v = JSON.parse($persistentStore.read(key) || "null"); return v == null ? fallback : v; }
  catch (e) { return fallback; }
}
function ageText(ms) {
  if (!ms) return "时间未知";
  const sec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (sec < 60) return sec + "秒前";
  if (sec < 3600) return Math.round(sec / 60) + "分钟前";
  return (sec / 3600).toFixed(1) + "小时前";
}
function findList(node, depth, keyRe) {
  if (!node || typeof node !== "object" || depth > 8) return null;
  if (Array.isArray(node)) {
    if (node.length && node.some((o) => o && typeof o === "object" &&
        Object.keys(o).some((k) => keyRe.test(k)))) return { list: node };
    for (const it of node) { const f = findList(it, depth + 1, keyRe); if (f) return f; }
    return null;
  }
  for (const [k, v] of Object.entries(node)) {
    if (Array.isArray(v) && v.length && v.some((o) => o && typeof o === "object" &&
        Object.keys(o).some((kk) => keyRe.test(kk)))) return { parent: node, key: k, list: v };
    const f = findList(v, depth + 1, keyRe);
    if (f) return f;
  }
  return null;
}
function packetTypeName(t) {
  return t === 1 ? "推票包" : t === 2 ? "月票包" : "Type" + t + "包";
}
function verdictFor(all) {
  const real = all.filter((o) => Number(o.HongbaoId) > 0);
  const live = real.filter((o) => o.Status !== DEAD);
  const byType = {};
  live.forEach((o) => { byType[o.Type] = (byType[o.Type] || 0) + 1; });
  const liveText = Object.keys(byType).sort()
    .map((t) => packetTypeName(Number(t)) + "×" + byType[t]).join("、");
  const newest = real.length ? ageText(Math.max(...real.map((o) => o.TimeOfCreateHongbao || 0))) : "";
  const verdict = live.length
    ? "有包可抢：" + liveText + "（最新" + newest + "）"
    : real.length
      ? "发过包但都已抢完/失效（共" + real.length + "个，最新" + newest + "）"
      : "没有发推票包/月票包（只有占位/视频项）";
  return { real, live, verdict };
}
function squareTypeName(t) {
  return t === "0" ? "全部包" : t === "1" ? "推票包" : t === "2" ? "月票包" : "type=" + t;
}

if (typeof $response !== "undefined" && $response && typeof $request !== "undefined" && $request && $request.url) {
  const url = $request.url;
  let root = null;
  try { root = JSON.parse($response.body || ""); } catch (e) { /* 非 JSON 放行 */ }
  if (!root || typeof root !== "object") { $done({}); }

  else if (/getHongbaoRankList/i.test(url)) {
    const found = findList(root, 0, /^bookid$/i);
    if (found) {
      const map = readJSON(BOOKMAP_KEY, {});
      found.list.forEach((o) => { if (o.BookId && o.BookName) map[String(o.BookId)] = o.BookName; });
      $persistentStore.write(JSON.stringify(map), BOOKMAP_KEY);
      const date = root.Data && root.Data.Datetime ? root.Data.Datetime : "";
      console.log("[起点红包助手] 已记录红包榜 " + found.list.length + " 本 " + date);
    }
    $done({});
  }

  else if (/GetRecomTicket|getmonthticket/i.test(url)) {
    const d = root.Data || {};
    const bookId = d.BookId ? String(d.BookId) : "";
    const bookName = d.BookName || "";
    if (bookId && bookName) {
      const map = readJSON(BOOKMAP_KEY, {});
      map[bookId] = bookName;
      $persistentStore.write(JSON.stringify(map), BOOKMAP_KEY);
    }
    // 点进一本书自动查包：同一本书 2 分钟内只补查一次，避免连调刷请求
    const attempts = readJSON(ATTEMPT_KEY, {});
    const recently = bookId && attempts[bookId] && Date.now() - attempts[bookId] < 30000;
    if (!bookId || recently || typeof $httpClient === "undefined") { $done({}); }
    else {
      attempts[bookId] = Date.now();
      $persistentStore.write(JSON.stringify(attempts), ATTEMPT_KEY);
      const queryUrl = "https://magev6.if.qidian.com/argus/api/HongBao/gethongbaolistbybookid" +
        "?appId=1&bookId=" + bookId + "&chapterId=0&lastHongbaoId=0&pageIndex=1&pageSize=20";
      let finished = false;
      const finish = () => { if (!finished) { finished = true; $done({}); } };
      if (typeof setTimeout !== "undefined") setTimeout(finish, 8000);
      $httpClient.get({ url: queryUrl, headers: $request.headers || {} }, (error, response, data) => {
        let parsed = null;
        try { parsed = JSON.parse(data || ""); } catch (e) { /* 非 JSON */ }
        if (error || !response || response.status !== 200 || !parsed || parsed.Result !== 0) {
          const why = error ? "请求失败" : "Result=" + (parsed ? parsed.Result : "?") +
            (parsed && parsed.Message ? " " + parsed.Message : "") +
            " status=" + (response ? response.status : "?");
          const c2 = readJSON(CHECKED_KEY, {});
          c2[bookId] = { name: bookName, live: 0, total: 0, at: Date.now(),
            verdict: "自动查包被服务端拒绝（" + why + "），请打开红包页判定" };
          $persistentStore.write(JSON.stringify(c2), CHECKED_KEY);
          $notification.post("起点红包助手：" + bookName, "自动查包没查成", why + "。打开这本书的红包页，我仍能立刻判定。");
          finish();
          return;
        }
        const found = findList(parsed, 0, /^hongbaoid$/i);
        const { real, live, verdict } = verdictFor(found ? found.list : []);
        const c2 = readJSON(CHECKED_KEY, {});
        c2[bookId] = { name: bookName, live: live.length, total: real.length, at: Date.now(), verdict };
        $persistentStore.write(JSON.stringify(c2), CHECKED_KEY);
        $notification.post("起点红包助手：" + bookName, verdict, "点书自动查包，已记入汇总。");
        finish();
      });
    }
  }

  else if (/gethongbaolistbybookid/i.test(url)) {
    const bookId = (url.match(/[?&]bookId=(\d+)/i) || [])[1] || "";
    const map = readJSON(BOOKMAP_KEY, {});
    const bookName = map[bookId] || ("BookId " + bookId);
    const found = findList(root, 0, /^hongbaoid$/i);
    const all = found ? found.list : [];
    const { real, live, verdict } = verdictFor(all);
    // 同一本书 15 秒内不重复通知（接口常连调两次）
    const checked = readJSON(CHECKED_KEY, {});
    const prev = checked[bookId];
    checked[bookId] = { name: bookName, live: live.length, total: real.length, at: Date.now(), verdict };
    $persistentStore.write(JSON.stringify(checked), CHECKED_KEY);
    if (!prev || Date.now() - prev.at > 15000) {
      $notification.post("起点红包助手：" + bookName, verdict,
        "已记入汇总，手动运行「起点红包助手状态」可看查过的书。");
    }
    console.log("[起点红包助手] " + bookName + " " + verdict);
    $done({});
  }

  else if (/GetSquareV2/i.test(url)) {
    const found = findList(root, 0, /^hongbaoid$/i);
    if (!found) { $done({}); }
    else {
      const qtype = (url.match(/[?&]type=(\d+)/) || [])[1] || "?";
      const typeName = squareTypeName(qtype);
      const ids = new Set();
      const list = found.list.filter((o) => {
        const id = String(o.HongbaoId);
        if (ids.has(id)) return false;
        ids.add(id); return true;
      });
      const byTime = (a, b) => (b.TimeOfCreateHongbao || 0) - (a.TimeOfCreateHongbao || 0);
      const grabbable = list.filter((o) => o.Status !== DEAD).sort(byTime);
      const dead = list.filter((o) => o.Status === DEAD).sort(byTime);
      list.forEach((o) => {
        if (typeof o.HongbaoMessage === "string" && o.HongbaoMessage[0] !== "[") {
          o.HongbaoMessage = "[" + ageText(o.TimeOfCreateHongbao) + "·" +
            (o.Status === DEAD ? "已抢完" : "可抢?") + "] " + o.HongbaoMessage;
        }
      });
      if (found.parent && found.key) found.parent[found.key] = grabbable.concat(dead);
      const seen = readJSON(SEEN_KEY, []);
      const seenSet = new Set(seen);
      const fresh = grabbable.filter((o) => !seenSet.has(String(o.HongbaoId)));
      $persistentStore.write(JSON.stringify(
        [...new Set(seen.concat(list.map((o) => String(o.HongbaoId))))].slice(-300)), SEEN_KEY);
      const newestAge = list.length ? ageText(Math.max(...list.map((o) => o.TimeOfCreateHongbao || 0))) : "无";
      const summary = typeName + " 共" + list.length + "个，可抢" + grabbable.length +
        "个，已抢完" + dead.length + "个，最新包" + newestAge;
      $persistentStore.write(JSON.stringify({ at: Date.now(), summary }), SUMMARY_KEY);
      if (fresh.length) {
        const lines = fresh.slice(0, 5).map((o) =>
          (o.BookName || "") + " " + ageText(o.TimeOfCreateHongbao) + " Status=" + o.Status +
          (o.RewardInfo ? " RewardInfo=" + JSON.stringify(o.RewardInfo).slice(0, 120) : ""));
        $notification.post("起点红包助手：有" + fresh.length + "个新" + typeName,
          "已排到列表最前，点第一个抢", lines.join("\n"));
      } else if (!grabbable.length) {
        const lastKey = SUMMARY_KEY + "_n_" + qtype;
        const last = Number($persistentStore.read(lastKey) || 0);
        if (Date.now() - last > 30000) {
          $persistentStore.write(String(Date.now()), lastKey);
          $notification.post("起点红包助手", summary, "这一页没有能抢的包。");
        }
      }
      $done({ body: JSON.stringify(root) });
    }
  }

  else { $done({}); }
}
else if (typeof $argument !== "undefined" && $argument === "reset") {
  $persistentStore.write("[]", SEEN_KEY);
  $persistentStore.write("{}", CHECKED_KEY);
  $notification.post("起点红包助手", "已清除已见与查书记录", "");
  $done({});
}
else {
  const lines = ["版本 " + VERSION];
  const s = readJSON(SUMMARY_KEY, null);
  if (s) lines.push(new Date(s.at).toLocaleTimeString("zh-CN", { hour12: false }) + " " + s.summary);
  const checked = readJSON(CHECKED_KEY, {});
  const books = Object.values(checked).sort((a, b) => b.live - a.live || b.at - a.at);
  if (books.length) {
    lines.push("查过的书（有包在前）：");
    books.slice(0, 15).forEach((b) =>
      lines.push((b.live ? "● " : "○ ") + b.name + "：" + b.verdict));
  }
  if (!lines.length) lines.push("还没有记录：进红包广场刷新，或点进榜单的书看红包页。");
  $notification.post("起点红包助手状态", "", lines.join("\n"));
  $done({});
}
