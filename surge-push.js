/*
 * Surge 自动分流推送脚本（模块 script-path 远程引用）
 * 读取本机 Surge 状态汇总后推送到 Muse 空间。只上传计数、字节数、策略组名、
 * 域名规则与 MITM hostname（供域名检测匹配）；不上传请求 URL、节点服务器地址、
 * 订阅链接或任何密钥。推送地址与令牌由模块 argument 传入，脚本本身不含令牌。
 * IP 检测 / 解锁连通 / 策略延迟为低频任务：手动立即推送时必跑，自动推送每小时跑一次，
 * 结果缓存在本机并随每次推送上报，避免拖慢 15 分钟推送。
 */
(function () {
  var parts = String(typeof $argument !== "undefined" ? $argument : "").split("|");
  var PUSH_URL = parts[0] ? decodeURIComponent(parts[0]) : "";
  var TOKEN = parts[1] || "";
  var manual = typeof $script !== "undefined" && $script.type === "generic";
  var failed = [];
  var recentRaw = null;

  var store = {};
  try {
    store = JSON.parse($persistentStore.read("surgePanelState") || "{}") || {};
  } catch (e) { store = {}; }
  var heavy = manual || !store.lastHeavyAt || Date.now() - store.lastHeavyAt > 55 * 60 * 1000;

  var out = {
    collectedAt: Date.now(),
    surgeVersion: null,
    deviceModel: null,
    features: { scripting: null, rewrite: null, mitm: null },
    outboundMode: null,
    traffic: null,
    connections: {
      active: null, recentTotal: null, recentProxy: null, recentDirect: null, recentReject: null,
      cumulativeTotal: null, cumulativeProxy: null, cumulativeDirect: null, cumulativeReject: null
    },
    memoryBytes: null,
    uptimeSeconds: null,
    rules: { total: null, top: [] },
    policyGroups: { total: null, externalReady: null, externalTotal: null },
    ruleResources: { ready: null, total: null, errors: null },
    modules: { enabled: null, available: null, loadErrors: null },
    failedEndpoints: failed,
    profileName: null,
    profile: { dnsServerCount: null, dohCount: null, ipv6: null, mitmHostnameCount: null, httpApiEnabled: null },
    scripts: { total: null, enabled: null },
    proxyCount: null,
    groups: [],
    latency: store.latency || [],
    latencyAt: store.latencyAt || null,
    dnsCacheEntries: null,
    ipCheck: store.ipCheck || null,
    unlock: store.unlock || [],
    unlockAt: store.unlockAt || null,
    domainRules: [],
    mitmHostnames: [],
    recentDomains: []
  };
  try {
    if (typeof $environment !== "undefined") {
      out.surgeVersion = $environment["surge-version"] || null;
      out.deviceModel = $environment["device-model"] || null;
    }
  } catch (e) {}

  function num(v) {
    var n = typeof v === "number" ? v : parseFloat(v);
    return isFinite(n) && n >= 0 ? Math.round(n) : null;
  }
  function bytesOf(v) {
    if (v == null) return null;
    if (typeof v === "number") return num(v);
    var a = num(v.in != null ? v.in : v.download != null ? v.download : v.inBytes);
    var b = num(v.out != null ? v.out : v.upload != null ? v.upload : v.outBytes);
    if (a == null && b == null) return null;
    var t = (a || 0) + (b || 0);
    var test = v.testBytes ? bytesOf(v.testBytes) : null;
    if (test != null) t = Math.max(0, t - test);
    return t;
  }
  function listOf(v, keys) {
    if (Array.isArray(v)) return v;
    if (v && typeof v === "object") {
      for (var i = 0; i < keys.length; i++) {
        if (Array.isArray(v[keys[i]])) return v[keys[i]];
      }
    }
    return null;
  }
  function classify(policy) {
    var p = String(policy || "").toUpperCase();
    if (p === "DIRECT") return "direct";
    if (p.indexOf("REJECT") === 0) return "reject";
    return "proxy";
  }
  function clip(s, max) {
    s = s == null ? null : String(s);
    return s ? s.slice(0, max) : null;
  }

  var tasks = [];
  function task(path, fn) { tasks.push({ path: path, fn: fn }); }

  task("/v1/features/scripting", function (r) { out.features.scripting = r ? !!r.enabled : null; });
  task("/v1/features/rewrite", function (r) { out.features.rewrite = r ? !!r.enabled : null; });
  task("/v1/features/mitm", function (r) { out.features.mitm = r ? !!r.enabled : null; });
  task("/v1/outbound", function (r) { out.outboundMode = r && r.mode ? String(r.mode) : null; });

  task("/v1/traffic", function (r) {
    if (!r) return;
    var proxy = 0, direct = 0, seen = false, down = 0, up = 0, seenDir = false;
    var connector = r.connector || r.connectors || null;
    if (connector && typeof connector === "object") {
      Object.keys(connector).forEach(function (name) {
        var v = connector[name];
        var b = bytesOf(v);
        if (b == null) return;
        seen = true;
        var kind = classify(name);
        if (kind === "direct") direct += b;
        else if (kind === "proxy") proxy += b;
        if (v && typeof v === "object") {
          var i2 = num(v.in != null ? v.in : v.download);
          var o2 = num(v.out != null ? v.out : v.upload);
          if (v.testBytes && typeof v.testBytes === "object") {
            if (i2 != null) i2 = Math.max(0, i2 - (num(v.testBytes.in) || 0));
            if (o2 != null) o2 = Math.max(0, o2 - (num(v.testBytes.out) || 0));
          }
          if (i2 != null || o2 != null) { seenDir = true; down += i2 || 0; up += o2 || 0; }
        }
      });
    }
    if (seen) {
      out.traffic = {
        totalBytes: proxy + direct, proxyBytes: proxy, directBytes: direct,
        downloadBytes: seenDir ? down : null, uploadBytes: seenDir ? up : null
      };
    } else if (r.interface) {
      var total = 0, any = false;
      Object.keys(r.interface).forEach(function (k) {
        var b = bytesOf(r.interface[k]);
        if (b != null) { any = true; total += b; }
      });
      if (any) out.traffic = { totalBytes: total, proxyBytes: null, directBytes: null, downloadBytes: null, uploadBytes: null };
    }
    if (r.startTime) {
      var st = num(r.startTime);
      if (st != null) {
        var startMs = st > 1e12 ? st : st * 1000;
        var upSec = Math.floor((Date.now() - startMs) / 1000);
        if (upSec >= 0 && upSec < 366 * 86400) out.uptimeSeconds = upSec;
      }
    }
  });

  task("/v1/requests/active", function (r) {
    var list = listOf(r, ["requests", "active", "connections"]);
    if (list) out.connections.active = list.length;
  });
  task("/v1/requests/recent", function (r) {
    var list = listOf(r, ["requests", "recent", "connections"]);
    if (!list) return;
    recentRaw = list;
    var proxy = 0, direct = 0, reject = 0;
    list.forEach(function (req) {
      var kind = classify(req && (req.policyName || req.policy || req.policy_name));
      if (kind === "direct") direct++;
      else if (kind === "reject") reject++;
      else proxy++;
    });
    out.connections.recentTotal = list.length;
    out.connections.recentProxy = proxy;
    out.connections.recentDirect = direct;
    out.connections.recentReject = reject;
    // 域名采集：只聚合域名+次数+策略类型，不上传完整 URL/路径/内容，供去广告分析
    var doms = {};
    list.forEach(function (req) {
      if (!req || typeof req !== "object") return;
      var host = req.host || req.hostname || req.domain || "";
      if (!host) {
        var u = String(req.URL || req.url || "");
        var m = u.match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^\/:?#]+)/) || u.match(/^([^\/:?#]+)/);
        if (m) host = m[1];
      }
      host = String(host).toLowerCase().replace(/:\d+$/, "").slice(0, 200);
      if (!host || host.indexOf(".") < 0) return;
      var kind = classify(req.policyName || req.policy || req.policy_name);
      var key = host + "|" + kind;
      if (!doms[key]) doms[key] = { host: host, count: 0, policy: kind };
      doms[key].count++;
    });
    out.recentDomains = Object.keys(doms).map(function (k) { return doms[k]; })
      .sort(function (a, b) { return b.count - a.count; }).slice(0, 200);
  });

  task("/v1/rules", function (r) {
    var list = listOf(r, ["rules", "list"]);
    if (!list) return;
    out.rules.total = list.length;
    var counts = {};
    list.forEach(function (rule) {
      if (!rule || typeof rule !== "object") return;
      var src = rule.ruleset || rule.ruleSet || rule.source || rule.fromModule || rule.setName;
      if (src) counts[String(src)] = (counts[String(src)] || 0) + 1;
      var type = String(rule.type || rule.ruleType || "").toUpperCase();
      var value = rule.value || rule.domain || rule.pattern || rule.host;
      var policy = rule.policy || rule.policyName || rule.target;
      if (!value && typeof rule.rule === "string") {
        var seg = rule.rule.split(",");
        if (seg.length >= 3) { type = String(seg[0]).toUpperCase(); value = seg[1]; policy = seg[2]; }
      }
      if ((type === "DOMAIN" || type === "DOMAIN-SUFFIX" || type === "DOMAIN-KEYWORD") &&
          value && policy && out.domainRules.length < 2000) {
        out.domainRules.push({
          type: type,
          value: String(value).slice(0, 200),
          policy: String(policy).slice(0, 80)
        });
      }
    });
    out.rules.top = Object.keys(counts)
      .map(function (name) { return { name: name, count: counts[name] }; })
      .sort(function (a, b) { return b.count - a.count; })
      .slice(0, 5);
  });

  task("/v1/policies", function (r) {
    if (!r) return;
    if (Array.isArray(r.proxies)) out.proxyCount = r.proxies.length;
    if (Array.isArray(r["policy-groups"]) && out.policyGroups.total == null) {
      out.policyGroups.total = r["policy-groups"].length;
    }
  });

  task("/v1/policy_groups", function (r) {
    if (!r) return;
    var groups = [];
    function addGroup(name, detail) {
      if (!name || groups.length >= 60) return;
      var selected = null, type = null;
      if (detail && typeof detail === "object") {
        selected = detail.selected || detail.policy || detail.current || detail.selection || null;
        type = detail.type || detail.groupType || null;
      }
      groups.push({
        name: String(name).slice(0, 80),
        selected: clip(selected, 120),
        type: clip(type, 30)
      });
    }
    if (Array.isArray(r)) {
      r.forEach(function (g) {
        if (typeof g === "string") addGroup(g, null);
        else if (g && typeof g === "object") addGroup(g.name || g.group_name, g);
      });
    } else if (Array.isArray(r["policy-groups"])) {
      r["policy-groups"].forEach(function (g) {
        if (typeof g === "string") addGroup(g, null);
        else if (g && typeof g === "object") addGroup(g.name || g.group_name, g);
      });
    } else if (typeof r === "object") {
      Object.keys(r).forEach(function (name) { addGroup(name, r[name]); });
    }
    if (groups.length) {
      out.groups = groups;
      out.policyGroups.total = groups.length;
    }
  });

  task("/v1/external_resources", function (r) {
    var list = listOf(r, ["defines", "resources", "external_resources"]);
    if (!list) return;
    var pgReady = 0, pgTotal = 0, rrReady = 0, rrTotal = 0, rrErr = 0;
    list.forEach(function (item) {
      if (!item) return;
      if (item.type === "policy-group") { pgTotal++; if (item.ready) pgReady++; }
      if (item.type === "ruleset" || item.type === "domainset") {
        rrTotal++;
        if (item.ready) rrReady++;
        if (item.error) rrErr++;
      }
    });
    out.policyGroups.externalReady = pgReady;
    out.policyGroups.externalTotal = pgTotal;
    out.ruleResources.ready = rrReady;
    out.ruleResources.total = rrTotal;
    out.ruleResources.errors = rrErr;
  });

  task("/v1/modules", function (r) {
    if (!r) return;
    if (Array.isArray(r.enabled)) out.modules.enabled = r.enabled.length;
    if (Array.isArray(r.available)) out.modules.available = r.available.length;
    if (Array.isArray(r.modules)) {
      var errs = 0;
      r.modules.forEach(function (m) { if (m && m["load-error"]) errs++; });
      out.modules.loadErrors = errs;
    }
  });

  task("/v1/scripting", function (r) {
    var list = listOf(r, ["scripts", "list"]);
    if (!list) return;
    out.scripts.total = list.length;
    var enabled = 0, seen = false;
    list.forEach(function (s) {
      if (s && typeof s === "object" && typeof s.enabled === "boolean") {
        seen = true;
        if (s.enabled) enabled++;
      }
    });
    out.scripts.enabled = seen ? enabled : null;
  });

  task("/v1/profiles/current?sensitive=0", function (r) {
    if (!r) return;
    if (r.name) out.profileName = clip(r.name, 80);
    var text = typeof r === "string" ? r : r.profile || r.originalProfile || r.content || null;
    if (!text || typeof text !== "string") return;
    var section = "";
    text.split(/\r?\n/).forEach(function (line) {
      var t = line.trim();
      var sec = t.match(/^\[(.+)\]$/);
      if (sec) { section = sec[1].toLowerCase(); return; }
      if (!t || t.charAt(0) === "#" || t.charAt(0) === ";") return;
      var eq = t.indexOf("=");
      if (eq < 0) return;
      var key = t.slice(0, eq).trim().toLowerCase();
      var val = t.slice(eq + 1).trim();
      function countList(v) {
        return v ? v.split(",").map(function (x) { return x.trim(); }).filter(Boolean).length : 0;
      }
      if (section === "general") {
        if (key === "dns-server") out.profile.dnsServerCount = countList(val);
        if (key === "doh-server" || key === "encrypted-dns-server" || key === "doh3-server") {
          out.profile.dohCount = (out.profile.dohCount || 0) + countList(val);
        }
        if (key === "ipv6") out.profile.ipv6 = /^true$/i.test(val);
        if (key === "http-api") out.profile.httpApiEnabled = true;
      }
      if (section === "mitm" && key === "hostname") {
        var hosts = val.split(",").map(function (x) { return x.trim(); }).filter(Boolean);
        out.profile.mitmHostnameCount = hosts.length;
        out.mitmHostnames = hosts.slice(0, 400).map(function (h) { return h.slice(0, 200); });
      }
    });
    if (out.profile.httpApiEnabled == null) out.profile.httpApiEnabled = false;
    if (out.profile.dohCount == null) out.profile.dohCount = 0;
  });

  task("/v1/metrics", function (r) {
    var text = typeof r === "string" ? r : r && typeof r.body === "string" ? r.body : null;
    if (!text) return;
    var mem = text.match(/^surge_memory_bytes\s+([0-9.eE+]+)/m);
    if (mem) out.memoryBytes = num(parseFloat(mem[1]));
    var up = text.match(/^surge_uptime_seconds\s+([0-9.eE+]+)/m);
    if (up) out.uptimeSeconds = num(parseFloat(up[1]));
    var act = text.match(/^surge_active_requests\s+([0-9.eE+]+)/m);
    if (act && out.connections.active == null) out.connections.active = num(parseFloat(act[1]));
    var dns = text.match(/^surge_dns_cache_entries\s+([0-9.eE+]+)/m);
    if (dns) out.dnsCacheEntries = num(parseFloat(dns[1]));
  });

  function updateCumulative() {
    if (!recentRaw) return;
    var cum = store.cumulative || { total: 0, proxy: 0, direct: 0, reject: 0, seen: [], uptime: null };
    if (out.uptimeSeconds != null && cum.uptime != null && out.uptimeSeconds < cum.uptime - 60) {
      cum = { total: 0, proxy: 0, direct: 0, reject: 0, seen: [], uptime: null };
    }
    var seenSet = {};
    (cum.seen || []).forEach(function (id) { seenSet[id] = true; });
    var anyId = false;
    recentRaw.forEach(function (req) {
      if (!req || typeof req !== "object") return;
      var id = req.id != null ? String(req.id) : req.requestId != null ? String(req.requestId) : null;
      if (id == null) return;
      anyId = true;
      if (seenSet[id]) return;
      seenSet[id] = true;
      cum.seen.push(id);
      cum.total++;
      cum[classify(req.policyName || req.policy || req.policy_name)]++;
    });
    if (!anyId && cum.total === 0) return;
    if (cum.seen.length > 3000) cum.seen = cum.seen.slice(cum.seen.length - 3000);
    cum.uptime = out.uptimeSeconds;
    store.cumulative = cum;
    out.connections.cumulativeTotal = cum.total;
    out.connections.cumulativeProxy = cum.proxy;
    out.connections.cumulativeDirect = cum.direct;
    out.connections.cumulativeReject = cum.reject;
  }

  function httpGet(opts, cb) {
    var started = Date.now();
    var settled = false;
    try {
      $httpClient.get(opts, function (error, response, data) {
        if (settled) return;
        settled = true;
        cb(error, response, data, Date.now() - started);
      });
    } catch (e) {
      if (!settled) { settled = true; cb(String(e), null, null, Date.now() - started); }
    }
  }

  var UNLOCK_SERVICES = [
    ["netflix", "https://www.netflix.com/"],
    ["disney", "https://www.disneyplus.com/"],
    ["prime", "https://www.primevideo.com/"],
    ["tiktok", "https://www.tiktok.com/"],
    ["youtube", "https://www.youtube.com/"],
    ["spotify", "https://open.spotify.com/"],
    ["chatgpt", "https://chatgpt.com/"],
    ["claude", "https://claude.ai/"],
    ["gemini", "https://gemini.google.com/"],
    ["muse", "https://muse.ai/"],
    ["grok", "https://grok.com/"],
    ["perplexity", "https://www.perplexity.ai/"]
  ];

  function runHeavy(done) {
    if (!heavy) { done(); return; }
    var pending = 3;
    function step() { if (--pending === 0) done(); }

    httpGet(
      { url: "http://ip-api.com/json/?fields=status,country,countryCode,city,isp,org,as,query,proxy,hosting,mobile", timeout: 8 },
      function (error, response, data) {
        var info = null;
        try { info = JSON.parse(data || "{}"); } catch (e) {}
        if (error || !info || info.status !== "success" || !info.query) { step(); return; }
        var asn = null;
        if (info.as) {
          var m = String(info.as).match(/^(AS\d+)/i);
          asn = m ? m[1].toUpperCase() : clip(info.as, 30);
        }
        var node = null;
        var nodeGroups = [];
        out.groups.forEach(function (g) {
          if (!node && g.selected && /final|国外|proxy|节点|auto|自动/i.test(g.name)) node = g.selected;
        });
        if (node) {
          out.groups.forEach(function (g) {
            if (g.selected === node && nodeGroups.length < 12) nodeGroups.push(g.name);
          });
        }
        var base = {
          checkedAt: Date.now(),
          country: clip(info.country, 60),
          countryCode: clip(info.countryCode, 4),
          city: clip(info.city, 80),
          asn: asn,
          org: clip(info.org, 120),
          isp: clip(info.isp, 120),
          ipType: info.hosting ? "机房 IP" : info.mobile ? "移动网络" : info.proxy ? "代理 IP" : null,
          risk: null,
          score: null,
          isProxy: typeof info.proxy === "boolean" ? info.proxy : null,
          node: clip(node, 120),
          groups: nodeGroups
        };
        httpGet(
          { url: "https://proxycheck.io/v2/" + encodeURIComponent(info.query) + "?vpn=1&asn=1", timeout: 8 },
          function (error2, response2, data2) {
            try {
              var pc = JSON.parse(data2 || "{}");
              var entry = pc && pc[info.query];
              if (entry) {
                if (entry.risk != null) {
                  base.risk = Math.max(0, Math.min(100, Math.round(parseFloat(entry.risk))));
                  base.score = 100 - base.risk;
                }
                if (entry.type) {
                  var t = String(entry.type).toLowerCase();
                  base.ipType = t.indexOf("hosting") >= 0 || t.indexOf("business") >= 0 ? "机房 IP"
                    : t.indexOf("residential") >= 0 ? "住宅 IP"
                    : t.indexOf("wireless") >= 0 ? "移动网络" : clip(entry.type, 40);
                }
                if (entry.proxy != null) base.isProxy = String(entry.proxy).toLowerCase() === "yes";
              }
            } catch (e) {}
            out.ipCheck = base;
            store.ipCheck = base;
            step();
          }
        );
      }
    );

    var unlockResults = [];
    var unlockPending = UNLOCK_SERVICES.length;
    UNLOCK_SERVICES.forEach(function (svc) {
      httpGet({ url: svc[1], timeout: 6 }, function (error, response, data, ms) {
        var status = response && response.status ? response.status : null;
        unlockResults.push({
          key: svc[0],
          ok: !error && status != null && status !== 403 && status < 500,
          ms: error ? null : Math.round(ms),
          status: status
        });
        if (--unlockPending === 0) {
          unlockResults.sort(function (a, b) {
            return UNLOCK_SERVICES.map(function (s) { return s[0]; }).indexOf(a.key) -
              UNLOCK_SERVICES.map(function (s) { return s[0]; }).indexOf(b.key);
          });
          out.unlock = unlockResults;
          out.unlockAt = Date.now();
          store.unlock = unlockResults;
          store.unlockAt = out.unlockAt;
          step();
        }
      });
    });

    var latencyGroups = out.groups.slice(0, 12);
    if (!latencyGroups.length) { step(); return; }
    var latencyResults = [];
    var latencyPending = latencyGroups.length;
    latencyGroups.forEach(function (g) {
      httpGet(
        { url: "http://www.gstatic.com/generate_204", policy: g.name, timeout: 5 },
        function (error, response, data, ms) {
          latencyResults.push({ name: g.name, ms: error ? null : Math.round(ms) });
          if (--latencyPending === 0) {
            latencyResults.sort(function (a, b) {
              return latencyGroups.map(function (x) { return x.name; }).indexOf(a.name) -
                latencyGroups.map(function (x) { return x.name; }).indexOf(b.name);
            });
            out.latency = latencyResults;
            out.latencyAt = Date.now();
            store.latency = latencyResults;
            store.latencyAt = out.latencyAt;
            step();
          }
        }
      );
    });
  }

  function finish() {
    updateCumulative();
    if (heavy) store.lastHeavyAt = Date.now();
    try { $persistentStore.write(JSON.stringify(store), "surgePanelState"); } catch (e) {}
    if (!TOKEN) {
      console.log("[Surge自动分流] 未配置 GitHub 令牌");
      if (manual) $notification.post("Surge 自动分流", "推送失败", "模块未配置 GitHub 令牌");
      $done();
      return;
    }
    // 数据写入私有仓库 yunyum760/surge-panel-data 的 snapshot.json，空间定时读取
    var apiUrl = "https://api.github.com/repos/yunyum760/surge-panel-data/contents/snapshot.json";
    var headers = {
      "Authorization": "Bearer " + TOKEN,
      "Accept": "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "surge-auto-panel"
    };
    function b64encode(str) {
      var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
      var bytes = unescape(encodeURIComponent(str));
      var result = "";
      for (var i = 0; i < bytes.length; i += 3) {
        var a = bytes.charCodeAt(i);
        var b = i + 1 < bytes.length ? bytes.charCodeAt(i + 1) : 0;
        var c = i + 2 < bytes.length ? bytes.charCodeAt(i + 2) : 0;
        result += chars.charAt(a >> 2) + chars.charAt(((a & 3) << 4) | (b >> 4)) +
          (i + 1 < bytes.length ? chars.charAt(((b & 15) << 2) | (c >> 6)) : "=") +
          (i + 2 < bytes.length ? chars.charAt(c & 63) : "=");
      }
      return result;
    }
    function putSnapshot(sha) {
      var payload = {
        message: "snapshot " + new Date(out.collectedAt).toISOString(),
        content: b64encode(JSON.stringify(out)),
        branch: "main"
      };
      if (sha) payload.sha = sha;
      $httpClient.put(
        { url: apiUrl, headers: headers, body: JSON.stringify(payload), timeout: 30 },
        function (error, response, data) {
          var ok = !error && response && response.status >= 200 && response.status < 300;
          console.log("[Surge自动分流] 推送" + (ok ? "成功" : "失败") + (error ? ": " + error : "") +
            " status=" + (response && response.status) + " body=" + String(data || "").slice(0, 200));
          if (manual) {
            $notification.post("Surge 自动分流", ok ? "推送成功" : "推送失败",
              ok ? "打开 Muse 空间查看面板" : "请检查 GitHub 令牌权限");
          }
          $done();
        }
      );
    }
    $httpClient.get({ url: apiUrl + "?ref=main", headers: headers, timeout: 20 },
      function (error, response, data) {
        var sha = null;
        try { sha = JSON.parse(data || "{}").sha || null; } catch (e) {}
        putSnapshot(sha);
      });
  }

  var remaining = tasks.length;
  if (!remaining) { runHeavy(finish); return; }
  tasks.forEach(function (t) {
    var settled = false;
    try {
      $httpAPI("GET", t.path, {}, function (result) {
        if (settled) return;
        settled = true;
        try {
          if (result == null || (result && result.error)) failed.push(t.path);
          else t.fn(result);
        } catch (e) {
          failed.push(t.path);
        }
        if (--remaining === 0) runHeavy(finish);
      });
    } catch (e) {
      if (!settled) {
        settled = true;
        failed.push(t.path);
        if (--remaining === 0) runHeavy(finish);
      }
    }
  });
})();
