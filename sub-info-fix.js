// 机场流量面板修复版 v2: 多 UA 查询 + 解析订阅正文里的用量信息节点
let args = {};
($argument || "").split("&").forEach(p => { let i = p.indexOf("="); if (i > 0) args[p.slice(0, i)] = decodeURIComponent(p.slice(i + 1)); });
function fmt(b){ if(!b) return "0 B"; let k=1024,s=["B","KB","MB","GB","TB"],i=Math.floor(Math.log(b)/Math.log(k)); return (b/Math.pow(k,i)).toFixed(2)+" "+s[i]; }
function done(content){
  let n=new Date(),h=String(n.getHours()).padStart(2,"0"),m=String(n.getMinutes()).padStart(2,"0");
  $done({title:(args.title||"机场")+" | "+h+":"+m,content,icon:args.icon||"airplane.circle","icon-color":args.color||"#007aff"});
}
function query(ua){
  return new Promise(res=>{
    $httpClient.get({url:args.url,headers:{"User-Agent":ua}},(err,resp,data)=>{
      if(err) return res({err:String(err)});
      let key=Object.keys(resp.headers||{}).find(k=>k.toLowerCase()==="subscription-userinfo");
      res({status:resp.status,info:key?resp.headers[key]:null,body:data||""});
    });
  });
}
function fromBody(body){
  let text=body;
  try{ let dec=atob(body.replace(/\s/g,"")); if(dec.length>20) text=dec; }catch(e){}
  try{ text=decodeURIComponent(escape(text)); }catch(e){}
  let lines=text.split(/\r?\n/).map(l=>{ try{return decodeURIComponent(l);}catch(e){return l;} });
  let hits=lines.filter(l=>/(剩余|已用|用量|到期|过期|流量)/.test(l) && /\d/.test(l)).map(l=>{
    let m=l.match(/#(.+)$/); return (m?m[1]:l).trim();
  }).filter((v,i,a)=>a.indexOf(v)===i).slice(0,3);
  return hits.length?hits.join("\n"):null;
}
(async()=>{
  if(!args.url) return done("未填订阅链接");
  let uas=["clash.meta","ClashforWindows/0.20.39","v2rayN/6.23","Shadowrocket/2.2.65","Surge"];
  let last="";
  for(let ua of uas){
    let r=await query(ua);
    if(r.info){
      let d={}; (r.info.match(/\w+=[\d.eE+-]+/g)||[]).forEach(p=>{let [k,v]=p.split("=");d[k]=Number(v);});
      let lines=["用量："+fmt((d.upload||0)+(d.download||0))+" | "+fmt(d.total||0)];
      if(args.reset_day&&!/[^0-9]/.test(args.reset_day)){let rd=parseInt(args.reset_day),now=new Date(),left=rd>now.getDate()?rd-now.getDate():new Date(now.getFullYear(),now.getMonth()+1,0).getDate()-now.getDate()+rd;lines.push("重置：剩余"+left+"天");}
      if(d.expire) lines.push("到期："+new Date(d.expire*1000).toLocaleDateString("zh-CN"));
      return done(lines.join("\n"));
    }
    if(r.body){ let b=fromBody(r.body); if(b) return done(b); }
    last="状态 "+(r.status||r.err||"无响应");
  }
  done("查询失败："+last+"，正文也无用量信息");
})();
