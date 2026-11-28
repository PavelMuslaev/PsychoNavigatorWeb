from pathlib import Path

from pydantic import AnyHttpUrl, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_ignore_empty=True)

    api_base_url: AnyHttpUrl = "http://127.0.0.1:8000"
    web_origin: AnyHttpUrl = "http://127.0.0.1:8080"
    session_secret: SecretStr | None = None
    history_token: SecretStr | None = None
    telegram_client_id: str | None = None
    telegram_client_secret: SecretStr | None = None
    portrait_path: Path | None = None

    @field_validator("web_origin")
    @classmethod
    def validate_origin(cls, value: AnyHttpUrl) -> AnyHttpUrl:
        if value.path not in ("", "/") or any(
            (value.username, value.password, value.query, value.fragment)
        ):
            raise ValueError(
                "WEB_ORIGIN must contain only scheme, host and optional port"
            )
        if value.scheme != "https" and value.host not in (
            "localhost",
            "127.0.0.1",
            "[::1]",
        ):
            raise ValueError("WEB_ORIGIN requires HTTPS outside localhost")
        return value

    @model_validator(mode="after")
    def validate_history_config(self):
        values = (
            self.session_secret,
            self.history_token,
            self.telegram_client_id,
            self.telegram_client_secret,
        )
        if any(values) and not all(values):
            raise ValueError(
                "Configure SESSION_SECRET, HISTORY_TOKEN and both Telegram credentials together"
            )
        if self.session_secret and len(self.session_secret.get_secret_value()) < 32:
            raise ValueError("SESSION_SECRET must be at least 32 characters")
        return self

    @property
    def history_enabled(self) -> bool:
        return self.telegram_client_id is not None

    @property
    def origin(self) -> str:
        return str(self.web_origin).rstrip("/")
