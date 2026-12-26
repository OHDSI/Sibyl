"""Exercise the pinned Bunny child on the 100-person PostgreSQL fixture.

Run with Bunny's Python 3.13. Only the loopback Relay and deployment are stubs.
"""

import base64
import json
import os
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

task = {
    "task_id": "fixture",
    "project": "project",
    "owner": "owner",
    "collection": "site",
    "protocol_version": "v2",
    "char_salt": "salt",
    "uuid": "fixture",
    "cohort": {
        "groups_oper": "OR",
        "groups": [
            {
                "rules_oper": "AND",
                "rules": [
                    {
                        "varname": "OMOP",
                        "varcat": "Person",
                        "type": "TEXT",
                        "oper": "=",
                        "value": str(value),
                    }
                ],
            }
            for value in [8507, 8532]
        ],
    },
}
posts = []


class Stub(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        data = (
            {"paused": False, "name": "local-site"}
            if "/deployments/" in self.path
            else task
        )
        self.wfile.write(json.dumps(data).encode())

    def do_POST(self):
        posts.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
        self.send_response(200)
        self.end_headers()


with (
    tempfile.TemporaryDirectory() as tmp,
    ThreadingHTTPServer(("127.0.0.1", 0), Stub) as server,
):
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}"
    import duckdb

    database = str(Path(tmp) / "fixture.duckdb")
    with duckdb.connect(database) as connection:
        for name in ("synthetic.sql", "discovery.sql"):
            sql = Path(__file__).with_name(name).read_text()
            connection.execute(
                sql.replace(
                    "generate_series(1,100) AS people(i)", "range(1,101) AS people(i)"
                )
            )
    group = Path(__file__).resolve().parents[2] / "cohort_discovery"
    task["collection"] = "ds-test"
    subprocess.run(
        [
            sys.executable,
            "-m",
            "pytest",
            "-q",
            "cohort_discovery_plugin/tests/test_integration.py",
        ],
        env=dict(
            os.environ,
            SIBYL_BUNNY_PYTHON=sys.executable,
            TEST_OMOP_DUCKDB=database,
            TEST_RELAY_URL=url,
        ),
        cwd=group,
        check=True,
        timeout=150,
    )
    assert len(posts) == 1 and posts[0]["queryResult"]["count"] == 100
    posts.clear()
    task["collection"] = "site"
    env = dict(
        os.environ,
        COLLECTION_ID="site",
        SIBYL_DISCOVERY_ENABLED="true",
        SIBYL_DISCOVERY_LEDGER=tmp + "/tasks.sqlite",
        SIBYL_SITE_ID="local",
        SIBYL_DEPLOYMENT_ID="00000000-0000-4000-a000-000000000000",
        PREFECT_API_URL=url,
        TASK_API_BASE_URL=url,
        TASK_API_USERNAME="fixture",
        TASK_API_PASSWORD="fixture",
        TASK_API_ENFORCE_HTTPS="false",
        DATASOURCE_DB_DRIVERNAME="postgresql",
        DATASOURCE_DB_HOST="127.0.0.1",
        DATASOURCE_DB_PORT=os.getenv("PGPORT", "56331"),
        DATASOURCE_DB_DATABASE="postgres",
        DATASOURCE_DB_USERNAME=os.environ["TEST_CDM_USER"],
        DATASOURCE_DB_PASSWORD=os.environ["TEST_CDM_PASSWORD"],
        DATASOURCE_DB_SCHEMA="discovery_fixture",
        LOW_NUMBER_SUPPRESSION_THRESHOLD="10",
        ROUNDING_TARGET="10",
    )
    for index in range(4):
        if index >= 2:
            task = {
                "code": "DEMOGRAPHICS" if index == 2 else "GENERIC",
                "analysis": "DISTRIBUTION",
                "collection": "site",
                "uuid": f"distribution{index}",
                "owner": "owner",
            }
        subprocess.run(
            [sys.executable, "-m", "cohort_discovery_plugin.bunny_runner"],
            env=env,
            cwd=Path(__file__).resolve().parents[2] / "cohort_discovery",
            check=True,
            timeout=60,
        )
    assert len(posts) == 3 and posts[0]["queryResult"]["count"] == 100
    distribution = posts[1]["queryResult"]["files"][0]
    assert distribution["file_name"] == "demographics.distribution"
    data = base64.b64decode(distribution["file_data"])
    assert b"Male|50" in data and b"Female|50" in data

    codes, metadata = posts[2]["queryResult"]["files"]
    assert metadata["file_name"] == "metadata.bcos"
    data = base64.b64decode(codes["file_data"])
    assert b"OMOP:8507\t50" in data and b"OMOP:8532\t50" in data
