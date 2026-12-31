// 按机场统计 Loon 本次隧道流量
// 通过本机 MCP (127.0.0.1:9270) 读取 loon_request_top，按节点名归类到机场
// $argument: 插件参数对象 {mcpKey}，或直接传 Key 字符串

const key = typeof $argument === "object" && $argument ? $argument.mcpKey : $argument;
const ashBase = typeof $argument === "object" && $argument ? parseFloat($argument.ashRemainGB) : NaN;
const ashExpire = typeof $argument === "object" && $argument ? $argument.ashExpire : "";

function airportOf(name) {
  const n = String(name || "");
  if (/BGP|中继/.test(n)) return "ncink";
  if (/IEPL|Traffic:|Expire:/.test(n)) return "花云";
  if (/^UR|UR-/.test(n)) return "URnetwork";
  if (n === "DIRECT") return "直连";
  if (/^REJECT/.test(n)) return "拦截";
  if (n === "Tailscale") return "Tailscale";
  if (/[A-Z]{2}-\d/.test(n)) return "微斯人";
  return "其他";
}

function fmt(bytes) {
  if (bytes >= 1e9) return (bytes / 1e9).toFixed(2) + " GB";
  if (bytes >= 1e6) return (bytes / 1e6).toFixed(1) + " MB";
  if (bytes >= 1e3) return (bytes / 1e3).toFixed(1) + " KB";
  return bytes + " B";
}

if (!key) {
  $notification.post("机场流量统计", "还没填 MCP Key", "在插件参数里填入 Loon 本机 MCP 的 Key");
  $done({title:"机场流量统计",content:"还没填 MCP Key"});
} else {
  $httpClient.post(
    {
      url: "http://127.0.0.1:9270/mcp",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "loon_request_top",
          arguments: { groupBy: "node", orderBy: "downloadBytes", limit: 50 },
        },
      }),
      timeout: 15000,
      node: "DIRECT",
    },
    (err, resp, data) => {
      if (err || !data) {
        $notification.post("机场流量统计", "连不上本机 MCP", "确认 Loon 本机 MCP 已开启，Key 没填错");
        $done({title:"机场流量统计",content:"连不上本机 MCP"});
        return;
      }
      try {
        const frames = /^data:/m.test(data)
          ? data.split(/\r?\n\r?\n/).map((b) =>
              b.split(/\r?\n/).filter((x) => x.startsWith("data:")).map((x) => x.slice(5)).join("\n")
            )
          : [data];
        let items = null;
        for (const f of frames) {
          if (!f.trim() || f.trim() === "[DONE]") continue;
          const obj = JSON.parse(f);
          const result = obj.result;
          if (!result || result.isError) continue;
          const value = result.structuredContent || JSON.parse(result.content[0].text);
          items = value.items;
        }
        if (!items) throw new Error("no items");
        const agg = {};
        for (const i of items) {
          const a = airportOf(i.key);
          if (!agg[a]) agg[a] = { down: 0, up: 0 };
          agg[a].down += i.downloadBytes || 0;
          agg[a].up += i.uploadBytes || 0;
        }
        // 今日累计：存快照做差，隧道重启（数值变小）时整段计入
        const now = new Date();
        const today = now.getFullYear() + "-" + (now.getMonth()+1) + "-" + now.getDate();
        let state = null;
        try { state = JSON.parse($persistentStore.read("airportTrafficDaily") || "null"); } catch (e) {}
        if (!state || state.date !== today) state = { date: today, last: agg, totals: {} };
        else {
          for (const a of Object.keys(agg)) {
            const prev = state.last[a] || { down: 0, up: 0 };
            let dd = agg[a].down - prev.down; if (dd < 0) dd = agg[a].down;
            let du = agg[a].up - prev.up; if (du < 0) du = agg[a].up;
            if (!state.totals[a]) state.totals[a] = { down: 0, up: 0 };
            state.totals[a].down += dd; state.totals[a].up += du;
          }
          state.last = agg;
        }
        $persistentStore.write(JSON.stringify(state), "airportTrafficDaily");
        // ASH 无流量信息节点：以插件参数的剩余量为基准，累计扣减
        let ash = null;
        try { ash = JSON.parse($persistentStore.read("airportTrafficAsh") || "null"); } catch (e) {}
        const ashCur = agg["微斯人"] ? agg["微斯人"].down + agg["微斯人"].up : 0;
        if (!ash || ash.base !== ashBase) ash = { base: ashBase, last: ashCur, used: 0 };
        else { let d = ashCur - ash.last; if (d < 0) d = ashCur; ash.used += d; ash.last = ashCur; }
        $persistentStore.write(JSON.stringify(ash), "airportTrafficAsh");
        const silent = typeof $script !== "undefined" && /快照/.test($script.name || "");
        if (silent) { $done(); return; }
        const icon = { "微斯人": "🟣", "花云": "☁️", "ncink": "🔵", "直连": "⚪", "拦截": "🚫", "URnetwork": "🌐", "Tailscale": "🔗", "其他": "▫️" };
        const bar = (ratio) => { const n = Math.round(Math.max(0, Math.min(1, ratio)) * 10); return "█".repeat(n) + "░".repeat(10 - n); };
        const show = (obj) => {
          const keys = Object.keys(obj).filter(a => obj[a].down || obj[a].up).sort((a, b) => obj[b].down - obj[a].down);
          const max = keys.length ? obj[keys[0]].down : 0;
          return keys.map((a) => (icon[a] || "▫️") + " " + a + "  ↓" + fmt(obj[a].down) + "  ↑" + fmt(obj[a].up) + "\n    " + bar(max ? obj[a].down / max : 0));
        };
        const finish = (remainLine) => {
          const ashLine = isNaN(ashBase) ? null : "🟣 微斯人  剩余约 " + Math.max(0, ashBase - ash.used / 1e9).toFixed(2) + " GB" + (ashExpire ? "（到期 " + ashExpire + "）" : "");
          const remainLines = [remainLine, ashLine].filter(Boolean);
          const lines = ["📅 今日累计", "─".repeat(16)].concat(show(state.totals).length ? show(state.totals) : ["刚开始统计，稍后再看"], ["" , "🔄 本次隧道", "─".repeat(16)], show(agg), remainLines.length ? ["", "💾 剩余流量", "─".repeat(16)].concat(remainLines) : []);
          $notification.post("机场流量", "统计完成", lines.join("\n"));
          $done({title:"机场流量",content:lines.join("\n")});
        };
        // 花云订阅信息节点 Traffic: 已用 | 总量
        $httpClient.post({
          url: "http://127.0.0.1:9270/mcp",
          headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "loon_policy_get", arguments: { group: "欧洲手动策略", limit: 100 } } }),
          timeout: 15000, node: "DIRECT",
        }, (err2, resp2, data2) => {
          let remain = null;
          try {
            const m = String(data2 || "").match(/Traffic:\s*([\d.]+)\s*GB\s*\|\s*([\d.]+)\s*GB/);
            if (m) { const used=parseFloat(m[1]), total=parseFloat(m[2]); const n=Math.round(used/total*10); remain = "☁️ 花云  剩余 " + (total-used).toFixed(2) + " GB\n    " + "█".repeat(n) + "░".repeat(10-n) + "  已用 " + m[1] + "/" + m[2] + " GB"; }
          } catch (e) {}
          finish(remain);
        });
        return;
      } catch (e) {
        $notification.post("机场流量统计", "解析失败", String(e && e.message || e));
        $done({title:"机场流量统计",content:"解析失败: "+String(e && e.message || e)});
        return;
      }
      $done();
    }
  );
}
