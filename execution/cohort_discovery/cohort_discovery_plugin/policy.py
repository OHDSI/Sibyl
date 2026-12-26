"""Validate already-obfuscated Bunny output before a site releases it."""

import base64
import csv
import hashlib
import io
import json
import os
import re
import sqlite3
from pathlib import Path
from urllib.request import urlopen
from uuid import UUID


def check_enabled():
    if os.getenv("SIBYL_DISCOVERY_ENABLED") != "true":
        raise ValueError("Site discovery is disabled")
    deployment = UUID(os.environ["SIBYL_DEPLOYMENT_ID"])
    url = os.environ["PREFECT_API_URL"].rstrip("/") + "/deployments/" + str(deployment)
    with urlopen(url, timeout=8) as response:
        info = json.load(response)
    if (
        info.get("paused") is not False
        or info["name"]
        != os.environ["SIBYL_SITE_ID"] + "-" + os.environ["COLLECTION_ID"]
    ):
        raise ValueError("Collection is not scheduled")


def validate_result(result, threshold, rounding):
    if threshold < 1 or rounding < 1 or result.get("status") != "ok":
        raise ValueError("Invalid disclosure settings or unsuccessful task")

    def check(count):
        if type(count) is not int or (
            count != 0 and (count < threshold or count % rounding)
        ):
            raise ValueError("Count does not meet site policy")

    payload = result["queryResult"]
    files = payload.get("files", [])
    if not files:
        check(payload["count"])
        return
    # The pinned GENERIC solver appends a metadata file. Never release
    # arbitrary host metadata, extra columns, or additional attachments.
    if (
        len(files) == 2
        and files[0]["file_name"] == "code.distribution"
        and files[1]["file_name"] == "metadata.bcos"
    ):
        expected = (
            "BIOBANK\tPROTOCOL\tOS\tBCLINK\tDATAMODEL\tROUNDING\tTHRESHOLD\n"
            + result["collection_id"]
            + "\tBunny\t\t1.7.0\tOMOP\t0\t0"
        )
        if base64.b64decode(files[1]["file_data"], validate=True) != expected.encode():
            raise ValueError("Unexpected distribution metadata")
        files = files[:1]
    if len(files) != 1:
        raise ValueError("Unexpected result attachments")
    for item in files:
        if item["file_name"] not in ("code.distribution", "demographics.distribution"):
            raise ValueError("Unexpected distribution")
        tsv = base64.b64decode(item["file_data"], validate=True).decode("utf-8")
        rows = csv.reader(io.StringIO(tsv), delimiter="\t")
        header = next(rows, [])
        if header.count("COUNT") != 1:
            raise ValueError("Missing count column")
        index = header.index("COUNT")
        for row in rows:
            if len(row) != len(header):
                raise ValueError("Malformed distribution")
            check(int(row[index]))
            if "ALTERNATIVES" in header:
                if header.count("ALTERNATIVES") != 1:
                    raise ValueError("Ambiguous distribution")
                for alternative in (
                    row[header.index("ALTERNATIVES")].strip("^").split("^")
                ):
                    if alternative:
                        label, count = alternative.split("|")
                        if not label:
                            raise ValueError("Invalid distribution alternative")
                        check(int(count))


def poll_once(client, task_api, execute, db, settings, modifiers):
    check_enabled()
    response = client.get(endpoint=task_api.polling_endpoint)
    if response.status_code == 204:
        return []
    if response.status_code != 200:
        raise RuntimeError("Relay poll failed")
    task = response.json()
    task_id = task["uuid"]
    collection = os.environ["COLLECTION_ID"]
    if not re.fullmatch("[A-Za-z0-9_-]{1,128}", task_id):
        raise ValueError("Invalid Relay identifier")
    key = hashlib.sha256(json.dumps([collection, task_id]).encode()).hexdigest()
    ledger = Path(os.environ["SIBYL_DISCOVERY_LEDGER"])
    with sqlite3.connect(ledger, timeout=10) as conn:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS deliveries (id TEXT PRIMARY KEY, state TEXT NOT NULL)"
        )
        row = conn.execute("SELECT state FROM deliveries WHERE id=?", (key,)).fetchone()
        if row:
            if row[0] == "delivered":
                return []
            raise RuntimeError("Uncertain Relay delivery requires reconciliation")
        data = execute(task, modifiers, db, settings).to_dict()
        if data["uuid"] != task_id or data["collection_id"] != collection:
            raise ValueError("Mismatched Relay response")
        validate_result(data, modifiers[0]["threshold"], modifiers[1]["nearest"])
        check_enabled()
        # Commit before sending. A timeout cannot safely be retried without a receipt.
        conn.execute("INSERT INTO deliveries VALUES (?, 'pending')", (key,))
        conn.commit()
        result = client.post(endpoint=f"task/result/{task_id}/{collection}", data=data)
        if not 200 <= result.status_code < 300:
            raise RuntimeError("Relay delivery unconfirmed")
        conn.execute("UPDATE deliveries SET state='delivered' WHERE id=?", (key,))
    return [
        dict(
            analysis=task.get("analysis"),
            code=task.get("code"),
            count=data["queryResult"].get("count"),
        )
    ]
