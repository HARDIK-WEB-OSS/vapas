import codecs
import csv
import io
import zipfile
from datetime import date, datetime

import xlrd
from openpyxl import load_workbook

from vapas.ingest.model import ParseError
from vapas.ingest.table import Grid

UTF16_BOMS = (codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)
TEXT_ENCODINGS = ("utf-8-sig", "cp1252")
DELIMITERS = ",;\t|"
DATE_OUT = "%d/%m/%Y"
MAX_GRID_ROWS = 20_000
MAX_GRID_COLUMNS = 64
UTF16_HIGH_NUL_SHARE = 0.9
UTF16_LOW_NUL_SHARE = 0.05


class UndecodableTextError(ValueError):
    pass


class TooManyRowsError(ParseError):
    code = "too_many_rows"


def _nul_share(part: bytes) -> float:
    return part.count(0) / len(part) if part else 0.0


def _bomless_utf16(data: bytes) -> str | None:
    head = data[:4096]
    if len(head) < 8:
        return None
    even, odd = _nul_share(head[0::2]), _nul_share(head[1::2])
    if odd >= UTF16_HIGH_NUL_SHARE and even <= UTF16_LOW_NUL_SHARE:
        return "utf-16-le"
    if even >= UTF16_HIGH_NUL_SHARE and odd <= UTF16_LOW_NUL_SHARE:
        return "utf-16-be"
    return None


def utf16_encoding(data: bytes) -> str | None:
    if data.startswith(UTF16_BOMS):
        return "utf-16"
    return _bomless_utf16(data)


def decode_text(data: bytes) -> str:
    encoding = utf16_encoding(data)
    if encoding is not None:
        try:
            return data.decode(encoding)
        except UnicodeDecodeError as error:
            raise UndecodableTextError("broken utf-16 text") from error
    for fallback in TEXT_ENCODINGS:
        try:
            return data.decode(fallback)
        except UnicodeDecodeError:
            continue
    raise UndecodableTextError("text is neither utf-8 nor windows-1252")


def _limited(rows: list[list[str]]) -> Grid:
    if len(rows) > MAX_GRID_ROWS:
        raise TooManyRowsError("too many rows")
    return [row[:MAX_GRID_COLUMNS] for row in rows]


def csv_grid(data: bytes) -> Grid:
    text = decode_text(data)
    try:
        dialect: type[csv.Dialect] | csv.Dialect = csv.Sniffer().sniff(text[:4096], delimiters=DELIMITERS)
    except csv.Error:
        dialect = csv.excel
    rows: list[list[str]] = []
    for row in csv.reader(io.StringIO(text), dialect):
        rows.append(row)
        if len(rows) > MAX_GRID_ROWS:
            break
    return _limited(rows)


def _number_text(value: float) -> str:
    if value.is_integer():
        return str(int(value))
    rounded = round(value, 2)
    return f"{rounded:.2f}" if abs(value - rounded) < 1e-6 else repr(value)


def _cell_text(value: object) -> str:
    if value is None or isinstance(value, bool):
        return ""
    if isinstance(value, datetime | date):
        return value.strftime(DATE_OUT)
    if isinstance(value, float):
        return _number_text(value)
    if isinstance(value, int | str):
        return str(value)
    return ""


def xlsx_grid(data: bytes) -> Grid:
    workbook = load_workbook(io.BytesIO(data), read_only=True, data_only=False)
    try:
        sheet = workbook.worksheets[0]
        rows: list[list[str]] = []
        for values in sheet.iter_rows(values_only=True):
            rows.append([_cell_text(v) for v in values[:MAX_GRID_COLUMNS]])
            if len(rows) > MAX_GRID_ROWS:
                break
        return _limited(rows)
    finally:
        workbook.close()


def _xls_cell(book: xlrd.Book, cell: xlrd.sheet.Cell) -> str:
    if cell.ctype == xlrd.XL_CELL_DATE:
        return str(xlrd.xldate_as_datetime(cell.value, book.datemode).strftime(DATE_OUT))
    if cell.ctype == xlrd.XL_CELL_BOOLEAN:
        return ""
    return _cell_text(cell.value)


def xls_grid(data: bytes) -> Grid:
    book = xlrd.open_workbook(file_contents=data, on_demand=True)
    try:
        sheet = book.sheet_by_index(0)
        if sheet.nrows > MAX_GRID_ROWS:
            raise TooManyRowsError("too many rows")
        width = min(sheet.ncols, MAX_GRID_COLUMNS)
        return [[_xls_cell(book, c) for c in sheet.row_slice(r, 0, width)] for r in range(sheet.nrows)]
    finally:
        book.release_resources()


def is_xlsx(data: bytes) -> bool:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            names = set(archive.namelist())
    except zipfile.BadZipFile:
        return False
    return "[Content_Types].xml" in names and "xl/workbook.xml" in names
