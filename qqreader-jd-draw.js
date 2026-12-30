// QQ阅读 50元京东卡自动抢兑（太古大凶池，每日5份，12:00补货）
// 原理：打开奖品页时把登录凭证存在手机本地（不外传、不进日志）；
// 每天 11:59 定时启动，等到 12:00:00.8 发领取请求 draw?id=&tabId=4，
// 最多试 3 次、间隔 0.8 秒，成功或活动结束立即停。
// 手动运行（generic）只看凭证状态，不发领取请求。

const PRIZE_ID = "26051284032"; // 50元京东卡
const TAB_ID = "4"; // 太古大凶
const BASE = "https://eventv3.reader.qq.com/activity/webapp/pkg26051284";
const CRED_KEY = "qqreader_jd_cred_v1";
const MAX_ATTEMPTS = 3;

function notify(title, sub, body) {
  $notification.post(title, sub || "", body || "");
}

function loadCred() {
  try { return JSON.parse($persistentStore.read(CRED_KEY) || "null"); } catch (e) { return null; }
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
  // 10 分钟内只提醒一次，避免刷屏
  if (!prev || Date.now() - prev.at > 10 * 60 * 1000) {
    notify("QQ阅读京东卡", "登录凭证已刷新", "明天 11:55 打开一次奖品页，12:00 自动抢 50元京东卡。");
  }
  $done({});
}

// —— 领取请求 ——
function drawOnce(cred, attempt) {
  return new Promise((resolve) => {
    const headers = Object.assign({}, cred.headers, {
      Referer: `${BASE}/prizePage`,
      Accept: "application/json, text/plain, */*",
    });
    $httpClient.get(
      { url: `${BASE}/draw?id=${PRIZE_ID}&tabId=${TAB_ID}`, headers, timeout: 5 },
      (error, response, data) => {
        if (error) return resolve({ ok: false, code: "net", msg: String(error), attempt });
        let obj = null;
        try { obj = JSON.parse(data); } catch (e) { /* 非 JSON */ }
        if (!obj) return resolve({ ok: false, code: "bad", msg: `HTTP ${response && response.status} 非JSON响应`, attempt });
        const msg = obj.msg || obj.message || (obj.data && (obj.data.msg || obj.data.message)) || "";
        resolve({
          ok: obj.code === 0,
          code: obj.code,
          msg,
          prizeName: obj.data && obj.data.prizeName,
          attempt,
        });
      }
    );
  });
}

async function runDraw() {
  const cred = loadCred();
  if (!cred) {
    notify("QQ阅读京东卡抢兑", "没有登录凭证", "先打开一次 QQ阅读奖品页刷新凭证，再等 12:00 自动抢。");
    return $done({});
  }
  const ageMin = Math.round((Date.now() - cred.at) / 60000);
  console.log(`[京东卡抢兑] 凭证 ${ageMin} 分钟前刷新，开始抢兑`);
  let last = null;
  for (let i = 1; i <= MAX_ATTEMPTS; i++) {
    last = await drawOnce(cred, i);
    console.log(`[京东卡抢兑] 第${i}次 code=${last.code} msg=${last.msg || ""}`);
    if (last.ok) {
      notify("QQ阅读京东卡抢兑", "抢到了！", `${last.prizeName || "50元京东卡"} 已到账，去活动页我的奖品里查看卡密。`);
      return $done({});
    }
    if (last.code === -1001) {
      notify("QQ阅读京东卡抢兑", "活动已结束", "服务器返回活动结束，可以停用本模块了。");
      return $done({});
    }
    if (i < MAX_ATTEMPTS) await new Promise((r) => setTimeout(r, 800));
  }
  notify("QQ阅读京东卡抢兑", "这次没抢到",
    `共试 ${MAX_ATTEMPTS} 次，最后返回 code=${last.code}${last.msg ? " " + last.msg : ""}。明天 12:00 再自动试，记得 11:55 打开奖品页刷凭证。`);
  $done({});
}

// —— 定时：11:59 启动，等到 12:00:00.8 再发 ——
function runCron() {
  const now = new Date();
  const target = new Date(now);
  target.setHours(12, 0, 0, 800);
  const wait = target.getTime() - now.getTime();
  if (wait > 5 * 60 * 1000) {
    console.log(`[京东卡抢兑] 距 12:00 还有 ${Math.round(wait / 60000)} 分钟，本次不等待`);
    return $done({});
  }
  if (wait > 0) {
    console.log(`[京东卡抢兑] 等待 ${wait}ms 到 12:00:00.8`);
    setTimeout(runDraw, wait);
  } else {
    runDraw();
  }
}

// —— 手动运行：只看状态，不抢 ——
function runStatus() {
  const cred = loadCred();
  if (!cred) {
    notify("QQ阅读京东卡", "还没有凭证", "打开一次 QQ阅读奖品页（太古大凶池）即可自动保存凭证。");
  } else {
    const ageMin = Math.round((Date.now() - cred.at) / 60000);
    notify("QQ阅读京东卡", "凭证已保存", `${ageMin} 分钟前刷新。每天 11:59 启动、12:00:00.8 自动抢 id=${PRIZE_ID}。抢前 11:55 打开奖品页刷一次凭证最稳。`);
  }
  $done({});
}

const scriptType = (typeof $script !== "undefined" && $script && $script.type) || "";
if (scriptType === "cron") runCron();
else if (scriptType === "http-request" || (typeof $request !== "undefined" && $request && $request.url)) captureCred();
else runStatus();
