---
changelogVersion: 1
plugin: "boneash_commandcode-goat"
version: "1.0.0"
locale: "en"
translations:
  zh-CN: CHANGELOG.zh-CN.md
---
# Changelog

## [1.0.0]

### Added

- Serve Command Code Provider API models over `/v1/chat/completions`, `/v1/messages` and `/v1/responses` on a Task Plugin (61) channel.
- Add the `CommandCode-Session-Id` conversation id that GOAT inference requests require, while forwarding any accepted session header or body `session_id` the client already sends.
- Derive a stable conversation id from the system prompt (or Responses `instructions`) and the first user turn, so prompt caching stays pinned across a conversation.
- Allow a custom `User-Agent` and an optional `x-cmd-zdr: 1` zero-data-retention header.
- Report the 5-hour, weekly and monthly used percentages as balance windows through `GET /v1/whoami` and `GET /v1/billing/credits`; the monthly ratio uses GOAT's 70 included credits and the remaining `monthlyCredits`.
- List the live model catalog through `GET /v1/models`.
- Mark a key as rejected only for an invalid-key-shaped `403`, leaving plan, region, content-policy and upstream refusals to the request.

### Migration

- Set a price for each model before enabling it for users. Command Code reports no per-token price, so an unpriced model bills zero while the plan credits are consumed.
