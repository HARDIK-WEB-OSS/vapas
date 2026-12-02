import csv
import io
import zipfile
from collections.abc import Callable
from datetime import date, datetime

import pytest
from openpyxl import Workbook

from vapas.ingest.model import FileKind, ParseError
from vapas.ingest.parse import parse_document
from vapas.ingest.reconcile import reconcile
from vapas.ingest.tabular import MAX_GRID_ROWS, UndecodableTextError, decode_text
from vapas.ingest.values import parse_date
from vapas.security.upload_guard import UploadRejectedError, check_upload, kind_for_file_name
from vapas.synthetic.generator import (
    STYLES,
    SyntheticStatement,
    expected_rows,
    generate,
    render_csv,
    render_xls,
    render_xlsx,
)

GENERIC_HEADER = ["Post Date", "Details", "Amount", "Dr/Cr", "Running Balance"]
GENERIC_ROWS = [
    ["01/04/2025", "Opening Balance", "", "", "1,000.00"],
    ["02/04/2025", "UPI/DR/123456789012/SHOP", "250.00", "DR", "750.00"],
    ["03/04/2025", "NEFT CR SALARY", "1,000.00", "CR", "1,750.00"],
]


def csv_text(rows: list[list[str]]) -> str:
    buffer = io.StringIO()
    csv.writer(buffer).writerows(rows)
    return buffer.getvalue()


def generic_csv() -> str:
    return csv_text([["Some Small Bank"], GENERIC_HEADER, *GENERIC_ROWS])


def rejected(data: bytes, kind: FileKind) -> str:
    with pytest.raises(UploadRejectedError) as caught:
        check_upload(data, kind)
    return caught.value.code


@pytest.mark.parametrize("bank", list(STYLES))
@pytest.mark.parametrize(
    ("render", "kind"), [(render_csv, FileKind.CSV), (render_xls, FileKind.XLS), (render_xlsx, FileKind.XLSX)]
)
def test_every_bank_reads_from_every_tabular_format(
    bank: str, render: Callable[[SyntheticStatement], bytes], kind: FileKind
) -> None:
    statement = generate(bank, 11, count=25)
    data = render(statement)
    assert check_upload(data, kind) is kind
    parsed = parse_document(data, kind)
    assert parsed.bank_code == bank
    assert parsed.rows == expected_rows(statement)
    assert reconcile(parsed.rows, parsed.opening_balance_paise).reconciled


@pytest.mark.parametrize(
    "encoded",
    [
        generic_csv().encode("utf-8"),
        b"\xef\xbb\xbf" + generic_csv().encode("utf-8"),
        generic_csv().encode("utf-16"),
        b"\xff\xfe" + generic_csv().encode("utf-16-le"),
        b"\xfe\xff" + generic_csv().encode("utf-16-be"),
    ],
    ids=["utf8", "utf8-bom", "utf16-default", "utf16-le-bom", "utf16-be-bom"],
)
def test_generic_csv_in_every_supported_encoding(encoded: bytes) -> None:
    assert check_upload(encoded, FileKind.CSV) is FileKind.CSV
    parsed = parse_document(encoded, FileKind.CSV)
    assert parsed.layout_code == "generic_v1"
    assert [(r.direction.value, r.amount_paise) for r in parsed.rows] == [("debit", 25000), ("credit", 100000)]
    assert reconcile(parsed.rows, parsed.opening_balance_paise).reconciled


def test_tab_separated_utf16_export_is_read() -> None:
    text = "\r\n".join("\t".join(row) for row in [GENERIC_HEADER, *GENERIC_ROWS])
    parsed = parse_document(text.encode("utf-16"), FileKind.CSV)
    assert len(parsed.rows) == 2


@pytest.mark.parametrize(
    "data",
    [b"\xff\xfe" + "Date,Amount".encode("utf-16-le") + b"\x00", b"\xff\xfe\x00\xd8\x41\x00"],
    ids=["odd-length", "lone-surrogate"],
)
def test_broken_utf16_is_rejected_as_bad_encoding(data: bytes) -> None:
    with pytest.raises(UndecodableTextError):
        decode_text(data)
    assert rejected(data, FileKind.CSV) == "bad_encoding"


def test_legacy_windows_csv_is_still_decoded() -> None:
    assert decode_text("Café".encode("cp1252")) == "Café"


def test_signed_single_amount_column_without_marker() -> None:
    rows = [
        ["Date", "Description", "Amount", "Balance"],
        ["01/04/2025", "Opening Balance", "", "1,000.00"],
        ["02/04/2025", "ATM WDL", "-250.00", "750.00"],
        ["03/04/2025", "REFUND", "+100.00", "850.00"],
        ["04/04/2025", "SALARY", "900.00", "1,750.00"],
        ["05/04/2025", "CARD POS", "50.00 Dr", "1,700.00"],
    ]
    parsed = parse_document(csv_text(rows).encode(), FileKind.CSV)
    assert parsed.layout_code == "generic_v1"
    assert [(r.direction.value, r.amount_paise) for r in parsed.rows] == [
        ("debit", 25000),
        ("credit", 10000),
        ("credit", 90000),
        ("debit", 5000),
    ]
    assert reconcile(parsed.rows, parsed.opening_balance_paise).reconciled


def test_unsigned_amount_column_without_marker_does_not_reconcile() -> None:
    rows = [
        ["Date", "Description", "Amount", "Balance"],
        ["01/04/2025", "Opening Balance", "", "1,000.00"],
        ["02/04/2025", "ATM WDL", "250.00", "750.00"],
    ]
    parsed = parse_document(csv_text(rows).encode(), FileKind.CSV)
    assert not reconcile(parsed.rows, parsed.opening_balance_paise).reconciled


@pytest.mark.parametrize(
    "label",
    ["Withdrawal", "Withdrawal Amt", "Debit Amount", "Dr Amount"],
)
def test_generic_header_mapper_knows_common_debit_labels(label: str) -> None:
    rows = [
        ["Transaction Date", "Transaction Description", label, "Deposit", "Balance Amount"],
        ["01/04/2025", "Opening Balance", "", "", "1,000.00"],
        ["02/04/2025", "ATM WDL", "250.00", "", "750.00"],
    ]
    parsed = parse_document(csv_text(rows).encode(), FileKind.CSV)
    assert [(r.direction.value, r.amount_paise) for r in parsed.rows] == [("debit", 25000)]


def test_missing_balance_column_is_not_a_known_layout() -> None:
    from vapas.ingest.model import UnknownLayoutError

    rows = [["Date", "Description", "Debit", "Credit"], ["02/04/2025", "ATM WDL", "250.00", ""]]
    with pytest.raises(UnknownLayoutError):
        parse_document(csv_text(rows).encode(), FileKind.CSV)


@pytest.mark.parametrize(
    "text",
    [
        "01/04/2025",
        "01-04-2025",
        "01.04.2025",
        "01.04.25",
        "01/04/25",
        "2025-04-01",
        "2025/04/01",
        "01 Apr 2025",
        "01-Apr-2025",
        "01-Apr-25",
        "01/Apr/2025",
        "01 April 2025",
        "01-April-2025",
        "01 Apr, 2025",
        "01/04/2025 10:15",
        "01/04/2025 10:15:22",
        "01-04-2025 03:05:00 PM",
        "2025-04-01T00:00:00",
        "2025-04-01 00:00:00",
    ],
)
def test_common_indian_date_formats(text: str) -> None:
    from vapas.ingest.layouts import COMMON_DATE_FORMATS

    assert parse_date(text, COMMON_DATE_FORMATS) == date(2025, 4, 1)


def test_us_month_first_dates_are_not_guessed() -> None:
    from vapas.ingest.layouts import COMMON_DATE_FORMATS

    assert parse_date("04/13/2025", COMMON_DATE_FORMATS) is None


def test_formula_like_cells_are_never_numbers_and_narration_stays_text() -> None:
    rows = [
        ["Date", "Description", "Debit", "Credit", "Balance"],
        ["01/04/2025", "Opening Balance", "", "", "1,000.00"],
        ["02/04/2025", '=HYPERLINK("http://evil.example","x")', "250.00", "", "750.00"],
        ["03/04/2025", "@SUM(A1)", "=1+1", "", "748.00"],
        ["04/04/2025", "+cmd|' /C calc'!A0", "-2+3", "", "747.00"],
        ["05/04/2025", "-ROW", "", "@1", "748.00"],
    ]
    parsed = parse_document(csv_text(rows).encode(), FileKind.CSV)
    assert [r.narration for r in parsed.rows] == ['=HYPERLINK("http://evil.example","x")']
    assert parsed.rejected_rows == 3


def test_xlsx_formula_cells_are_read_as_text_not_evaluated() -> None:
    workbook = Workbook()
    sheet = workbook.active
    assert sheet is not None
    sheet.append(["Date", "Description", "Debit", "Credit", "Balance"])
    sheet.append(["01/04/2025", "Opening Balance", None, None, 1000])
    sheet.append(["02/04/2025", "ATM WDL", 250, None, 750])
    sheet.append(["03/04/2025", '=CONCAT("RE","FUND")', None, "=100*1", "=E3+D4"])
    buffer = io.BytesIO()
    workbook.save(buffer)
    parsed = parse_document(buffer.getvalue(), FileKind.XLSX)
    assert [r.amount_paise for r in parsed.rows] == [25000]
    assert parsed.rejected_rows == 1


def test_xlsx_with_real_date_and_number_cells() -> None:
    workbook = Workbook()
    sheet = workbook.active
    assert sheet is not None
    sheet.append(["Txn Date", "Description", "Debit", "Credit", "Balance"])
    sheet.append([datetime(2025, 4, 1), "Opening Balance", None, None, 1000.0])
    sheet.append([datetime(2025, 4, 2, 10, 30), "ATM WDL", 250.1, None, 749.9])
    sheet.append([date(2025, 4, 3), "REFUND", None, 0.1 + 0.2, 750.2])
    buffer = io.BytesIO()
    workbook.save(buffer)
    parsed = parse_document(buffer.getvalue(), FileKind.XLSX)
    assert [(r.txn_date, r.amount_paise) for r in parsed.rows] == [(date(2025, 4, 2), 25010), (date(2025, 4, 3), 30)]
    assert reconcile(parsed.rows, parsed.opening_balance_paise).reconciled


def test_xls_with_real_date_and_number_cells() -> None:
    import xlwt

    book = xlwt.Workbook()
    sheet = book.add_sheet("Statement")
    date_style = xlwt.easyxf(num_format_str="DD/MM/YYYY")
    rows: list[list[object]] = [
        ["Txn Date", "Description", "Debit", "Credit", "Balance"],
        [datetime(2025, 4, 1), "Opening Balance", "", "", 1000.0],
        [datetime(2025, 4, 2), "ATM WDL", 250.5, "", 749.5],
    ]
    for r, cells in enumerate(rows):
        for c, value in enumerate(cells):
            if isinstance(value, datetime):
                sheet.write(r, c, value, date_style)
            else:
                sheet.write(r, c, value)
    buffer = io.BytesIO()
    book.save(buffer)
    parsed = parse_document(buffer.getvalue(), FileKind.XLS)
    assert [(r.txn_date, r.amount_paise) for r in parsed.rows] == [(date(2025, 4, 2), 25050)]
    assert reconcile(parsed.rows, parsed.opening_balance_paise).reconciled


@pytest.mark.parametrize(
    ("name", "kind"),
    [
        ("statement.pdf", FileKind.PDF),
        ("Statement.PDF", FileKind.PDF),
        ("export.csv", FileKind.CSV),
        ("export.txt", FileKind.CSV),
        ("acct.xls", FileKind.XLS),
        ("acct.XLSX", FileKind.XLSX),
    ],
)
def test_extension_maps_to_a_kind(name: str, kind: FileKind) -> None:
    assert kind_for_file_name(name) is kind


@pytest.mark.parametrize(
    ("name", "code"),
    [
        ("statement.xlsm", "macros_not_allowed"),
        ("statement.xltm", "macros_not_allowed"),
        ("statement.xlsb", "unsupported_extension"),
        ("statement.exe", "unsupported_extension"),
        ("statement", "unsupported_extension"),
        ("statement.pdf.exe", "unsupported_extension"),
    ],
)
def test_bad_extensions_are_refused(name: str, code: str) -> None:
    with pytest.raises(UploadRejectedError) as caught:
        kind_for_file_name(name)
    assert caught.value.code == code


def test_macro_enabled_content_type_is_rejected_even_without_a_vba_part() -> None:
    source_data = render_xlsx(generate("SBI", 1, count=5))
    buffer = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(source_data)) as source, zipfile.ZipFile(buffer, "w") as target:
        for item in source.infolist():
            content = source.read(item.filename)
            if item.filename == "[Content_Types].xml":
                content = content.replace(
                    b"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
                    b"application/vnd.ms-excel.sheet.macroEnabled.main+xml",
                )
            target.writestr(item, content)
    assert rejected(buffer.getvalue(), FileKind.XLSX) == "macros_not_allowed"


def test_xls_with_a_vba_project_is_rejected() -> None:
    data = render_xls(generate("SBI", 1, count=5))
    marker = "_VBA_PROJECT".encode("utf-16-le")
    tampered = data[: -len(marker)] + marker
    assert rejected(tampered, FileKind.XLS) == "macros_not_allowed"


def test_csv_with_too_many_rows_is_rejected() -> None:
    data = ("01/04/2025,x,1.00,,1.00\n" * (MAX_GRID_ROWS + 1)).encode()
    assert rejected(data, FileKind.CSV) == "too_many_rows"


def test_xlsx_with_too_many_rows_is_a_parse_error() -> None:
    workbook = Workbook(write_only=True)
    sheet = workbook.create_sheet()
    for _ in range(MAX_GRID_ROWS + 1):
        sheet.append(["01/04/2025"])
    buffer = io.BytesIO()
    workbook.save(buffer)
    with pytest.raises(ParseError) as caught:
        parse_document(buffer.getvalue(), FileKind.XLSX)
    assert caught.value.code == "too_many_rows"


def test_oversized_spreadsheet_is_rejected() -> None:
    from vapas.security.upload_guard import MAX_UPLOAD_BYTES

    data = render_xlsx(generate("SBI", 1, count=5))
    assert rejected(data + b"\x00" * MAX_UPLOAD_BYTES, FileKind.XLSX) == "too_large"
    assert rejected(b"a,b\n" * (MAX_UPLOAD_BYTES // 4 + 1), FileKind.CSV) == "too_large"
