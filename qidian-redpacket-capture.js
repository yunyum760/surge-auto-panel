// 起点接口抓取 v5.2（定位章节接口用，临时）
// 只记录 *.if.qidian.com 接口的路径、参数名，以及响应里含 chapter/book 的字段名。
// 不记录参数值（bookId/chapterId 除外）、不记录 Cookie/签名/正文内容。
const KEY = "qidian_capture_v5_paths";
function readJSON(fallback) {
  try { const v = JSON.parse($persistentStore.read(KEY) || "null"); return v == null ? fallback : v; }
  catch (e) { return fallback; }
}
function pathOf(url) {
  const m = url.match(/^https:\/\/[^/]+([^?]*)/);
  return m ? m[1] : url;
}
function paramNames(url) {
  const q = url.split("?")[1] || "";
  return q.split("&").map((p) => p.split("=")[0]).filter(Boolean).join(",");
}
function scanKeys(node, depth, out) {
  if (!node || typeof node !== "object" || depth > 6 || out.size > 60) return;
  if (Array.isArray(node)) { node.slice(0, 3).forEach((it) => scanKeys(it, depth + 1, out)); return; }
  Object.entries(node).forEach(([k, v]) => {
    if (/chapter|bookname|bookid/i.test(k)) out.add(k);
    scanKeys(v, depth + 1, out);
  });
}

if (typeof $request !== "undefined" && $request && $request.url &&
    (typeof $response === "undefined" || !$response)) {
  const rec = readJSON([]);
  const entry = { at: Date.now(), path: pathOf($request.url), params: paramNames($request.url) };
  const bookId = ($request.url.match(/[?&]bookId=(\d+)/i) || [])[1];
  const chapterId = ($request.url.match(/[?&]chapterId=(\d+)/i) || [])[1];
  if (bookId) entry.bookId = bookId;
  if (chapterId) entry.chapterId = chapterId;
  rec.push(entry);
  const kept = rec.slice(-60);
  $persistentStore.write(JSON.stringify(kept), KEY);
  // 打开投票/红包面板时自动弹窗列出最近接口路径，不用手动运行记录脚本
  if (/gethongbaolistbybookid/i.test(entry.path)) {
    const lastKey = KEY + "_notified";
    const last = Number($persistentStore.read(lastKey) || 0);
    if (Date.now() - last > 15000) {
      $persistentStore.write(String(Date.now()), lastKey);
      const lines = kept.slice(-20).map((e) =>
        new Date(e.at).toLocaleTimeString("zh-CN", { hour12: false }) + " " + e.path +
        (e.chapterId ? " chapterId=" + e.chapterId : "") +
        (e.keys ? " 字段:" + e.keys : ""));
      $notification.post("起点抓取 v5.2 最近接口", "共" + kept.length + "条", lines.join("\n"));
    }
  }
  $done({});
}
else if (typeof $response !== "undefined" && $response && typeof $request !== "undefined" && $request && $request.url) {
  let root = null;
  try { root = JSON.parse($response.body || ""); } catch (e) { /* 非 JSON */ }
  if (root && typeof root === "object") {
    const keys = new Set();
    scanKeys(root, 0, keys);
    if (keys.size) {
      const rec = readJSON([]);
      rec.push({ at: Date.now(), path: pathOf($request.url), keys: [...keys].sort().join(",") });
      $persistentStore.write(JSON.stringify(rec.slice(-60)), KEY);
    }
  }
  $done({});
}
else if (typeof $argument !== "undefined" && $argument === "reset") {
  $persistentStore.write("[]", KEY);
  $notification.post("起点抓取 v5", "已清除记录", "");
  $done({});
}
else {
  const rec = readJSON([]);
  const lines = rec.slice(-25).map((e) =>
    new Date(e.at).toLocaleTimeString("zh-CN", { hour12: false }) + " " + e.path +
    (e.params ? " ?" + e.params : "") +
    (e.chapterId ? " chapterId=" + e.chapterId : "") +
    (e.keys ? " 字段:" + e.keys : ""));
  $notification.post("起点抓取 v5 记录", "共" + rec.length + "条（最近25条）",
    lines.length ? lines.join("\n") : "还没有记录：启用后点进一本书的章节页。");
  $done({});
}
