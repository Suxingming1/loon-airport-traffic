# Loon 分机场流量统计

通过 Loon 本机 MCP 读取节点流量，按机场归类显示：今日累计、本次隧道、剩余流量估算，22:00 日报，10 分钟快照累计（隧道重启不丢）。

## 通用版（推荐分享/自用配置）

插件链接（在 Loon 插件里添加）：

```
https://raw.githubusercontent.com/Suxingming1/loon-airport-traffic/main/airport-traffic-generic.lpx
```

参数自己填：

- `mcpKey`：Loon 本机 MCP 的 Key，只填在自己手机的插件参数里，不要发给别人、不要截图。
- `airports`：机场识别关键词，格式 `机场A=关键词1|关键词2;机场B=关键词3`，按自己节点名里能区分机场的词填。节点命名不同分类可能不准，归不进的会进「其他」。
- `remain`：剩余估算，格式 `机场A=剩余GB,到期日;机场B=剩余GB`，按机场面板填当前剩余，之后自动扣减，续费后改新值。只是估算，以机场面板为准。留空不显示。
- `infoGroup`：如果订阅带 `Traffic:` 流量信息节点，填它所在的策略组名，可留空。

前提：Loon 开启本机 MCP（127.0.0.1:9270），Key 与插件参数一致。

## 作者自用版

`airport-traffic.lpx` / `airport-traffic.js` 是作者按自己机场定制的版本，参数默认值不通用，别直接照抄。
