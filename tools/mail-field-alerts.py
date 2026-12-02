"""Notify the project mailbox without reading field-card contents."""
import json
import os
import smtplib
import ssl
import sys
from email.message import EmailMessage
from urllib.request import Request, urlopen

MAILBOX = os.environ["FIELD_ALERT_MAILBOX"]
DB = "62baa265-fe05-4ec6-a713-c50353849323"
DESK = "https://github.com/NeoColumbus/Project-Columbus-review#field-review"


def sql(statement, params=()):
    account = os.environ["CLOUDFLARE_ACCOUNT_ID"]
    request = Request(
        f"https://api.cloudflare.com/client/v4/accounts/{account}/d1/database/{DB}/query",
        data=json.dumps({"sql": statement, "params": params}).encode(),
        headers={"Authorization": "Bearer " + os.environ["CLOUDFLARE_API_TOKEN"],
                 "Content-Type": "application/json"},
    )
    with urlopen(request, timeout=30) as response:
        data = json.load(response)
    if not data.get("success"):
        raise RuntimeError("Database query failed")
    return data["result"][0]["results"]


def main():
    # A reservation before delivery prevents double sends after uncertain SMTP replies.
    # A failed attempt stays held for manual reconciliation, not automatic replay.
    sql("CREATE TABLE IF NOT EXISTS field_mail_receipts (id TEXT PRIMARY KEY, reserved_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, state TEXT NOT NULL DEFAULT 'reserved')")
    sql("DELETE FROM field_mail_receipts WHERE reserved_at < datetime('now','-31 days')")
    rows = sql("""SELECT s.id FROM submissions s LEFT JOIN field_mail_receipts m ON m.id=s.id
        WHERE m.id IS NULL AND s.created_at >= ? AND s.status IN ('candidate','quarantine')
        AND COALESCE(json_extract(s.report,'$.source.asset'),'') != 'deployment-check-2026-09-24'
        ORDER BY s.created_at,s.id LIMIT 30""", [os.environ["FIELD_ALERT_START"]])
    if not rows:
        print("No new cards awaiting notification.")
        return
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, context=ssl.create_default_context(), timeout=30) as smtp:
        smtp.login(MAILBOX, os.environ["FIELD_ALERT_APP_PASSWORD"])
        for row in rows:
            if not sql("INSERT OR IGNORE INTO field_mail_receipts(id) VALUES (?) RETURNING id", [row["id"]]):
                continue
            message = EmailMessage()
            message["From"] = message["To"] = MAILBOX
            message["Subject"] = "Full City Columbus: new field card awaiting review"
            message.set_content("A new field card is waiting in private review.\n\nOpen the review desk:\n" + DESK)
            smtp.send_message(message)
            sql("UPDATE field_mail_receipts SET state='sent' WHERE id=?", [row["id"]])
    print("New card notifications processed.")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        sys.exit("Field alert failed: " + type(exc).__name__ + ". Check mail configuration and held reservations before retrying.")
