// QQ阅读 5元京东卡（小号）自动抢兑 v7（八荒灵异池，每日20份，12:00补货，约1秒抢完）
// v7（2027-01-01 优化，活动剩没几天）：两次 code=-1 的实际到达都早于 12:00
// 约 60~210ms，并非 +40ms 到达被拒；第一发到达定 +90ms，兼顾不早与抢先。
// 校准加采样（首轮8次、11:59:50再采5次取最小往返）；预热改用轻量 getTime
// 在目标前 2.5s/1.2s 各一次热连接，不拿预热往返算发送时刻（v5 教训：预热
// 往返飙到 621ms 致第一发发太早）。第二发与第一发间隔至少 1200ms（12-31
// 间隔 1000ms 的一发仍 code=-98），主要作第一发网络失败时的保险。
// v4 实测：连发触发 code=-98 操作频繁，-150ms 发出被判未开始（code=-1）。
// 凭证只存手机本地，不外传、不进日志。
// 手动运行（generic）只看凭证状态，不发领取请求。

const PRIZE_ID = "26051284016"; // 5元京东卡（小号）
const TAB_ID = "2"; // 八荒灵异
const BASE = "https://eventv3.reader.qq.com/activity/webapp/pkg26051284";
const CRED_KEY = "qqreader_jd_cred_v1";
const FIRST_ARRIVE_MS = 90; // 第一发希望在服务器 12:00 后多少毫秒到达

function notify(title, sub, body) {
  $notification.post(title, sub || "", body || "");
}

function loadCred() {
  try { return JSON.parse($persistentStore.read(CRED_KEY) || "null"); } catch (e) { return null; }
}

function authHeaders(cred) {
  return Object.assign({}, cred.headers, {
    Referer: `${BASE}/prizePage`,
    Accept: "application/json, text/plain, */*",
  });
}

// —— 凭证抓取：奖品页请求经过时存请求头（仅本地） ——
function captureCred() {
  const headers = {};
  for (const [k, v] of Object.entries($request.headers || {})) {
    if (/^(host|content-length|connection)$/i.test(k)) continue;
    headers[k] = v;
  }
  if (!Object.keys(headers).some((k) => /^cookie$/i.test(k))) {
    console.log("[京东卡抢兑] 请求里没有 Cookie，未保存凭证");
    $done({});
    return;
  }
  const prev = loadCred();
  $persistentStore.write(JSON.stringify({ headers, at: Date.now() }), CRED_KEY);
  console.log("[京东卡抢兑] 凭证已刷新（仅存本地）");
  if (!prev || Date.now() - prev.at > 10 * 60 * 1000) {
    notify("QQ阅读京东卡", "登录凭证已刷新", "明天 11:55 打开一次奖品页，12:00 自动抢 5元京东卡（小号）。");
  }
  $done({});
}

function httpGet(url, headers) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    $httpClient.get({ url, headers, timeout: 5 }, (error, response, data) => {
      resolve({ error, status: response && response.status, data, rtt: Date.now() - t0 });
    });
  });
}

// 服务器时间校准：返回本地时钟相对服务器的偏移（serverNow - localNow，毫秒）
// 解析不出就返回 0，按本地时间发。
async function calibrateOnce(cred) {
  const before = Date.now();
  const res = await httpGet(
    "https://eventv3.reader.qq.com/activity/webapp/biz/getTime?actid=26051284",
    authHeaders(cred)
  );
  const after = Date.now();
  if (res.error || !res.data) return null;
  const text = String(res.data);
  let serverMs = null;
  const num = text.match(/\b(1[6-9]\d{11})\b/) || text.match(/\b(1[6-9]\d{8})\b/);
  if (num) {
    serverMs = num[1].length === 13 ? Number(num[1]) : Number(num[1]) * 1000;
  } else {
    const m = text.replace(/["{}]/g, " ").match(/\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/);
    const parsed = m ? Date.parse(m[0]) : NaN;
    if (!Number.isNaN(parsed)) serverMs = parsed;
  }
  if (!serverMs) return null;
  const offset = serverMs - Math.round((before + after) / 2);
  if (Math.abs(offset) > 5 * 60 * 1000) return null;
  return { offset, rtt: res.rtt || after - before };
}

// 采 5 次取往返最小的那次，偏移最准
async function calibrateOffset(cred, samples) {
  let best = null;
  for (let i = 0; i < (samples || 5); i++) {
    const r = await calibrateOnce(cred);
    if (r && (!best || r.rtt < best.rtt)) best = r;
  }
  if (!best) {
    console.log("[京东卡抢兑] 服务器时间校准失败，按本地时间发");
    return { offset: 0, rtt: 180 };
  }
  console.log(`[京东卡抢兑] 时钟偏移 ${best.offset}ms，最小往返 ${best.rtt}ms（${samples || 5} 次采样）`);
  return best;
}

async function drawOnce(cred) {
  const res = await httpGet(`${BASE}/draw?id=${PRIZE_ID}&tabId=${TAB_ID}`, authHeaders(cred));
  if (res.error) return { ok: false, code: "net", msg: String(res.error) };
  let obj = null;
  try { obj = JSON.parse(res.data); } catch (e) { /* 非 JSON */ }
  if (!obj) return { ok: false, code: "bad", msg: `HTTP ${res.status} 非JSON响应` };
  return {
    ok: obj.code === 0,
    code: obj.code,
    msg: obj.msg || obj.message || (obj.data && (obj.data.msg || obj.data.message)) || "",
    prizeName: obj.data && obj.data.prizeName,
  };
}

// —— 定时抢兑 ——
async function runCron() {
  const cred = loadCred();
  if (!cred) {
    notify("QQ阅读京东卡抢兑", "没有登录凭证", "先打开一次 QQ阅读奖品页刷新凭证，再等 12:00 自动抢。");
    return $done({});
  }
  const now = new Date();
  const localNoon = new Date(now);
  localNoon.setHours(12, 0, 0, 0);
  if (localNoon.getTime() - now.getTime() > 5 * 60 * 1000) {
    console.log("[京东卡抢兑] 距 12:00 还早，本次不等待");
    return $done({});
  }

  let { offset, rtt } = await calibrateOffset(cred, 8);
  // 服务器 12:00:00 对应的本地时刻
  let targetLocal = localNoon.getTime() - offset;
  console.log(`[京东卡抢兑] 目标本地时刻 ${new Date(targetLocal).toLocaleTimeString("zh-CN", { hour12: false })}.${String(targetLocal % 1000).padStart(3, "0")}`);
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

  // 目标前约 10 秒再校准一次，偏移和往返都取最新最小值
  const recalWait = targetLocal - 10000 - Date.now();
  if (recalWait > 0) await sleep(recalWait);
  if (targetLocal - Date.now() > 5000) {
    const again = await calibrateOffset(cred, 5);
    if (again.rtt < 1000) { offset = again.offset; rtt = again.rtt; targetLocal = localNoon.getTime() - offset; }
  }
  // 预热：目标前 2.5s/1.2s 用轻量 getTime 热连接；往返含服务端处理时间，
  // 飙高时拿来算发送时刻会发太早，所以只记录不修正 rtt
  for (const ahead of [2500, 1200]) {
    const w = targetLocal - ahead - Date.now();
    if (w > 0) await sleep(w);
    if (targetLocal - Date.now() > 500) {
      const warm = await httpGet(
        "https://eventv3.reader.qq.com/activity/webapp/biz/getTime?actid=26051284",
        authHeaders(cred)
      );
      if (!warm.error && warm.rtt) {
        console.log(`[京东卡抢兑] 预热(-${ahead}ms)往返 ${warm.rtt}ms（校准往返 ${rtt}ms，不修正）`);
      }
    }
  }

  const results = [];
  let last = null;
  let arriveMs = FIRST_ARRIVE_MS;
  let firstSendAt = 0;
  for (let i = 0; i < 2; i++) {
    let sendAt = targetLocal + arriveMs - Math.round(rtt / 2);
    if (i === 1) sendAt = Math.max(sendAt, firstSendAt + 1200); // 与第一发间隔至少1.2秒避限频
    console.log(`[京东卡抢兑] 第${i + 1}发计划 ${new Date(sendAt).toLocaleTimeString("zh-CN", { hour12: false })}.${String(sendAt % 1000).padStart(3, "0")} 发送（到达约 +${arriveMs}ms）`);
    const wait = sendAt - Date.now();
    if (wait > 0) await sleep(wait);
    if (i === 0) firstSendAt = Date.now();
    const shotT0 = Date.now();
    last = await drawOnce(cred);
    console.log(`[京东卡抢兑] 第${i + 1}发实际发送 ${new Date(shotT0).toLocaleTimeString("zh-CN", { hour12: false })}.${String(shotT0 % 1000).padStart(3, "0")}，往返 ${Date.now() - shotT0}ms`);
    results.push(`第${i + 1}发 code=${last.code}${last.msg ? " " + last.msg : ""}`);
    console.log(`[京东卡抢兑] ${results[results.length - 1]}`);
    if (last.ok || last.code === -1001) break;
    // 第二发按返回码自适应
    if (last.code === -1) arriveMs = 1300;       // 未开始：第二发间隔1.2秒后补
    else if (last.code === -98) arriveMs = 1500; // 限频：等久一点
    else arriveMs = 1300;
  }
  if (last.ok) {
    notify("QQ阅读京东卡抢兑", "抢到了！", `${last.prizeName || "5元京东卡（小号）"} 已到账，去活动页我的奖品里查看卡密。`);
  } else if (last.code === -1001) {
    notify("QQ阅读京东卡抢兑", "活动已结束", "服务器返回活动结束，可以停用本模块了。");
  } else {
    notify("QQ阅读京东卡抢兑", "这次没抢到", `${results.join("；")}。明天 12:00 再自动试，记得 11:55 打开奖品页刷凭证。`);
  }
  $done({});
}

// —— 手动运行：只看状态，不抢 ——
function runStatus() {
  const cred = loadCred();
  if (!cred) {
    notify("QQ阅读京东卡", "还没有凭证", "打开一次 QQ阅读奖品页（八荒灵异池）即可自动保存凭证。");
  } else {
    const ageMin = Math.round((Date.now() - cred.at) / 60000);
    notify("QQ阅读京东卡", "凭证已保存", `${ageMin} 分钟前刷新。每天 11:59 校准服务器时间，12:00 两发精准抢（v7） id=${PRIZE_ID}。抢前 11:55 打开奖品页刷一次凭证最稳。`);
  }
  $done({});
}

const scriptType = (typeof $script !== "undefined" && $script && $script.type) || "";
if (scriptType === "cron") runCron();
else if (scriptType === "http-request" || (typeof $request !== "undefined" && $request && $request.url)) captureCred();
else runStatus();
