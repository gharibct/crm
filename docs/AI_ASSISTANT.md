# Ask CRMpulse: AI assistant, development requirements (Phase 1: web)

Status: **approved for build, 2026-12-11.** Companion: `docs/AI_ASSISTANT_QUESTIONS.md` (the full question catalog).
Read CLAUDE.md first; every rule there applies. This document says *what* to build and where; CLAUDE.md says *how*.

---

## 1. Summary

Salespeople ask a question in plain language ("How much did my team win this quarter?"). An LLM picks **one
question type** from a fixed catalog and fills its **parameters**. The backend validates the parameters, resolves names
to ids inside the caller's visibility, runs an **existing** service, and returns a fixed **answer**: a summary
sentence, KPI tiles, one or two charts, a short table and a link to the matching screen.

- The LLM **never sees CRM data**. It receives the question, today's date, the catalog and non-sensitive config names.
- Every figure comes from the same service, scope and permission rules as the screen it belongs to.
- Phase 1 = web screens. Phase 2 = email (section 14) on the same core, no rework.
- The LLM provider is configurable: **vLLM / Ollama / OpenAI** (one OpenAI-compatible adapter) or **Anthropic**.

## 2. Decisions (2026-12-11)

| # | Decision |
|---|---|
| D1 | Routing-only: one LLM call per question, no tool loop, no CRM data sent to the LLM. |
| D2 | No LangChain or agent framework. `httpx` + Pydantic behind our own `LLMClient` interface. No MCP server. |
| D3 | Providers: `openai_compat` (vLLM, Ollama, OpenAI, LM Studio) and `anthropic`. Output mode `json_schema` (vLLM guided decoding / OpenAI structured output) or `tools`. |
| D4 | Default measure = **sales** (whole deal value) unless the question says revenue / billing. |
| D5 | Default period = **this quarter**. |
| D6 | Forecast (S5) not in Phase 1. |
| D7 | Phase 1 question types: **S1 Sales performance, S2 Pipeline, S3 Target vs achievement, L1 Lead summary, A1 Account snapshot, H1 My summary.** |
| D8 | Email answers (Phase 2) attach the table as Excel when it has more than 10 rows. |
| D9 | The assistant can be switched on/off: frontend build flag, server env flag, Administration toggle, role permission (section 4). |
| D10 | No write actions in Phase 1. |
| D11 | *Build, 2026-12-12 (user):* S1 shows "Target achievement %" only when exactly one row carries a target. |
| D12 | *Build, 2026-12-12 (user):* S3 merges monthly targets per dimension and value for the period asked; different values or dimensions are never summed. |
| D13 | *Build, 2026-12-12 (user):* A1 matches any non-hidden account, as the Accounts screen; open deals and leads in the snapshot use opportunity and lead scope. |
| D14 | *Build, 2026-12-12 (user):* section 9.6 is met by the URL filters the screens already have (`hooks/use-url-filter.ts`); answer links write those keys (comma-joined values, `/reports/target-achievement?...`, Pipeline `cat=`), and no `lib/url-filters.ts` was added. The Pipeline link carries no owner (the page has no owner filter). |

*Interpretations made while building (no user decision needed; change here if wrong):*
- S1 for a single person with no "by ...": broken down by quarter when the period is a whole year (or longer than a
  quarter), else by month; otherwise by salesperson.
- S2 uses the dashboard, which filters by financial year and at most one quarter: a month or year-to-date period is
  widened to its quarter / year, and the answer says so.
- S3 "on track" = achievement of 100% or more.
- A1 adds an "Open leads (visible to you)" tile to the seven in 8.5.
- People are matched only within the caller's visibility (`scope.people`), so an all-data grant without a reporting
  line can name only people in their branch; a name outside it is "not found", never a different person's figures.
- History (`/history`) lists the acting user's questions (Work as shows the person worked as).
- `db/add_assistant_settings.sql` also grants `assistant.ask` to the four seeded selling / admin roles, as
  `add_analysis_all_roles.sql` did for Sales Insights.
- The Administration question log filters by period (Today / Last 7 days / Last 30 days / All time) rather than two
  date pickers, as the User Access History screen does.

## 3. End-to-end flow

```
User types question ──► POST /api/v1/assistant/ask
  1. Guards: assistant available + enabled, permission assistant.ask, rate limit, length ≤ AI_MAX_QUESTION_CHARS
  2. Build LLM request: system prompt + catalog (JSON schema) + allowed names + today + FY calendar + question
  3. LLMClient.route() ──► {"type": "<question_type>", "params": {...}}   (or {"type": "unsupported"})
  4. Validate params with the type's Pydantic model (fail → one retry with the error → else "couldn't understand")
  5. Resolve: period words → FY/quarter/month; names → ids within Scope; ambiguous → status "clarify"
  6. Check the underlying screen permission (e.g. analysis.view) → else structured 403-style answer
  7. Run the existing service with the caller's Scope
  8. Build AssistantAnswer (tiles, charts, table, filters, summary sentence, link)
  9. Log the query (assistant_queries) ──► return answer
```

`POST /api/v1/assistant/run` runs steps 4–9 with a route the client already has (clarification choice, re-run from
history). It never calls the LLM. Every id in it is re-checked against the scope.

## 4. On / off switches

The assistant UI is shown only when **all four** are true. The backend enforces 2–4 itself; the frontend reads them
from `GET /assistant/status` so the UI never offers a feature the server would refuse.

| # | Switch | Where | Who changes it | Effect when off |
|---|---|---|---|---|
| 1 | `ASSISTANT_UI_ENABLED` | `frontend/src/lib/app-config.ts` (constant, default `true`) | Developer, per build | No launcher, no menu entry, `/assistant` route shows "not available"; no status call made |
| 2 | `AI_ENABLED` | `backend/.env` → `Settings.ai_enabled` (default `false`) | Deployment | `status.available=false, reason="not_configured"`; `/ask` and `/run` return 503 `{code:"ASSISTANT_UNAVAILABLE"}` |
| 3 | `assistant_enabled` | `app_settings` row, **Administration → AI assistant** tab (default `false`) | Administrator (`admin.config`), no restart | `status.enabled=false`; `/ask` and `/run` return 503 `{code:"ASSISTANT_OFF"}` |
| 4 | `assistant.ask` permission | Role Management | Administrator | Launcher hidden for that role; endpoints 403 |

If `AI_ENABLED=true` but the LLM server is unreachable, `status.available=true, healthy=false`: the launcher stays,
the Ask page shows "Assistant is temporarily unavailable", and the rest of the app is unaffected.

## 5. Permissions and security

- New permission group in `core/permissions.py`: `PermissionGroup("assistant", "Ask CRMpulse (AI)", (_p("assistant.ask", "Use"),))`.
  Grant it in `DEFAULT_ROLE_PERMISSIONS` to every seeded sales role (not to pure admin roles unless they have sales screens).
- Each question type also requires the permission of the screen it comes from (table in section 8). Missing → answer
  status `no_access` with text "You don't have access to Sales Insights." (a permission, not a record, so naming it is fine).
- Scope: `get_scope` (the **acting** user, so Work-as behaves like the screens). Logging stores both signed-in and acting user.
- Names are matched **only inside the scope**. A name outside it is "not found", never "no access" (same as 404 rule).
- `/run` accepts ids from the client: every id is re-validated (account via `services/accounts` scoped lookup,
  user via `scope.people`, config ids against config). Never trust them.
- Question text is data. The system prompt says so; the LLM output is schema-constrained and re-validated; no
  question text is ever executed or used in SQL except as a bound search parameter for name matching.
- Limits: `AI_MAX_QUESTION_CHARS` (default 500), `AI_RATE_LIMIT_PER_MINUTE` per user (default 10, in-memory
  per process is enough for Phase 1) → 429 `{code:"ASSISTANT_RATE_LIMIT"}`.
- API keys only in `.env`; never returned by any endpoint (Admin tab shows provider, base URL host and model only).
- Audit: changing `assistant_enabled` calls `record_audit` (same transaction).

## 6. Configuration

Add to `core/config.py` (`Settings`) and `.env.example` with comments:

```
AI_ENABLED=false
AI_PROVIDER=openai_compat              # openai_compat | anthropic | stub (stub = tests / offline demo)
AI_BASE_URL=http://localhost:8000/v1   # vLLM same machine; http://<gpu-host>:8000/v1 remote; https://api.openai.com/v1
AI_API_KEY=                            # vLLM --api-key value, OpenAI or Anthropic key; empty for local Ollama
AI_MODEL=Qwen/Qwen2.5-7B-Instruct      # must equal the model name the server exposes
AI_OUTPUT_MODE=json_schema             # json_schema | tools  (anthropic always uses tools)
AI_TIMEOUT_SECONDS=20
AI_MAX_QUESTION_CHARS=500
AI_RATE_LIMIT_PER_MINUTE=10
AI_LOG_QUESTIONS=true                  # false: store type/params/status only, not the question text
```

Frontend: `ASSISTANT_UI_ENABLED` in `lib/app-config.ts`. No new env vars on the frontend.

vLLM reference start command (document in `deployment.md`; Linux/WSL2 + NVIDIA GPU):
`vllm serve Qwen/Qwen2.5-7B-Instruct --port 8000 --api-key <key>` (add `--enable-auto-tool-choice --tool-call-parser <parser for the model>` only if using `tools` mode). Remote host: private network / security group or SSH tunnel only; never expose port 8000 publicly.

## 7. Data model

### 7.1 `db/tables/15_assistant.sql` (+ `\ir` in `db/run_all.sql` after 14)

```sql
CREATE TABLE IF NOT EXISTS assistant_queries (
    id                UUID PRIMARY KEY,
    signed_in_user_id UUID NOT NULL REFERENCES users(id),
    acting_user_id    UUID NOT NULL REFERENCES users(id),
    channel           TEXT NOT NULL,            -- web | email (enum AssistantChannel)
    question          TEXT,                     -- NULL when AI_LOG_QUESTIONS=false
    question_type     TEXT,                     -- catalog key; NULL when unsupported / failed before routing
    params            JSONB,                    -- the validated LLM params (words), PortableJSON in the model
    resolved          JSONB,                    -- resolved filters (ids + labels)
    status            TEXT NOT NULL,            -- answered | clarify | unsupported | no_access | no_data | failed
    error_code        TEXT,
    provider          TEXT,
    model             TEXT,
    llm_ms            INTEGER,
    total_ms          INTEGER,
    retried           BOOLEAN NOT NULL DEFAULT FALSE,
    feedback          TEXT,                     -- up | down | NULL
    feedback_note     TEXT,
    created_at        TIMESTAMPTZ NOT NULL,
    updated_at        TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_assistant_queries_user_created ON assistant_queries (acting_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_assistant_queries_created ON assistant_queries (created_at DESC);
```

### 7.2 Settings column

`db/add_assistant_settings.sql` (idempotent): `ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS assistant_enabled BOOLEAN NOT NULL DEFAULT FALSE;`
Update the matching `tables/NN_*.sql` that creates `app_settings`, `models/config.py` (`AppSettings.assistant_enabled`),
`SettingsRead` / `SettingsUpdate` in `schemas/config.py`. Hand the add script to the user; never apply it to a shared DB.

Enums in `schemas/enums.py`: `AssistantChannel`, `AssistantStatus`, `AssistantQuestionType`, `AssistantFeedback`,
`AiProvider`, `AiOutputMode`.

## 8. Backend design

### 8.1 Files

```
backend/app/
  services/assistant/
    __init__.py
    catalog.py        # QuestionType registry: key, title, description, examples, params model, screen permission, handler
    params.py         # Pydantic params models per type + shared Period / Who / Measure types
    prompt.py         # system prompt builder (versioned PROMPT_VERSION), allowed-names block
    schema.py         # JSON schema / tool definitions generated from catalog params models
    resolve.py        # period words → FY/quarter/month; names → ids in scope; Clarify exception
    periods.py        # this_quarter / last_fy / ytd ... against the FY calendar (reference.fy_months, fy_quarters)
    answer.py         # AnswerBuilder helpers: tiles, charts, table, filters, links, money formatting for summaries
    handlers/
      sales_performance.py   # S1
      pipeline.py            # S2
      target_achievement.py  # S3
      lead_summary.py        # L1
      account_snapshot.py    # A1
      my_summary.py          # H1
    engine.py         # ask() and run(): guards → route → validate → resolve → permission → handler → log
    ratelimit.py
    llm/
      base.py         # LLMClient protocol: async route(messages, schema) -> RouteResult; async health() -> Health
      openai_compat.py
      anthropic.py
      stub.py         # deterministic keyword router for tests and offline demos
      factory.py      # get_llm_client() from settings (cached)
  schemas/assistant.py     # AskIn, RunIn, AssistantAnswer (+ parts), AssistantStatus, FeedbackIn, QueryLogRead, AdminAssistantRead
  models/assistant.py      # AssistantQuery
  crud/assistant.py        # create/update query log, list history, admin stats
  api/v1/endpoints/assistant.py   # register in api/v1/router.py
```

Layering per CLAUDE.md: endpoint (HTTP + guards) → `engine` (rules) → existing services. Handlers **call existing
services only** (`analysis.summary`, `analytics.pipeline_dashboard`, `reports.run`, `lead_analysis.summary`,
`accounts.account_figures`, `home.home_summary`); no new figure arithmetic. If a handler needs something a service
does not return, extend that service (keeping its screen unchanged) rather than recomputing.

### 8.2 LLM layer

`LLMClient.route(system: str, question: str, schema: dict) -> RouteResult(raw: dict, provider, model, ms)`.

- **openai_compat**: `POST {AI_BASE_URL}/chat/completions` with `Authorization: Bearer {AI_API_KEY}` when set,
  `temperature=0`, `max_tokens≈400`.
  - `json_schema` mode: `response_format={"type":"json_schema","json_schema":{"name":"route","schema":<schema>,"strict":true}}`.
    (vLLM enforces it by guided decoding; OpenAI by structured outputs.)
  - `tools` mode: one tool per question type plus `unsupported`; `tool_choice="required"`.
- **anthropic**: `POST https://api.anthropic.com/v1/messages`, headers `x-api-key`, `anthropic-version`; tools mode,
  one tool per type plus `unsupported`, `tool_choice={"type":"any"}`.
- **stub**: keyword rules (e.g. "pipeline" → S2, "target" → S3, "lead" → L1, "tell me about <x>" → A1) so tests and
  an offline demo work without a model.
- `health()`: openai_compat `GET {base}/models` (and check `AI_MODEL` is listed); anthropic a minimal request; cached 60 s.
- Errors: timeout / connection / 5xx → `AssistantError("LLM_UNAVAILABLE")`; invalid JSON or schema → one retry with the
  validation error appended, then `AssistantError("NOT_UNDERSTOOD")`.
- Use `httpx.AsyncClient` with `AI_TIMEOUT_SECONDS`. No vendor SDKs.

### 8.3 Route schema (what the LLM must return)

A discriminated union on `type`:

```json
{"type": "sales_performance", "params": {"measure": "sales", "period": {"relative": "this_quarter"},
  "who": {"kind": "my_team"}, "group_by": "salesperson", "geography": null, "region": null,
  "account": null, "classification": null}}
{"type": "unsupported", "params": {"reason": "asks to change data"}}
```

Generated from the Pydantic params models (`model_json_schema`) so the schema and validation never drift. Keep enums
small and explicit; free-text fields only for names (account, person, geography, region, classification value).

### 8.4 Shared parameter types (`params.py`)

| Type | Shape | Notes |
|---|---|---|
| `Measure` | `"sales" \| "revenue"` | default `sales` (D4) |
| `Period` | `{relative: this_quarter \| last_quarter \| next_quarter \| this_month \| last_month \| this_fy \| last_fy \| next_fy \| ytd}` or `{fy: "FY26-27"?, quarter: 1-4?, month: 1-12 or month name?}` | default `this_quarter` (D5). Resolved in `periods.py` against `app_settings.current_fy_id` and FY dates. Calendar month names map to FY month numbers. |
| `Who` | `{kind: me \| my_team \| everyone \| person, name?: str}` | default: `me` for the salesperson view, `my_team` otherwise (`home.view_of(scope)`). `my_team`/`everyone` = no owner filter (the scope already limits it). `person` → user in `scope.people` by name. |
| `GroupBy` | per type enum | maps to Sales/Lead Insights group keys (`owner`, `manager`, `geography`, `region`, `account`, `quarter`, `month`, `funnel`, `business_category`, `lead_source`, `lead_type`, `status`, `cls:<id>` via classification code) |
| names | `geography`, `region`, `account`, `classification: {code, value}`, `lead_source`, `lead_type` | resolved in `resolve.py` |

**Name resolution** (`resolve.py`): case-insensitive exact → starts-with → contains (accounts also via
`accounts.normalize_name`), active values first. 0 matches → status `clarify` with "No account matching 'acm' in
your accounts" and up to 5 nearest; >1 → status `clarify` with up to 8 options; 1 → use it. Config lists (geography,
region, classification values, lead source/type) come from `load_config`.

**Allowed names sent to the LLM** (prompt block, compact): FY labels with current FY marked, quarter labels,
geographies, regions, classification codes with their values, lead sources, lead types, funnel codes, the caller's
view (salesperson / manager / head). **Not** sent: user names, account names, any figures.

### 8.5 Question types (Phase 1)

Common answer parts: `title`, `summary` (template sentence), `filters` (what was understood), `tiles`, `charts`,
`table` (≤ 10 rows + `total_rows`), `link`. Money in reporting currency, compact (1.2M); counts as integers.

#### S1 `sales_performance` (screen permission `analysis.view`)
- Params: `measure`, `period`, `who`, `group_by` (default `salesperson` for heads/managers, `quarter` for a salesperson
  asking about themselves), `geography`, `region`, `account`, `classification`.
- Service: `analysis.summary(db, cfg, scope, AnalysisQuery(output=sales_value|revenue_value, group_by, selected={fy,
  quarter|month, outcome:{won}, owner?, geography?, region?, account?, cls:*?}))`. One FY only (service rule): a
  period spanning two FYs → clarify "Pick one financial year".
- Tiles: Won value · Deals · vs same period last FY (`prior_total`, % change, tone pos/neg) · Target achievement %
  (only when `has_targets`; sum of row targets is **not** allowed, use the service's figure).
- Charts: (1) bar by `group_by` (`rows`, top 10, rest as "Others"), target marker per row when present;
  (2) column by quarter (`quarter_totals`) when the period is a full FY, else omitted.
- Table: group label · value · share % · target · achievement %.
- Summary: "{Who} won {value} in {period}{, +x% vs last year}." / "Revenue of {value} in {period} …".
- Link: `/analysis?output=…&group_by=…&fy=…&quarter=…&outcome=won&owner=…&geography=…` (section 9.6).

#### S2 `pipeline` (screen permission `pipeline.view`)
- Params: `measure`, `period` (close dates in the period), `who`, `geography`, `region`, `account`, `classification`,
  `funnel` (`L1 | L2 | L3`, optional set).
- Service: `analytics.pipeline_dashboard(db, cfg, scope, DashFilters(fy_id, quarter, owner_id, geography_id,
  region_id, classifications, categories, measure))`; top deals via `analytics.pipeline_opportunities(... sort=value,
  page size 10)`. For an account filter, if `DashFilters` has none, add `account_id` to `DashFilters` and
  `opportunity_filters` (small service extension, the dashboard screen ignores it).
- Tiles: Open value · Weighted · Open deals · Coverage (open ÷ remaining target, when the dashboard provides it).
- Charts: stacked bar by funnel (L1 / L2 / L3 with existing forecast tokens); optional column by month of close.
- Table: top 10 open deals: code · name · account · owner · stage · funnel · value · expected close.
- Summary: "{Who} has {value} open pipeline closing in {period}, {weighted} weighted, across {n} deals."
- Link: `/sales/pipeline` or `/revenue/pipeline` with filters.

#### S3 `target_achievement` (screen permission `report.view`; label "Sales Target vs Achievement")
- Params: `measure`, `period`, `who`, `geography`, `region`.
- Service: `reports.run(db, cfg, scope, "target-achievement", DashFilters(...))`.
- Tiles: per the report's KPIs; when exactly one target matches (e.g. "am I on target?"): Target · Achieved · % ·
  Gap. **Targets are never summed** (service rule): with several targets, tiles show count of targets, on/over target,
  below target.
- Charts: bar target vs achieved per target row (top 10 by target).
- Table: target dimension · target · achieved · achievement % · variance.
- Summary: one target: "{Who} achieved {x}% of the {period} {measure} target ({achieved} of {target})." Several:
  "{m} of {n} targets are on track for {period}."
- Link: `/reports?report=target-achievement&…`.

#### L1 `lead_summary` (screen permission `lead_analysis.view`)
- Params: `period`, `who`, `status` (`open | converted | disqualified | any`, default `any` for "how many leads did we
  get", `open` for "open leads"; the LLM decides from the words), `lead_source`, `lead_type`, `group_by` (default
  `lead_source`).
- Service: `lead_analysis.summary(db, cfg, scope, AnalysisQuery(output=sales_count, group_by, selected={fy, quarter|month,
  status, lead_source, lead_type, owner}))`.
- Tiles: Leads · vs same period last FY.
- Charts: bar by `group_by`; column by quarter (full FY) or month (quarter period, if the summary provides months;
  otherwise omit).
- Table: group label · leads · share %.
- Link: `/lead-insights?…`.

#### A1 `account_snapshot` (screen permission `account.view`)
- Params: `account` (required name). No period (figures use the current FY as the service does).
- Service: scoped account lookup → `accounts.account_figures(db, cfg, [account], by_fy=True)`; open deals via the
  scoped opportunity list for that account (top 5 by value); open leads count via the scoped leads query.
- Tiles: Customer value · Won this FY (count) · Open pipeline · Weighted · Open orders · Last interaction (days ago) ·
  Contacts.
- Charts: column of order value by FY (`order_value_by_fy`).
- Table: open deals: code · name · stage · value · expected close.
- Summary: "{Account}: {lifecycle}, {won} won this FY, {pipeline} open pipeline in {n} deals; last interaction {d} days ago."
- Link: `/accounts/{id}`.

#### H1 `my_summary` (screen permission `home.view`)
- Params: none.
- Service: `home.home_summary(db, scope, …)` (same call as the Home endpoint).
- Tiles: the quarter card figures (won, target, attainment, open pipeline), tasks due / overdue, deals needing
  attention, quiet accounts (only the sections present for the caller's view).
- Charts: one bar: quarter won vs target vs open.
- Table: deals needing attention (top 5) when present.
- Link: `/home`.

#### `unsupported`
Status `unsupported`: "I can answer questions about sales, revenue, pipeline, targets, leads and accounts." plus 4
example questions from the catalog matching the caller's permissions.

### 8.6 Answer schema (`schemas/assistant.py`), shared by web and email

```python
class AnswerFilter(BaseModel): key: str; label: str; value: str           # "Period" / "Q3 FY26-27"
class AnswerTile(BaseModel):
    key: str; label: str; value: float | str | None
    format: Literal["money", "count", "percent", "days", "text"]
    sub: str | None = None                                                    # "vs 1.0M last year"
    tone: Literal["pos", "neg", "neutral"] = "neutral"
class ChartSeries(BaseModel): key: str; label: str; token: str              # theme token name, never a colour
class ChartPoint(BaseModel): label: str; values: dict[str, float | None]; href: str | None = None
class AnswerChart(BaseModel):
    id: str; title: str; kind: Literal["bar", "column", "stacked_bar", "stacked_column", "donut"]
    unit: Literal["money", "count", "percent"]; series: list[ChartSeries]; points: list[ChartPoint]
    marker_key: str | None = None                                             # e.g. "target" drawn as a tick
class AnswerColumn(BaseModel): key: str; label: str; format: Literal["money", "count", "percent", "date", "text"]
class AnswerTable(BaseModel): title: str; columns: list[AnswerColumn]; rows: list[dict]; total_rows: int; row_href_key: str | None = None
class AnswerLink(BaseModel): label: str; href: str                         # relative app path
class ClarifyOption(BaseModel): id: str; label: str; sub: str | None = None
class Clarify(BaseModel): param: str; prompt: str; options: list[ClarifyOption]
class RouteIn(BaseModel): type: AssistantQuestionType; params: dict          # echoed for /run
class AssistantAnswer(BaseModel):
    query_id: UUID; status: AssistantStatus; question: str | None
    question_type: AssistantQuestionType | None; title: str | None; summary: str | None
    filters: list[AnswerFilter] = []; tiles: list[AnswerTile] = []; charts: list[AnswerChart] = []
    table: AnswerTable | None = None; link: AnswerLink | None = None
    clarify: Clarify | None = None; route: RouteIn | None = None
    message: str | None = None                                                # unsupported / no_access / no_data / failed text
    examples: list[str] = []
    reporting_currency: str; generated_at: datetime
```

### 8.7 Endpoints (`/api/v1/assistant`, all require API key + `get_current_user`)

| Method & path | Guard | Purpose |
|---|---|---|
| `GET /status` | signed in (no permission, so the UI can decide) | `{available, enabled, healthy, can_ask, examples[]}`; `examples` filtered by the caller's screen permissions |
| `POST /ask` | `assistant.ask` + switches 2–3 + rate limit | Body `AskIn{question: str, channel="web"}` → `AssistantAnswer` |
| `POST /run` | same | Body `RunIn{route: RouteIn, choices: dict[str, str] = {}}` (clarify answers: param → option id) → `AssistantAnswer` |
| `GET /history` | `assistant.ask` | caller's last 20 queries (question, type, status, created_at, route) for "Recent questions" |
| `POST /queries/{id}/feedback` | `assistant.ask`, own query only (else 404) | `{feedback: up/down, note?}` |
| `GET /admin` | `admin.config` | `{ai_enabled, provider, model, base_url_host, output_mode, assistant_enabled, healthy, health_detail, stats_7d{questions, answered_pct, clarify_pct, unsupported_pct, failed_pct, avg_ms, up, down}}` |
| `PUT /admin` | `admin.config` | `{assistant_enabled: bool}` (+ `record_audit`) |
| `POST /admin/test` | `admin.config` | Runs `health()` and one fixed routing question; returns route + ms (no data) |
| `GET /admin/queries` | `admin.config` | Paged query log (`Page[QueryLogRead]`), filters: status, question_type, user, date range |

Route-level guards in `dependencies=[...]`. Errors: 503 `ASSISTANT_UNAVAILABLE` / `ASSISTANT_OFF`, 429
`ASSISTANT_RATE_LIMIT`, 422 `QUESTION_TOO_LONG`. LLM failure is **not** an HTTP error: it returns 200 with
`status="failed"` and a friendly `message`, and is logged with `error_code` (`LLM_UNAVAILABLE`, `NOT_UNDERSTOOD`).
`clarify`, `unsupported`, `no_access`, `no_data` are also 200 answers.

### 8.8 Engine rules

- One question → one type. If the LLM signals several, answer the first; `message` suggests asking the rest separately.
- `resolved` filters always returned as `filters` so the user sees what was understood.
- Service exceptions (`unprocessable`) become `clarify` when they name a fixable parameter (e.g. two FYs), else
  `failed` with the service's message.
- No figures in the summary sentence that are not in the tiles.
- `get_db` commits the query log with the request; a failed request still logs (`status=failed`), so write the log
  in a separate short session or catch-and-log before re-raising.

## 9. Frontend

### 9.1 Files

```
frontend/src/
  lib/app-config.ts                  # + export const ASSISTANT_UI_ENABLED = true;
  lib/api/assistant.ts               # types mirroring schemas/assistant.py, label maps, hooks:
                                     #   useAssistantStatus, useAsk, useRun, useAssistantHistory, useFeedback,
                                     #   useAssistantAdmin, useUpdateAssistantAdmin, useTestAssistant, useAssistantQueries
  lib/url-filters.ts                 # read/write filter query params (shared by target screens, 9.6)
  hooks/use-assistant-available.ts   # ASSISTANT_UI_ENABLED && status.available && status.enabled && has assistant.ask
  components/assistant/
    assistant-view.tsx               # the /assistant page
    ask-box.tsx                      # input + submit + example chips (used by the page and the launcher panel)
    answer-card.tsx                  # one answer: header, filters, summary, tiles, charts, table, link, feedback
    answer-tiles.tsx
    answer-chart.tsx                 # Recharts renderer for AnswerChart (bar/column/stacked/donut), tokens via CSS vars
    answer-table.tsx
    clarify-card.tsx
    status-message.tsx               # unsupported / no_access / no_data / failed / unavailable
    assistant-launcher.tsx           # sidebar entry + Ctrl+K / ⌘K quick-ask panel
    recent-questions.tsx
  components/admin/assistant-tab.tsx  # Administration → AI assistant
  app/(app)/assistant/page.tsx       # thin: metadata + <AssistantView/>
```

### 9.2 Visibility

- `useAssistantAvailable()` is the only place that combines the four switches. Every assistant UI element uses it.
- When `ASSISTANT_UI_ENABLED=false` the status query is not even made (`enabled: false` in `useQuery`).
- Menu: add `{ id: "assistant", label: "Ask CRMpulse", href: "/assistant", icon: Sparkles, group: "Dashboards",
  permission: "assistant.ask" }` to `menu-config.ts`; the sidebar additionally hides it when `useAssistantAvailable()`
  is false (small filter in `app-sidebar.tsx`; keep menu-config the single source of entries).
- Direct visit to `/assistant` when unavailable: `EmptyState` "Ask CRMpulse is not switched on." (+ for admins: link
  to Administration → AI assistant).

### 9.3 Screen: Ask CRMpulse (`/assistant`)

Dev-designed (no UX design yet): build from theme tokens and the glass kit, and add a row to the "Designed by dev"
register in `docs/UI_REDESIGN.md`.

Layout (desktop):
- `PageShell` / page header "Ask CRMpulse", crumbs Dashboards › Ask CRMpulse.
- **Ask box** card at the top: single-line input that grows to 3 lines, placeholder "Ask about sales, pipeline,
  targets, leads or accounts…", Ask button (primary), character counter near the limit. Enter submits, Shift+Enter
  new line. Below: 4–6 **example chips** from `status.examples`; clicking one fills and submits.
- **Answers stream** below, newest first, kept for the session in component state (not in a store; server history
  is in `/history`). Each answer is an `AnswerCard`.
- **Recent questions** in a right rail (≥ xl) or a collapsible card (smaller): last 20 from `/history`; click →
  re-run via `/run` with the stored route (no LLM call); a "Ask again" icon re-sends the text through `/ask`.

`AnswerCard` anatomy (glass `Card`):
1. Header: question text (muted, small) · question type title (e.g. "Sales performance") · time.
2. **Understood as** strip: read-only chips from `filters` ("Q3 FY26-27", "My team", "Sales value", "Won").
3. Summary sentence (body text, one line or two).
4. **Tiles** row (`answer-tiles.tsx`): 2–4 per row desktop, 2 mobile; reuse `KpiStrip`/`Mini` styling from
   `analysis/insight-parts.tsx` and `glass-kit.tsx`; tone colours via tokens; `Money` for money values.
5. **Charts** (`answer-chart.tsx`): Recharts (already a dependency) inside `ResponsiveContainer`, height 220;
   bar = horizontal bars for category labels, column = vertical for periods; colours from `series[].token` mapped to
   `var(--color-<token>)`; axis and grid colours from tokens; tooltip shows formatted value; `marker_key` drawn as a
   reference tick; clicking a point with `href` navigates. Max two charts side by side ≥ lg, stacked below.
   **No hex values** (lint rule).
6. **Table** (`answer-table.tsx`): compact table with the glass-kit `TD`/`ROW` styles, ≤ 10 rows, "Showing 10 of 37"
   when truncated, row click → `row_href_key`.
7. Footer: **Open in CRMpulse** link button (`link`), **Copy summary** (summary + filters as text), feedback 👍 / 👎
   (👎 opens a small optional note field), all icon buttons with tooltips.

States:
- **Loading**: skeleton answer card with "Working out your question…" (typical 1–5 s); Ask button disabled while one
  question is in flight (the only allowed disable; it's an in-progress state).
- **Clarify** (`clarify-card.tsx`): prompt + option buttons (label + sub). Choosing calls `/run` with `choices`;
  the clarify card is replaced by the answer.
- **Unsupported / no_access / no_data / failed**: `status-message.tsx` with the server `message` and example chips.
- **Unavailable** (`healthy=false` or 503): banner card "Assistant is temporarily unavailable. Try again shortly."
  via the page-banner store, and keep the input enabled.
- **Rate limited** (429): warn toast "Too many questions in a minute. Try again shortly."
- **Validation** (empty question): warn toast + inline field error, per CLAUDE.md (Ask is never disabled for empty input).
- Query errors on `/history` / `/status`: `QueryErrorState`.

Mobile: full-width ask box, tiles 2 per row, charts stacked, recent questions collapsed; entry in `mobile-bar.tsx`.

### 9.4 Quick-ask launcher

- Sidebar entry (from menu-config) plus a **Ctrl+K / ⌘K** shortcut and a sparkle icon button in the sidebar footer
  next to the notifications bell (rail mode shows the icon only).
- Opens a right `Sheet` (shared drawer width) with `AskBox` and a single `AnswerCard` for the latest answer, plus
  "Open full page" → `/assistant` (carrying the answer via the history list, not a store).
- The launcher does **not** auto-suggest or auto-run anything (CLAUDE.md AI rule: suggestions only after an explicit
  user action).

### 9.5 Administration → AI assistant tab

Add `{ key: "assistant", label: "AI assistant" }` to the `PillTabs` in `admin-view.tsx`, rendering
`components/admin/assistant-tab.tsx`:

- **Status card**: Server configuration (from `/assistant/admin`): AI enabled on server (yes/no), provider, model,
  base URL host, output mode, health (OK / error detail). Read-only, with a note that these come from the server
  `.env`.
- **Switch**: "Allow users to use Ask CRMpulse" toggle (`assistant_enabled`). Turning it on when the server is not
  configured is allowed but shows a warn message. Change → `ConfirmationDialog` ("Users with the Ask CRMpulse
  permission will see the assistant.") → PUT → toast + banner.
- **Test connection** button → `/admin/test` → shows the route JSON for the fixed question and the time taken.
- **Usage, last 7 days**: tiles (questions, answered %, clarify %, unsupported %, failed %, avg time, 👍/👎).
- **Question log**: `RegisterTable` + `PaginationBar` on `/admin/queries`; filter toolbar (status, type, user via
  `ResourcePicker`, date range); columns: time, user, question, type, status, time ms, feedback. Read-only.
- Role reminder line: "Who can use it is set per role in Role Management (Ask CRMpulse › Use)." with a link.

### 9.6 "Open in CRMpulse" links (URL filter prefill)

No screen reads filters from the URL today. Add a small shared helper `lib/url-filters.ts` and make these screens
read their filter params **once on mount** (URL wins over the screen's defaults; nothing else changes; existing
navigation without params behaves exactly as now):

| Screen | Params read |
|---|---|
| `/analysis` (Sales Insights) | `output, group_by, fy, quarter, month, outcome, owner, geography, region, account, cls` (same names as the API) |
| `/lead-insights` | `group_by, fy, quarter, month, status, lead_source, lead_type, owner` |
| `/sales/pipeline`, `/revenue/pipeline` | `fy_id, quarter, owner_id, geography_id, region_id, cls, category` |
| `/reports` | `report` (pre-select) + the report's filters |

Account (`/accounts/{id}`) and Home need no params.

## 10. Tests (all must pass before done)

Backend (`tests/test_assistant.py`, `tests/test_assistant_resolve.py`, `tests/test_assistant_llm.py`):
- Use `AI_PROVIDER=stub` via settings override; no network in tests.
- Switches: `AI_ENABLED=false` → 503 `ASSISTANT_UNAVAILABLE`; `assistant_enabled=false` → 503 `ASSISTANT_OFF`;
  role without `assistant.ask` → 403 (before body validation); `/status` reflects each.
- Per question type, happy path: answer status `answered`, tiles/charts/table present, **figures equal the source
  service's output** for the same filters (call the service directly in the test and compare).
- **Authorization per role and scope**: a salesperson's S1/S2 totals equal their own scope; asking about a person or
  account outside scope → `clarify`/not found, never data; `/run` with an out-of-scope account id → not found;
  missing screen permission → `no_access`.
- Resolution: each relative period; month names; FY label; ambiguous account → `clarify` with options; `/run` with
  the choice → `answered`.
- LLM layer: openai_compat request bodies for `json_schema` and `tools` modes; anthropic body; invalid JSON → one
  retry then `failed/NOT_UNDERSTOOD`; timeout → `failed/LLM_UNAVAILABLE`; mock with `httpx.MockTransport`.
- Rate limit → 429. Question too long → 422. Feedback on another user's query → 404.
- Admin: GET/PUT `/admin` with and without `admin.config`; PUT writes an audit row; secrets never in responses.
- Query log written for every status, `question` NULL when `AI_LOG_QUESTIONS=false`.

Routing quality (not part of the default run): `tests/assistant_eval/questions.yaml` (≥ 40 questions: text →
expected type + key params) and `python -m scripts.assistant_eval` that runs them against the configured provider and
prints accuracy per type. Use it to choose the model and tune the prompt.

Frontend: `npx tsc --noEmit`, `npm run lint`, `npm run build`. Playwright not required in Phase 1.

## 11. Documentation to update in the same change

- `docs/REQUIREMENTS.md`: new "Ask CRMpulse (AI assistant)" section summarising rules (switches, permission, scope,
  question types, no data to the LLM).
- `docs/AI_ASSISTANT_QUESTIONS.md`: mark decisions as decided (done 2026-12-11).
- `docs/UI_REDESIGN.md`: "Designed by dev" rows for `/assistant`, the launcher sheet, and the Administration AI tab.
- `docs/user-access-data-visibility.md`: the new permission.
- `deployment.md`: AI env vars, vLLM start command, network rules, the `add_assistant_settings.sql` step.
- `.env.example`: new settings with comments.

## 12. Build order (run the gates at each step)

1. Settings + enums + permission (+ default role grants) + SQL (`15_assistant.sql`, `add_assistant_settings.sql`,
   `run_all.sql`, app_settings table file) + models. `pytest` green.
2. LLM layer (`base`, `openai_compat`, `anthropic`, `stub`, `factory`) + its tests.
3. Catalog, params, periods, resolve + tests.
4. Handlers S1, S2, S3, L1, A1, H1 + engine + endpoints + logging + rate limit + tests (incl. authorization).
5. Admin endpoints + tests. Backend complete: `pytest` all green.
6. Frontend: `app-config` flag, `lib/api/assistant.ts`, `use-assistant-available`, components, `/assistant` page,
   menu entry, launcher + shortcut. `tsc`, lint, build.
7. Administration → AI assistant tab.
8. URL filter prefill on the four screens (9.6).
9. Eval script + questions file; run it against the stub and (if available) the real model; report accuracy.
10. Docs (section 11). Final gates: `pytest`, `npx tsc --noEmit`, `npm run lint`, `npm run build`, all clean.
    Report honestly anything that fails. Hand the user the SQL add script; do not apply it to a shared DB.

## 13. Acceptance criteria (demo script)

With `AI_ENABLED=true`, a reachable model, Administration toggle on, and a salesperson + a manager user:

1. Salesperson: "How much have I won this quarter?" → S1 with Who = me, period = current quarter; figure equals Sales
   Insights for the same filters; Open in CRMpulse shows the same figure.
2. Manager: "Revenue by region this year" → S1, measure revenue, group by region, FY; quarter column chart shown.
3. "What's in my team's pipeline for next quarter?" → S2 with funnel stacked bar and top deals.
4. "Am I on target?" → S3 single-target tiles.
5. "How many leads did we get from LinkedIn this quarter?" → L1 filtered by lead source.
6. "Tell me about acme" with two Acme accounts → clarify → pick one → A1 snapshot.
7. "How am I doing?" → H1.
8. "Delete all my leads" → unsupported with examples.
9. Administration toggle off → launcher disappears on refresh, `/assistant` shows "not switched on"; role without
   the permission never sees it; `ASSISTANT_UI_ENABLED=false` build shows nothing.
10. Stop the model server → "temporarily unavailable"; the rest of the app works.
11. Switch `AI_PROVIDER` / `AI_BASE_URL` between vLLM and a cloud provider by `.env` only; the same questions work.

## 14. Phase 2: email (outline only, not in this build)

Same `engine.ask()` with `channel="email"`. Microsoft Graph mailbox (app registration with `Mail.ReadWrite` +
`Mail.Send`, restricted to the one mailbox by an Exchange application access policy), polled by the existing
APScheduler (single instance). Sender `From` → active `users.email` in the tenant domain with SPF/DKIM/DMARC pass;
unknown senders get no data. Dedupe on internet message id. Reply **only to the sender** (never reply-all). HTML
reply built from `AssistantAnswer`: summary, filters, tiles as a table, charts as server-rendered PNG (inline CID),
table, "Open in CRMpulse" absolute link (`FRONTEND_BASE_URL`); Excel attachment when the table has > 10 rows (D8)
via `services/excel.py`. Clarify by email: numbered options, the user replies with the number in the same thread
(`conversationId` → stored route). Nothing in Phase 1 may assume the web channel inside `engine` or handlers.

## 15. Out of scope (Phase 1)

Write actions; free-form summaries or advice; forecast (S5) and the other catalog types (S4, S6, S7, L2, L3, A2,
A3) — the catalog design must make adding them a new handler + params model + tests, nothing else; multi-turn
memory beyond clarification; streaming responses; MCP server; email.

---

## Kickoff prompt for Claude Code

> Read CLAUDE.md, docs/AI_ASSISTANT.md and docs/AI_ASSISTANT_QUESTIONS.md fully. Build Phase 1 of Ask CRMpulse exactly
> as specified in docs/AI_ASSISTANT.md, following the build order in section 12 and running the gates at each step.
> Use `AI_PROVIDER=stub` for tests. Before writing Next.js code, read node_modules/next/dist/docs/ as CLAUDE.md says.
> Don't start the dev server or apply SQL to a shared database; tell me what to run. Ask me before deviating from the
> spec, and at the end report the gate results and the eval accuracy honestly.
