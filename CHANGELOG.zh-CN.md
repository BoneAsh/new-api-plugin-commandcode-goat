---
changelogVersion: 1
plugin: "boneash_commandcode-goat"
version: "1.0.0"
locale: "zh-CN"
---
# Changelog

## [1.0.0]

### Added

- 在 Task Plugin (61) 渠道上通过 `/v1/chat/completions`、`/v1/messages` 和 `/v1/responses` 接入 Command Code Provider API 模型。
- 补上 GOAT 推理请求需要的 `CommandCode-Session-Id` 会话 ID；客户端已发送任一被接受的会话请求头或请求体 `session_id` 时原样转发。
- 用系统提示词（或 Responses 的 `instructions`）和第一条用户消息派生稳定的会话 ID，让提示缓存在整段对话内持续命中。
- 支持自定义 `User-Agent`，以及可选的 `x-cmd-zdr: 1` 零数据保留请求头。
- 通过 `GET /v1/whoami` 和 `GET /v1/billing/credits` 上报 5 小时、每周和每月的已用比例窗口；月度比例按 GOAT 套餐 70 credits 总额和剩余 `monthlyCredits` 计算。
- 通过 `GET /v1/models` 列出实时模型目录。
- 只有当 `403` 带有无效密钥特征时才把密钥标记为被拒；套餐、地区、内容策略和上游拒绝都留给原请求处理。

### Migration

- 启用模型前请为每个模型设置价格。Command Code 不返回按 token 的价格，未定价的模型会计为零成本，而套餐 credits 仍在消耗。
