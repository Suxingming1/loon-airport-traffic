// 通用版：按机场统计 Loon 流量
// 通过本机 MCP (127.0.0.1:9270) 读取 loon_request_top，按节点名关键词归类
// 参数：mcpKey / airports / remain / infoGroup，格式见插件说明
const arg = (typeof $argument === "object" && $argument) ? $argument : {};
const key = arg.mcpKey || (typeof $argument === "string" ? $argument : "");
// airports 格式：机场A=关键词1|关键词2;机场B=关键词3  （留空则全部归入“其他”）
const rules = String(arg.airports || "").split(";").map(s=>s.trim()).filter(Boolean).map(s=>{
  const i=s.indexOf("="); if(i<0) return null;
  return {name:s.slice(0,i).trim(), kws:s.slice(i+1).split("|").map(x=>x.trim().toLowerCase()).filter(Boolean)};
}).filter(Boolean);
// remain 格式：机场A=剩余GB,到期日;机场B=剩余GB  （留空不显示；只是估算，以机场面板为准）
const remainCfg = {};
String(arg.remain || "").split(";").map(s=>s.trim()).filter(Boolean).forEach(s=>{
  const i=s.indexOf("="); if(i<0) return;
  const parts=s.slice(i+1).split(",").map(x=>x.trim());
  const gb=parseFloat(parts[0]); if(!isNaN(gb)) remainCfg[s.slice(0,i).trim()]={gb:gb, expire:parts[1]||""};
});
const infoGroup = String(arg.infoGroup || "").trim(); // 含 Traffic: 信息节点的策略组名，可空

function airportOf(name){
  const n=String(name||"");
  if(n==="DIRECT") return "直连";
  if(/^REJECT/.test(n)) return "拦截";
  if(n==="Tailscale") return "Tailscale";
  const low=n.toLowerCase();
  for(const r of rules) if(r.kws.some(k=>low.includes(k))) return r.name;
  return "其他";
}
function fmt(b){ if(b>=1e9) return (b/1e9).toFixed(2)+" GB"; if(b>=1e6) return (b/1e6).toFixed(1)+" MB"; if(b>=1e3) return (b/1e3).toFixed(1)+" KB"; return b+" B"; }
function mcp(id,tool,args,cb){
  $httpClient.post({url:"http://127.0.0.1:9270/mcp",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json",Accept:"application/json, text/event-stream"},body:JSON.stringify({jsonrpc:"2.0",id:id,method:"tools/call",params:{name:tool,arguments:args}}),timeout:15000,node:"DIRECT"},cb);
}
if(!key){
  $notification.post("机场流量统计","还没填 MCP Key","在插件参数里填入 Loon 本机 MCP 的 Key，只填在自己手机里");
  $done({title:"机场流量统计",content:"还没填 MCP Key"});
} else {
  mcp(1,"loon_request_top",{groupBy:"node",orderBy:"downloadBytes",limit:50},(err,resp,data)=>{
    if(err||!data){ $notification.post("机场流量统计","连不上本机 MCP","确认 Loon 本机 MCP 已开启，Key 没填错"); $done({title:"机场流量统计",content:"连不上本机 MCP"}); return; }
    try{
      const frames=/^data:/m.test(data)?data.split(/\r?\n\r?\n/).map(b=>b.split(/\r?\n/).filter(x=>x.startsWith("data:")).map(x=>x.slice(5)).join("\n")):[data];
      let items=null;
      for(const f of frames){ if(!f.trim()||f.trim()==="[DONE]") continue; const obj=JSON.parse(f); const r=obj.result; if(!r||r.isError) continue; const v=r.structuredContent||JSON.parse(r.content[0].text); items=v.items; }
      if(!items) throw new Error("no items");
      const agg={};
      for(const i of items){ const a=airportOf(i.key); if(!agg[a]) agg[a]={down:0,up:0}; agg[a].down+=i.downloadBytes||0; agg[a].up+=i.uploadBytes||0; }
      const now=new Date(); const today=now.getFullYear()+"-"+(now.getMonth()+1)+"-"+now.getDate();
      let state=null; try{ state=JSON.parse($persistentStore.read("airportTrafficDailyGeneric")||"null"); }catch(e){}
      if(!state||state.date!==today) state={date:today,last:agg,totals:{}};
      else{ for(const a of Object.keys(agg)){ const p=state.last[a]||{down:0,up:0}; let dd=agg[a].down-p.down; if(dd<0)dd=agg[a].down; let du=agg[a].up-p.up; if(du<0)du=agg[a].up; if(!state.totals[a])state.totals[a]={down:0,up:0}; state.totals[a].down+=dd; state.totals[a].up+=du; } state.last=agg; }
      $persistentStore.write(JSON.stringify(state),"airportTrafficDailyGeneric");
      // 手动剩余估算：以填写值为基准累计扣减
      let rem=null; try{ rem=JSON.parse($persistentStore.read("airportTrafficRemainGeneric")||"null"); }catch(e){}
      if(!rem) rem={};
      for(const name of Object.keys(remainCfg)){
        const cur=agg[name]?agg[name].down+agg[name].up:0; const base=remainCfg[name].gb;
        if(!rem[name]||rem[name].base!==base) rem[name]={base:base,last:cur,used:0};
        else{ let d=cur-rem[name].last; if(d<0)d=cur; rem[name].used+=d; rem[name].last=cur; }
      }
      $persistentStore.write(JSON.stringify(rem),"airportTrafficRemainGeneric");
      const silent=typeof $script!=="undefined"&&/快照/.test($script.name||"");
      if(silent){ $done(); return; }
      const icons=["🟣","☁️","🔵","🟢","🟠","🔴","🟡","🩵"];
      const iconOf=(a)=> a==="直连"?"⚪":a==="拦截"?"🚫":a==="Tailscale"?"🔗":a==="其他"?"▫️":icons[Math.max(0,rules.findIndex(r=>r.name===a))%icons.length];
      const bar=r=>{const n=Math.round(Math.max(0,Math.min(1,r))*10);return "█".repeat(n)+"░".repeat(10-n);};
      const show=obj=>{ const ks=Object.keys(obj).filter(a=>obj[a].down||obj[a].up).sort((a,b)=>obj[b].down-obj[a].down); const max=ks.length?obj[ks[0]].down:0; return ks.map(a=>iconOf(a)+" "+a+"  ↓"+fmt(obj[a].down)+"  ↑"+fmt(obj[a].up)+"\n    "+bar(max?obj[a].down/max:0)); };
      const finish=infoLine=>{
        const remLines=Object.keys(remainCfg).map(n=>iconOf(n)+" "+n+"  剩余约 "+Math.max(0,remainCfg[n].gb-(rem[n]?rem[n].used/1e9:0)).toFixed(2)+" GB"+(remainCfg[n].expire?"（到期 "+remainCfg[n].expire+"）":""));
        if(infoLine) remLines.unshift(infoLine);
        const lines=["📅 今日累计","─".repeat(16)].concat(show(state.totals).length?show(state.totals):["刚开始统计，稍后再看"],["","🔄 本次隧道","─".repeat(16)],show(agg),remLines.length?["","💾 剩余流量（估算，以面板为准）","─".repeat(16)].concat(remLines):[]);
        $notification.post("机场流量","统计完成",lines.join("\n"));
        $done({title:"机场流量",content:lines.join("\n")});
      };
      if(infoGroup){
        mcp(2,"loon_policy_get",{group:infoGroup,limit:100},(e2,r2,d2)=>{
          let line=null;
          try{ const m=String(d2||"").match(/Traffic:\s*([\d.]+)\s*GB\s*\|\s*([\d.]+)\s*GB/); if(m){ const used=parseFloat(m[1]),total=parseFloat(m[2]); const n=Math.round(used/total*10); line="💾 订阅信息  剩余 "+(total-used).toFixed(2)+" GB\n    "+"█".repeat(n)+"░".repeat(10-n)+"  已用 "+m[1]+"/"+m[2]+" GB"; } }catch(e){}
          finish(line);
        });
      } else finish(null);
    }catch(e){ $notification.post("机场流量统计","解析失败",String(e&&e.message||e)); $done({title:"机场流量统计",content:"解析失败: "+String(e&&e.message||e)}); }
  });
}
