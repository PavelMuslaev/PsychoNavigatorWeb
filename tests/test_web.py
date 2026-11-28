from time import time
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import httpx
import pytest
from authlib.integrations.starlette_client.apps import StarletteOAuth2App
from fastapi.testclient import TestClient
from joserfc import jwt
from joserfc.jwk import RSAKey

from web.config import Settings
from web.main import TELEGRAM_ISSUER, create_app

BASE = "https://web.example"
WRITE = {"X-PsychoNavigator": "web", "Origin": BASE}


@pytest.fixture
def config():
    return Settings(
        api_base_url="https://api.example",
        web_origin=BASE,
        session_secret="s" * 40,
        history_token="test-history-key",
        telegram_client_id="900",
        telegram_client_secret="test-client-secret",
    )


def authorize(
    client, monkeypatch, *, telegram_id=321, claims_override=None, bad_state=False
):
    signing_key = RSAKey.generate_key(2048, parameters={"kid": "test"})
    metadata = {
        "issuer": TELEGRAM_ISSUER,
        "authorization_endpoint": TELEGRAM_ISSUER + "/auth",
        "token_endpoint": TELEGRAM_ISSUER + "/token",
        "jwks": {"keys": [signing_key.as_dict(private=False)]},
    }
    token_requests = []

    async def load_metadata(self):
        return metadata

    async def fetch_token(self, **params):
        token_requests.append(params)
        token = jwt.encode(
            {"alg": "RS256", "kid": "test"},
            {
                "iss": TELEGRAM_ISSUER,
                "aud": "900",
                "sub": "other-oidc-subject",
                "id": telegram_id,
                "iat": int(time()),
                "exp": int(time()) + 120,
                "nonce": query["nonce"][0],
                **(claims_override or {}),
            },
            signing_key,
        )
        return {"id_token": token}

    monkeypatch.setattr(StarletteOAuth2App, "load_server_metadata", load_metadata)
    monkeypatch.setattr(StarletteOAuth2App, "fetch_access_token", fetch_token)
    response = client.get("/auth/login", follow_redirects=False)
    query = parse_qs(urlsplit(response.headers["location"]).query)
    assert query["code_challenge_method"] == ["S256"]
    assert query["scope"] == ["openid profile"]
    assert query["redirect_uri"] == [BASE + "/auth/callback"]
    response = client.get(
        "/auth/callback",
        params={
            "state": "invalid" if bad_state else query["state"][0],
            "code": "login-code",
        },
        follow_redirects=False,
    )
    if bad_state:
        assert not token_requests
    else:
        assert token_requests[0]["code_verifier"]
    return response


def test_public_tests_do_not_need_login(config):
    async def upstream(request):
        assert request.headers.get("authorization") is None
        if request.method == "GET":
            assert request.url.path == "/tests/2"
            return httpx.Response(200, json={"questions": [{"id": 51}]})
        assert request.url.path == "/tests/2/results"
        assert request.content == b'{"answers":[{"question_id":51,"value":1}]}'
        return httpx.Response(200, json={"test_id": 2, "control": 3})

    app = create_app(config)
    with TestClient(app, base_url=BASE) as client:
        app.state.api = httpx.AsyncClient(
            base_url=str(config.api_base_url), transport=httpx.MockTransport(upstream)
        )
        assert client.get("/api/tests/2").json() == {"questions": [{"id": 51}]}
        response = client.post(
            "/api/tests/2/results",
            headers=WRITE,
            json={"answers": [{"question_id": 51, "value": 1}]},
        )
        assert response.json() == {"test_id": 2, "control": 3}
        assert client.get("/api/session").json() == {
            "history_enabled": True,
            "signed_in": False,
            "portrait_available": False,
        }
        client.portal.call(app.state.api.aclose)


def test_history_uses_verified_telegram_id(config, monkeypatch):
    attempt_id = uuid4()
    received = []

    async def upstream(request):
        assert request.headers["authorization"] == "Bearer test-history-key"
        assert request.url.path.startswith("/users/321/attempts")
        received.append((request.method, request.url.path))
        if request.url.path.endswith("/attempts"):
            assert request.url.params == httpx.QueryParams({"limit": 11, "offset": 10})
            return httpx.Response(200, json=[])
        assert request.url.path.endswith(str(attempt_id))
        if request.method == "POST":
            assert request.url.params["test_id"] == "2"
        return (
            httpx.Response(204)
            if request.method == "DELETE"
            else httpx.Response(200, json={})
        )

    app = create_app(config)
    with TestClient(app, base_url=BASE) as client:
        app.state.api = httpx.AsyncClient(
            base_url=str(config.api_base_url), transport=httpx.MockTransport(upstream)
        )
        path = f"/api/history/{attempt_id}"
        assert client.get(path).status_code == 401
        response = authorize(client, monkeypatch)
        assert response.headers["location"] == "/#history"
        assert "httponly" in response.headers["set-cookie"].lower()
        assert "secure" in response.headers["set-cookie"].lower()
        assert client.get("/api/history?offset=10&telegram_id=555").json() == []
        assert client.get(path).status_code == 200
        assert (
            client.post(
                path + "?test_id=2",
                headers=WRITE,
                json={"answers": [{"question_id": 1, "value": 1}]},
            ).status_code
            == 200
        )
        assert client.delete(path).status_code == 403
        hostile = {**WRITE, "Origin": "https://other.example"}
        assert client.delete(path, headers=hostile).status_code == 403
        response = client.delete(path, headers=WRITE)
        assert response.status_code == 204
        assert response.headers["Cache-Control"] == "no-store"
        assert client.post("/auth/logout", headers=WRITE).status_code == 204
        assert client.get(path).status_code == 401
        assert [method for method, _ in received] == ["GET", "GET", "POST", "DELETE"]
        client.portal.call(app.state.api.aclose)


@pytest.mark.parametrize(
    "override,bad_state",
    [
        ({"aud": "different-client"}, False),
        ({"iss": "https://other.example"}, False),
        ({"nonce": "another-session"}, False),
        ({"exp": 1}, False),
        ({}, True),
    ],
)
def test_invalid_telegram_login_does_not_establish_session(
    config, monkeypatch, override, bad_state
):
    with TestClient(create_app(config), base_url=BASE) as client:
        response = authorize(
            client, monkeypatch, claims_override=override, bad_state=bad_state
        )
        assert response.headers["location"] == "/#history/login-error"
        assert client.get("/api/history").status_code == 401


def test_history_unavailable_without_configuration():
    with TestClient(create_app(Settings())) as client:
        assert client.get("/api/session").json()["history_enabled"] is False
        assert client.get("/api/history").status_code == 503
        assert client.get("/auth/login").status_code == 503
