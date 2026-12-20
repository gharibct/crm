from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "CRMpulse"
    # Port/host used by `python -m scripts.run` (uvicorn has no config file of its own).
    port: int = 8100
    host: str = "127.0.0.1"
    database_url: str = "postgresql+asyncpg://postgres:postgres@localhost:5432/app_framework"
    api_key: str = "change-me-local-dev-key"
    cors_origins: str = "http://localhost:3100"
    document_storage_dir: str = "./storage/documents"
    attachment_max_mb: int = 20
    # Hand-formatted Excel import templates ("<slug>-template.xlsx"); a screen
    # falls back to its auto-generated template when the file is absent.
    import_template_dir: str = "./import_templates"

    # "no_password" (dev-only identifier lookup), "password" (identifier + a
    # local scrypt-hashed password, see app/core/security.py), or "entra"
    # (Microsoft Entra ID OIDC SSO).
    auth_type: str = "no_password"
    session_secret: str = "change-me-session-secret"
    session_ttl_minutes: int = 480
    # False on plain-HTTP internal envs; set True once served over HTTPS.
    session_cookie_secure: bool = False
    frontend_base_url: str = "http://localhost:3100"

    # Background notification scans. The APScheduler job runs from main.py's
    # lifespan, which httpx.ASGITransport does not fire, so this is effectively
    # off under pytest. Only one running instance may scan.
    enable_scheduler: bool = True
    notification_scan_hour: int = 7  # local server hour for the daily run

    # Sales Insights keeps the loaded deals in memory this long (0 = off). Changes saved in the app clear it at
    # once; this only bounds how long changes made outside it (import scripts, SQL) take to show.
    analysis_cache_minutes: int = 240

    # Only required when auth_type=entra.
    entra_tenant_id: str = ""
    entra_client_id: str = ""
    entra_client_secret: str = ""
    entra_redirect_uri: str = ""

    # Ask CRMpulse, the AI assistant (docs/AI_ASSISTANT.md). Off unless AI_ENABLED; the Administration toggle and the
    # assistant.ask permission must also allow it. The LLM only routes the question: it never receives CRM data.
    ai_enabled: bool = False
    ai_provider: str = "openai_compat"  # schemas.enums.AiProvider: openai_compat | anthropic | stub
    ai_base_url: str = "http://localhost:8000/v1"
    ai_api_key: str = ""  # never returned by any endpoint
    ai_model: str = "Qwen/Qwen2.5-7B-Instruct"
    ai_output_mode: str = "json_schema"  # schemas.enums.AiOutputMode: json_schema | tools (anthropic: always tools)
    ai_timeout_seconds: float = 20
    ai_max_question_chars: int = 500
    ai_rate_limit_per_minute: int = 10
    ai_log_questions: bool = True  # false: the query log keeps type / params / status, not the question text

    # CRMpulse MCP server, the Claude connector (docs/MCP_SERVER.md). Read-only, but tool results (CRM figures and
    # records) go to Claude, so it stays off until management approves. MCP_ENABLED=false: nothing is mounted (404).
    # The Administration switch and the assistant.mcp permission must also allow it.
    mcp_enabled: bool = False
    mcp_public_base_url: str = "http://localhost:8100"  # exact public origin: resource = {base}/mcp, issuer = {base}
    mcp_environment_label: str = "TEST"  # shown on the consent page and told to Claude; "LIVE" for real data
    mcp_access_token_minutes: int = 60
    mcp_refresh_token_days: int = 30
    mcp_max_rows: int = 50  # hard cap on rows any record tool returns per call
    mcp_include_contact_details: bool = False  # contact email / phone are never returned unless true
    mcp_rate_limit_per_minute: int = 60  # tool calls per user
    mcp_allowed_redirect_hosts: str = "claude.ai,localhost,127.0.0.1"

    # AI agents (docs/AI_AGENTS.md): the capture agent (drafts records from text, saves only after the user confirms)
    # and the weekly review agent (read-only). CRM text goes to the model, so everything is off until management
    # approves. The Administration switches and the agent.* permissions must also allow them.
    agents_enabled: bool = False
    agent_provider: str = "openai_compat"  # schemas.enums.AgentProvider: openai_compat | anthropic
    agent_base_url: str = "http://localhost:8000/v1"
    agent_api_key: str = ""  # never returned by any endpoint
    agent_model: str = ""  # needs reliable tool calling; choose it with scripts/agent_eval.py
    agent_timeout_seconds: float = 60
    agent_max_tool_calls: int = 15  # per run
    agent_max_turns: int = 10  # user messages per capture conversation
    agent_draft_ttl_days: int = 7
    agent_log_text: bool = True  # false: conversations keep the draft and metadata, not the message text

    # The assistant's mailbox (Microsoft Graph, docs/AI_AGENTS.md 6.6). Polled only with AGENTS_ENABLED.
    mail_enabled: bool = False
    mail_tenant_id: str = ""
    mail_client_id: str = ""
    mail_client_secret: str = ""
    mail_mailbox: str = ""
    mail_poll_seconds: int = 60
    mail_allowed_domains: str = ""  # comma-separated; empty = nobody is accepted
    mail_max_body_chars: int = 20000

    # Weekly review schedule, server-local time (one scheduler instance).
    review_day: str = "mon"
    review_hour: int = 6
    review_max_deals_per_owner: int = 30

    @property
    def mail_domain_list(self) -> list[str]:
        return [d.strip().lower().lstrip("@") for d in self.mail_allowed_domains.split(",") if d.strip()]

    @property
    def mcp_base_url(self) -> str:
        return self.mcp_public_base_url.strip().rstrip("/")

    @property
    def mcp_resource_url(self) -> str:
        """The OAuth resource identifier: exactly the URL Claude connects to."""
        return f"{self.mcp_base_url}/mcp"

    @property
    def mcp_redirect_host_list(self) -> list[str]:
        return [host.strip().lower() for host in self.mcp_allowed_redirect_hosts.split(",") if host.strip()]

    @property
    def entra_authority(self) -> str:
        return f"https://login.microsoftonline.com/{self.entra_tenant_id}"

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


settings = Settings()
