"""Pull new/changed/removed card transactions from Plaid into data/spending.db (SQLite).

Uses /transactions/sync with a saved cursor per item, so each run only fetches what changed.
Read-only toward your banks: Plaid's transactions product cannot move money.

Usage:
  uv run python scripts/fetch_transactions.py              # sync every linked item
  uv run python scripts/fetch_transactions.py --sandbox-link [ins_109508]
      create a Plaid Sandbox item (fake bank, user_transactions_dynamic) for testing
"""
from __future__ import annotations

import json
import sqlite3
import sys
import time
from datetime import datetime, timezone

from plaid_api import DATA, PlaidError, call, load_items, save_items

DB = DATA / "spending.db"
SCHEMA = """
create table if not exists items (item_id text primary key, institution text, cursor text, last_sync text, status text);
create table if not exists accounts (account_id text primary key, item_id text, institution text, name text,
  official_name text, mask text, type text, subtype text, balance_current real, balance_limit real);
create table if not exists transactions (transaction_id text primary key, item_id text, account_id text,
  date text, authorized_date text, name text, merchant_name text, amount real, currency text, pending integer,
  pending_transaction_id text, pfc_primary text, pfc_detailed text, pfc_confidence text, channel text,
  logo_url text, website text, raw text);
create index if not exists tx_date on transactions(date);
"""


def connect() -> sqlite3.Connection:
    DB.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB)
    db.executescript(SCHEMA)
    return db


def upsert(db: sqlite3.Connection, item_id: str, t: dict) -> None:
    pfc = t.get("personal_finance_category") or {}
    db.execute("insert or replace into transactions values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", (
        t["transaction_id"], item_id, t["account_id"], t["date"], t.get("authorized_date"), t.get("name"),
        t.get("merchant_name"), t["amount"], t.get("iso_currency_code") or t.get("unofficial_currency_code"),
        int(bool(t.get("pending"))), t.get("pending_transaction_id"), pfc.get("primary"), pfc.get("detailed"),
        pfc.get("confidence_level"), t.get("payment_channel"), t.get("logo_url"), t.get("website"), json.dumps(t)))


def sync_item(db: sqlite3.Connection, item: dict) -> dict:
    iid, env = item["item_id"], item.get("env", "production")
    row = db.execute("select cursor from items where item_id=?", (iid,)).fetchone()
    start = row[0] if row else None
    for _ in range(3):
        cursor, added, modified, removed, accounts, status, restarted = start, [], [], [], {}, None, False
        while True:
            body = {"access_token": item["access_token"], "count": 500, "options": {"include_personal_finance_category": True}}
            if cursor:
                body["cursor"] = cursor
            try:
                r = call(env, "/transactions/sync", body)
            except PlaidError as e:
                if e.code != "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION":
                    raise
                restarted = True  # data changed mid-pagination: restart from the last committed cursor
                break
            added += r["added"]; modified += r["modified"]; removed += r["removed"]
            for a in r.get("accounts") or []:  # only accounts with transactions on this page
                accounts[a["account_id"]] = a
            status = r.get("transactions_update_status")
            cursor = r["next_cursor"]
            if not r["has_more"]:
                break
        if not restarted:
            break
        time.sleep(2)
    else:
        raise RuntimeError("Plaid kept updating during the sync; try again shortly")
    try:  # the full card list (and balances), including cards with no new transactions
        for a in call(env, "/accounts/get", {"access_token": item["access_token"]})["accounts"]:
            accounts[a["account_id"]] = a
    except PlaidError as e:
        print(f"  (couldn't refresh the card list: {e})")
    with db:  # one transaction: rows + cursor commit together
        for t in added + modified:
            upsert(db, iid, t)
        for t in removed:
            db.execute("delete from transactions where transaction_id=?", (t["transaction_id"],))
        for a in accounts.values():
            b = a.get("balances") or {}
            db.execute("insert or replace into accounts values (?,?,?,?,?,?,?,?,?,?)", (
                a["account_id"], iid, item.get("institution"), a.get("name"), a.get("official_name"), a.get("mask"),
                a.get("type"), a.get("subtype"), b.get("current"), b.get("limit")))
        db.execute("insert or replace into items values (?,?,?,?,?)",
                   (iid, item.get("institution"), cursor, datetime.now(timezone.utc).isoformat(timespec="seconds"), status))
    return {"added": len(added), "modified": len(modified), "removed": len(removed), "status": status}


def sandbox_link(institution: str = "ins_109508") -> None:
    pt = call("sandbox", "/sandbox/public_token/create", {
        "institution_id": institution, "initial_products": ["transactions"],
        "options": {"override_username": "user_transactions_dynamic", "override_password": "pass_good"}})
    ex = call("sandbox", "/item/public_token/exchange", {"public_token": pt["public_token"]})
    items = load_items()
    items.append({"item_id": ex["item_id"], "access_token": ex["access_token"], "env": "sandbox",
                  "institution": f"Sandbox ({institution})", "institution_id": institution,
                  "created": datetime.now(timezone.utc).isoformat(timespec="seconds")})
    save_items(items)
    print(f"linked sandbox item {ex['item_id']}")


def main() -> int:
    if "--sandbox-link" in sys.argv:
        i = sys.argv.index("--sandbox-link")
        sandbox_link(*(sys.argv[i + 1:i + 2] or []))
    items = load_items()
    if not items and not DB.exists():
        print("No linked cards yet: connect one on the Spending page.")
        return 0
    db = connect()
    live = {i["item_id"] for i in items}
    with db:  # forget cards that were disconnected
        for (iid,) in db.execute("select item_id from items").fetchall():
            if iid not in live:
                for t in ("transactions", "accounts", "items"):
                    db.execute(f"delete from {t} where item_id=?", (iid,))
    failed = 0
    for item in items:
        try:
            r = sync_item(db, item)
            note = " (Plaid is still preparing history: sync again in a few minutes)" if r["status"] == "NOT_READY" else ""
            print(f"{item.get('institution')}: +{r['added']} new, {r['modified']} updated, {r['removed']} removed{note}")
        except PlaidError as e:
            failed += 1
            hint = " → reconnect this card on the Spending page" if e.code in ("ITEM_LOGIN_REQUIRED", "PENDING_EXPIRATION") else ""
            print(f"{item.get('institution')}: {e}{hint}")
            with db:
                db.execute("insert into items(item_id, institution, status) values (?,?,?) on conflict(item_id) do update set status=excluded.status",
                           (item["item_id"], item.get("institution"), e.code))
    n = db.execute("select count(*) from transactions").fetchone()[0]
    print(f"{n} transactions stored in {DB.name}")
    return 1 if items and failed == len(items) else 0


if __name__ == "__main__":
    sys.exit(main())
