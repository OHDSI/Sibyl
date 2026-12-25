import json
from base64 import b64encode
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from cohort_discovery_plugin import policy
from cohort_discovery_plugin.flow import _resolve_credentials
from cohort_discovery_plugin.types import CohortDiscoveryOptions


@pytest.mark.parametrize("dialect,database", [("trex", "cache"), ("postgresql", "pg")])
def test_site_binding(tmp_path, monkeypatch, dialect, database):
    monkeypatch.setenv("SIBYL_PROVIDER", "standalone")
    monkeypatch.setenv("SIBYL_SITE_DIR", str(tmp_path))
    monkeypatch.setenv("OMOP_USER", "user")
    monkeypatch.setenv("OMOP_PASS", "pw")
    config = dict(
        enabled=True,
        dialect=dialect,
        cacheId="cache",
        databaseName="pg",
        schemaName="cdm",
        databaseCode="code",
        host="localhost",
        port=5432,
        userEnv="OMOP_USER",
        passwordEnv="OMOP_PASS",
    )
    (tmp_path / "cohort.json").write_text(
        json.dumps(dict(datasetId="cohort", discovery=config))
    )
    opt = CohortDiscoveryOptions(
        datasetId="cohort", databaseCode="code", schemaName="cdm"
    )
    credentials, schema, db = _resolve_credentials(opt)
    assert (credentials.user, schema, db) == ("user", "cdm", database)
    with pytest.raises(ValueError):
        _resolve_credentials(opt.model_copy(update={"schemaName": "unexpected"}))


@pytest.mark.parametrize(
    "n,allowed",
    [(0, True), (9, False), (10, True), (11, False), (20, True), (-10, False)],
)
def test_disclosure(n, allowed):
    for payload in [
        dict(count=n),
        dict(
            files=[
                dict(
                    file_name="code.distribution",
                    file_data=b64encode(f"CODE\tCOUNT\nx\t{n}".encode()).decode(),
                )
            ]
        ),
    ]:
        result = dict(status="ok", queryResult=payload)
        if allowed:
            policy.validate_result(result, 10, 10)
        else:
            with pytest.raises(ValueError):
                policy.validate_result(result, 10, 10)


def test_relay_receipts(tmp_path, monkeypatch):
    monkeypatch.setenv("COLLECTION_ID", "ds")
    monkeypatch.setenv("SIBYL_DISCOVERY_LEDGER", str(tmp_path / "delivery.db"))
    enabled = MagicMock()
    monkeypatch.setattr(policy, "check_enabled", enabled)
    client = MagicMock()
    api = SimpleNamespace(polling_endpoint="next")
    client.get.return_value.status_code = 204
    data = dict(
        uuid="task1", status="ok", collection_id="ds", queryResult={"count": 20}
    )
    execute = MagicMock()
    execute.return_value.to_dict.return_value = data

    def run():
        return policy.poll_once(
            client, api, execute, None, None, [dict(threshold=10), dict(nearest=10)]
        )

    assert run() == []
    client.get.return_value.status_code = 200
    task = {"uuid": "task1"}
    client.get.return_value.json.return_value = task
    client.post.return_value.status_code = 200
    assert run()[0]["count"] == 20
    assert run() == []
    task["uuid"] = data["uuid"] = "task2"
    enabled.side_effect = [None, ValueError("disabled")]
    with pytest.raises(ValueError, match="disabled"):
        run()
    client.post.assert_called_once()
    enabled.side_effect = None
    client.post.return_value.status_code = 500
    with pytest.raises(RuntimeError, match="unconfirmed"):
        run()
    with pytest.raises(RuntimeError, match="reconciliation"):
        run()
    assert client.post.call_count == 2


def test_distribution_rejects_small_nested_count():
    tsv = b"CODE\tCOUNT\tALTERNATIVES\nSEX\t100\t^A|1^B|99^"
    item = {
        "file_name": "demographics.distribution",
        "file_data": b64encode(tsv).decode(),
    }
    with pytest.raises(ValueError, match="site policy"):
        policy.validate_result(
            {"status": "ok", "queryResult": {"files": [item]}}, 10, 10
        )


def test_generic_distribution_refuses_extra_host_metadata():
    items = [
        {
            "file_name": "code.distribution",
            "file_data": b64encode(b"COUNT\n50").decode(),
        },
        {
            "file_name": "metadata.bcos",
            "file_data": b64encode(b"site-private").decode(),
        },
    ]
    with pytest.raises(ValueError, match="metadata"):
        policy.validate_result(
            {"status": "ok", "collection_id": "site", "queryResult": {"files": items}},
            10,
            10,
        )
