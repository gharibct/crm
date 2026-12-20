# CRMpulse: deployment guide (EC2)

| Part | Port | Binds to | Started by |
|---|---|---|---|
| Frontend (Next.js) | **3100** | `127.0.0.1` behind nginx/ALB (all interfaces only if there is no proxy) | `crmpulse-web.service` |
| Backend (FastAPI / uvicorn) | **8100** | `127.0.0.1` only | `crmpulse-api.service` |
| Database (PostgreSQL) | 5432 | see section 3 | existing server **or** the same box |

```
browser --HTTPS--> nginx / ALB --> :3100 Next.js --/api/v1/*--> :8100 uvicorn --> Postgres (crmpulse_live)
```

The browser only talks to the frontend origin. Next proxies `/api/v1/*` to the backend, which keeps the session cookie
same-origin and is why the Entra redirect URI points at the **frontend**. nginx therefore needs one location only.

Assumptions: Ubuntu with systemd, Python 3.12, Node 22 LTS (Next 16 needs 20.9+), nginx. Replace `<crm host>` with the
DNS name. The examples run everything as user `crmpulse` from `/opt/crmpulse`.

**Never put real passwords or secrets in this file or in git.** Generate them on the server (section 6).

---

## 1. Before you log in (AWS)

- Security group inbound: **80 and 443 only**, from the allowed CIDR. Do not open 22, 3100, 8100 or 5432. Use SSM
  Session Manager, or allow SSH from your own IP temporarily.
- Attach an Elastic IP; point the DNS name at it.
- Separate data volumes (optional): format and mount them first, `/var/lib/postgresql` for a local Postgres and
  `/var/lib/crmpulse` for uploads. Otherwise everything lives on the root volume, which is fine for a first pass.

## 2. System packages

```bash
sudo apt update && sudo apt -y upgrade
sudo apt -y install git curl build-essential nginx ufw python3 python3-venv python3-pip libpq-dev postgresql-client
sudo timedatectl set-timezone Asia/Kolkata     # the notification scan runs at NOTIFICATION_SCAN_HOUR server-local time

# Node.js 22 LTS
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt -y install nodejs && node -v && npm -v
```

Python 3.12 must be available. If Ubuntu's default is older, install it with `uv`:
`curl -LsSf https://astral.sh/uv/install.sh | sh`, then in step 5 use `uv venv --python 3.12 --seed .venv`.

## 3. Database

The app only needs a reachable PostgreSQL database and a login that owns it. Pick one.

### Option A: existing server (current live setup)

`crmpulse_live` already exists on `192.168.1.175` (owner `crm_app`). Check from the instance:

```bash
psql -h 192.168.1.175 -U crm_app -d crmpulse_live -c "select 1"
```

The instance must reach port 5432 there (VPN / peering / security group). The database already holds the schema, the
Salesforce data (no leads), the `BCT SALES` organization, the visibility profiles and the `ADMIN` corporate team.

### Option B: PostgreSQL on this box (fresh install)

```bash
sudo apt -y install postgresql postgresql-contrib
sudo systemctl enable --now postgresql
sudo -u postgres psql -c "CREATE USER crm_app WITH PASSWORD 'bct1bnco'"
sudo -u postgres createdb -O crm_app crmpulse_live
```

Tune (`/etc/postgresql/<version>/main/conf.d/crmpulse.conf`, sized for 16 GB; scale down for smaller boxes), then
`sudo systemctl restart postgresql`:

```
shared_buffers = 3GB
effective_cache_size = 8GB
work_mem = 16MB
maintenance_work_mem = 512MB
max_connections = 100
log_min_duration_statement = 1000
```

It listens on localhost only by default, which is what you want. To reach it from your own machine, prefer an SSH or
SSM tunnel (`ssh -L 5433:127.0.0.1:5432 <host>`). If you must open it: set `listen_addresses = '*'`, add
`host crmpulse_live crm_app <YOUR_PUBLIC_IP>/32 scram-sha-256` to `pg_hba.conf` (never `0.0.0.0/0`), allow that IP in
the security group, restart, and check `sudo ss -tlnp | grep 5432`.

#### Option B1: restore an existing dump (move data to the new server)

Use this instead of the fresh schema below when you already have a database to carry over (for example `crmpulse_live`
from the current server).

1. **Take the dump on the old server** (custom format, no owner or privileges, so it restores under `crm_app`):

   ```bash
   pg_dump -h <old db host> -U crm_app -Fc --no-owner --no-privileges -f crmpulse_live_$(date +%F).dump crmpulse_live
   ```

2. **Copy it to the new server.** Never put it in git or the web root; it holds customer data. Pick one:

   ```bash
   scp crmpulse_live_<date>.dump <user>@<new host>:/tmp/                     # direct SSH
   scp -o ProxyJump=bastion crmpulse_live_<date>.dump <user>@<new host>:/tmp/   # via a bastion
   aws s3 cp crmpulse_live_<date>.dump s3://<bucket>/ && aws s3 cp s3://<bucket>/crmpulse_live_<date>.dump /tmp/   # via S3
   ```

   With SSM only (no SSH), use the S3 route. Check the copy arrived intact: `sha256sum` on both ends must match.

3. **Restore on the new server** into an empty database owned by `crm_app` (create it first, as above):

   ```bash
   export PGHOST=127.0.0.1 PGUSER=crm_app PGPASSWORD='<password>'
   pg_restore -d crmpulse_live --no-owner --no-privileges --exit-on-error -v /tmp/crmpulse_live_<date>.dump
   ```

   - `gen_random_uuid()` needs PostgreSQL 13+; a custom-format dump restores into the same or a newer major version only.
   - Restore into a scratch database first (`createdb crmpulse_restore_test`) if you want to inspect it before going live.
   - If `crm_app` cannot create extensions the dump needs, run `sudo -u postgres pg_restore -d crmpulse_live ...` for that one step, then
     `sudo -u postgres psql -d crmpulse_live -c "REASSIGN OWNED BY postgres TO crm_app"`.

4. **Check it**, then delete the dump from `/tmp`:

   ```bash
   psql -d crmpulse_live -c "select count(*) from users" -c "select count(*) from opportunities" -c "select label from financial_years"
   shred -u /tmp/crmpulse_live_<date>.dump
   ```

5. **Apply newer scripts only if the dump is older than the code.** Run any `db/add_*.sql` created after the dump was taken
   (ask the database owner), then `python -m scripts.rebuild_access` from `backend/` to rebuild effective visibility.

Uploaded files (attachments) are **not** in the dump. Copy the old `DOCUMENT_STORAGE_DIR` too:
`rsync -a <old host>:/var/lib/crmpulse/documents/ /var/lib/crmpulse/documents/` and `chown -R crmpulse:crmpulse` it.

#### Option B2: fresh schema and seed (empty database)

Create the schema and the minimum seed (fresh database only):

```bash
cd /opt/crmpulse        # after step 4
export PGHOST=127.0.0.1 PGUSER=crm_app PGDATABASE=crmpulse_live PGPASSWORD='<password>'
psql -v ON_ERROR_STOP=1 -f db/run_all.sql
psql -v ON_ERROR_STOP=1 -f db/seed_deployment.sql     # roles, permissions, baseline configuration (re-runnable)
```

`run_all.sql` already includes every table, so **do not also run the `db/add_*.sql` patches on a fresh install**. After
seeding: insert the first Administrator user, add a financial year (`db/add_financial_years.sql` is an idempotent
example; Home and dashboards return `NO_FINANCIAL_YEAR` without one), geographies, regions and classification values,
then set up the Sales Organization, visibility profiles and corporate teams (`docs/user-access-data-visibility.md`).
Salesforce data is loaded as in `docs/SALESFORCE_IMPORT.md`.

### Rules for any database

- Schema changes arrive as idempotent `db/add_<change>.sql` scripts. **Hand them to the database owner**; the app never
  applies them, and nobody applies them to a shared database without being asked.
- Back up before any change (section 11).
- Pending for databases created before 2026-12-11, in this order: `db/add_target_type.sql` (Sales / Revenue target
  type, existing targets become Revenue; L0-X setting), then `db/add_analysis_explorer.sql` (saved views table and
  the `analysis.view` permission for Administrator, Sales Head and Sales Manager), then `db/add_analysis_all_roles.sql` (Sales Insights for every role), then `db/add_lead_insights.sql` (Lead Insights: saved views get a `page` column, and the `lead_analysis.view` permission for every role; **run it before starting this release: Sales Insights' Saved views read the new column**), then `db/add_stage_flows.sql` (stage
  flows; creates the "Standard" lead and opportunity flows as the defaults and puts every open sub-stage, lead and
  opportunity on them), then `db/add_region_account_approvers.sql` (account approvers per region; takes
  `account.approve` from every role but Administrator, so until approvers are named on the regions only an
  Administrator approves accounts). Run them before starting the new release.
- Ask CRMpulse (2026-12-12), in this order: `db/tables/15_assistant.sql` (the `assistant_queries` question log), then
  `db/add_assistant_settings.sql` (adds `app_settings.assistant_enabled`, off, and grants `assistant.ask` to
  Administrator, Sales Head, Sales Manager and Salesperson). **Run both before starting this release**: the settings
  row is read on every request that loads the configuration.
- Claude connector (2026-12-14): `db/add_mcp.sql`, run from the `db/` folder (adds `app_settings.mcp_enabled`, off, and the
  three `mcp_oauth_*` tables). **Run it before starting this release even where the connector stays off**, for the same
  reason. Also `pip install -r requirements.txt` (new `mcp`, newer `pydantic`).
- AI agents (2026-12-14): `db/add_agents.sql`, run from the `db/` folder after `add_mcp.sql` (adds three switches to
  `app_settings`, off, and the `agent_*` tables). **Run it before starting this release even where the agents stay off**,
  for the same reason. Also `pip install -r requirements.txt` (new `pydantic-ai-slim`, `pillow`; newer `pydantic`).

## 4. App user and code

```bash
sudo useradd -m -s /bin/bash crmpulse
sudo mkdir -p /opt/crmpulse /var/lib/crmpulse/documents
sudo chown -R crmpulse:crmpulse /opt/crmpulse /var/lib/crmpulse
sudo -iu crmpulse
cd /opt/crmpulse
git clone https://github.com/gharibct/crm.git .
git checkout <release branch or tag>
```

If the repository is private, use a deploy key or a personal access token for the clone. To keep the box lean, a
sparse checkout of `backend frontend db deployment.md` is enough.

## 5. Backend (port 8100)

```bash
cd /opt/crmpulse/backend
python3.12 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp .env.example .env && chmod 600 .env
```

Generate the secrets (two different values):

```bash
python3 -c "import secrets; print(secrets.token_urlsafe(32))"   # API_KEY
python3 -c "import secrets; print(secrets.token_urlsafe(48))"   # SESSION_SECRET
```

`backend/.env` (never commit):

```
APP_NAME=CRMpulse
PORT=8100
HOST=127.0.0.1
DATABASE_URL=postgresql+asyncpg://crm_app:<url-encoded password>@<db host>:5432/crmpulse_live
API_KEY=<generated>                               # must equal the frontend NEXT_PUBLIC_API_KEY
SESSION_SECRET=<generated>                        # changing it signs everyone out
SESSION_TTL_MINUTES=480
SESSION_COOKIE_SECURE=true                        # HTTPS only; false while testing over plain http
CORS_ORIGINS=https://<crm host>
FRONTEND_BASE_URL=https://<crm host>
AUTH_TYPE=no_password                             # switch to entra after HTTPS works (section 9)
DOCUMENT_STORAGE_DIR=/var/lib/crmpulse/documents  # persistent disk, outside the release folder
ATTACHMENT_MAX_MB=20
ENABLE_SCHEDULER=true                             # on exactly ONE instance
NOTIFICATION_SCAN_HOUR=7
ANALYSIS_CACHE_MINUTES=240                        # Sales / Lead Insights cache; restart the API after an import or SQL change
MCP_ENABLED=false                                 # Claude connector (section 8a): test server only
AGENTS_ENABLED=false                              # AI agents (section 8b)
MAIL_ENABLED=false                                # the agents' mailbox (section 8b)
AI_ENABLED=false                                  # Ask CRMpulse (section 5a); true once a model server answers
AI_PROVIDER=openai_compat                         # openai_compat (vLLM, Ollama, OpenAI) | anthropic
AI_BASE_URL=http://<model host>:8000/v1           # private network / SSH tunnel only
AI_API_KEY=<the vLLM --api-key value, or the provider key>
AI_MODEL=Qwen/Qwen2.5-7B-Instruct
AI_OUTPUT_MODE=json_schema                        # tools for models served with tool calling
AI_TIMEOUT_SECONDS=20
AI_MAX_QUESTION_CHARS=500
AI_RATE_LIMIT_PER_MINUTE=10
AI_LOG_QUESTIONS=true                             # false keeps only the routed type and parameters
```

Special characters in the DB password must be URL-encoded (`#` is `%23`). If users reach the app on port 3100
directly (no proxy on 443), use `https://<crm host>:3100` in the URL values. `AUTH_TYPE=no_password` is a dev-only
identifier lookup: keep it only for the first smoke test, never leave it on a reachable system.

Quick test, then stop it (systemd runs it for real):

```bash
.venv/bin/python -m scripts.run          # uses PORT / HOST from .env
curl http://127.0.0.1:8100/health        # {"status":"ok"}
```

**Use one worker.** The notification scan runs inside the process; more workers or instances would scan twice.

### 5a. Ask CRMpulse model server (optional)

The assistant sends the model **only the question and configuration names** (years, quarters, geographies, regions,
classification values, lead sources / types), never CRM data; every figure is computed by the API. It stays hidden
until all of these hold: `AI_ENABLED=true`, Administration → AI assistant switched on, and the role has
"Ask CRMpulse › Use".

- **vLLM** on a GPU host (any OpenAI-compatible server works the same way):
  `vllm serve Qwen/Qwen2.5-7B-Instruct --port 8000 --api-key <key>`. Add
  `--enable-auto-tool-choice --tool-call-parser <parser for the model>` only with `AI_OUTPUT_MODE=tools`.
- **Network**: the API host must reach the model port; nothing else should. Use the private network / security group
  (inbound 8000 from the API host only) or an SSH tunnel. **Never expose port 8000 publicly.** A cloud provider
  (`AI_PROVIDER=anthropic`, or OpenAI with `AI_BASE_URL=https://api.openai.com/v1`) needs outbound HTTPS from the API
  host instead.
- Restart the API after changing any `AI_*` value. Administration → AI assistant shows the provider, model, server
  host and health, and **Test connection** routes a fixed question; the API key is never shown.
- Choosing or changing the model: run `python -m scripts.assistant_eval` from `backend/` with the new settings; it
  prints routing accuracy per question type (tests/assistant_eval/questions.yaml) and needs no database.
- If the model server stops, questions answer "temporarily unavailable"; the rest of CRM is unaffected.

## 6. Frontend (port 3100)

`NEXT_PUBLIC_API_KEY` is baked in at **build** time, so set it before building.

```bash
cd /opt/crmpulse/frontend

cat > .env.local <<EOF
NEXT_PUBLIC_API_KEY=<same value as the backend API_KEY>
API_PROXY_TARGET=http://127.0.0.1:8100
EOF
chmod 600 .env.local
npm ci
npm run build
exit        # back to the admin shell
```

Changing `NEXT_PUBLIC_API_KEY` needs a rebuild; `API_PROXY_TARGET` only needs a restart. `npm run start` already uses
port 3100 (`package.json`).

## 7. Run it as services

`/etc/systemd/system/crmpulse-api.service`

```ini
[Unit]
Description=CRMpulse API (port 8100)
After=network-online.target

[Service]
User=crmpulse
WorkingDirectory=/opt/crmpulse/backend
ExecStart=/opt/crmpulse/backend/.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8100 --workers 1
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

For Option B add `After=postgresql.service` and `Requires=postgresql.service`.

`/etc/systemd/system/crmpulse-web.service`

```ini
[Unit]
Description=CRMpulse web (port 3100)
After=crmpulse-api.service

[Service]
User=crmpulse
WorkingDirectory=/opt/crmpulse/frontend
Environment=NODE_ENV=production
ExecStart=/usr/bin/npm run start -- -H 127.0.0.1 -p 3100
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now crmpulse-api crmpulse-web
systemctl status crmpulse-api crmpulse-web
```

If the Project Governance server on the same box uses a different layout, keep the unit names, ports and directories
above distinct from it (it uses `pgov-*`, `/opt/pgov`, 3000 and 8000).

## 8. nginx and HTTPS

`/etc/nginx/sites-available/crmpulse`

```nginx
server {
    listen 80;
    server_name <crm host>;
    client_max_body_size 25m;              # attachments (ATTACHMENT_MAX_MB=20)

    location / {
        proxy_pass http://127.0.0.1:3100;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/crmpulse /etc/nginx/sites-enabled/crmpulse
sudo nginx -t && sudo systemctl reload nginx
```

Only the frontend is proxied; Next forwards `/api/v1/*` to port 8100 itself. HTTPS, pick one:

- nginx + Let's Encrypt (domain publicly resolvable, 80/443 reachable):
  `sudo apt -y install certbot python3-certbot-nginx && sudo certbot --nginx -d <crm host>`
- ALB with an ACM certificate: terminate TLS there and forward to the instance on port 80.

Then confirm `SESSION_COOKIE_SECURE=true` in `backend/.env` and `sudo systemctl restart crmpulse-api`. Firewall:

```bash
sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable    # skip OpenSSH if you use SSM only
```

## 8a. Claude connector (MCP), test only

docs/MCP_SERVER.md. It **sends CRM data to Claude**: only on a server with non-real data until management approves.

1. Database: `db/add_mcp.sql` (section 3). `.env`: `MCP_ENABLED=true`, `MCP_PUBLIC_BASE_URL=https://<test host>` (exactly what
   Claude uses, no port and no trailing slash), `MCP_ENVIRONMENT_LABEL=TEST`, `SESSION_COOKIE_SECURE=true`,
   `FRONTEND_BASE_URL=https://<test host>`. Restart the API.
2. A DNS name with a valid certificate on **443**. Firewall: 443 also open to **160.79.104.0/21** (Anthropic); 22, 3100, 8100
   and 5432 stay closed.
3. nginx, in the HTTPS `server` block, next to `location /`:

```nginx
    # The consent page is a Next page although it is under /oauth/: the exact match wins over the prefix below.
    location = /oauth/consent {
        proxy_pass http://127.0.0.1:3100;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
    location ~ ^/(mcp$|oauth/|\.well-known/oauth-) {
        proxy_pass http://127.0.0.1:8100;
        proxy_set_header Host $host;       # /mcp refuses any other host name
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_read_timeout 120s;
    }
```

4. Administration → AI assistant → Allow Claude connector; Role Management → Ask CRMpulse › Use from Claude for the test
   roles.
5. Check: `curl https://<test host>/.well-known/oauth-protected-resource/mcp` returns JSON, and
   `curl -i -X POST https://<test host>/mcp` returns 401 with a `WWW-Authenticate` header.
6. Claude: an Owner adds a custom connector with `https://<test host>/mcp` (no client id or secret). Each tester chooses
   Connect, signs in to CRMpulse and allows it.

Stop it at once: the Administration switch, or `MCP_ENABLED=false` and a restart. "Revoke all" ends every connection.

## 8b. AI agents, test first

docs/AI_AGENTS.md. They **send CRM text to the model**: with real data only after management approval, or when the model runs on
our own server.

1. Database: `db/add_agents.sql` (section 3). `.env`: `AGENTS_ENABLED=true` and `AGENT_PROVIDER`, `AGENT_BASE_URL`,
   `AGENT_API_KEY`, `AGENT_MODEL`. Capture from the Ask box or by email also needs the Ask CRMpulse model (section 5a): it
   decides whether a message is a question or a capture request. "Create from text" doesn't. A vLLM server needs tool calling switched on
   (`--enable-auto-tool-choice --tool-call-parser <parser of the model>`).
2. Choose the model by its numbers: `python -m scripts.agent_eval --show-failures` (invented data, its own temporary database;
   costs tokens). Record them in docs/AI_AGENTS.md, section 17.
3. Restart the API. Administration → AI assistant: switch on capture and / or weekly review. Role Management → AI agents: give
   the permissions to the pilot roles.
4. The weekly review runs on `REVIEW_DAY` at `REVIEW_HOUR` (server time) and needs `ENABLE_SCHEDULER=true`. Try it first with
   "Run now" for one person.

**Mailbox** (optional), done by a Microsoft 365 administrator:

1. A mailbox only for this, for example `crm-assistant@<domain>`.
2. An app registration of its own (not the sign-in one) with the **application** permissions `Mail.ReadWrite` and `Mail.Send`
   and admin consent. These cover **every** mailbox until the next step is done.
3. Restrict it to that mailbox, in Exchange Online PowerShell:

```powershell
New-ApplicationAccessPolicy -AppId <client id> -PolicyScopeGroupId crm-assistant@<domain> -AccessRight RestrictAccess -Description "CRMpulse assistant"
Test-ApplicationAccessPolicy -AppId <client id> -Identity crm-assistant@<domain>    # Granted
Test-ApplicationAccessPolicy -AppId <client id> -Identity <any other mailbox>       # must be Denied
```

4. `.env`: `MAIL_ENABLED=true`, `MAIL_TENANT_ID`, `MAIL_CLIENT_ID`, `MAIL_CLIENT_SECRET`, `MAIL_MAILBOX`, `MAIL_ALLOWED_DOMAINS`. Only
   on the one instance with `ENABLE_SCHEDULER=true`; a test server needs its own mailbox. Restart, then switch on email in
   Administration, which also shows the last check and the last problem.
5. Send a mail from a colleague's mailbox first. If it is refused for its sender check, see "Open decision" in
   docs/AI_AGENTS.md, section 17.

Stop it at once: the Administration switches (email stays unread), or `AGENTS_ENABLED=false` and a restart.

## 9. Microsoft Entra (once HTTPS works)

In the Entra app registration add a **Web** redirect URI exactly equal to `ENTRA_REDIRECT_URI`. In `backend/.env`:

```
AUTH_TYPE=entra
ENTRA_TENANT_ID=<tenant id>
ENTRA_CLIENT_ID=<client id>
ENTRA_CLIENT_SECRET=<client secret>
ENTRA_REDIRECT_URI=https://<crm host>/api/v1/auth/entra/callback
```

Restart `crmpulse-api`. Users are **pre-provisioned**: only people already in `users` can sign in (no auto-create),
and each user's email must equal their Entra UPN/mail. Their Entra identity binds on first sign-in. Add people in
Administration > Users.

## 10. Verify

1. `curl http://127.0.0.1:8100/health` on the box returns `{"status":"ok"}` (nginx forwards only to Next, so this
   check is local).
2. `curl -I http://127.0.0.1:3100` returns 200 / 307.
3. `curl http://127.0.0.1:3100/api/v1/auth/config` returns JSON (proves the Next proxy reaches the backend).
4. Open `https://<crm host>` and sign in as an admin.
5. Home loads (needs a current financial year); the Opportunities list shows data.
6. Upload a small attachment and confirm a file appears in `DOCUMENT_STORAGE_DIR`.

Logs: `journalctl -u crmpulse-api -f` and `journalctl -u crmpulse-web -f`.

CORS check (replace the origin and key): `curl -i -H "X-API-Key: <key>" -H "Origin: https://<crm host>"
http://127.0.0.1:8100/api/v1/auth/config` should return `access-control-allow-origin` for that origin.

## 11. Backups

Database (before every release and nightly), `/etc/cron.d/crmpulse-backup`:

```
0 2 * * * postgres pg_dump -Fc crmpulse_live > /tmp/crmpulse.dump && aws s3 cp /tmp/crmpulse.dump s3://<bucket>/crmpulse-$(date +\%F).dump && rm /tmp/crmpulse.dump
```

(For a remote database use `pg_dump -h <db host> -U crm_app -Fc crmpulse_live` with `PGPASSWORD` in a root-only file.)
It needs the AWS CLI and an instance role that can write to the bucket. Also enable daily EBS snapshots through AWS
Backup and include `/var/lib/crmpulse/documents` (the uploads).

Manual dump and restore into a scratch database:

```bash
pg_dump -h <db host> -U crm_app -Fc -f crmpulse_live_$(date +%F).dump crmpulse_live
createdb -h <db host> -U crm_app crmpulse_restore_test
pg_restore -h <db host> -U crm_app -d crmpulse_restore_test --no-owner --no-privileges -v crmpulse_live_<date>.dump

pg_restore -h 13.126.15.148 -U postgres -d crmpulse_live --no-owner --no-privileges -v crmpulse_live.dump
```

## 12. Updating a release

```bash
sudo -iu crmpulse
cd /opt/crmpulse && git fetch && git checkout <new tag>
cd backend && .venv/bin/pip install -r requirements.txt
cd ../frontend && npm ci && npm run build
exit
# the DB owner applies any new db/add_*.sql BEFORE the restart (psql -v ON_ERROR_STOP=1 -f db/add_<change>.sql)
sudo systemctl restart crmpulse-api crmpulse-web
```

Rollback: check out the previous tag, rebuild the frontend, restart both services. Restore the database from the dump
only if a schema change must be undone.

**One-time data patch: revenue rows per line (release of 2026-12-16).** No schema change. After the new code is
deployed and restarted, back up the database (section 11), then from `backend/`:

```bash
.venv/bin/python -m scripts.patch_line_system_revenue           # dry run: check the database name and the counts
.venv/bin/python -m scripts.patch_line_system_revenue --apply   # saves the old rows to a CSV, then applies
```

It moves each "All lines" system revenue row onto the opportunity's lines with the same total, date and USD, and
commits only if those totals are unchanged. Running it again finds nothing.

## 13. Troubleshooting

| Symptom | Likely cause |
|---|---|
| Entra sign-in loops or "redirect URI mismatch" | `ENTRA_REDIRECT_URI` differs from the Entra registration, or is not the frontend origin |
| Signed in but immediately logged out | `SESSION_COOKIE_SECURE=true` on plain HTTP, or `CORS_ORIGINS` / `FRONTEND_BASE_URL` not the browser's origin, or `SESSION_SECRET` differs between instances |
| 401 on every call | `NEXT_PUBLIC_API_KEY` differs from backend `API_KEY` (rebuild the frontend after fixing) |
| 502 / network error from the UI | backend not running on 8100, or `API_PROXY_TARGET` wrong |
| Backend fails at start with a connection timeout | instance cannot reach the database host on 5432 |
| Home shows "Financial year not set up" (422 `NO_FINANCIAL_YEAR`) | no financial year in the database; add one (`db/add_financial_years.sql` is an example) |
| "Not provisioned" at sign-in | the person is not in `users` (or is inactive) |
| A signed-in user sees no records | not placed in a sales organization and not in a corporate team: set up in Administration |
| Duplicate notifications | `ENABLE_SCHEDULER=true` on more than one instance |
| Port already in use after a manual start | a leftover process: `ps aux \| grep -E "next\|uvicorn"`, then `sudo systemctl restart crmpulse-api crmpulse-web` (stop manual runs first) |



## 14. Checklist

- [ ] Security group: 80/443 only; Elastic IP and DNS in place
- [ ] Database reachable (or installed) and backed up; schema present; financial year, org and admin user exist
- [ ] `backend/.env` and `frontend/.env.local` written with new secrets, mode 600; `API_KEY` = `NEXT_PUBLIC_API_KEY`
- [ ] Frontend built after the last `.env.local` change
- [ ] 8100 on localhost only; nginx proxies 3100
- [ ] HTTPS in place; `SESSION_COOKIE_SECURE=true`; `AUTH_TYPE=entra` with the redirect URI registered
- [ ] `DOCUMENT_STORAGE_DIR` on persistent storage and in the backups
- [ ] Both systemd services enabled and running; one scheduler instance only
- [ ] Sign-in and data verified (section 10)


***************
River47Cloud
Stone82Moon
*************DB Backup and Restore******************************************
# 1. Back up the current DB, then check that the backup is readable
pg_dump -h 13.126.15.148 -U postgres -d crmpulse_live -Fc -f crmpulse_live_before_restore.dump

# 2. Drop and recreate, owned by crm_app (connect to "postgres", not the target DB)
psql -h 13.126.15.148 -U postgres -d postgres -c "DROP DATABASE crmpulse_live WITH (FORCE);"
psql -h 13.126.15.148 -U postgres -d postgres -c "CREATE DATABASE crmpulse_live OWNER crm_app TEMPLATE template0 ENCODING 'UTF8';"
psql -h 13.126.15.148 -U postgres -d crmpulse_live -c "ALTER SCHEMA public OWNER TO crm_app;"

# 3. Restore with crm_app as the owner
pg_restore -h 13.126.15.148 -U postgres -d crmpulse_live --no-owner --no-privileges -v crmpulse_live.dump

# 3. Verify ownership: this should return only crm_app, apart from any objects that belong to extensions.

psql -h 13.126.15.148 -U postgres -d crmpulse_live -c "SELECT tableowner, count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema') GROUP BY 1;"

***********stop the service*******************************************
sudo -iu crmpulse
To see all:
ps aux | grep -E "next|uvicorn" 
To see crmpulse:
pgrep -u crmpulse -af "next|uvicorn" 

pkill -u crmpulse -f "next"
pkill -u crmpulse -f "uvicorn"


************git update******************************************
cd /opt/crmpulse/
git fetch origin
git branch -vv  
git checkout live-rel-ai-0.3
git pull
************compile frontend***********************************
cd /opt/crmpulse/frontend
npm run build

***********deployment*******************************************
```bash
cd /opt/crmpulse/backend
nohup .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8100 > /tmp/crmpulse-api.log 2>&1 &
disown

cd /opt/crmpulse/frontend
nohup npm run start -- -H 0.0.0.0 -p 3100 > /tmp/crmpulse-web.log 2>&1 &
disown
```
