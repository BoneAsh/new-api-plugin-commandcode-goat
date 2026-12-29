/**
 * CommandCode Goat — New API provider plugin (provider part only, Task Plugin API v1)
 *
 * Why a plugin is needed:
 *   Command Code's Provider API is OpenAI/Anthropic-compatible, but every
 *   GOAT inference request must carry one stable session id per conversation
 *   in `CommandCode-Session-Id`. A stock gateway does not send one, so the API
 *   rejects the request with 400 `session_id_required` before charging. This
 *   plugin adds the header (or keeps a session id the client already sends)
 *   and exposes GOAT's 5-hour, weekly and monthly usage as percentage balance
 *   windows.
 *
 * Endpoint map (baseUrl = https://api.commandcode.ai/provider):
 *   /v1/chat/completions -> /v1/chat/completions  OpenAI Chat Completions
 *   /v1/messages         -> /v1/messages           Anthropic Messages
 *   /v1/responses        -> /v1/responses          OpenAI Responses
 *   /v1/models           -> /v1/models             live model catalog
 *
 * Balance chain (same host as baseUrl):
 *   GET /v1/whoami?limits=1
 *   GET /v1/billing/credits?orgId=<org id>
 */

// Keep in sync with channelConfig.userAgent.default: marketplaces read meta
// as a plain literal and cannot follow this constant.
const DEFAULT_UA = "new-api-commandcode/1.0.0";
const SESSION_HEADER = "CommandCode-Session-Id";
const SESSION_PREFIX = "cc-";
const DEFAULT_ORIGIN = "https://api.commandcode.ai";
// GOAT's included monthly credits. The credits endpoint returns what is left
// in `monthlyCredits`, so the used share is derived from this total.
const GOAT_MONTHLY_CREDITS = 70;

// Only inference calls need a conversation session. Model discovery and the
// balance endpoints are read-only and must not receive an inference header.
const SESSION_PATHS = [
  "/v1/chat/completions",
  "/v1/responses",
  "/v1/messages",
];

// Session headers Command Code accepts as fallbacks (case-insensitive). If a
// client already sends one, forward it untouched instead of inventing an id,
// so prompt caching and session affinity keep working.
const CLIENT_SESSION_HEADERS = [
  "commandcode-session-id",
  "x-claude-code-session-id",
  "session-id",
  "session_id",
  "x-session-affinity",
  "x-deepseek-harness-session-id",
  "agent-session-id",
  "x-session-id",
];

export const meta = {
  apiVersion: 1,
  key: "boneash_commandcode-goat",
  name: "CommandCode Goat",
  version: "1.0.0",
  author: { name: "BoneAsh", url: "https://github.com/BoneAsh" },
  website: "https://commandcode.ai/docs/provider",
  description: {
    en: "Command Code GOAT plan models on one OpenAI-compatible channel",
    zh: "通过单一 OpenAI 兼容渠道接入 Command Code GOAT 套餐模型",
  },
  // The provider base address; /v1/models below is joined to this path.
  baseUrl: "https://api.commandcode.ai/provider",

  // Fallback discovery list only. GET /v1/models is authoritative, and the
  // catalog plus each model's supported endpoints change over time.
  models: [
    "claude-sonnet-5-6",
    "claude-opus-5-6",
    "claude-sonnet-4-6",
    "gpt-6.3-astra",
    "gpt-6.2-sol",
    "gpt-5.5",
    "gpt-5.4",
    "gpt-5.3-codex",
    "deepseek/deepseek-v4-pro",
    "deepseek/deepseek-v4.1-flash",
    "deepseek/deepseek-v4-flash",
    "moonshotai/Kimi-K3.2-Flash",
    "moonshotai/Kimi-K3",
    "moonshotai/Kimi-K2.7-Code",
    "z-ai/glm-5.3-flash",
    "zai-org/GLM-5.4",
    "zai-org/GLM-5.3",
    "minimax/minimax-m4",
    "MiniMaxAI/MiniMax-M3",
    "Qwen/Qwen4-Max",
    "Qwen/Qwen3.8-Max",
    "Qwen/Qwen3.8-Flash",
    "google/gemini-4-neon",
    "google/gemini-3.8-flash",
    "xai/grok-4.7",
    "xai/grok-4.6",
    "xiaomi/mimo-v2.6-pro",
  ],

  relay: [
    // OpenAI Chat Completions wire, passed through unchanged.
    { incoming_path: "/v1/chat/completions", upstream_path: "/v1/chat/completions" },
    // Anthropic Messages wire. Claude models are served only here; some open
    // models are also available on this route.
    { incoming_path: "/v1/messages", upstream_path: "/v1/messages" },
    // OpenAI Responses wire, passed through unchanged.
    { incoming_path: "/v1/responses", upstream_path: "/v1/responses" },
    // Management route for "Fetch Models". Read-only and unbilled.
    { incoming_path: "/v1/models", upstream_path: "/v1/models" },
  ],

  keyHint: {
    en: "Command Code API key from Studio → API keys for the GOAT plan.",
    zh: "Command Code 控制台（Studio → API keys）为 GOAT 套餐生成的 API 密钥。",
  },

  channelConfig: {
    type: "object",
    properties: {
      userAgent: {
        type: "string",
        title: { en: "User-Agent", zh: "User-Agent" },
        description: {
          en: "User-Agent sent to Command Code. Leave empty to use the plugin default.",
          zh: "发送给 Command Code 的 User-Agent，留空使用插件默认值。",
        },
        default: "new-api-commandcode/1.0.0",
        maxLength: 128,
      },
      sessionMode: {
        type: "string",
        title: { en: "Session id mode", zh: "会话 ID 模式" },
        enum: ["auto", "random"],
        enumTitles: [
          { en: "auto — stable per conversation", zh: "auto — 同一会话稳定" },
          { en: "random — new id every request", zh: "random — 每请求新 ID" },
        ],
        default: "auto",
      },
      zeroDataRetention: {
        type: "boolean",
        title: { en: "Zero data retention (ZDR)", zh: "零数据保留（ZDR）" },
        description: {
          en: "Send x-cmd-zdr: 1. Requests then accept only tools your client executes; remote MCP tools are refused.",
          zh: "发送 x-cmd-zdr: 1。请求只接受由客户端执行的工具，远程 MCP 工具会被拒绝。",
        },
        default: false,
      },
    },
  },
};

/* ------------------------------------------------------------------ helpers */

function textOf(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    let out = "";
    for (const part of content) {
      if (!part) continue;
      if (typeof part === "string") out += part;
      else if (typeof part.text === "string") out += part.text;
      else if (typeof part.content === "string") out += part.content;
      else if (Array.isArray(part.content)) out += textOf(part.content);
    }
    return out;
  }
  if (content && typeof content === "object" && typeof content.text === "string") {
    return content.text;
  }
  return "";
}

/**
 * Cheap, stable fingerprint of a conversation: the system prompt and the first
 * user turn. These stay fixed as the conversation grows, which is what keeps
 * the session id (and prompt caching) pinned for the whole conversation.
 */
function conversationSeed(body) {
  if (!body || typeof body !== "object") return "";
  let systemSeed = "";
  let userSeed = "";
  if (body.system !== undefined) systemSeed += textOf(body.system);
  if (body.instructions !== undefined) systemSeed += textOf(body.instructions);

  if (Array.isArray(body.messages)) {
    for (const message of body.messages) {
      if (!message) continue;
      if (message.role === "system" || message.role === "developer") {
        // Only leading system/developer messages contribute to the seed.
        if (userSeed) break;
        systemSeed += textOf(message.content);
        continue;
      }
      if (message.role !== "user") continue;
      // First user turn only. Appending later turns would move the seed on
      // every round and drop the session pin.
      userSeed += textOf(message.content);
      break;
    }
  } else if (Array.isArray(body.input)) {
    // Responses API: `input` is a string or an item array. Prefer the first
    // user message; fall back to the first item that carries text.
    for (const item of body.input) {
      if (!item) continue;
      if (typeof item === "string") {
        userSeed += item;
        break;
      }
      if (item.role === "system" || item.role === "developer") {
        if (userSeed) break;
        systemSeed += textOf(item.content) || (typeof item.text === "string" ? item.text : "");
        continue;
      }
      if (item.role && item.role !== "user") continue;
      const part = textOf(item.content) || (typeof item.text === "string" ? item.text : "");
      if (part) {
        userSeed += part;
        break;
      }
    }
  } else if (typeof body.input === "string") {
    userSeed += body.input;
  }

  // Cap each half separately so a long system prompt cannot crowd out the
  // first user turn and make unrelated conversations share a session id.
  if (systemSeed && userSeed) {
    return systemSeed.slice(0, 512) + "|" + userSeed.slice(0, 512);
  }
  return (systemSeed || userSeed).slice(0, 1024);
}

function headerValue(headers, lowerName) {
  if (!headers || typeof headers !== "object") return "";
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() !== lowerName) continue;
    const value = headers[key];
    if (value && String(value).trim()) return String(value).trim();
  }
  return "";
}

function clientSession(headers) {
  for (const name of CLIENT_SESSION_HEADERS) {
    const value = headerValue(headers, name);
    if (value) return value;
  }
  return "";
}

function bodySession(body) {
  if (!body || typeof body !== "object") return "";
  for (const name of ["session_id", "sessionId"]) {
    const value = body[name];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function pickSessionId(request, config) {
  const mode = config.sessionMode || "auto";
  const seed = conversationSeed(request.body);
  if (mode === "random" || !seed) {
    return SESSION_PREFIX + utils.uuid().replace(/-/g, "").slice(0, 24);
  }
  const model = request.model || "";
  return SESSION_PREFIX + utils.sha256(model + "|" + seed).slice(0, 24);
}

/** Read-only discovery and balance paths must never receive inference-only headers. */
function needsSession(path) {
  const p = String(path || "").split("?")[0];
  for (const allowed of SESSION_PATHS) {
    if (p === allowed || p.endsWith(allowed)) return true;
  }
  return false;
}

function originOf(baseUrl) {
  const match = /^(https?:\/\/[^\/?#]+)/i.exec(String(baseUrl || "").trim());
  return match ? match[1].replace(/\/+$/, "") : DEFAULT_ORIGIN;
}

function cleanHeaderValue(value, fallback) {
  const text = String(value || "").replace(/[\r\n]+/g, " ").trim();
  return text || fallback;
}

function numberOrNull(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function toUnixSeconds(value) {
  if (value === null || value === undefined || value === "") return undefined;
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.floor(value > 1e12 ? value / 1000 : value);
  }
  const ms = Date.parse(String(value));
  if (!Number.isFinite(ms)) return undefined;
  return Math.floor(ms / 1000);
}

/* -------------------------------------------------------- credential hooks */

export function signRequest(ctx, request) {
  const config = ctx.config || {};
  return {
    headers: {
      "User-Agent": cleanHeaderValue(config.userAgent, DEFAULT_UA),
    },
  };
}

/* ------------------------------------------------------------ relay hooks */

/**
 * Adds CommandCode-Session-Id. Returns null when the client already supplied
 * an accepted session id (in a header or the request body), so we never
 * overwrite a client's own conversation identity.
 */
export function prepareRequest(ctx, request) {
  const path = request.path || request.upstreamPath || "";
  if (!needsSession(path)) return null;

  const config = ctx.config || {};
  const headers = request.headers || {};
  const set = {};
  if (!clientSession(headers) && !bodySession(request.body)) {
    set[SESSION_HEADER] = pickSessionId(request, config);
  }
  // ZDR is an inference-only setting: management calls (model list, balance)
  // do not need it, so it is patched here with the session header.
  if (config.zeroDataRetention === true) set["x-cmd-zdr"] = "1";
  if (!Object.keys(set).length) return null;
  return { effects: [{ type: "header.patch", set }] };
}

/** Channel save-time check: only local key shape, no network access here. */
export function checkKey(ctx, key) {
  const value = String(key || "").trim();
  if (!value) {
    return { error: { en: "API key is empty", zh: "API 密钥为空" } };
  }
  if (/\s/.test(value)) {
    return {
      error: {
        en: "API key must not contain spaces or line breaks",
        zh: "API 密钥不能包含空格或换行",
      },
    };
  }
  if (value.length < 8) {
    return {
      error: {
        en: "This does not look like a Command Code API key (too short)",
        zh: "这不像 Command Code API 密钥（太短）",
      },
    };
  }
  return undefined;
}

/* ------------------------------------------------------------ balance hooks */

/**
 * GET <origin>/v1/whoami?limits=1
 * The origin is derived from the channel Base URL, so a regional address keeps
 * the usage endpoints on the same host as the configured provider host.
 */
export function buildBalanceRequest(ctx) {
  return {
    method: "GET",
    url: originOf(ctx && ctx.baseUrl) + "/v1/whoami?limits=1",
    headers: balanceHeaders(ctx),
  };
}

/**
 * The host does not add the channel key to a balance request on its own, so
 * the hook sends the same Bearer form the Provider API uses.
 */
function balanceHeaders(ctx) {
  const headers = { Accept: "application/json" };
  const apiKey = String((ctx && ctx.apiKey) || "").trim();
  if (apiKey) headers.Authorization = "Bearer " + apiKey;
  return headers;
}

/** Keep a diagnostic readable without leaking credentials into the UI. */
function redact(text) {
  return String(text)
    .replace(/Bearer\s+[A-Za-z0-9_.\-]+/gi, "Bearer [REDACTED]")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[REDACTED]");
}

function snippet(value) {
  let text;
  try {
    text = typeof value === "string" ? value : JSON.stringify(value);
  } catch (e) {
    text = String(value);
  }
  if (!text) return "(empty body)";
  text = redact(text);
  return text.length > 160 ? text.slice(0, 160) + "…" : text;
}

function parseBalanceBody(response, status) {
  if (!response) return { error: "balance endpoint returned no response" };
  if (response.body === undefined && response.bodyBase64 !== undefined) {
    return { error: "balance endpoint returned a binary body (HTTP " + status + ")" };
  }
  let body = response.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch (e) {
      return {
        error: "balance endpoint returned non-JSON (HTTP " + status + "): " + snippet(body),
      };
    }
  }
  if (!body || typeof body !== "object") {
    return {
      error: "balance endpoint returned non-object JSON: " + snippet(body),
    };
  }
  if (status < 200 || status >= 300) {
    return {
      error: "balance endpoint returned HTTP " + status + ": " + snippet(body),
    };
  }
  return { body: body };
}

function balanceFromWhoami(ctx, body) {
  const org = body.org && typeof body.org === "object" ? body.org : null;
  const orgId = org && typeof org.id === "string" && org.id.trim() ? org.id.trim() : "";
  const base = originOf(ctx && ctx.baseUrl) + "/v1/billing/credits";
  const url = orgId ? base + "?orgId=" + encodeURIComponent(orgId) : base;
  return {
    next: { method: "GET", url, headers: balanceHeaders(ctx) },
    state: { orgId },
  };
}

function clampPercent(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  if (n < 0) return 0;
  if (n > 100) return 100;
  return Math.round(n);
}

function pushPercentWindow(windows, name, meter) {
  if (!meter || typeof meter !== "object") return;
  const cap = numberOrNull(meter.cap);
  if (cap === null || cap <= 0) return;
  const used = numberOrNull(meter.used);
  const window = {
    name,
    used: clampPercent(((used === null ? 0 : used) / cap) * 100),
    limit: 100,
    unit: "%",
  };
  const resetAt = toUnixSeconds(meter.resetAt);
  if (resetAt !== undefined) window.resetAt = resetAt;
  windows.push(window);
}

function balanceFromCredits(body) {
  const credits = body.credits && typeof body.credits === "object" ? body.credits : null;
  const monthly = numberOrNull(credits && credits.monthlyCredits);
  const windowLimits =
    body.windowLimits && typeof body.windowLimits === "object" ? body.windowLimits : null;

  const windows = [];
  if (windowLimits && windowLimits.limited !== false) {
    pushPercentWindow(
      windows,
      { en: "5-hour", zh: "5 小时" },
      windowLimits.fiveHour
    );
    pushPercentWindow(
      windows,
      { en: "Weekly", zh: "每周" },
      windowLimits.weekly
    );
  }

  // GOAT's included monthly credits total 70. monthlyCredits is what is left,
  // so the used share is (70 - monthlyCredits) / 70.
  if (monthly !== null) {
    windows.push({
      name: { en: "Monthly", zh: "每月" },
      used: clampPercent(
        ((GOAT_MONTHLY_CREDITS - monthly) / GOAT_MONTHLY_CREDITS) * 100
      ),
      limit: 100,
      unit: "%",
    });
  }

  if (!windows.length) {
    return {
      error: "credits endpoint returned no usage windows: " + snippet(body),
    };
  }
  return { windows };
}

export function parseBalance(ctx, response) {
  const status = response ? Number(response.status) : 0;
  const parsed = parseBalanceBody(response, status);
  if (parsed.error) return { error: parsed.error };
  const body = parsed.body;

  const state = ctx && ctx.state && typeof ctx.state === "object" ? ctx.state : null;
  if (!state) return balanceFromWhoami(ctx, body);
  return balanceFromCredits(body);
}

/* ------------------------------------------------- credential rejection hook */

/**
 * Command Code reports missing/invalid auth with 401, which the host already
 * treats as a bad credential. This hook only covers a 403 that still carries
 * an invalid-key shape, and deliberately leaves plan, region, content-policy
 * and upstream 403s to the request instead of disabling a working channel.
 */
export function credentialRejected(ctx, response) {
  if (!response) return false;
  const status = Number(response.status);
  if (status !== 403) return false;
  const body = String(response.body || "");
  if (
    /upgrade_required|model_region_unavailable|content_policy_refused|upstream_refused|cmd_zdr_no_providers/i.test(
      body
    )
  ) {
    return false;
  }
  return /invalid_api_key|invalid api key|authentication_error|api key (?:is )?(?:invalid|expired|revoked)|token (?:is )?(?:invalid|expired|revoked)|credential (?:is )?invalid/i.test(
    body
  );
}
