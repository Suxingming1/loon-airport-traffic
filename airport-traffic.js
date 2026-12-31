// 按机场统计 Loon 本次隧道流量
// 通过本机 MCP (127.0.0.1:9270) 读取 loon_request_top，按节点名归类到机场
// $argument: 插件参数对象 {mcpKey}，或直接传 Key 字符串

const key = typeof $argument === "object" && $argument ? $argument.mcpKey : $argument;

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
        const lines = Object.keys(agg)
          .sort((a, b) => agg[b].down - agg[a].down)
          .map((a) => a + "：↓" + fmt(agg[a].down) + " ↑" + fmt(agg[a].up));
        $notification.post("机场流量（本次隧道）", "统计完成", lines.join("\n"));
        $done({title:"机场流量（本次隧道）",content:lines.join("\n")});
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
