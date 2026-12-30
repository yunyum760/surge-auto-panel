// 起点红包广场助手 v1
// 作用：拦截 GetSquareV2 列表响应，把可能可抢的包（Status != -3）排到最前、
// 已抢完/失效的（Status = -3）沉底，每条留言前标注包龄；出现没见过的可抢包时通知。
// 不自动发抢包请求、不绕验证：抢包仍由你在 App 里点、过验证完成。
// 数据只存在手机本地（已见红包 ID），不外传。

const SEEN_KEY = "qidian_redpacket_assistant_seen_v1";
const SUMMARY_KEY = "qidian_redpacket_assistant_summary_v1";
const DEAD_STATUS = -3;

function loadSeen() {
  try { return JSON.parse($persistentStore.read(SEEN_KEY) || "[]"); } catch (e) { return []; }
}

function ageText(ms) {
  const sec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (sec < 60) return `${sec}秒前`;
  if (sec < 3600) return `${Math.round(sec / 60)}分钟前`;
  return `${(sec / 3600).toFixed(1)}小时前`;
}

// 递归找到装红包对象的数组（元素带 HongbaoId），返回 {parent, key, list}
function findPacketList(node, depth) {
  if (!node || typeof node !== "object" || depth > 8) return null;
  if (Array.isArray(node)) {
    if (node.length && node.some((o) => o && typeof o === "object" && Object.keys(o).some((k) => /^hongbaoid$/i.test(k)))) {
      return { list: node };
    }
    for (const item of node) {
      const found = findPacketList(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  for (const [k, v] of Object.entries(node)) {
    if (Array.isArray(v) && v.length && v.some((o) => o && typeof o === "object" && Object.keys(o).some((kk) => /^hongbaoid$/i.test(kk)))) {
      return { parent: node, key: k, list: v };
    }
    const found = findPacketList(v, depth + 1);
    if (found) return found;
  }
  return null;
}

if (typeof $response !== "undefined" && $response && typeof $request !== "undefined" && $request && $request.url) {
  let root = null;
  try { root = JSON.parse($response.body || ""); } catch (e) { /* 非 JSON 原样放行 */ }
  if (!root || typeof root !== "object") { $done({}); }
  else {
    const found = findPacketList(root, 0);
    if (!found) { $done({}); }
    else {
      const qtype = ($request.url.match(/[?&]type=(\d+)/) || [])[1] || "?";
      const typeName = qtype === "1" ? "推票包" : qtype === "2" ? "月票包" : `type=${qtype}`;
      // 去重（同 HongbaoId 只留一条）
      const seenIds = new Set();
      let list = found.list.filter((o) => {
        const id = String(o.HongbaoId);
        if (seenIds.has(id)) return false;
        seenIds.add(id);
        return true;
      });
      const grabbable = list.filter((o) => o.Status !== DEAD_STATUS)
        .sort((a, b) => (b.TimeOfCreateHongbao || 0) - (a.TimeOfCreateHongbao || 0));
      const dead = list.filter((o) => o.Status === DEAD_STATUS)
        .sort((a, b) => (b.TimeOfCreateHongbao || 0) - (a.TimeOfCreateHongbao || 0));
      // 留言前标注包龄和状态，方便一眼判断
      list.forEach((o) => {
        if (typeof o.HongbaoMessage === "string" && !o.HongbaoMessage.startsWith("[")) {
          const tag = o.Status === DEAD_STATUS ? "已抢完" : "可抢?";
          o.HongbaoMessage = `[${ageText(o.TimeOfCreateHongbao || Date.now())}·${tag}] ${o.HongbaoMessage}`;
        }
      });
      const sorted = grabbable.concat(dead);
      if (found.parent && found.key) found.parent[found.key] = sorted;

      // 新可抢包通知（没见过的 ID 才报，避免每次刷新都刷屏）
      const seen = loadSeen();
      const seenSet = new Set(seen);
      const fresh = grabbable.filter((o) => !seenSet.has(String(o.HongbaoId)));
      const allIds = list.map((o) => String(o.HongbaoId));
      const merged = [...new Set(seen.concat(allIds))].slice(-300);
      $persistentStore.write(JSON.stringify(merged), SEEN_KEY);

      const newestAge = list.length
        ? ageText(Math.max(...list.map((o) => o.TimeOfCreateHongbao || 0)))
        : "无";
      const summary = `${typeName} 共${list.length}个，可抢${grabbable.length}个，已抢完${dead.length}个，最新包${newestAge}`;
      $persistentStore.write(JSON.stringify({ at: Date.now(), summary }), SUMMARY_KEY);
      console.log("[起点红包助手] " + summary);

      if (fresh.length) {
        const lines = fresh.slice(0, 5).map((o) =>
          `${o.BookName || ""} ${ageText(o.TimeOfCreateHongbao || Date.now())} Status=${o.Status}` +
          (o.RewardInfo ? ` RewardInfo=${JSON.stringify(o.RewardInfo).slice(0, 120)}` : ""));
        $notification.post(`起点红包助手：有${fresh.length}个新${typeName}`, "已排到列表最前，点第一个抢", lines.join("\n"));
      } else if (!grabbable.length) {
        // 全是已抢完时给一次明确反馈，30 秒内同页签不重复报
        const lastKey = SUMMARY_KEY + "_notified_" + qtype;
        const last = Number($persistentStore.read(lastKey) || 0);
        if (Date.now() - last > 30000) {
          $persistentStore.write(String(Date.now()), lastKey);
          $notification.post("起点红包助手", summary, "这一页没有能抢的包，等新包出现再刷新。");
        }
      }
      $done({ body: JSON.stringify(root) });
    }
  }
} else if (typeof $argument !== "undefined" && $argument === "reset") {
  $persistentStore.write("[]", SEEN_KEY);
  $notification.post("起点红包助手", "已清除已见记录", "下次刷新时可抢包会重新通知。");
  $done({});
} else {
  let summary = "还没有记录，进红包广场刷新一次。";
  try {
    const s = JSON.parse($persistentStore.read(SUMMARY_KEY) || "null");
    if (s) summary = `${new Date(s.at).toLocaleTimeString("zh-CN", { hour12: false })} ${s.summary}`;
  } catch (e) { /* 忽略 */ }
  $notification.post("起点红包助手状态", "", summary);
  $done({});
}
