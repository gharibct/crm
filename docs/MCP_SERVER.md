# CRMpulse MCP server: development requirements (Claude connector, read-only)

Status: **built 2026-12-14 (off by default), not yet tried with a real Claude client (section 14); NOT for production until
management approves LLM use.** Test only on a server with
non-real data. Read CLAUDE.md, docs/AI_ASSISTANT.md (Phase 1, already built) and this file before coding.

---

## 1. Summary

Expose CRMpulse to **Claude** (claude.ai web, Claude Desktop, mobile, Claude Code) as a **remote MCP server**
(custom connector). Each salesperson signs in with their own CRMpulse account; every tool runs with **their**
visibility scope and permissions, exactly like the screens. Claude reads the tool results and does the analysis.

Difference from Phase 1 (Ask CRMpulse): there the LLM only routed and never saw data. Here **tool results (CRM
figures and records) go to Claude**. That is why this stays off until approval, and why it ships with switches,
data minimisation and a full call log.

## 2. Decisions (2026-12-13)

| # | Decision |
|---|---|
| M1 | Remote MCP over **Streamable HTTP**, mounted inside the existing FastAPI backend at `/mcp` (same process, same services, same DB session rules). No separate service. |
| M2 | Official **`mcp` Python SDK** (FastMCP, pin the current 1.x at build time). No LangChain. |
| M3 | **Read-only.** No create/update/delete tools in this phase. |
| M4 | **Per-user OAuth 2.1**: CRMpulse acts as its own authorization server (DCR + PKCE S256). Sign-in reuses the normal CRMpulse login (password or Entra), so no new identity store. Static/shared API keys are **not** used: they can't identify the user, so scope would break. |
| M5 | Tools reuse the Phase 1 question-type handlers (`services/assistant/engine.execute`) plus a few scoped record tools. **No new figure arithmetic.** |
| M6 | Four switches (section 4); all default **off**. |
| M7 | Every tool call is logged (`assistant_queries`, channel `mcp`). |

## 3. Claude connector facts the design depends on (checked 2026-12-13)

From Claude's connector documentation (claude.com/docs/connectors/building/authentication, support.claude.com custom connectors):

- Claude connects **from Anthropic's cloud** (egress `160.79.104.0/21`), even for Claude Desktop. The server must be
  reachable on **public HTTPS, port 443** (a custom port in the URL is not accepted). Claude Code is the exception:
  it connects from the user's machine, so `http://localhost:8100/mcp` works for local testing.
- Transport: Streamable HTTP (SSE also accepted but being phased out).
- OAuth requirements on our side:
  - Unauthenticated `/mcp` request → **401** with `WWW-Authenticate: Bearer resource_metadata="https://<host>/.well-known/oauth-protected-resource/mcp"`.
  - Protected resource metadata (RFC 9728): `resource` = exactly `https://<host>/mcp`; `authorization_servers` = our issuer (first entry is the one used).
  - Authorization server metadata (RFC 8414) at `/.well-known/oauth-authorization-server`, with `registration_endpoint` (DCR, RFC 7591), `code_challenge_methods_supported: ["S256"]`, `token_endpoint_auth_methods_supported` including `"none"`.
  - Redirect URIs: `https://claude.ai/api/mcp/auth_callback` (web, Desktop, mobile) and loopback `http://localhost:<any port>/callback` / `http://127.0.0.1:<any port>/callback` (Claude Code; match ignoring the port).
  - Token endpoint accepts `application/x-www-form-urlencoded`; `/register` accepts JSON.
  - Refresh tokens **rotate** (public clients); an expired/revoked refresh → error `invalid_grant`.
  - Discovery, registration and token endpoints answer well under 10 s.
- On Team/Enterprise plans an Owner adds the custom connector once (Organization settings › Connectors); users then
  connect and sign in individually.

## 4. Switches (all must be on)

| # | Switch | Where | Default | Off means |
|---|---|---|---|---|
| 1 | `MCP_ENABLED` | backend `.env` | `false` | `/mcp`, `/oauth/*` and the `.well-known` OAuth documents are **not mounted** (404). |
| 2 | `mcp_enabled` | `app_settings`, Administration › AI assistant | `false` | `/mcp` → 503 JSON-RPC error "CRMpulse connector is switched off"; OAuth authorize shows the same message. Existing tokens kept but unusable. |
| 3 | `assistant.mcp` permission ("Ask CRMpulse › Use from Claude") | Role Management | granted to no role by default | Consent page refuses ("Your role can't use the Claude connector"); existing tokens of such users get 403 on each call (checked per call, not only at sign-in). |
| 4 | User active + token valid | users / token tables | — | 401 → Claude re-runs sign-in. |

Independent of the Phase 1 `assistant_enabled` / `AI_ENABLED` switches: MCP needs no LLM configured on our side.

## 5. Configuration (`core/config.py` + `.env.example`)

```
MCP_ENABLED=false
MCP_PUBLIC_BASE_URL=https://crm-test.example.com   # exact public origin; resource = {base}/mcp, issuer = {base}
MCP_ACCESS_TOKEN_MINUTES=60
MCP_REFRESH_TOKEN_DAYS=30
MCP_MAX_ROWS=50                    # hard cap on rows any record tool returns per call
MCP_INCLUDE_CONTACT_DETAILS=false  # contact email / phone never returned unless true
MCP_RATE_LIMIT_PER_MINUTE=60       # tool calls per user
MCP_ALLOWED_REDIRECT_HOSTS=claude.ai,localhost,127.0.0.1
```

## 6. Data model

`db/tables/16_mcp_oauth.sql` (+ `\ir` in `run_all.sql`) and `db/add_mcp.sql` for deployed DBs (also adds
`app_settings.mcp_enabled BOOLEAN NOT NULL DEFAULT FALSE`). Models in `models/mcp.py`.

```sql
CREATE TABLE IF NOT EXISTS mcp_oauth_clients (      -- created by DCR
    id UUID PRIMARY KEY, client_id TEXT NOT NULL UNIQUE, client_name TEXT,
    redirect_uris JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL);

CREATE TABLE IF NOT EXISTS mcp_oauth_codes (        -- one-time, 5 minutes
    id UUID PRIMARY KEY, code_hash TEXT NOT NULL UNIQUE, client_id TEXT NOT NULL, user_id UUID NOT NULL REFERENCES users(id),
    redirect_uri TEXT NOT NULL, code_challenge TEXT NOT NULL, resource TEXT NOT NULL, scope TEXT,
    expires_at TIMESTAMPTZ NOT NULL, used_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL);

CREATE TABLE IF NOT EXISTS mcp_oauth_grants (       -- one per user + client connection; revocable
    id UUID PRIMARY KEY, client_id TEXT NOT NULL, user_id UUID NOT NULL REFERENCES users(id),
    access_hash TEXT NOT NULL UNIQUE, access_expires_at TIMESTAMPTZ NOT NULL,
    refresh_hash TEXT NOT NULL UNIQUE, refresh_expires_at TIMESTAMPTZ NOT NULL,
    last_used_at TIMESTAMPTZ, revoked_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL);
CREATE INDEX IF NOT EXISTS ix_mcp_grants_user ON mcp_oauth_grants (user_id);
```

Tokens are random 32-byte URL-safe strings; **only SHA-256 hashes are stored**. Add `mcp` to `AssistantChannel`.

## 7. OAuth authorization server

Files: `api/oauth.py` (router mounted in `main.py` outside `/api/v1`, no `X-API-Key`), `services/mcp_oauth.py`
(rules), `crud/mcp.py`. All endpoints exist only when `MCP_ENABLED=true`.

| Endpoint | Behaviour |
|---|---|
| `GET /.well-known/oauth-protected-resource/mcp` (and without the `/mcp` suffix) | `{resource: "{base}/mcp", authorization_servers: ["{base}"], scopes_supported: ["crm.read"], bearer_methods_supported: ["header"]}` |
| `GET /.well-known/oauth-authorization-server` | issuer `{base}`, `authorization_endpoint`, `token_endpoint`, `registration_endpoint`, `revocation_endpoint`, `response_types_supported: ["code"]`, `grant_types_supported: ["authorization_code","refresh_token"]`, `code_challenge_methods_supported: ["S256"]`, `token_endpoint_auth_methods_supported: ["none"]`, `scopes_supported: ["crm.read"]` |
| `POST /oauth/register` | DCR (JSON). Validate every redirect URI host against `MCP_ALLOWED_REDIRECT_HOSTS` (`https://claude.ai/api/mcp/auth_callback`, or loopback http on any port). Public client: no secret. |
| `GET /oauth/authorize` | Validate client, redirect URI (loopback: compare ignoring port), `response_type=code`, PKCE S256, `resource` = `{base}/mcp` if given. Then **302 to the frontend consent page** `/oauth/consent?req=<signed, 10-minute request id>`; the frontend's AuthGuard sends a signed-out user through the normal login first and back. |
| `POST /api/v1/oauth/consent` (normal session + API key) | Body `{req, approve: bool}`. Checks switches 2–3 for the **signed-in** user (Work-as is ignored: a connector always acts as the person who signed in). Approve → create code → return `{redirect: "<redirect_uri>?code=…&state=…"}`; deny → `error=access_denied`. `record_audit("mcp.consent")`. |
| `POST /oauth/token` (form-urlencoded) | `authorization_code`: one-time code, PKCE verifier, same redirect URI and client → access + refresh. `refresh_token`: rotate (old refresh invalid immediately), reject revoked/expired with `invalid_grant`. Response `{access_token, token_type:"Bearer", expires_in, refresh_token, scope}`. |
| `POST /oauth/revoke` | Revoke the grant (RFC 7009). |

Errors follow RFC 6749 (`invalid_request`, `invalid_client`, `invalid_grant`, `unsupported_grant_type`).
Rate-limit `/oauth/register` and `/oauth/token` per IP.

## 8. MCP server (`/mcp`)

Files: `mcp_server/__init__.py`, `mcp_server/app.py` (FastMCP instance, Streamable HTTP, stateless JSON responses),
`mcp_server/auth.py` (bearer → grant → user, per-call checks), `mcp_server/tools.py`, `mcp_server/serialize.py`.
Mount in `main.py`: `app.mount("/mcp", mcp_app)` when `MCP_ENABLED` (mind the SDK's lifespan / session-manager
requirement; wire it into the existing `lifespan`).

**Per call** (a small wrapper every tool goes through):
1. Bearer token → grant (hash lookup) → not revoked, not expired → user active. Else **401** with the
   `WWW-Authenticate … resource_metadata=…` header (must be an HTTP 401, before the SDK runs).
2. Switch 2 on, user has `assistant.mcp` → else 403 / tool error with a plain message.
3. Rate limit (`MCP_RATE_LIMIT_PER_MINUTE`).
4. Open a DB session (`get_db` semantics), `scope = build_scope(db, user)`, `cfg = load_config(db)`.
5. Check the tool's screen permission (`scope.can`), run, serialise, log to `assistant_queries`
   (channel `mcp`, `question_type` = tool name, `params` = arguments, status, timings; no result data stored).

### 8.1 Tools (all read-only; annotate `readOnlyHint: true`)

Descriptions matter: Claude chooses tools from them. Write them for a salesperson's questions, state defaults
(sales value, this quarter, the caller's own view) and units (reporting currency, USD).

Question-type tools (wrap `engine.execute` with a `RouteIn`; input schema = the Phase 1 params model, so names,
periods and "me / my team / person" resolve exactly as in Ask CRMpulse):

| Tool | Phase 1 type | Screen permission |
|---|---|---|
| `sales_performance` | S1 | `analysis.view` |
| `pipeline_summary` | S2 | `pipeline.view` |
| `target_achievement` | S3 | `report.view` |
| `lead_summary` | L1 | `lead_analysis.view` |
| `account_snapshot` | A1 | `account.view` |
| `my_summary` | H1 | `home.view` |

Output: the `AssistantAnswer` reduced to data: `{title, summary, filters, tiles, charts (as data series), table,
link (absolute: {MCP_PUBLIC_BASE_URL}{href})}`, as **structured content** plus a short text rendering (summary +
filters + table as markdown) for clients that only read text. `clarify` → a tool result that lists the options
and tells Claude to call again with the chosen name; `no_access` / `no_data` / `unsupported` → plain text result,
not a protocol error.

Record tools (scoped list/detail; new thin functions in `services/mcp_records.py` that call existing services and
scope conditions; never raw SQL in tools):

| Tool | Input | Returns | Built on | Permission |
|---|---|---|---|---|
| `get_reference_data` | — | current FY + FY labels, quarters, geographies, regions, classifications and values, lead sources/types, sales stages with funnel codes, reporting currency | `load_config` | any of the above |
| `search_accounts` | `query`, `limit≤20` | id, code, name, lifecycle, owner, open pipeline, customer value | accounts list (scoped) | `account.view` |
| `list_opportunities` | `account?`, `owner? (me/name)`, `state (open/won/lost/hold/any)`, `close_period?`, `funnel?`, `min_value?`, `sort (value/close_date)`, `limit≤MCP_MAX_ROWS`, `offset` | code, name, account, owner, stage, funnel, value USD, probability, expected/actual close, days open, attention flags; `total` | `opportunities.scoped_conditions`, `serialize` | `opportunity.view` |
| `get_opportunity` | `code` or `id` | header fields, line items (product/classification, value), revenue rows, stage history with durations, next step, contributors (names), last 10 activities (type, date, subject) | `opportunities.get_scoped`, `serialize`, `history`, `journey_summary` | `opportunity.view` |
| `list_leads` | `owner?`, `status`, `source?`, `created_period?`, `limit`, `offset` | code, name, company, owner, stage, status, source, created, value | `leads.scoped_conditions` | `lead.view` |
| `get_account` | `code`, `id` or exact name | account fields, `account_figures(by_fy)`, key contacts (name, role; email/phone only if `MCP_INCLUDE_CONTACT_DETAILS`), open opportunities (top 10), open leads count, last 10 activities | accounts services (scoped lookup) | `account.view` |
| `list_activities` | `account?`, `opportunity?`, `owner?`, `period?`, `limit` | date, type, purpose, subject, owner, related record | activities/engagement services (scoped) | `activity.view` |

Rules for every record tool: scope conditions always applied; out-of-scope id/code → "not found"; rows capped at
`MCP_MAX_ROWS` with `total` and `next_offset` so Claude can page; no attachments, no audit/history of other users'
logins, no notes fields marked internal (if any exist); names, not ids, in results except the record's own
`id`/`code`; money in USD with `reporting_currency`; dates ISO.

### 8.2 Server instructions

Set the FastMCP `instructions` text: what CRMpulse is, that figures follow the user's visibility, sales = whole
deal value vs revenue = revenue rows, FY naming, "use `get_reference_data` for valid names", "prefer the summary
tools for totals and the list tools for detail; never add up targets", and "data is from a TEST environment" when
`MCP_PUBLIC_BASE_URL` is not the live host (simple `MCP_ENVIRONMENT_LABEL` setting, default `TEST`).

## 9. Frontend

1. **Consent page** `src/app/oauth/consent/page.tsx` (inside the auth guard, outside the `(app)` shell is fine) +
   `components/oauth/consent-view.tsx`: app logo, "**Claude** wants to read your CRMpulse data", the redirect
   host shown clearly (`claude.ai` or "a program on this computer (localhost)" with a warning), signed-in user name,
   what it can do ("Read your sales figures, opportunities, leads, accounts and activities that you can see in
   CRMpulse. It cannot change anything."), environment label, **Allow** / **Deny** buttons. Errors (switch off, no
   permission, expired request) → `EmptyState` with the reason. Dev-designed: add to the register in UI_REDESIGN.md.
2. **Profile menu › Connected apps** (`components/shell/connected-apps-dialog.tsx`): the user's active grants
   (client name, connected on, last used) with **Disconnect** (`ConfirmationDialog`) → `DELETE /api/v1/mcp/grants/{id}`
   (own grants only). Shown only when `/assistant/status` says `mcp_available` (add `mcp_available`, `mcp_enabled`
   to the status response).
3. **Administration › AI assistant** tab, new "Claude connector (MCP)" card: server flag, public URL to give the
   Claude Owner (`{base}/mcp`, copy button), environment label, **Allow Claude connector** toggle (`mcp_enabled`,
   confirmation + `record_audit`), active connections count, **Revoke all** button (confirmation), and the question
   log filter gains channel `mcp`.
4. Role Management shows the new permission automatically from the catalog.

`lib/api/mcp.ts`: types + hooks (`useMcpGrants`, `useRevokeGrant`, `useConsent`, admin revoke-all).

## 10. Deployment (test server)

- DNS name with a valid certificate, HTTPS on **443**. nginx: route `/mcp`, `/oauth/`, `/.well-known/oauth-` to
  uvicorn `127.0.0.1:8100` (not through Next); everything else as today. Set `proxy_buffering off` and a read
  timeout ≥ 60 s on `/mcp`.
- Security group / firewall: 443 open to **160.79.104.0/21** (Anthropic) in addition to the users' CIDR (their
  browsers load the consent/login pages). Keep 22, 3100, 8100, 5432 closed as `deployment.md` says.
- `.env`: `MCP_ENABLED=true`, `MCP_PUBLIC_BASE_URL=https://<test host>`, `SESSION_COOKIE_SECURE=true`.
- Apply `db/add_mcp.sql`. Administration: switch the connector on; Role Management: grant `assistant.mcp` to the
  test roles.
- Claude: an Owner adds a custom connector with URL `https://<test host>/mcp` (no client id/secret: DCR is used).
  Each tester clicks Connect, signs in to CRMpulse, allows.
- Document all of this in `deployment.md` (new section "Claude connector (MCP), test only").

## 11. Testing

Local, before any server:
- **Claude Code** on the dev machine: `claude mcp add --transport http crmpulse http://localhost:8100/mcp`, then
  `/mcp` to sign in (loopback OAuth) and ask questions. Needs `MCP_PUBLIC_BASE_URL=http://localhost:8100`.
- **MCP Inspector** (`npx @modelcontextprotocol/inspector`) for raw tool calls and the OAuth flow.

pytest (`tests/test_mcp_oauth.py`, `tests/test_mcp_tools.py`), no network:
- Metadata documents exact fields; 401 + `WWW-Authenticate` on unauthenticated `/mcp`.
- DCR: accepts claude.ai callback and loopback; rejects other hosts.
- Authorize → consent → token: PKCE good/bad verifier, code reuse rejected, redirect mismatch rejected, loopback
  port mismatch accepted, expired code rejected.
- Refresh rotation: old refresh fails with `invalid_grant`; revoked grant fails; disabled user fails.
- Switches: `MCP_ENABLED=false` → 404 everywhere; `mcp_enabled=false` → refused; role without `assistant.mcp` →
  consent refused and existing token refused per call.
- **Scope per role** for every tool: a salesperson sees only their records/figures (compare with the same service
  call for that scope); out-of-scope code/id → not found; `MCP_MAX_ROWS` enforced; contact details hidden by default.
- Question-type tools return the same figures as Ask CRMpulse `/run` for the same route.
- Every call logged with channel `mcp`; nothing of the result stored.

Gates as in CLAUDE.md §7: `pytest`, `npx tsc --noEmit`, `npm run lint`, `npm run build`.

## 12. Build order

1. Settings, enum, permission, SQL + models, `app_settings.mcp_enabled`.
2. OAuth AS (metadata, register, authorize, consent API, token, revoke) + tests.
3. MCP app + auth wrapper + question-type tools + tests.
4. `get_reference_data` and record tools + scope tests.
5. Frontend: consent page, Connected apps, Administration card.
6. Local test with Claude Code + MCP Inspector; record results in this file (section 14).
7. Docs: this file, REQUIREMENTS.md (connector rules), user-access-data-visibility.md (permission), UI_REDESIGN.md
   (consent page, connected apps), deployment.md, `.env.example`. Final gates.

## 13. Out of scope

Write tools; Claude-specific UI widgets; Enterprise Managed Auth (SSO without consent); listing in the public
Connectors Directory; production enablement (needs management approval).

## 14. Test log

(Fill in during step 6: client, date, questions tried, issues.)

| Date | Client | Result |
|---|---|---|
| 2026-12-14 | pytest only (`tests/test_mcp_oauth.py`, `tests/test_mcp_tools.py`) | pass; no real client, browser or Postgres involved |
| 2026-12-14 | The official Python SDK client, in-process against a test database (one-off script) | pass: discovery, registration, PKCE sign-in, 13 tools listed, `list_opportunities` |
| | Claude Code | **not done yet** |
| | MCP Inspector | **not done yet** |

### Trying it locally (non-real data)

Stop the normal dev servers first (same ports). In `backend/`, PowerShell; the variables override `.env`, so the shared
database is not touched. Check that the API prints `Database: sqlite...` when it starts.

```powershell
$env:DATABASE_URL="sqlite+aiosqlite:///./mcp-test.db"; $env:AUTH_TYPE="no_password"; $env:ENABLE_SCHEDULER="false"
$env:AI_ENABLED="false"; $env:SESSION_COOKIE_SECURE="false"; $env:FRONTEND_BASE_URL="http://localhost:3100"
$env:MCP_ENABLED="true"; $env:MCP_PUBLIC_BASE_URL="http://localhost:8100"; $env:MCP_ENVIRONMENT_LABEL="TEST"
.venv\Scripts\python -m scripts.bootstrap_sqlite
.venv\Scripts\python -c "import app.main, runpy; runpy.run_module('scripts.seed_sqlite_dev', run_name='__main__')"
.venv\Scripts\python -m scripts.run
```

(The seed is started this way because `python -m scripts.seed_sqlite_dev` alone stops with `NoReferencedTableError`: it doesn't
load the attachments model. It does not check which database it writes to, so set the variables in the same window first.)

Frontend as usual (`npm run dev`). Sign in as an administrator: Administration → AI assistant → Allow Claude connector;
Role Management: give the test roles Ask CRMpulse › Use from Claude. Then
`claude mcp add --transport http crmpulse http://localhost:8100/mcp` and `/mcp` in Claude Code, or
`npx @modelcontextprotocol/inspector` (Streamable HTTP, the same URL).

## 15. As built (2026-12-14)

Where the code differs from, or adds to, the sections above:

- **SDK**: `mcp` 1.30.0 (the 1.x line, M2). It needs pydantic 2.11, so `pydantic` went from 2.10.4 to 2.11.10.
- **Route, not mount**: `/mcp` is an exact route. `app.mount` would answer `POST /mcp` with a redirect to `/mcp/`. `main.py`
  has `create_app()` so tests can build the app with the connector on. Only POST is served (GET / DELETE: 405): the
  server is stateless.
- **Own gate** (`mcp_server/auth.py`) instead of the SDK's token verifier, which has no answer for "switched off" (503) and
  "no permission" (403).
- **Redirect URIs**: for a web host in `MCP_ALLOWED_REDIRECT_HOSTS` only `https://<host>/api/mcp/auth_callback`; loopback is
  http on any port and path.
- **`GET /api/v1/oauth/consent?req=`** added: what the consent page shows.
- **`/api/v1/mcp/admin`** (GET / PUT, `POST /admin/revoke-all`) and `/api/v1/mcp/grants` always exist; they never return CRM
  data.
- **Reusing a code** revokes the connection it gave. Connecting the same client again replaces the old connection.
- **Refresh works while the switch is off**, so switching back on does not force everyone to sign in again; no data is served
  meanwhile.
- **Unknown arguments are refused** with a message, never silently ignored.
- **Account figures** (`get_account`, `search_accounts`, `account_snapshot`) cover the whole account, as on the Accounts
  screen; the lists of records are limited to what the user can see. The results say so.
- **Activity notes are never returned**, only subjects.
- **Question log**: connector calls are left out of the user's Ask CRMpulse history and the 7-day usage.
- **Returning after sign-in**: `lib/return-path.ts`, only to `/oauth/consent` and only for 10 minutes.
- **nginx**: `/oauth/consent` is a Next page under the `/oauth/` prefix that goes to uvicorn, so it needs its own exact
  location (deployment.md, section 8a).
- The "open in CRMpulse" link uses `MCP_PUBLIC_BASE_URL`, so it works where one host serves both (a deployment), not on a
  dev machine (8100 / 3100).

---

## Kickoff prompt for Claude Code

> Read CLAUDE.md, docs/AI_ASSISTANT.md and docs/MCP_SERVER.md fully. Build the CRMpulse MCP server exactly as
> specified in docs/MCP_SERVER.md, following its build order (section 12) and running the gates at each step. Reuse
> the Phase 1 assistant engine and handlers; add no new figure arithmetic. Check the current `mcp` Python SDK docs
> for Streamable HTTP mounting in FastAPI and its auth hooks before writing code. Everything stays behind the
> switches and defaults to off. Don't start the dev server or apply SQL to a shared database; tell me what to run.
> Ask before deviating, and report gate results honestly.
