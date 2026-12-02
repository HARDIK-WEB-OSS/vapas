import hashlib
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient

from vapas.ingest.model import FileKind
from vapas.jobs.context import WorkerContext
from vapas.synthetic.generator import SyntheticStatement, generate, render_csv, render_xls, render_xlsx

from .conftest import bearer, confirm, drain, upload, verified_user

pytestmark = pytest.mark.integration


def status_of(client: TestClient, token: str, statement_id: str) -> dict[str, Any]:
    result: dict[str, Any] = client.get(f"/statements/{statement_id}", headers=bearer(token)).json()
    return result


@pytest.mark.parametrize(
    ("render", "kind"), [(render_csv, FileKind.CSV), (render_xls, FileKind.XLS), (render_xlsx, FileKind.XLSX)]
)
def test_spreadsheet_statement_runs_through_the_worker(
    client: TestClient,
    worker: WorkerContext,
    render: Callable[[SyntheticStatement], bytes],
    kind: FileKind,
) -> None:
    token = verified_user(client, f"sheet-{kind.value}@example.in")
    data = render(generate("ICICI", 21, count=30))
    sid = upload(client, token, data, kind)["statement_id"]
    assert confirm(client, token, sid).status_code == 202
    assert drain(worker) >= 1
    result = status_of(client, token, sid)
    assert (result["status"], result["bank_code"], result["rows_parsed"], result["reconciled"]) == (
        "parsed",
        "ICICI",
        30,
        True,
    )


def test_utf16_csv_runs_through_the_worker(client: TestClient, worker: WorkerContext) -> None:
    token = verified_user(client, "utf16@example.in")
    data = render_csv(generate("SBI", 22, count=20)).decode("utf-8").encode("utf-16")
    sid = upload(client, token, data, FileKind.CSV)["statement_id"]
    assert confirm(client, token, sid).status_code == 202
    drain(worker)
    result = status_of(client, token, sid)
    assert (result["status"], result["rows_parsed"], result["reconciled"]) == ("parsed", 20, True)


def test_broken_encoding_fails_with_a_readable_note(client: TestClient, worker: WorkerContext) -> None:
    token = verified_user(client, "badtext@example.in")
    data = b"\xff\xfe" + "Date,Amount".encode("utf-16-le") + b"\x00"
    sid = upload(client, token, data, FileKind.CSV)["statement_id"]
    assert confirm(client, token, sid).status_code == 202
    drain(worker)
    result = status_of(client, token, sid)
    assert (result["status"], result["failure_code"]) == ("failed", "bad_encoding")
    assert "could not be read" in result["analysis_note"]


@pytest.mark.parametrize(
    ("name", "kind"),
    [("statement.xlsm", FileKind.XLSX), ("statement.exe", FileKind.CSV), ("statement.csv", FileKind.XLSX)],
)
def test_presign_refuses_a_bad_or_mismatched_extension(client: TestClient, name: str, kind: FileKind) -> None:
    token = verified_user(client, "ext@example.in")
    body = {"sha256": hashlib.sha256(name.encode()).hexdigest(), "size_bytes": 10, "file_kind": kind.value}
    response = client.post("/statements/presign", headers=bearer(token), json={**body, "file_name": name})
    assert response.status_code == 422


def test_presign_accepts_a_matching_extension(client: TestClient) -> None:
    token = verified_user(client, "okext@example.in")
    body = {"sha256": "cd" * 32, "size_bytes": 10, "file_kind": "xlsx", "file_name": "Account Statement.XLSX"}
    assert client.post("/statements/presign", headers=bearer(token), json=body).status_code == 200
