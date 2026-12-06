# CRMpulse: deployment guide (EC2, shared with the Project Governance server)

| Part | Port | Binds to | Started by |
|---|---|---|---|
| Frontend (Next.js) | **3100** | all interfaces (the only port users reach) | `crmpulse-web.service` |
| Backend (FastAPI / uvicorn) | **8100** | `127.0.0.1` only | `crmpulse-api.service` |
| Database | 5432 | `192.168.1.175` | existing Postgres server |

The local-dev defaults are now the same ports (3100 / 8100). Ports are set by the start
commands and the env values below.

```
browser --HTTPS--> proxy (nginx/ALB) --> :3100 Next.js --/api/v1/*--> :8100 uvicorn --> Postgres crmpulse_live
```

The browser only talks to the frontend origin. Next proxies `/api/v1/*` to the backend, which keeps the session cookie
same-origin and is why the Entra redirect URI points at the **frontend**.

Assumptions: Linux with systemd (examples use Ubuntu paths), Python 3.12, a current Node LTS, nginx (or the ALB the
Project Governance app already uses) for HTTPS. Adjust paths as needed.

---

## 1. Prerequisites

- Network: the instance can reach `192.168.1.175:5432` (VPN / peering / security group).
  Test: `psql -h 192.168.1.175 -U crm_app -d crmpulse_live -c "select 1"`.
- Security group: allow **3100** (or only the proxy's port) inbound; keep **8100 closed**.
- A DNS name and TLS certificate for the CRM (Entra sign-in needs HTTPS outside localhost).
- Entra app registration (see section 5).

## 2. Database (`crmpulse_live`)

The database already exists on 192.168.1.175 (owner `crm_app`) and holds:

- the schema from `db/run_all.sql` plus every `db/add_*.sql` (including the geography / region script),
- the Salesforce data: accounts, contacts, opportunities, line items, revenue terms and draft orders. **No leads.**
- derived Geography / Region on opportunities (from the Salesforce Region, else the legal entity),
- the BCT SALES sales organization (head: Amrinder Singh), visibility profiles `ALL-RECORDS` and `INDIA-GEO`, and the
  `ADMIN` corporate team (no members yet).

Rules:

- Schema changes arrive as idempotent `db/add_<change>.sql` scripts. **Hand them to the database owner**; the app
  never applies them.
- Take a backup before any change:
  `pg_dump -h 192.168.1.175 -U crm_app -Fc crmpulse_live > crmpulse_live-$(date +%F).dump`.
- To add leads later: extract the 2025-26 leads, import them, run the spam cleanup (`docs/SALESFORCE_IMPORT.md`).

## 3. Backend (port 8100)

```bash
sudo mkdir -p /opt/crmpulse /var/lib/crmpulse/documents
sudo chown -R $USER /opt/crmpulse /var/lib/crmpulse
cd /opt/crmpulse && git clone <repo url> . && git checkout <release branch or tag>

cd backend
python3.12 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp .env.example .env        # then edit as below
```

`backend/.env` (never commit; use fresh secrets, not the local-dev ones):

```
APP_NAME=CRMpulse
DATABASE_URL=postgresql+asyncpg://crm_app:<url-encoded password>@192.168.1.175:5432/crmpulse_live
API_KEY=<new random value>                        # must equal the frontend NEXT_PUBLIC_API_KEY
SESSION_SECRET=<new random value>
SESSION_TTL_MINUTES=480
SESSION_COOKIE_SECURE=true                        # HTTPS only
CORS_ORIGINS=https://<crm host>
FRONTEND_BASE_URL=https://<crm host>
AUTH_TYPE=entra
ENTRA_TENANT_ID=<tenant id>
ENTRA_CLIENT_ID=<client id>
ENTRA_CLIENT_SECRET=<client secret>
ENTRA_REDIRECT_URI=https://<crm host>/api/v1/auth/entra/callback
DOCUMENT_STORAGE_DIR=/var/lib/crmpulse/documents  # persistent disk, outside the release folder
ATTACHMENT_MAX_MB=20
ENABLE_SCHEDULER=true                             # on exactly ONE instance
NOTIFICATION_SCAN_HOUR=7
```

If users reach the app directly on port 3100 (no proxy on 443), use `https://<crm host>:3100` in the three URL
values instead. Special characters in the DB password must be URL-encoded (`#` is `%23`).

Generate secrets: `python3 -c "import secrets; print(secrets.token_urlsafe(48))"`.

Check it starts (then stop it; systemd runs it for real):

```bash
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8100
curl http://127.0.0.1:8100/docs
```

**Use one worker.** The notification scan runs inside the process; more workers or instances would scan twice.

## 4. Frontend (port 3100)

```bash
cd /opt/crmpulse/frontend
cp .env.example .env.local
```

`frontend/.env.local`:

```
NEXT_PUBLIC_API_KEY=<same value as the backend API_KEY>   # baked in at BUILD time
API_PROXY_TARGET=http://127.0.0.1:8100                    # read when the server starts
```

```bash
npm ci
npm run build
npm run start -- -p 3100        # same as: PORT=3100 npm run start
```

If you change `NEXT_PUBLIC_API_KEY`, rebuild. `API_PROXY_TARGET` only needs a restart.

## 5. Microsoft Entra

In the Entra app registration add a **Web** redirect URI exactly equal to `ENTRA_REDIRECT_URI`
(`https://<crm host>/api/v1/auth/entra/callback`). Without it sign-in fails.

Users are **pre-provisioned**: only people already in the `users` table can sign in (no auto-create). Their Entra
identity binds on first sign-in. Currently active: the 4 admins and the active Salesforce users. Add others in
Administration > Users.

## 6. Run it as services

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

`/etc/systemd/system/crmpulse-web.service`

```ini
[Unit]
Description=CRMpulse web (port 3100)
After=crmpulse-api.service

[Service]
User=crmpulse
WorkingDirectory=/opt/crmpulse/frontend
Environment=NODE_ENV=production
ExecStart=/usr/bin/npm run start -- -p 3100
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now crmpulse-api crmpulse-web
sudo systemctl status crmpulse-api crmpulse-web
journalctl -u crmpulse-api -f
```

(If the Project Governance server uses pm2 instead, run the same two commands under it.)

## 7. HTTPS proxy (nginx example)

```nginx
server {
    listen 443 ssl;
    server_name <crm host>;
    # ssl_certificate / ssl_certificate_key as for the Project Governance site

    client_max_body_size 25m;              # attachments (ATTACHMENT_MAX_MB=20)

    location / {
        proxy_pass http://127.0.0.1:3100;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

Only the frontend is proxied; Next forwards `/api/v1/*` to port 8100 itself.

## 8. Verify

1. `curl http://127.0.0.1:8100/docs` returns the API page.
2. `curl -I http://127.0.0.1:3100` returns 200 / 307.
3. Open `https://<crm host>`, sign in with Entra as an admin.
4. Opportunities list shows data; a region / geography appears on a migrated opportunity.
5. Upload a small attachment and confirm a file appears in `DOCUMENT_STORAGE_DIR`.

## 9. Updating a release

```bash
cd /opt/crmpulse && git fetch && git checkout <new tag>
cd backend && .venv/bin/pip install -r requirements.txt
# ask the DB owner to apply any new db/add_*.sql BEFORE restarting
sudo systemctl restart crmpulse-api
cd ../frontend && npm ci && npm run build && sudo systemctl restart crmpulse-web
```

Rollback: check out the previous tag, rebuild the frontend, restart both services. Restore the database from the
dump only if a schema change must be undone.

## 10. Troubleshooting

| Symptom | Likely cause |
|---|---|
| Entra sign-in loops or "redirect URI mismatch" | `ENTRA_REDIRECT_URI` differs from the Entra registration, or is not the frontend origin |
| Signed in but immediately logged out | `SESSION_COOKIE_SECURE=true` on plain HTTP, or `CORS_ORIGINS` / `FRONTEND_BASE_URL` not the browser's origin |
| 401 on every call | `NEXT_PUBLIC_API_KEY` differs from backend `API_KEY` (rebuild the frontend after fixing) |
| 502 / network error from the UI | backend not running on 8100, or `API_PROXY_TARGET` wrong |
| Backend fails at start with a connection timeout | instance cannot reach 192.168.1.175:5432 |
| "Not provisioned" at sign-in | the person is not in `users` (or is inactive) |
| A signed-in user sees no records | not placed in a sales organization and not in a corporate team: set up in Administration |
| Duplicate notifications | `ENABLE_SCHEDULER=true` on more than one instance |

## 11. Checklist

- [ ] DB reachable from EC2; backup taken
- [ ] `backend/.env` and `frontend/.env.local` written with new secrets; `API_KEY` matches
- [ ] Ports: 8100 on localhost only, 3100 (or the proxy) open
- [ ] Entra redirect URI registered; HTTPS in place; `SESSION_COOKIE_SECURE=true`
- [ ] `DOCUMENT_STORAGE_DIR` on persistent storage
- [ ] Both systemd services enabled and running
- [ ] Sign-in and data verified (section 8)
