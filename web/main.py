from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from secrets import token_urlsafe
from typing import Annotated
from uuid import UUID

import httpx
from authlib.integrations.base_client import OAuthError
from authlib.integrations.starlette_client import OAuth
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from joserfc.errors import JoseError
from pydantic import BaseModel, ConfigDict, Field
from starlette.middleware.sessions import SessionMiddleware
from starlette.responses import FileResponse, JSONResponse, RedirectResponse, Response
from starlette.staticfiles import StaticFiles

from web.config import Settings

STATIC = Path(__file__).with_name("static")
TELEGRAM_ISSUER = "https://oauth.telegram.org"


class Answer(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    question_id: int = Field(ge=1)
    value: int = Field(ge=1)


class Submission(BaseModel):
    model_config = ConfigDict(extra="forbid")
    answers: list[Answer] = Field(min_length=1, max_length=200)


BrowserWrite = Annotated[str | None, Header(alias="X-PsychoNavigator")]


def create_app(settings: Settings | None = None) -> FastAPI:
    config = settings or Settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        async with httpx.AsyncClient(
            base_url=str(config.api_base_url), timeout=5.0, follow_redirects=False
        ) as api:
            app.state.api = api
            yield

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(
        SessionMiddleware,
        secret_key=config.session_secret.get_secret_value()
        if config.session_secret
        else token_urlsafe(48),
        session_cookie="psychonavigator_session",
        same_site="lax",
        https_only=config.web_origin.scheme == "https",
        max_age=8 * 60 * 60,
    )

    oauth = OAuth()
    if config.history_enabled:
        oauth.register(
            "telegram",
            client_id=config.telegram_client_id,
            client_secret=config.telegram_client_secret.get_secret_value(),
            server_metadata_url=f"{TELEGRAM_ISSUER}/.well-known/openid-configuration",
            client_kwargs={
                "scope": "openid profile",
                "code_challenge_method": "S256",
                "timeout": 5.0,
            },
        )

    def require_browser_write(
        request: Request, x_psychonavigator: BrowserWrite = None
    ) -> None:
        # A cross-site form cannot add this header, and the app grants no CORS access.
        if (
            x_psychonavigator != "web"
            or request.headers.get("origin", config.origin) != config.origin
        ):
            raise HTTPException(403, "Запрос отклонён")

    def owner(request: Request) -> int:
        if not config.history_enabled:
            raise HTTPException(503, "Вход через Telegram ещё не настроен")
        telegram_id = request.session.get("telegram_id")
        if type(telegram_id) is not int or telegram_id <= 0:
            raise HTTPException(401, "Войдите через Telegram")
        return telegram_id

    Owner = Annotated[int, Depends(owner)]

    async def upstream(
        request: Request,
        method: str,
        path: str,
        *,
        body: Submission | None = None,
        params: dict[str, int] | None = None,
        history: bool = False,
    ) -> Response:
        headers = (
            {"Authorization": f"Bearer {config.history_token.get_secret_value()}"}
            if history
            else {}
        )
        kwargs = {"json": body.model_dump()} if body is not None else {}
        try:
            result = await request.app.state.api.request(
                method, path, params=params, headers=headers, **kwargs
            )
        except httpx.RequestError as error:
            raise HTTPException(503, "Сервис временно недоступен") from error

        if result.status_code == 204:
            return Response(status_code=204)
        if result.status_code in (404, 409, 422, 501):
            raise HTTPException(result.status_code, "Запрос не удалось выполнить")
        if result.status_code != 200:
            raise HTTPException(502, "Сервис временно недоступен")
        try:
            return JSONResponse(result.json())
        except ValueError as error:
            raise HTTPException(502, "Некорректный ответ сервиса") from error

    @app.middleware("http")
    async def response_headers(request: Request, call_next):
        response = await call_next(request)
        if not request.url.path.startswith("/static/"):
            response.headers["Cache-Control"] = "no-store"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    @app.get("/")
    async def home():
        return FileResponse(STATIC / "index.html", media_type="text/html")

    @app.get("/portrait.jpg")
    async def portrait():
        if not config.portrait_path or not config.portrait_path.is_file():
            raise HTTPException(404)
        return FileResponse(config.portrait_path, media_type="image/jpeg")

    @app.get("/api/session")
    async def session(request: Request):
        return {
            "history_enabled": config.history_enabled,
            "signed_in": config.history_enabled and "telegram_id" in request.session,
            "portrait_available": bool(
                config.portrait_path and config.portrait_path.is_file()
            ),
        }

    @app.get("/auth/login")
    async def login(request: Request):
        if not config.history_enabled:
            raise HTTPException(503, "Вход через Telegram ещё не настроен")
        try:
            return await oauth.telegram.authorize_redirect(
                request, f"{config.origin}/auth/callback"
            )
        except OAuthError, httpx.HTTPError, RuntimeError, ValueError:
            return RedirectResponse("/#history/login-error", status_code=303)

    @app.get("/auth/callback")
    async def callback(request: Request):
        if not config.history_enabled:
            raise HTTPException(503, "Вход через Telegram ещё не настроен")
        try:
            token = await oauth.telegram.authorize_access_token(
                request,
                claims_options={
                    "iss": {"essential": True, "values": [TELEGRAM_ISSUER]}
                },
                leeway=30,
            )
            claims = token["userinfo"]
            telegram_id = claims["id"]
            if type(telegram_id) is not int or not 0 < telegram_id < 2**63:
                raise ValueError("Invalid Telegram user ID")
        except (
            OAuthError,
            JoseError,
            httpx.HTTPError,
            KeyError,
            RuntimeError,
            TypeError,
            ValueError,
        ):
            return RedirectResponse("/#history/login-error", status_code=303)
        request.session.clear()
        request.session["telegram_id"] = telegram_id
        return RedirectResponse("/#history", status_code=303)

    @app.post("/auth/logout", dependencies=[Depends(require_browser_write)])
    async def logout(request: Request):
        request.session.clear()
        return Response(status_code=204)

    @app.get("/api/tests")
    async def tests(request: Request):
        return await upstream(request, "GET", "/tests")

    @app.get("/api/tests/{test_id}")
    async def questionnaire(request: Request, test_id: int):
        return await upstream(request, "GET", f"/tests/{test_id}")

    @app.post(
        "/api/tests/{test_id}/results", dependencies=[Depends(require_browser_write)]
    )
    async def score(request: Request, test_id: int, body: Submission):
        return await upstream(request, "POST", f"/tests/{test_id}/results", body=body)

    @app.get("/api/history")
    async def history(
        request: Request, telegram_id: Owner, offset: Annotated[int, Query(ge=0)] = 0
    ):
        return await upstream(
            request,
            "GET",
            f"/users/{telegram_id}/attempts",
            params={"limit": 11, "offset": offset},
            history=True,
        )

    @app.get("/api/history/{attempt_id}")
    async def attempt(request: Request, telegram_id: Owner, attempt_id: UUID):
        return await upstream(
            request, "GET", f"/users/{telegram_id}/attempts/{attempt_id}", history=True
        )

    @app.post(
        "/api/history/{attempt_id}", dependencies=[Depends(require_browser_write)]
    )
    async def save(
        request: Request,
        telegram_id: Owner,
        attempt_id: UUID,
        body: Submission,
        test_id: Annotated[int, Query(ge=1)],
    ):
        return await upstream(
            request,
            "POST",
            f"/users/{telegram_id}/attempts/{attempt_id}",
            params={"test_id": test_id},
            body=body,
            history=True,
        )

    @app.delete(
        "/api/history/{attempt_id}", dependencies=[Depends(require_browser_write)]
    )
    async def delete(request: Request, telegram_id: Owner, attempt_id: UUID):
        return await upstream(
            request,
            "DELETE",
            f"/users/{telegram_id}/attempts/{attempt_id}",
            history=True,
        )

    app.mount("/static", StaticFiles(directory=STATIC), name="static")
    return app
