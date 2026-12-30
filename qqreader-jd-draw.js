// QQ阅读 50元京东卡自动抢兑 v2（太古大凶池，每日5份，12:00补货，约1秒抢完）
// 优化：11:59 启动后先用服务器时间接口校准时钟、预热连接；
// 以服务器 12:00:00 为准，在 -150ms / +100ms / +400ms / +850ms 各发一次领取请求，
// 成功或活动结束立即停。凭证只存手机本地，不外传、不进日志。
// 手动运行（generic）只看凭证状态，不发领取请求。

const PRIZE_ID = "26051284032"; // 50元京东卡
const TAB_ID = "4"; // 太古大凶
const BASE = "https://eventv3.reader.qq.com/activity/webapp/pkg26051284";
const CRED_KEY = "qqreader_jd_cred_v1";
const FIRE_OFFSETS_MS = [-150, 100, 400, 850]; // 相对服务器 12:00:00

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
    notify("QQ阅读京东卡", "登录凭证已刷新", "明天 11:55 打开一次奖品页，12:00 自动抢 50元京东卡。");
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
async function calibrateOffset(cred) {
  const before = Date.now();
  const res = await httpGet(
    "https://eventv3.reader.qq.com/activity/webapp/biz/getTime?actid=26051284",
    authHeaders(cred)
  );
  const after = Date.now();
  if (res.error || !res.data) return 0;
  const text = String(res.data);
  let serverMs = null;
  const num = text.match(/\b(1[6-9]\d{11})\b/) || text.match(/\b(1[6-9]\d{8})\b/);
  if (num) {
    serverMs = num[1].length === 13 ? Number(num[1]) : Number(num[1]) * 1000;
  } else {
    const parsed = Date.parse(text.replace(/["{}]/g, " ").match(/\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/)?.[0] || "");
    if (!Number.isNaN(parsed)) serverMs = parsed;
  }
  if (!serverMs) {
    console.log("[京东卡抢兑] 服务器时间解析失败，按本地时间发");
    return 0;
  }
  const offset = serverMs - Math.round((before + after) / 2);
  console.log(`[京东卡抢兑] 时钟偏移 ${offset}ms，往返 ${res.rtt}ms`);
  // 偏移离谱（超过 5 分钟）多半是解析错了，不采用
  return Math.abs(offset) <= 5 * 60 * 1000 ? offset : 0;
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

  const offset = await calibrateOffset(cred);
  // 服务器 12:00:00 对应的本地时刻
  const targetLocal = localNoon.getTime() - offset;
  console.log(`[京东卡抢兑] 目标本地时刻 ${new Date(targetLocal).toLocaleTimeString("zh-CN", { hour12: false })}.${String(targetLocal % 1000).padStart(3, "0")}`);

  // 预热连接：目标前 5 秒请求一次奖品列表，热 DNS/TLS（结果不用）
  const prewarmWait = targetLocal - 5000 - Date.now();
  if (prewarmWait > 0) {
    setTimeout(() => { httpGet(`${BASE}/prizeTab?tabId=${TAB_ID}`, authHeaders(cred)); }, prewarmWait);
  }

  const results = [];
  let finished = false;
  const finish = (title, body) => {
    if (finished) return;
    finished = true;
    notify("QQ阅读京东卡抢兑", title, body);
    $done({});
  };

  FIRE_OFFSETS_MS.forEach((off, i) => {
    const wait = Math.max(0, targetLocal + off - Date.now());
    setTimeout(async () => {
      if (finished) return;
      const r = await drawOnce(cred);
      results.push(`第${i + 1}发(${off}ms) code=${r.code}${r.msg ? " " + r.msg : ""}`);
      console.log(`[京东卡抢兑] ${results[results.length - 1]}`);
      if (r.ok) {
        finish("抢到了！", `${r.prizeName || "50元京东卡"} 已到账，去活动页我的奖品里查看卡密。`);
      } else if (r.code === -1001) {
        finish("活动已结束", "服务器返回活动结束，可以停用本模块了。");
      } else if (i === FIRE_OFFSETS_MS.length - 1) {
        // 最后一发也回来了，等其余在途请求收尾后汇报
        setTimeout(() => {
          if (!finished) finish("这次没抢到", `${results.join("；")}。明天 12:00 再自动试，记得 11:55 打开奖品页刷凭证。`);
        }, 1500);
      }
    }, wait);
  });
}

// —— 手动运行：只看状态，不抢 ——
function runStatus() {
  const cred = loadCred();
  if (!cred) {
    notify("QQ阅读京东卡", "还没有凭证", "打开一次 QQ阅读奖品页（太古大凶池）即可自动保存凭证。");
  } else {
    const ageMin = Math.round((Date.now() - cred.at) / 60000);
    notify("QQ阅读京东卡", "凭证已保存", `${ageMin} 分钟前刷新。每天 11:59 校准服务器时间，12:00 前后连发 4 次抢 id=${PRIZE_ID}。抢前 11:55 打开奖品页刷一次凭证最稳。`);
  }
  $done({});
}

const scriptType = (typeof $script !== "undefined" && $script && $script.type) || "";
if (scriptType === "cron") runCron();
else if (scriptType === "http-request" || (typeof $request !== "undefined" && $request && $request.url)) captureCred();
else runStatus();
