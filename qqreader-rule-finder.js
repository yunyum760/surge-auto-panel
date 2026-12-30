// 定位 DOMAIN-KEYWORD pangolin 规则出自哪个模块或主配置。只读，不改任何设置。
var hits = [];
var checked = 0;
var total = 0;

function finish(extra) {
  var lines = [];
  if (hits.length) {
    lines.push("找到 pangolin 规则来源：");
    hits.forEach(function (h) { lines.push("• " + h); });
  } else {
    lines.push("已检查 " + checked + "/" + total + " 个模块和主配置，没找到 pangolin 字样。");
    lines.push("可能规则在远程 RULE-SET/DOMAIN-SET 里，模块文本只有规则集链接。");
  }
  if (extra) lines.push(extra);
  var text = lines.join("\n");
  console.log(text);
  $notification.post("QQ阅读规则定位", "", text);
  $done();
}

function checkProfile(done) {
  $httpAPI("GET", "/v1/profiles/current?sensitive=0", {}, function (r) {
    try {
      var texts = [];
      if (r && r.profile) texts.push(["当前配置(合并后)", r.profile]);
      if (r && r.originalProfile) texts.push(["主配置原文", r.originalProfile]);
      texts.forEach(function (t) {
        String(t[1]).split(/\r?\n/).forEach(function (line) {
          if (/pangolin/i.test(line) && line.length < 300) hits.push(t[0] + "：" + line.trim());
        });
      });
    } catch (e) { console.log("profile check error: " + e); }
    done();
  });
}

$httpAPI("GET", "/v1/modules", {}, function (r) {
  var mods = (r && r.modules) || [];
  // 跳过本模块自己（文本里有 pangolin 域名）
  mods = mods.filter(function (m) { return !/QQ阅读激励广告无填充/.test(m.name || ""); });
  total = mods.length;
  var i = 0;
  function next() {
    if (i >= mods.length) { checkProfile(function () { finish(); }); return; }
    var m = mods[i++];
    $httpAPI("GET", "/v1/modules/detail?name=" + encodeURIComponent(m.name), {}, function (d) {
      checked++;
      try {
        var text = (d && d.text) || "";
        var found = [];
        text.split(/\r?\n/).forEach(function (line) {
          if (/pangolin/i.test(line) && line.length < 300) found.push(line.trim());
        });
        if (found.length) hits.push(m.name + (m.enabled ? "（启用中）" : "（已停用）") + "：" + found.slice(0, 2).join(" | "));
      } catch (e) { console.log("module check error " + m.name + ": " + e); }
      next();
    });
  }
  next();
});
