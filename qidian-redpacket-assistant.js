// 起点书籍红包助手 v5.4（书架与进书都提醒已知包，含广场记录）
// 打开一本书的投票/红包面板时，App 会查该书红包列表，助手立刻弹窗：
// 这本书当前章节有没有推票包/月票包、各几个、在第几章。
// 章节名从 App 章节接口响应里映射（chapterId -> 第X章），映射不到显示章节ID。
// 不监控红包广场、不后台轮询、不自动抢包、不绕验证。数据只存手机本地。

const VERSION = "v5.4";
const BOOKMAP_KEY = "qidian_book_rp_bookmap_v1";
const CHAPTERMAP_KEY = "qidian_book_rp_chaptermap_v1";
const LAST_KEY = "qidian_book_rp_last_v1";
const LASTCHAPTER_KEY = "qidian_book_rp_lastchapter_v1";
const KNOWN_KEY = "qidian_book_rp_known_v1";
const CURRENT_KEY = "qidian_book_rp_current_v1";
const SHELF_KEY = "qidian_book_rp_shelf_v1";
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
        Object.keys(o).some((k) => keyRe.test(k)))) return node;
    for (const it of node) { const f = findList(it, depth + 1, keyRe); if (f) return f; }
    return null;
  }
  for (const v of Object.values(node)) {
    if (Array.isArray(v) && v.length && v.some((o) => o && typeof o === "object" &&
        Object.keys(o).some((kk) => keyRe.test(kk)))) return v;
    const f = findList(v, depth + 1, keyRe);
    if (f) return f;
  }
  return null;
}
// 递归收集 chapterId -> 章节名 映射，并顺带收集 BookId -> 书名
function collectMaps(node, depth, chapterMap, bookMap, lastChapter) {
  if (!node || typeof node !== "object" || depth > 8) return;
  if (Array.isArray(node)) {
    node.forEach((it) => collectMaps(it, depth + 1, chapterMap, bookMap, lastChapter));
    return;
  }
  const cid = node.ChapterId || node.chapterId || node.CChapterId;
  const cname = node.ChapterName || node.chapterName || node.ChapterTitle || node.chapterTitle;
  if (cid && cname && typeof cname === "string") chapterMap[String(cid)] = cname;
  // 通用识别：对象里有「第X章」字符串 + 任意数字 ID 字段，就记映射
  const titleVal = Object.values(node).find((v) =>
    typeof v === "string" && /^第\s*[0-9一二三四五六七八九十百千零两]+\s*章/.test(v));
  if (titleVal) {
    Object.entries(node).forEach(([k, v]) => {
      if (/id$/i.test(k) && (typeof v === "number" || /^\d{6,}$/.test(String(v)))) {
        if (!chapterMap[String(v)]) chapterMap[String(v)] = titleVal;
      }
    });
  }
  if (node.BookId && node.BookName) bookMap[String(node.BookId)] = node.BookName;
  if (titleVal && node.BookId && lastChapter) {
    lastChapter[String(node.BookId)] = { title: titleVal, at: Date.now() };
  }
  Object.values(node).forEach((v) => collectMaps(v, depth + 1, chapterMap, bookMap, lastChapter));
}
function chapterLabel(chapterId, chapterMap) {
  if (!chapterId || chapterId === "0") return "章节未知";
  const name = chapterMap[String(chapterId)];
  if (name) {
    const m = name.match(/第\s*[0-9一二三四五六七八九十百千零两]+\s*章/);
    return m ? m[0].replace(/\s/g, "") + "（" + name + "）" : name;
  }
  return "章节ID " + chapterId + "（未映射到章号）";
}

if (typeof $response !== "undefined" && $response && typeof $request !== "undefined" && $request && $request.url) {
  const url = $request.url;
  let root = null;
  try { root = JSON.parse($response.body || ""); } catch (e) { /* 非 JSON 放行 */ }
  if (!root || typeof root !== "object") { $done({}); }

  else if (/gethongbaolistbybookid/i.test(url)) {
    const bookId = (url.match(/[?&]bookId=(\d+)/i) || [])[1] || "";
    const chapterId = (url.match(/[?&]chapterId=(\d+)/i) || [])[1] || "";
    const bookMap = readJSON(BOOKMAP_KEY, {});
    const chapterMap = readJSON(CHAPTERMAP_KEY, {});
    const lastChapter = readJSON(LASTCHAPTER_KEY, {});
    collectMaps(root, 0, chapterMap, bookMap, lastChapter);
    const bookName = bookMap[bookId] || ("BookId " + bookId);
    if (bookId) $persistentStore.write(JSON.stringify(
      { bookId, at: Date.now() }), CURRENT_KEY);
    const all = findList(root, 0, /^hongbaoid$/i) || [];
    const real = all.filter((o) => Number(o.HongbaoId) > 0);
    const live = real.filter((o) => o.Status !== DEAD);
    // 实测校正：Type2=推荐票红包，Type1=月票红包
    const push = live.filter((o) => o.Type === 2);
    const month = live.filter((o) => o.Type === 1);
    const other = live.filter((o) => o.Type !== 1 && o.Type !== 2);
    // 包对象自带章节字段时优先用它，否则用请求里的 chapterId
    const packetChapter = (live[0] && (live[0].ChapterId || live[0].chapterId)) || chapterId;
    let chapter = chapterLabel(packetChapter, chapterMap);
    if (/未映射/.test(chapter) && lastChapter[bookId] &&
        Date.now() - lastChapter[bookId].at < 600000) {
      chapter = chapterLabel("0", {}) === "章节未知"
        ? lastChapter[bookId].title : lastChapter[bookId].title;
      const m = chapter.match(/第\s*[0-9一二三四五六七八九十百千零两]+\s*章/);
      if (m) chapter = m[0].replace(/\s/g, "") + "（" + chapter + "）";
    }
    const parts = [];
    if (push.length) parts.push("推票包×" + push.length);
    if (month.length) parts.push("月票包×" + month.length);
    if (other.length) parts.push("其他包×" + other.length);
    const rawDist = {};
    live.forEach((p) => {
      const k = "Type" + p.Type + "/Status" + p.Status + (p.IsVideo ? "/视频" : "");
      rawDist[k] = (rawDist[k] || 0) + 1;
    });
    const rawText = Object.entries(rawDist)
      .map(([k, n]) => k + "×" + n).join(" ");
    const verdict = live.length
      ? "有包：" + parts.join("、") + "，在" + chapter +
        "（最新" + ageText(Math.max(...live.map((o) => o.TimeOfCreateHongbao || 0))) + "）" +
        " [" + rawText + "]"
      : real.length
        ? "包都已抢完/失效（共" + real.length + "个），在" + chapter
        : "没有推票包/月票包，在" + chapter;
    const last = readJSON(LAST_KEY, {});
    const dedupeKey = bookId + ":" + chapterId + ":" + live.length;
    // 跨章节提醒：记住每本书哪一章有包，在别的章节打开面板时也提醒
    const known = readJSON(KNOWN_KEY, {});
    if (live.length) {
      known[bookId] = { chapterId: String(packetChapter), chapter,
        parts: parts.join("、"), at: Date.now(),
        notifiedAt: known[bookId] &&
          known[bookId].chapterId === String(packetChapter)
          ? known[bookId].notifiedAt : 0 };
    } else if (known[bookId] && known[bookId].chapterId === String(chapterId)) {
      delete known[bookId]; // 回到那章确认没包了，清除记录
    }
    $persistentStore.write(JSON.stringify(known), KNOWN_KEY);
    // 只在有可抢红包时弹窗，没包/已抢完静默（跨章节已知包除外）
    if (live.length && (last.key !== dedupeKey || Date.now() - (last.at || 0) > 15000)) {
      $notification.post("起点红包：" + bookName, verdict, "");
    } else if (!live.length && known[bookId] &&
        known[bookId].chapterId !== String(chapterId) &&
        Date.now() - known[bookId].at < 86400000 &&
        (last.key !== dedupeKey || Date.now() - (last.at || 0) > 15000)) {
      $notification.post("起点红包：" + bookName,
        "本章没包，但这本书在" + known[bookId].chapter + "有" +
        known[bookId].parts + "（" +
        ageText(known[bookId].at / 1000) + "发现，可能已被抢）", "");
    }
    $persistentStore.write(JSON.stringify(
      { key: dedupeKey, at: Date.now(), bookName, verdict }), LAST_KEY);
    $persistentStore.write(JSON.stringify(chapterMap), CHAPTERMAP_KEY);
    $persistentStore.write(JSON.stringify(bookMap), BOOKMAP_KEY);
    $persistentStore.write(JSON.stringify(lastChapter), LASTCHAPTER_KEY);
    console.log("[起点书籍红包] " + bookName + " " + verdict);
    $done({});
  }

  else if (/GetSquareV2/i.test(url)) {
    // 红包广场：记录活包，书架里的书立刻提醒
    const all = findList(root, 0, /^hongbaoid$/i) || [];
    const live = all.filter((o) => Number(o.HongbaoId) > 0 && o.Status !== DEAD);
    const known = readJSON(KNOWN_KEY, {});
    const shelf = readJSON(SHELF_KEY, {});
    const bookMap = readJSON(BOOKMAP_KEY, {});
    const byBook = {};
    live.forEach((p) => {
      const bid = String(p.BookId || "");
      if (!bid) return;
      byBook[bid] = byBook[bid] || { name: p.BookName || bookMap[bid] || bid, push: 0, month: 0, other: 0 };
      if (p.Type === 2) byBook[bid].push++;
      else if (p.Type === 1) byBook[bid].month++;
      else byBook[bid].other++;
      if (p.BookName) bookMap[bid] = p.BookName;
    });
    Object.entries(byBook).forEach(([bid, info]) => {
      const parts = [];
      if (info.push) parts.push("推票包×" + info.push);
      if (info.month) parts.push("月票包×" + info.month);
      if (info.other) parts.push("其他包×" + info.other);
      const prev = known[bid];
      known[bid] = { chapterId: "square", chapter: "红包广场（章节未知，去广场或最新章抢）",
        parts: parts.join("、"), at: Date.now(),
        notifiedAt: prev && prev.chapterId === "square" ? prev.notifiedAt : 0 };
      if (shelf[bid] && Date.now() - (known[bid].notifiedAt || 0) > 180000) {
        $notification.post("起点红包：" + info.name,
          "红包广场有" + parts.join("、") + "，快去抢", "");
        known[bid].notifiedAt = Date.now();
      }
    });
    $persistentStore.write(JSON.stringify(known), KNOWN_KEY);
    $persistentStore.write(JSON.stringify(bookMap), BOOKMAP_KEY);
    console.log("[起点书籍红包] 广场活包书籍" + Object.keys(byBook).length + "本");
    $done({});
  }

  else {
    // 书架接口：收集书架书籍 ID
    if (/bookshelf|shelf/i.test(url)) {
      const shelf = readJSON(SHELF_KEY, {});
      const scanShelf = (node, depth) => {
        if (!node || typeof node !== "object" || depth > 6) return;
        if (Array.isArray(node)) { node.forEach((it) => scanShelf(it, depth + 1)); return; }
        Object.entries(node).forEach(([k, v]) => {
          if (/^bookid$/i.test(k) && (typeof v === "number" || /^\d+$/.test(String(v)))) {
            shelf[String(v)] = 1;
          }
          scanShelf(v, depth + 1);
        });
      };
      scanShelf(root, 0);
      $persistentStore.write(JSON.stringify(shelf), SHELF_KEY);
    }
    // 通用已知包检查：书架/首页/阅读接口都触发，同书半小时只提醒一次
    {
      const knownG = readJSON(KNOWN_KEY, {});
      const knownIds = Object.keys(knownG);
      if (knownIds.length) {
        const bids = new Set();
        const urlBid = (url.match(/[?&]bookId=(\d+)/i) || [])[1];
        // 进书时只认当前书，避免推荐位里其他书误触发；书架页无 bookId 才扫全部
        if (urlBid) bids.add(urlBid);
        if (!urlBid && /chapter|content|read/i.test(url)) {
          const cur = readJSON(CURRENT_KEY, {});
          if (cur.bookId && Date.now() - cur.at < 1800000) bids.add(String(cur.bookId));
        }
        const scan = (node, depth) => {
          if (urlBid) return;
          if (!node || typeof node !== "object" || depth > 6) return;
          if (Array.isArray(node)) { node.forEach((it) => scan(it, depth + 1)); return; }
          Object.entries(node).forEach(([k, v]) => {
            if (/^bookid$/i.test(k) && (typeof v === "number" || /^\d+$/.test(String(v)))) {
              bids.add(String(v));
            }
            scan(v, depth + 1);
          });
        };
        scan(root, 0);
        const bookMapG = readJSON(BOOKMAP_KEY, {});
        const lastG = readJSON(LAST_KEY, {});
        for (const bid of bids) {
          if (!knownG[bid]) continue;
          if (Date.now() - knownG[bid].at < 86400000 &&
              Date.now() - (knownG[bid].notifiedAt || 0) > 180000) {
            $notification.post("起点红包：" + (bookMapG[bid] || ("BookId " + bid)),
              "这本书在" + knownG[bid].chapter + "有" + knownG[bid].parts +
              "（" + ageText(knownG[bid].at / 1000) + "发现，可能已被抢）", "");
            knownG[bid].notifiedAt = Date.now();
            $persistentStore.write(JSON.stringify(knownG), KNOWN_KEY);
          }
        }
      }
    }
    // 投票面板与章节接口：只收集书名/章节名映射，不弹窗
    const bookMap = readJSON(BOOKMAP_KEY, {});
    const chapterMap = readJSON(CHAPTERMAP_KEY, {});
    const lastChapter = readJSON(LASTCHAPTER_KEY, {});
    const before = JSON.stringify([bookMap, chapterMap, lastChapter]);
    collectMaps(root, 0, chapterMap, bookMap, lastChapter);
    if (JSON.stringify([bookMap, chapterMap, lastChapter]) !== before) {
      $persistentStore.write(JSON.stringify(bookMap), BOOKMAP_KEY);
      $persistentStore.write(JSON.stringify(chapterMap), CHAPTERMAP_KEY);
      $persistentStore.write(JSON.stringify(lastChapter), LASTCHAPTER_KEY);
    }
    $done({});
  }
}
else if (typeof $argument !== "undefined" && $argument === "reset") {
  $persistentStore.write("{}", BOOKMAP_KEY);
  $persistentStore.write("{}", CHAPTERMAP_KEY);
  $persistentStore.write("{}", LAST_KEY);
  $notification.post("起点书籍红包助手", "已清除记录", "");
  $done({});
}
else {
  const last = readJSON(LAST_KEY, {});
  const text = last.bookName
    ? new Date(last.at).toLocaleTimeString("zh-CN", { hour12: false }) +
      " 《" + last.bookName + "》" + last.verdict
    : "还没有查过：点进一本书，打开投票/红包面板。";
  $notification.post("起点书籍红包助手 " + VERSION, "", text);
  $done({});
}
