// 机场流量面板修复版: GET 查询 + 失败原因直接显示在面板上
let args = {};
($argument || "").split("&").forEach(p => { let i = p.indexOf("="); if (i > 0) args[p.slice(0, i)] = decodeURIComponent(p.slice(i + 1)); });
function fmt(b){ if(!b) return "0 B"; let k=1024,s=["B","KB","MB","GB","TB"],i=Math.floor(Math.log(b)/Math.log(k)); return (b/Math.pow(k,i)).toFixed(2)+" "+s[i]; }
function done(content){
  let n=new Date(),h=String(n.getHours()).padStart(2,"0"),m=String(n.getMinutes()).padStart(2,"0");
  $done({title:(args.title||"机场")+" | "+h+":"+m,content,icon:args.icon||"airplane.circle","icon-color":args.color||"#007aff"});
}
function query(method,ua){
  return new Promise(res=>{
    $httpClient[method]({url:args.url,headers:{"User-Agent":ua}},(err,resp)=>{
      if(err) return res({err:String(err)});
      let key=Object.keys(resp.headers||{}).find(k=>k.toLowerCase()==="subscription-userinfo");
      res({status:resp.status,info:key?resp.headers[key]:null});
    });
  });
}
(async()=>{
  if(!args.url) return done("未填订阅链接");
  let tries=[["get","Surge"],["head","Quantumult%20X"],["get","Quantumult%20X"]];
  let last="";
  for(let [method,ua] of tries){
    let r=await query(method,ua);
    if(r.info){
      let d={}; (r.info.match(/\w+=[\d.eE+-]+/g)||[]).forEach(p=>{let [k,v]=p.split("=");d[k]=Number(v);});
      let lines=["用量："+fmt((d.upload||0)+(d.download||0))+" | "+fmt(d.total||0)];
      if(d.expire) lines.push("到期："+new Date(d.expire*1000).toLocaleDateString("zh-CN"));
      return done(lines.join("\n"));
    }
    last=method.toUpperCase()+" 状态 "+(r.status||r.err||"无响应")+(r.status?"，无流量信息头":"");
  }
  done("查询失败："+last);
})();
