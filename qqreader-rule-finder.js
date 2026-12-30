// QQ阅读激励广告诊断 v2：看最近广告请求被谁拦 + 各模块广告域名拦截规则。只读。
var KEYWORDS = ["pangolin","e.qq.com","gdt.qq.com","kuaishou","ksad","mobads","sigmob","gromore","anythink","mintegral","applovin","unityads","vungle","chartboost","tobidad","tagtic","adapi","sdkad"];
function hitKw(s){ s=String(s||"").toLowerCase(); for(var i=0;i<KEYWORDS.length;i++) if(s.indexOf(KEYWORDS[i])>=0) return KEYWORDS[i]; return null; }
var out = [];

function finish(){
  var text = out.join("\n");
  console.log(text);
  $notification.post("QQ阅读规则定位", "", text.slice(0,3500));
  $done();
}

function recent(done){
  $httpAPI("GET","/v1/requests/recent",{},function(r){
    var list = (r && (r.requests||r.recent||r.connections)) || [];
    out.push("== 最近广告相关请求（共"+list.length+"条里筛）==");
    var n=0;
    // 列表顺序未知，取最后40条里命中的，逆序展示
    var cand = list.slice(-80).reverse();
    cand.forEach(function(req){
      if(n>=25 || !req) return;
      var url = String(req.URL||req.url||"");
      var host = String(req.host||req.hostname||req.domain||"");
      var policy = String(req.policyName||req.policy||req.policy_name||"");
      if(!hitKw(url+" "+host) && !/REJECT/i.test(policy)) return;
      if(!hitKw(url+" "+host)) return;
      n++;
      var path = url.replace(/^https?:\/\/[^\/]+/,"").split("?")[0].slice(0,80);
      var rule = req.ruleName||req.rule||req.matchedRule||"";
      var status = req.status||req.statusCode||req.state||"";
      var notes = req.notes||req.note||req.remark||"";
      if(Array.isArray(notes)) notes = notes.join(";");
      out.push("• "+(host||url.split("/")[2]||"?")+path+" | "+policy+(rule?" | "+rule:"")+(status?" | "+status:"")+(notes?" | "+String(notes).slice(0,120):""));
    });
    if(!n) out.push("（没筛到，先点一次广告再立刻运行本脚本）");
    done();
  });
}

function modules(done){
  $httpAPI("GET","/v1/modules",{},function(r){
    var mods=((r&&r.modules)||[]).filter(function(m){return !/QQ阅读激励广告无填充/.test(m.name||"");});
    out.push("== 模块里的广告拦截规则（启用中）==");
    var i=0, found=0;
    function next(){
      if(i>=mods.length){ if(!found) out.push("（无）"); done(); return; }
      var m=mods[i++];
      if(!m.enabled){ next(); return; }
      $httpAPI("GET","/v1/modules/detail?name="+encodeURIComponent(m.name),{},function(d){
        try{
          String((d&&d.text)||"").split(/\r?\n/).forEach(function(line){
            if(line.length>300) return;
            if(!hitKw(line)) return;
            if(!/REJECT|reject|pre-matching/.test(line)) return;
            if(found<40){ out.push("• "+m.name+"："+line.trim().slice(0,160)); found++; }
          });
        }catch(e){}
        next();
      });
    }
    next();
  });
}

recent(function(){ modules(finish); });
