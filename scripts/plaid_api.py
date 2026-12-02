"""Minimal Plaid client (stdlib only) + local storage of linked items.

Access tokens live in data/plaid/items.json (mode 600, git-ignored); they never leave this machine
except in requests to Plaid itself.
"""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from pathlib import Path

from envfile import ROOT, load_env

load_env()
DATA = Path(os.environ.get("PECUNIA_DATA", ROOT / "data"))
ITEMS = DATA / "plaid" / "items.json"
HOSTS = {"sandbox": "https://sandbox.plaid.com", "production": "https://production.plaid.com"}


class PlaidError(Exception):
    def __init__(self, body: dict):
        self.code = body.get("error_code", "UNKNOWN")
        self.body = body
        super().__init__(f"{self.code}: {body.get('display_message') or body.get('error_message')}")


def creds(env: str) -> tuple[str, str]:
    cid = os.environ.get("PLAID_CLIENT_ID")
    secret = os.environ.get("PLAID_SANDBOX_SECRET") if env == "sandbox" else os.environ.get("PLAID_SECRET")
    if env == "sandbox" and not secret:
        secret = os.environ.get("PLAID_SECRET")
    if not cid or not secret:
        raise SystemExit(f"Plaid {env} credentials missing: set PLAID_CLIENT_ID and the {env} secret in .env")
    return cid, secret


def call(env: str, path: str, body: dict) -> dict:
    cid, secret = creds(env)
    req = urllib.request.Request(HOSTS[env] + path, data=json.dumps({"client_id": cid, "secret": secret, **body}).encode(),
                                 headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        raise PlaidError(json.load(e)) from None


def load_items() -> list[dict]:
    return json.loads(ITEMS.read_text()) if ITEMS.exists() else []


def save_items(items: list[dict]) -> None:
    ITEMS.parent.mkdir(parents=True, exist_ok=True)
    tmp = ITEMS.with_suffix(".tmp")
    tmp.write_text(json.dumps(items, indent=1))
    os.chmod(tmp, 0o600)
    tmp.replace(ITEMS)
