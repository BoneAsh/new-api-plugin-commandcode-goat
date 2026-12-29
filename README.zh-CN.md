---
locale: zh-CN
---
# CommandCode Goat

把 Command Code GOAT 套餐接入 New API 渠道，让套餐里的编码模型可以被任何 OpenAI、Anthropic 或 Responses 客户端使用。

Command Code 称其 Provider API 兼容 OpenAI 和 Anthropic，但裸网关会被一种方式拦住：从 2026-12-23 23:59 UTC 起，每个 GOAT 推理请求都必须在 `CommandCode-Session-Id` 里带一个稳定的会话 ID。缺少它时 API 会在计费前返回 `400 session_id_required`。本插件负责补上这个请求头，并保持每条路由原有的协议格式不变。

## 渠道设置

1. 安装插件后，新建 **Task Plugin (61)** 类型的渠道，绑定 `boneash_commandcode-goat`。
2. 填入 Command Code **Studio → API keys** 页面为 GOAT 套餐生成的 API 密钥。同一个密钥既认证 CLI，也认证 Provider API。
3. Base URL 保持默认 `https://api.commandcode.ai/provider`，只有账号被分配了区域或测试地址时才改。
4. 想用自己的代理标识替代插件默认值时，改渠道设置里的 **User-Agent**。
5. **会话 ID 模式**保持 `auto`，除非你确实希望每个请求都用新会话。`auto` 用系统提示词（或 Responses 的 `instructions`）和第一条用户消息派生 ID，能在一段对话内保持稳定，从而让提示缓存持续命中。
6. 可选开启 **零数据保留（ZDR）**，发送 `x-cmd-zdr: 1`。ZDR 请求只接受由客户端执行的工具，远程 MCP 工具会被拒绝。

用 **获取模型** 拉取实时目录。插件自带的模型列表只是拉取不可用时的兜底；套餐的模型目录以及每个模型支持的端点会随时间变化。

## 模型与接口

| 接口 | 说明 |
| --- | --- |
| `POST /v1/chat/completions` | OpenAI Chat Completions。服务 OpenAI 以及声明支持 `/chat/completions` 的开放模型；Claude 模型不在该路由提供。 |
| `POST /v1/messages` | Anthropic Messages。Claude 模型只在该路由提供；部分开放模型（例如 GLM-5.3 Flash、Kimi K3、DeepSeek V4.1 Flash）也可用。 |
| `POST /v1/responses` | OpenAI Responses。服务 OpenAI 模型以及声明支持 `/responses` 的开放模型；Claude 模型仍走 `/messages`。 |
| `GET /v1/models` | 供「获取模型」使用的管理路由。只读且不计费。 |

选择端点前请查看实时模型列表里每个模型的 `supported_endpoints`；把模型发到不支持的端点会返回 `400 invalid_request_error`。决策模型端点 `/v1/systemone` 未暴露；本插件面向编码聊天模型。

三条推理路由都支持流式。每个流都会在结尾上报用量：chat completions 是最后的 usage 块，Responses 是终止事件，Anthropic Messages 是 message 结束事件。

## 会话 ID

当客户端没有提供 Command Code 接受的会话 ID 时，插件会为推理请求加上 `CommandCode-Session-Id`。客户端自带的会话 ID 会原样转发：既可以是任一被接受的请求头（`CommandCode-Session-Id`、`X-Claude-Code-Session-Id`、`session-id`、`session_id`、`x-session-affinity`、`x-deepseek-harness-session-id`、`agent-session-id`、`x-session-id`），也可以是请求体顶层的 `session_id`。

## 计费

插件只上报上游请求返回的用量，从不上报价格；金额由你在网关设置的模型价格决定。

- 为每个启用的模型设置价格。Command Code 不返回按 token 的价格，未定价的模型会计为零成本，而套餐 credits 仍在消耗。
- chat 与 messages 的计费读取 `prompt_tokens`、`completion_tokens` 和缓存命中的输入 token；Responses 的计费读取终止事件里的 usage。
- 当渠道密钥可以读取账号接口时，插件会在与渠道 Base URL 相同的主机上先请求 `GET /v1/whoami?limits=1`，再请求 `GET /v1/billing/credits?orgId=...`。和 OpenCode Go 插件一样，余额只以用量窗口上报：渠道列表显示所有窗口中最高的已用比例（`已用 X%`），鼠标悬停会逐行列出 5 小时、每周、每月三个已用比例。
- 月度比例按 GOAT 套餐 70 credits 总额计算：`(70 - monthlyCredits) / 70`，其中 `monthlyCredits` 是 credits 接口返回的剩余 credits。5 小时和每周比例来自各自的滚动 used/cap 计数，接口返回重置时间时会一并显示。

## 示例

```bash
curl https://gateway.example.com/v1/chat/completions \
  -H "Authorization: Bearer sk-..." \
  -H "Content-Type: application/json" \
  -d '{"model": "deepseek/deepseek-v4.1-flash", "messages": [{"role": "user", "content": "解释这段调用栈"}], "max_tokens": 512}'
```

## 限制

- 模型可能受地区限制。这种情况下网关会收到带 `model_region_unavailable` 的 `403`，插件刻意不把它当成密钥问题，避免一个不可用的模型把正常渠道标记为坏密钥。
- 套餐级的 `403 upgrade_required`、内容策略和上游拒绝都留给原请求处理；只有带无效密钥特征的 `403` 才被当成凭证问题（`401` 已由主机处理）。
- 请求体超过 32 MiB 会被上游以 `413 request_too_large` 拒绝。
- 插件自己不发起额外网络请求。推理与模型发现只发往渠道 Base URL 的主机；余额接口也使用同一主机。
