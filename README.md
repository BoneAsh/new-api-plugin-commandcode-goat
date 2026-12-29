---
translations:
  zh-CN: README.zh-CN.md
---
# CommandCode Goat

Serves the Command Code GOAT subscription through a New API channel, so the coding models the plan already pays for can be used by any OpenAI, Anthropic or Responses client.

Command Code calls its Provider API OpenAI- and Anthropic-compatible, but a plain gateway is rejected in one important way: since December 23, 2026 at 23:59 UTC, every GOAT inference request must carry one stable conversation id in `CommandCode-Session-Id`. Without it the API answers `400 session_id_required` before charging. This plugin supplies that header and leaves the wire format of each route unchanged.

## Channel setup

1. Install the plugin, then create a channel of type **Task Plugin (61)** and bind `boneash_commandcode-goat`.
2. Paste the API key for the GOAT plan from the Command Code **Studio → API keys** page. The same key authenticates the CLI and the Provider API.
3. Leave the Base URL at the default, `https://api.commandcode.ai/provider`, unless the account was given a regional or staging address.
4. Set **User-Agent** in the channel settings when you want your own agent identity instead of the plugin default.
5. Keep **Session id mode** at `auto` unless you deliberately want a new conversation id per request. `auto` derives the id from the system prompt (or Responses `instructions`) and the first user turn, so it stays stable for the life of a conversation and prompt caching keeps working.
6. Optionally enable **Zero data retention (ZDR)** to send `x-cmd-zdr: 1`. ZDR requests accept only tools the client executes; remote MCP tools are refused.

Use **Fetch Models** to pull the live catalog. The plugin's own model list is a fallback for when the fetch is unavailable; the catalog and each model's supported endpoints change over time.

## Models and endpoints

| Endpoint | Notes |
| --- | --- |
| `POST /v1/chat/completions` | OpenAI Chat Completions. Serves OpenAI and open models that list `/chat/completions`; Claude models are not served here. |
| `POST /v1/messages` | Anthropic Messages. Claude models are served only here; some open models (for example GLM-5.3 Flash, Kimi K3 and DeepSeek V4.1 Flash) are also available here. |
| `POST /v1/responses` | OpenAI Responses. Serves OpenAI models and open models that list `/responses`; Claude models stay on `/messages`. |
| `GET /v1/models` | Management route for Fetch Models. Read-only and unbilled. |

Check each model's `supported_endpoints` in the live models list before picking an endpoint; a model sent to a route it does not support returns `400 invalid_request_error`. The decision-model endpoint `/v1/systemone` is not exposed; this plugin is for chat coding models.

Streaming works on all three inference routes. Usage is emitted at the end of every stream: chat completions as a final usage chunk, Responses on the terminal event, Anthropic Messages on the message end event.

## Session ids

The plugin adds `CommandCode-Session-Id` to inference requests when the client has not already supplied an accepted session id. A client-supplied session id is forwarded untouched, whether it arrives in any of the accepted headers (`CommandCode-Session-Id`, `X-Claude-Code-Session-Id`, `session-id`, `session_id`, `x-session-affinity`, `x-deepseek-harness-session-id`, `agent-session-id`, `x-session-id`) or as a top-level `session_id` in the request body.

## Billing

The plugin reports the usage the upstream request returned and never a price. The gateway bills tokens through the model price you set.

- Set a price for every model you enable. Command Code reports no per-token price, so an unpriced model bills zero while your plan credits are consumed.
- Chat and Messages billing reads `prompt_tokens`, `completion_tokens` and the cached input tokens; Responses billing reads the usage on the terminal event.
- When the channel key can read the account endpoints, the plugin queries `GET /v1/whoami?limits=1` and then `GET /v1/billing/credits?orgId=...` on the same host as the channel Base URL. Like the OpenCode Go plugin, the balance is reported as usage windows only: the channel cell shows the fullest window as `X% used`, and hovering lists the 5-hour, weekly and monthly used percentages.
- The monthly percentage uses GOAT's 70 included credits: `(70 - monthlyCredits) / 70`, where `monthlyCredits` is the remaining credits returned by the credits endpoint. The 5-hour and weekly percentages come from their rolling used/cap meters and include their reset times when the API reports them.

## Example

```bash
curl https://gateway.example.com/v1/chat/completions \
  -H "Authorization: Bearer sk-..." \
  -H "Content-Type: application/json" \
  -d '{"model": "deepseek/deepseek-v4.1-flash", "messages": [{"role": "user", "content": "Explain this stack trace"}], "max_tokens": 512}'
```

## Limits

- A model can be gated by region. The gateway then receives a `403` with `model_region_unavailable`, which the plugin deliberately does not treat as a bad key, so a working channel is not disabled over one unserved model.
- Plan-level `403 upgrade_required` responses, content-policy refusals and upstream refusals are left to the request; only an invalid-key-shaped `403` is treated as a credential problem (the host already handles `401`).
- Request bodies over 32 MiB are refused by the upstream with `413 request_too_large`.
- The plugin does not perform its own network requests. Inference and model discovery go to the channel Base URL host; the balance endpoints use the same host.
