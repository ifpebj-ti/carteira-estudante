import asyncio
import zipfile
from io import BytesIO

import pytest
from fastapi import HTTPException, UploadFile, status
from PIL import Image

from app.api.routers.pessoas import validate_photo_image_bytes
from app.core import upload as upload_utils
from app.core.upload import read_upload_file_with_limit, validate_spreadsheet_file


class _TrackedAsyncUploadFile:
    """Minimal UploadFile-compatible double tracking chunk reads and close calls."""

    def __init__(self, chunks: list[bytes]) -> None:
        self._chunks = list(chunks)
        self.read_calls = 0
        self.closed = False

    async def read(self, _size: int = -1) -> bytes:
        self.read_calls += 1
        if not self._chunks:
            return b""
        return self._chunks.pop(0)

    async def close(self) -> None:
        self.closed = True


def test_read_upload_file_with_limit_returns_bytes_when_within_limit() -> None:
    upload_file = UploadFile(filename="sample.bin", file=BytesIO(b"abcdefghij"))

    result = asyncio.run(
        read_upload_file_with_limit(upload_file, max_bytes=10, chunk_size=4)
    )

    assert result == b"abcdefghij"


def test_read_upload_file_with_limit_raises_413_and_stops_reading_early() -> None:
    chunk = b"x" * 64
    tracked_stream = _TrackedAsyncUploadFile([chunk] * 10)

    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(
            read_upload_file_with_limit(
                tracked_stream,  # type: ignore[arg-type]
                max_bytes=100,
                chunk_size=64,
            )
        )

    assert exc_info.value.status_code == status.HTTP_413_CONTENT_TOO_LARGE
    assert "100 byte size limit" in exc_info.value.detail
    assert tracked_stream.read_calls == 2
    assert tracked_stream.closed is True


def test_read_upload_file_with_limit_raises_400_when_file_is_empty() -> None:
    tracked_stream = _TrackedAsyncUploadFile([])

    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(
            read_upload_file_with_limit(
                tracked_stream,  # type: ignore[arg-type]
                max_bytes=1024,
            )
        )

    assert exc_info.value.status_code == status.HTTP_400_BAD_REQUEST
    assert exc_info.value.detail == "Uploaded file is empty."
    assert tracked_stream.closed is True


def test_validate_photo_image_bytes_raises_400_when_jpeg_scanline_is_truncated() -> (
    None
):
    buffer = BytesIO()
    Image.new("RGB", (64, 64), color=(80, 120, 200)).save(buffer, format="JPEG")
    valid_jpeg = buffer.getvalue()
    scanline_truncated_jpeg = valid_jpeg[:-20]

    with pytest.raises(HTTPException) as exc_info:
        validate_photo_image_bytes(scanline_truncated_jpeg)

    assert exc_info.value.status_code == status.HTTP_400_BAD_REQUEST
    assert exc_info.value.detail == "Invalid or corrupted image file."


def test_validate_photo_image_bytes_raises_400_when_dimensions_exceed_pixel_cap(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.api.routers import pessoas

    monkeypatch.setattr(pessoas, "MAX_PHOTO_PIXELS", 100)
    buffer = BytesIO()
    Image.new("RGB", (20, 20), color=(10, 20, 30)).save(buffer, format="PNG")

    with pytest.raises(HTTPException) as exc_info:
        validate_photo_image_bytes(buffer.getvalue())

    assert exc_info.value.status_code == status.HTTP_400_BAD_REQUEST
    assert (
        exc_info.value.detail
        == "Image dimensions exceed the maximum allowed resolution."
    )


def _build_zip_bytes(entries: dict[str, bytes]) -> bytes:
    buffer = BytesIO()
    with zipfile.ZipFile(buffer, mode="w", compression=zipfile.ZIP_DEFLATED) as archive:
        for entry_name, entry_bytes in entries.items():
            archive.writestr(entry_name, entry_bytes)
    return buffer.getvalue()


def test_validate_spreadsheet_file_raises_400_when_xlsx_magic_bytes_invalid() -> None:
    with pytest.raises(HTTPException) as exc_info:
        validate_spreadsheet_file(b"not-a-zip-file", "forged.xlsx")

    assert exc_info.value.status_code == status.HTTP_400_BAD_REQUEST
    assert exc_info.value.detail == "Invalid or corrupted XLSX file."


def test_validate_spreadsheet_file_raises_400_when_xlsx_zip_is_corrupted() -> None:
    corrupted_zip = b"PK\x03\x04corrupted-central-directory"

    with pytest.raises(HTTPException) as exc_info:
        validate_spreadsheet_file(corrupted_zip, "broken.xlsx")

    assert exc_info.value.status_code == status.HTTP_400_BAD_REQUEST
    assert exc_info.value.detail == "Invalid or corrupted XLSX file."


def test_validate_spreadsheet_file_raises_400_when_xlsx_missing_openxml_structure() -> (
    None
):
    plain_zip = _build_zip_bytes({"readme.txt": b"hello"})

    with pytest.raises(HTTPException) as exc_info:
        validate_spreadsheet_file(plain_zip, "plain.xlsx")

    assert exc_info.value.status_code == status.HTTP_400_BAD_REQUEST
    assert "missing required OpenXML structure" in exc_info.value.detail


def test_validate_spreadsheet_file_raises_400_when_xlsx_exceeds_uncompressed_limit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(upload_utils, "MAX_XLSX_UNCOMPRESSED_BYTES", 50)
    oversized_zip = _build_zip_bytes(
        {
            "[Content_Types].xml": b"<Types/>",
            "xl/workbook.xml": b"x" * 100,
        }
    )

    with pytest.raises(HTTPException) as exc_info:
        validate_spreadsheet_file(oversized_zip, "bomb.xlsx")

    assert exc_info.value.status_code == status.HTTP_400_BAD_REQUEST
    assert "maximum allowed uncompressed size" in exc_info.value.detail


def test_validate_spreadsheet_file_raises_400_when_xlsx_exceeds_entry_count_limit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(upload_utils, "MAX_XLSX_ARCHIVE_ENTRIES", 1)
    many_entries_zip = _build_zip_bytes(
        {
            "[Content_Types].xml": b"<Types/>",
            "xl/workbook.xml": b"<workbook/>",
        }
    )

    with pytest.raises(HTTPException) as exc_info:
        validate_spreadsheet_file(many_entries_zip, "many_entries.xlsx")

    assert exc_info.value.status_code == status.HTTP_400_BAD_REQUEST
    assert "maximum allowed entry count" in exc_info.value.detail


def test_validate_spreadsheet_file_raises_400_when_csv_contains_null_bytes() -> None:
    with pytest.raises(HTTPException) as exc_info:
        validate_spreadsheet_file(b"matricula,nome\n2026\x001,Test\n", "nulls.csv")

    assert exc_info.value.status_code == status.HTTP_400_BAD_REQUEST
    assert "null bytes" in exc_info.value.detail


def test_validate_spreadsheet_file_raises_400_when_csv_is_invalid_utf8() -> None:
    with pytest.raises(HTTPException) as exc_info:
        validate_spreadsheet_file(b"\xff\xfe\xfd\x80", "binary.csv")

    assert exc_info.value.status_code == status.HTTP_400_BAD_REQUEST
    assert "valid UTF-8 text" in exc_info.value.detail


def test_validate_spreadsheet_file_raises_400_when_csv_has_no_data_rows() -> None:
    bom_header_only = "\ufeffmatricula,nome,cpf,tipo_vinculo\n\ufeff   \n".encode(
        "utf-8"
    )
    with pytest.raises(HTTPException) as exc_info:
        validate_spreadsheet_file(bom_header_only, "header.csv")

    assert exc_info.value.status_code == status.HTTP_400_BAD_REQUEST
    assert exc_info.value.detail == "The uploaded CSV file contains no data rows."


def test_validate_spreadsheet_file_raises_400_when_parquet_magic_bytes_invalid() -> (
    None
):
    with pytest.raises(HTTPException) as exc_info:
        validate_spreadsheet_file(b"not-a-parquet-file", "forged.parquet")

    assert exc_info.value.status_code == status.HTTP_400_BAD_REQUEST
    assert exc_info.value.detail == "Invalid or corrupted Parquet file."


def test_validate_spreadsheet_file_raises_400_when_parquet_footer_is_corrupted() -> (
    None
):
    spoofed_parquet = b"PAR1-corrupted-parquet-footer-PAR1"

    with pytest.raises(HTTPException) as exc_info:
        validate_spreadsheet_file(spoofed_parquet, "spoofed.parquet")

    assert exc_info.value.status_code == status.HTTP_400_BAD_REQUEST
    assert exc_info.value.detail == "Invalid or corrupted Parquet file."


def test_validate_spreadsheet_file_raises_400_when_parquet_exceeds_uncompressed_limit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import polars as pl

    monkeypatch.setattr(upload_utils, "MAX_PARQUET_UNCOMPRESSED_BYTES", 10)
    parquet_buffer = BytesIO()
    pl.DataFrame(
        {
            "matricula": ["20261PAR0001"],
            "nome": ["Parquet Bomb Check"],
            "cpf": ["91000979776"],
            "tipo_vinculo": ["ALUNO"],
        }
    ).write_parquet(parquet_buffer)

    with pytest.raises(HTTPException) as exc_info:
        validate_spreadsheet_file(parquet_buffer.getvalue(), "bomb.parquet")

    assert exc_info.value.status_code == status.HTTP_400_BAD_REQUEST
    assert (
        exc_info.value.detail
        == "Parquet file exceeds the maximum allowed uncompressed size."
    )


def test_validate_spreadsheet_file_raises_400_when_extension_is_unsupported() -> None:
    with pytest.raises(HTTPException) as exc_info:
        validate_spreadsheet_file(b"content", "notes.txt")

    assert exc_info.value.status_code == status.HTTP_400_BAD_REQUEST
    assert exc_info.value.detail == "Unsupported spreadsheet format."
