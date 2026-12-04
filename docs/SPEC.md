# `agy-orbit` — Technical Specification & Architecture

> **Status:** Implemented (`v0.1.0` — M0–M4 Complete)  
> **Repository:** `https://github.com/zachpro1935/agy-orbit`  
> **Runtime Target:** Node.js `>= 18.15.0` (100% TypeScript, zero Python, zero native C++ addons)

---

## 1. Vision & Product Positioning

**`agy-orbit`** is a lightweight, privacy-first, customizable observability and cost-analytics cockpit for **Google Antigravity** (Desktop App + CLI). It combines:
- **Micro-level session forensics** (live token breakdown, USD/VND cost, prompt cache savings, per-step delta & invoice, tool token attribution, and a 4-factor **Optimum Score**), and
- **Macro-level mission control** (cross-session overview, 53-week activity heatmap, subagent cost rollup, and optional external browser mirror).

### Design Principles
1. **Official Extension Surface Only:** Built strictly as an Antigravity **MCP App Plugin** (`aux_pane` + `global`) — never patches `app.asar` or injects into core client DOM.
2. **Offline-First & Read-Only Telemetry:** Parses local `transcript.jsonl` files incrementally (by byte-offset) without sending telemetry externally.
3. **Zero Prompt Overhead:** All data/config/export tools use `_meta.ui.visibility: ["app"]` (hidden from LLM prompts). Only two minimal entrypoint tools (`open_orbit_session`, `open_orbit_overview`) are exposed to the model.
4. **Dual-Transport Parity:** Identical React UI runs inside Antigravity's sandboxed iframe (`McpAppTransport`) and optionally in any external browser at `http://127.0.0.1:{port}` (`HttpTransport` + SSE).
5. **Zero-Build Distribution:** Root manifest (`plugin.json`, `mcp_config.json`) plus pre-bundled `dist/server.mjs`, `dist/web.mjs`, and `dist/ui.html` allow direct `agy plugin install https://github.com/zachpro1935/agy-orbit` or GitHub Release zip installation without running `npm install`.

---

## 2. Dual-Transport Architecture

```text
+-----------------------------------------------------------------------+
|                        Single React 18 UI                             |
|    (src/ui/ — bundled single-file HTML < 500 KB, Host Theme CSS)      |
|                                                                       |
|  +-----------------------+       +---------------------------------+  |
|  |   McpAppTransport     |       |         HttpTransport           |  |
|  |  (@ext-apps postMsg)  |       |  (fetch /api/* + SSE /api/events)| |
|  +-----------+-----------+       +----------------+----------------+  |
+--------------|------------------------------------|-------------------+
               | stdio JSON-RPC                     | HTTP 127.0.0.1:{port}
               v                                    v
+------------------------------+     +----------------------------------+
|   MCP Server Entrypoint      |     |   Embedded / CLI WebMirrorServer |
|   (src/server/index.ts)      |---->|   (src/web/httpServer.ts)        |
|   - open_orbit_session       |opt. |   - Off by default               |
|   - open_orbit_overview      |     |   - 1-click "Open in Browser"    |
|   - orbit_* (app-only tools) |     |   - autoStart or `npm run web`   |
+--------------+---------------+     +----------------+-----------------+
               |                                      |
               +------------------+-------------------+
                                  v
+-----------------------------------------------------------------------+
|                     Core Analytics Engine (src/core/)                 |
|  - IncrementalTranscriptParser (byte-offset tailing, mid-line safe)   |
|  - SessionScanner (Desktop + CLI brain dirs + extraScanRoots)         |
|  - ConversationServiceClient (optional LS HTTP+JSON, 1.5s timeout)    |
|  - PricingMatcher (exact -> glob -> fallback, Long-Context >200k)     |
|  - OptimumScoreEngine (4-factor weighted score, effectiveContextLimit)|
|  - ToolAttribution (proportional delta-context assignment)            |
|  - OrbitStore (${PLUGIN_DATA}/settings.json, pricing.json)            |
+-----------------------------------------------------------------------+
```

### Web Mirror Security & Lifecycle
- Strictly binds to `127.0.0.1` (loopback only), defaulting to port `3847` (auto-increments up to `+20` on `EADDRINUSE`).
- Rejects non-localhost `Origin` headers.
- Disabled by default (`webMirror.autoStart: false`) so MCP startup opens zero listening ports unless triggered by the user ("Open in Browser"), `autoStart: true`, or `npm run web`.

---

## 3. Data Sources & Token Semantics

### Primary Source: `transcript.jsonl`
Discovered under:
- `${ANTIGRAVITY_APP_DATA_DIR || ~/.gemini/antigravity}/brain/<conversationId>/.system_generated/logs/transcript.jsonl`
- `~/.gemini/antigravity-cli/brain/<conversationId>/.system_generated/logs/transcript.jsonl`
- Any user-configured `extraScanRoots`.

Verified token fields on `PLANNER_RESPONSE` entries:
- `input_tokens`: **New (uncached) input tokens** for that planner turn.
- `cache_read_tokens`: Prompt-cache hit input tokens.
- `output_tokens`: Generated output tokens (including thinking).
- `totalContextTokens = input_tokens + cache_read_tokens`
- `cacheHitRate = totalContextTokens > 0 ? cache_read_tokens / totalContextTokens : 0`
- `deltaContext = totalContextTokens[i] - totalContextTokens[i - 1]` (or `totalContextTokens[0]` for the first planner step).

### Optional Enrichment: `ConversationService`
When `ANTIGRAVITY_LS_ADDRESS` and `ANTIGRAVITY_CSRF_TOKEN` are present and `enableConversationService` is `true`, calls `POST http://$ANTIGRAVITY_LS_ADDRESS/product.v1.ConversationService/ListConversations` (`1500ms` timeout, `5s` cache) to enrich titles, `projectId`, `tags`, `runState`, and `parentConversationId`. Any error silently falls back to filesystem-derived metadata.

---

## 4. Pricing, Optimum Score & Tool Attribution

### Layered `pricing.json` Resolution
1. **Exact Match** (case-insensitive model slug).
2. **Glob/Prefix Pattern Match** (most specific pattern wins, e.g. `gemini-4-neon*`, `claude-sonnet-4*`).
3. **Fallback Default** with `isEstimated: true` (rendered with `"Est."` badge in UI).

Supports optional `longContextThreshold` (e.g., `200000`) switching a step to higher-tier rates when `totalContextTokens > longContextThreshold`. Computes USD primary and VND secondary (`usdToVnd` configurable) plus **Cache Savings**:
```text
cacheSavingsUsd = max(0, (cacheReadTokens / 1_000_000) * (inputPer1M - cacheReadPer1M))
```

### Optimum Score (0–100)
Evaluated once `plannerSteps.length >= minStepsForScore` (default `3`; below that returns `100` — `"Just started"`). Configurable weights (default `0.40 / 0.30 / 0.15 / 0.15`):
1. **Context Pressure (40%):** Measured against `effectiveContextLimit` (default `200,000`, separate from hard `modelContextWindow` such as `1,000,000`) because cost and context dilution escalate long before 1M.
2. **Cache Efficiency (30%):** Mean `cacheHitRate` over the last 5 planner steps (excluding the cold first step).
3. **Uncached Creep (15%):** Mean `newInputTokens` over the last 3 planner steps (excluding step 0) vs `creepBaselineTokens` (default `15,000`).
4. **Turn Depth (15%):** User turn count vs `turnDepthSoftLimit` (default `20`).

Bands: `75–100` → **Continue**, `45–74` → **Near limit**, `0–44` → **Start fresh**.

### Proportional Tool Attribution (`~tokens`)
Between planner step `k - 1` (which emits `tool_calls`) and planner step `k`, positive context growth `max(0, deltaContext[k])` is distributed across `k - 1`'s `tool_calls` weighted by `JSON.stringify(args).length + matchedGenericContent.length` (equal split if zero length). Marked `~tok` to communicate estimation clearly.

---

## 5. UI Views & Modes

1. **Compact Sidebar (`aux_pane` & `http://127.0.0.1:{port}/?view=sidebar`):**
   - Session selector + **Auto-Follow / Pin** + **Open in Browser** + Refresh.
   - Optimum Gauge (clickable 4-factor breakdown), Dual-scale Context Bar (`effectiveContextLimit` + `modelContextWindow`), 3 KPI cards (Cost USD/VND, Cache Hit + Saved, Steps/Turns).
   - Tabs: `Steps` (SVG stacked cost chart + Context curve + expandable step invoices + CSV/JSON Export), `Tools` (ranked `~tokens` table), `Settings` (FX, Optimum thresholds, live Model Pricing editor, Web Mirror controls).
2. **Global Overview (`global` & `http://127.0.0.1:{port}/`):**
   - Two-column Mission Control: searchable session list (Desktop/CLI badges, live indicator, Optimum badge, cost) + wide Session Inspector, plus Settings & M3 roadmap preview.

---

## 6. Non-Goals
- No `app.asar` / Electron patching or chat DOM injection.
- No WebGL border beam shaders or inline message editing.
- No multi-account switching or proxy routing.

---

## 7. Milestones (Implemented in `v0.1.0`)
- **M0 (Scaffold & Distribution):** Complete (`plugin.json`, `mcp_config.json`, `esbuild` + Vite 5 singlefile, Vitest v2, `assets/logo.svg`, `link:dev`, `install`/`uninstall`, GitHub Actions release).
- **M1 (Core Engine & Unit Tests):** Complete (incremental parser, Desktop+CLI scanner, `ConversationService` fallback, pricing engine, Optimum Score, tool attribution, CSV/JSON export, `${PLUGIN_DATA}` store).
- **M2 (MVP Runtime & UI):** Complete (stdio MCP App server, optional `127.0.0.1:{port}` HTTP+SSE server + CLI, React UI with `McpAppTransport` + `HttpTransport`).
- **M3 (V2 — Global Mission Control & Subagents):** Complete (`index-cache.json`, 53-week Heatmap, daily/weekly/monthly cost & model charts, search/filter, Subagent cost rollup).
- **M4 (V3 — Smart Handoff, Budget Alerts & `v0.1.0`):** Complete (Smart Handoff modal with 3 actions, soft session/daily Budget Alert banners, manual Check for Updates, `README.md` & release-ready build).
