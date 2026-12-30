// 开屏广告抓取 v1.5（Surge）
// 用法：先运行「开屏抓取-开始」记基线 -> 划掉目标 App 后台重开、等开屏播完进首页
//       -> 运行「开屏抓取-查看结果」，把通知截图发回，据此生成去开屏广告模块。
// 脱敏：只记域名和路径（去掉 query、长数字/十六进制段打码），不记请求头、Cookie、Token、body。
// 两路数据：1) 已知广告 SDK 域名的 MITM 请求命中；2) Surge 最近请求里相对基线新增的域名。
(function () {
  var KEY = "splash_ad_capture_v1";
  var arg = typeof $argument !== "undefined" ? String($argument || "") : "";
  var mode = arg.indexOf("start") >= 0 ? "start"
    : arg.indexOf("report") >= 0 ? "report"
    : arg.indexOf("clear") >= 0 ? "clear" : "capture";

  function load() {
    try {
      var raw = $persistentStore.read(KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return { startedAt: 0, baseline: {}, hits: [] };
  }
  function save(s) {
    try { $persistentStore.write(JSON.stringify(s), KEY); } catch (e) {}
  }
  function notify(title, body) {
    try { $notification.post(title, "", body); } catch (e) {}
    console.log(title + "\n" + body);
  }
  var isPanel = false;
  try { isPanel = typeof $input !== "undefined" && $input && $input.purpose === "panel"; } catch (e) {}
  function finish(title, content) {
    if (isPanel) $done({ title: title, content: content, style: "info" });
    else $done();
  }
  function cleanPath(p) {
    return String(p || "/").split("?")[0].slice(0, 120)
      .replace(/\/[0-9a-fA-F]{16,}(?=\/|$)/g, "/*")
      .replace(/\/\d{6,}(?=\/|$)/g, "/*");
  }
  function hostOf(url) {
    var m = String(url || "").match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^\/:?#]+)/);
    return m ? m[1].toLowerCase() : "";
  }
  function pathOf(url) {
    var m = String(url || "").match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\/]+(\/[^?#]*)?/);
    return cleanPath(m && m[1] ? m[1] : "/");
  }
  function fmtTime(ts) {
    var d = new Date(ts);
    function p(n) { return (n < 10 ? "0" : "") + n; }
    return p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
  }

  // 疑似广告域名/路径关键词（只用于排序标注，不直接拦截）
  var AD_RE = /(^|[.\-_\/])(ad|ads|adx|adv|splash|launch|startup|start|openad|slot|creative|material|banner|interstitial|reward|gdt|pangle|pangolin|csj|tanx|alimama|mobads|cpro|sigmob|mintegral|applovin|unityads|ksad|tobid|windmill|e\.qq|byteimg|adservice|adview|adsdk|sdkad)([.\-_\/]|$)/i;

  // ---- 路 1：广告 SDK 域名请求命中（http-request）----
  if (mode === "capture") {
    try {
      var url = ($request && $request.url) || "";
      var host = hostOf(url);
      var SDK_RE = /(^|\.)(gdt\.qq\.com|pangolin-sdk-toutiao\.com|pangle\.io|byteimg\.com|tanx\.com|alimama\.com|sigmob\.cn|sigmob\.com|mintegral\.com|applovin\.com|unityads\.unity3d\.com|ksad\.cn|tobidad\.cn|tobidad\.com)$|^(mobads|cpro)\.baidu\.com$|^ad\.e\.kuaishou\.com$/;
      if (host && SDK_RE.test(host)) {
        var s = load();
        var path = pathOf(url);
        var found = null;
        for (var i = 0; i < s.hits.length; i++) {
          if (s.hits[i].host === host && s.hits[i].path === path) { found = s.hits[i]; break; }
        }
        if (found) { found.count++; found.last = Date.now(); }
        else if (s.hits.length < 200) {
          s.hits.push({ host: host, path: path, count: 1, first: Date.now(), last: Date.now() });
        }
        save(s);
      }
    } catch (e) {}
    $done({});
    return;
  }

  if (mode === "clear") {
    save({ startedAt: 0, baseline: {}, hits: [] });
    notify("开屏抓取", "记录已清空。");
    finish("开屏抓取", "记录已清空。");
    return;
  }

  // ---- 路 2：最近请求基线对比（generic）----
  function recent(cb) {
    var done = false;
    try {
      $httpAPI("GET", "/v1/requests/recent", {}, function (r) {
        if (done) return;
        done = true;
        var list = [];
        if (Array.isArray(r)) list = r;
        else if (r && typeof r === "object") {
          var keys = ["requests", "recent", "connections"];
          for (var i = 0; i < keys.length; i++) {
            if (Array.isArray(r[keys[i]])) { list = r[keys[i]]; break; }
          }
        }
        cb(list);
      });
    } catch (e) { cb([]); }
    setTimeout(function () { if (!done) { done = true; cb([]); } }, 8000);
  }
  function fingerprint(req) {
    if (!req || typeof req !== "object") return "";
    var id = req.id || req.requestId || req.request_id;
    if (id != null) return "id:" + id;
    var url = req.URL || req.url || "";
    var host = String(req.host || req.hostname || req.domain || hostOf(url)).toLowerCase().replace(/:\d+$/, "");
    if (!host || host.indexOf(".") < 0) return "";
    return host + pathOf(url);
  }
  function hostOfReq(req) {
    var url = req.URL || req.url || "";
    return String(req.host || req.hostname || req.domain || hostOf(url)).toLowerCase().replace(/:\d+$/, "");
  }

  if (mode === "start") {
    recent(function (list) {
      var baseline = {};
      list.forEach(function (req) {
        var fp = fingerprint(req);
        if (fp) baseline[fp] = (baseline[fp] || 0) + 1;
      });
      save({ startedAt: Date.now(), baseline: baseline, hits: [] });
      var msg = "基线 " + list.length + " 条已记录（" + fmtTime(Date.now()) + "）。\n" +
        "现在划掉目标 App 后台，重新打开，等开屏广告播完进首页，\n" +
        "然后点「开屏抓取-查看结果」面板的刷新。期间别打开其他 App。";
      notify("开屏抓取已开始", msg);
      finish("开屏抓取-开始", msg);
    });
    return;
  }

  // report
  var state = load();
  recent(function (list) {
    var baseline = {};
    Object.keys(state.baseline || {}).forEach(function (k) { baseline[k] = state.baseline[k]; });
    var byHost = {};
    list.forEach(function (req) {
      var fp = fingerprint(req);
      if (!fp) return;
      if (baseline[fp] > 0) { baseline[fp]--; return; }
      var host = hostOfReq(req);
      if (!host || host.indexOf(".") < 0) return;
      if (host === "127.0.0.1" || host === "localhost") return;
      if (!byHost[host]) byHost[host] = { host: host, count: 0, paths: {} };
      byHost[host].count++;
      var p = pathOf(req.URL || req.url || "");
      if (p !== "/") byHost[host].paths[p] = (byHost[host].paths[p] || 0) + 1;
    });
    var hosts = Object.keys(byHost).map(function (k) { return byHost[k]; });
    // v1.5: 同时聚合最近请求里的全部域名，避免重复路径被基线吃掉漏报广告域名
    var allHost = {};
    list.forEach(function (req) {
      var host = hostOfReq(req);
      if (!host || host.indexOf(".") < 0 || host === "127.0.0.1" || host === "localhost") return;
      if (host === "script.hub" || host === "raw.githubusercontent.com" || host === "ddgksf2013.top") return;
      if (!allHost[host]) allHost[host] = { host: host, count: 0, paths: {} };
      allHost[host].count++;
      var p = pathOf(req.URL || req.url || "");
      if (p !== "/") allHost[host].paths[p] = (allHost[host].paths[p] || 0) + 1;
    });
    var allHosts = Object.keys(allHost).map(function (k) { return allHost[k]; });
    allHosts.forEach(function (h) {
      h.suspect = AD_RE.test(h.host) || Object.keys(h.paths).some(function (p) { return AD_RE.test(p); });
    });
    allHosts.sort(function (a, b) {
      if (a.suspect !== b.suspect) return a.suspect ? -1 : 1;
      return b.count - a.count;
    });
    hosts.forEach(function (h) {
      h.suspect = AD_RE.test(h.host) ||
        Object.keys(h.paths).some(function (p) { return AD_RE.test(p); });
    });
    hosts.sort(function (a, b) {
      if (a.suspect !== b.suspect) return a.suspect ? -1 : 1;
      return b.count - a.count;
    });

    var hits = (state.hits || []).slice().sort(function (a, b) { return a.first - b.first; });
    var since = state.startedAt ? fmtTime(state.startedAt) : "未点开始";
    notify("开屏抓取结果",
      "开始时间 " + since + "，新增域名 " + hosts.length + " 个，广告SDK命中 " + hits.length + " 条。\n" +
      "把下面几条通知都截图发回，我先列疑似域名给你确认，再生成去广告模块。");

    function chunkNotify(title, lines) {
      if (!lines.length) { notify(title, "（无）"); return; }
      var buf = "";
      lines.forEach(function (line) {
        if ((buf + line).length > 340 && buf) { notify(title, buf); buf = ""; }
        buf += (buf ? "\n" : "") + line;
      });
      if (buf) notify(title, buf);
    }

    chunkNotify("广告SDK命中", hits.map(function (h) {
      return fmtTime(h.first) + " " + h.host + h.path + " ×" + h.count;
    }));

    var hostLines = hosts.slice(0, 60).map(function (h) {
      var topPath = Object.keys(h.paths).sort(function (a, b) {
        return h.paths[b] - h.paths[a];
      })[0];
      return (h.suspect ? "★" : "·") + " " + h.host + " ×" + h.count +
        (topPath ? " " + topPath : "");
    });
    chunkNotify("新增域名（★=疑似广告）", hostLines);
    chunkNotify("最近全部域名（★=疑似广告）", allHosts.slice(0, 60).map(function (h) {
      var topPath = Object.keys(h.paths).sort(function (a, b) { return h.paths[b] - h.paths[a]; })[0];
      return (h.suspect ? "★" : "·") + " " + h.host + " ×" + h.count + (topPath ? " " + topPath : "");
    }));

    finish("开屏抓取-查看结果",
      "开始 " + since + "，新增域名 " + hosts.length + " 个，SDK命中 " + hits.length + " 条\n" +
      (hits.length ? hits.map(function (h) {
        return fmtTime(h.first) + " " + h.host + h.path + " ×" + h.count;
      }).join("\n") + "\n" : "") +
      hostLines.join("\n"));
  });
})();
