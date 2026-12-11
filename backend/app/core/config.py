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

    @property
    def entra_authority(self) -> str:
        return f"https://login.microsoftonline.com/{self.entra_tenant_id}"

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


settings = Settings()
