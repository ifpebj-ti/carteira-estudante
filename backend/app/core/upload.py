import io
import zipfile
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq
from fastapi import HTTPException, UploadFile, status

DEFAULT_UPLOAD_CHUNK_SIZE = 64 * 1024
ZIP_LOCAL_HEADER_MAGIC = b"PK\x03\x04"
PARQUET_MAGIC = b"PAR1"
MAX_XLSX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024
MAX_XLSX_ARCHIVE_ENTRIES = 10_000
MAX_PARQUET_UNCOMPRESSED_BYTES = 100 * 1024 * 1024


async def read_upload_file_with_limit(
    file: UploadFile,
    max_bytes: int,
    *,
    chunk_size: int = DEFAULT_UPLOAD_CHUNK_SIZE,
    empty_detail: str = "Uploaded file is empty.",
    too_large_detail: str | None = None,
) -> bytes:
    """Read an UploadFile stream in chunks and reject empty or oversized payloads."""
    chunks: list[bytes] = []
    total_bytes = 0

    try:
        while True:
            read_size = min(chunk_size, max_bytes - total_bytes + 1)
            chunk = await file.read(read_size)
            if not chunk:
                break
            total_bytes += len(chunk)
            if total_bytes > max_bytes:
                detail = (
                    too_large_detail
                    or f"Uploaded file exceeds the {max_bytes} byte size limit."
                )
                raise HTTPException(
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    detail=detail,
                )
            chunks.append(chunk)
    finally:
        await file.close()

    if total_bytes == 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=empty_detail,
        )

    return b"".join(chunks)


def _validate_xlsx_structure(content: bytes) -> None:
    if not content.startswith(ZIP_LOCAL_HEADER_MAGIC):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or corrupted XLSX file.",
        )

    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            archive_entries = archive.infolist()
            if len(archive_entries) > MAX_XLSX_ARCHIVE_ENTRIES:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="XLSX archive exceeds the maximum allowed entry count.",
                )
            uncompressed_size = sum(entry.file_size for entry in archive_entries)
            if uncompressed_size > MAX_XLSX_UNCOMPRESSED_BYTES:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        "XLSX archive exceeds the maximum allowed uncompressed size."
                    ),
                )
            entry_names = set(archive.namelist())
    except HTTPException:
        raise
    except (zipfile.BadZipFile, OSError, ValueError, EOFError, RuntimeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or corrupted XLSX file.",
        ) from exc

    has_content_types = "[Content_Types].xml" in entry_names
    has_worksheet_tree = any(name.startswith("xl/") for name in entry_names)
    if not has_content_types or not has_worksheet_tree:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid XLSX file: missing required OpenXML structure.",
        )


def _validate_csv_structure(content: bytes) -> None:
    if b"\x00" in content:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid CSV file: binary null bytes are not allowed.",
        )

    try:
        decoded_text = content.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid CSV encoding: file must be valid UTF-8 text.",
        ) from exc

    non_empty_lines = [
        line for line in decoded_text.splitlines() if line.lstrip("\ufeff").strip()
    ]
    if len(non_empty_lines) < 2:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The uploaded CSV file contains no data rows.",
        )


def _validate_parquet_structure(content: bytes) -> None:
    if (
        len(content) < 8
        or not content.startswith(PARQUET_MAGIC)
        or not content.endswith(PARQUET_MAGIC)
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or corrupted Parquet file.",
        )

    try:
        parquet_file = pq.ParquetFile(io.BytesIO(content))
        metadata = parquet_file.metadata
        uncompressed_size = sum(
            metadata.row_group(index).total_byte_size
            for index in range(metadata.num_row_groups)
        )
    except (pa.ArrowException, OSError, ValueError, EOFError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or corrupted Parquet file.",
        ) from exc

    if uncompressed_size > MAX_PARQUET_UNCOMPRESSED_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Parquet file exceeds the maximum allowed uncompressed size.",
        )


def validate_spreadsheet_file(content: bytes, filename: str) -> None:
    """Validate real spreadsheet file signatures and structure before full parsing."""
    file_extension = Path(filename).suffix.lower()

    if file_extension == ".xlsx":
        _validate_xlsx_structure(content)
        return
    if file_extension == ".csv":
        _validate_csv_structure(content)
        return
    if file_extension == ".parquet":
        _validate_parquet_structure(content)
        return

    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Unsupported spreadsheet format.",
    )
