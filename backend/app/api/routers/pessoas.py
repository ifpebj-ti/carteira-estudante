from io import BytesIO
from pathlib import Path

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    HTTPException,
    Query,
    Request,
    UploadFile,
    status,
)
from fastapi.concurrency import run_in_threadpool
from PIL import Image, UnidentifiedImageError
from sqlalchemy.orm import Session

from app.api.dependencies.security import (
    RoleChecker,
    get_current_actor,
    get_current_person,
    verify_person_read_access,
    verify_photo_upload_access,
)
from app.core.config import settings
from app.core.database import get_db
from app.core.rate_limit import get_person_read_rate_limit, limiter
from app.core.upload import read_upload_file_with_limit, validate_spreadsheet_file
from app.models.enums import PerfilOperador
from app.models.pessoa import Pessoa
from app.models.usuario import UsuarioSistema
from app.repositories.pessoa_repository import find_by_email
from app.schemas.pessoa import (
    PessoaDetailResponse,
    PessoaResponse,
    PessoaUpdate,
    PrintedQrCardResponse,
)
from app.services.movimentacao_service import (
    build_movement_responses,
    build_person_movement_responses,
    validate_student_status,
)
from app.services.photo_upload_service import process_photo_upload_in_background
from app.services.qr_crypto_service import generate_printed_qr_token
from app.services.upload_service import (
    ALLOWED_UPLOAD_EXTENSIONS,
    parse_and_validate_batch_dataframe,
    process_upload_in_background,
)

ALLOWED_PHOTO_EXTENSIONS = frozenset({".jpg", ".jpeg", ".png", ".webp"})
ALLOWED_PHOTO_CONTENT_TYPES = frozenset({"image/jpeg", "image/png", "image/webp"})
ALLOWED_PHOTO_FORMATS = frozenset({"JPEG", "PNG", "WEBP"})
MAX_PHOTO_PIXELS = 25_000_000
PHOTO_FORMAT_METADATA: dict[str, tuple[str, str]] = {
    "JPEG": (".jpg", "image/jpeg"),
    "PNG": (".png", "image/png"),
    "WEBP": (".webp", "image/webp"),
}

router = APIRouter(prefix="/pessoas", tags=["Pessoas"])


def _validate_photo_metadata(file: UploadFile) -> tuple[str, str]:
    filename = (file.filename or "").strip()
    file_extension = Path(filename).suffix.lower()
    if file_extension not in ALLOWED_PHOTO_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid image extension. Allowed: .jpg, .jpeg, .png, .webp.",
        )

    content_type = (file.content_type or "").split(";", 1)[0].strip().lower()
    if content_type not in ALLOWED_PHOTO_CONTENT_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid image content type.",
        )
    return filename, content_type


def validate_photo_image_bytes(file_bytes: bytes) -> str:
    """Decode uploaded bytes with Pillow and enforce allowed raster formats."""
    try:
        with Image.open(BytesIO(file_bytes)) as image:
            detected_format = (image.format or "").upper()
            width, height = image.size
            image.verify()
    except (
        UnidentifiedImageError,
        Image.DecompressionBombError,
        OSError,
        SyntaxError,
        ValueError,
        EOFError,
    ) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or corrupted image file.",
        ) from exc

    if detected_format not in ALLOWED_PHOTO_FORMATS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported image format. Allowed: JPEG, PNG, WEBP.",
        )

    if width * height > MAX_PHOTO_PIXELS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Image dimensions exceed the maximum allowed resolution.",
        )

    try:
        with Image.open(BytesIO(file_bytes)) as image:
            image.load()
    except (
        UnidentifiedImageError,
        Image.DecompressionBombError,
        OSError,
        SyntaxError,
        ValueError,
        EOFError,
    ) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or corrupted image file.",
        ) from exc

    return detected_format


@router.post(
    "/{pessoa_id}/photo",
    status_code=status.HTTP_202_ACCEPTED,
    summary="Async profile photo upload",
    dependencies=[Depends(verify_photo_upload_access)],
)
async def upload_photo(
    pessoa_id: int,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Validate an uploaded photo and enqueue storage upload in the background."""
    person = (
        db.query(Pessoa)
        .filter(Pessoa.id == pessoa_id, Pessoa.deleted_at.is_(None))
        .first()
    )
    if not person:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Person not found.",
        )

    filename, _ = _validate_photo_metadata(file)
    file_bytes = await read_upload_file_with_limit(
        file,
        settings.MAX_PHOTO_UPLOAD_BYTES,
        empty_detail="Uploaded image file is empty.",
        too_large_detail="Uploaded image exceeds the 5 MB size limit.",
    )
    detected_format = validate_photo_image_bytes(file_bytes)
    canonical_extension, canonical_content_type = PHOTO_FORMAT_METADATA[detected_format]
    canonical_filename = f"{Path(filename).stem or 'photo'}{canonical_extension}"

    background_tasks.add_task(
        process_photo_upload_in_background,
        person.id,
        file_bytes,
        canonical_filename,
        canonical_content_type,
    )
    return {"message": "Photo upload received and processing started in background"}


@router.post(
    "/upload",
    status_code=status.HTTP_202_ACCEPTED,
    summary="Upload em lote de pessoas (CSV, XLSX ou Parquet)",
    dependencies=[Depends(RoleChecker([PerfilOperador.ADMIN]))],
)
async def upload_people(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
) -> dict[str, str]:
    filename = (file.filename or "").strip()
    file_extension = Path(filename).suffix.lower()
    if file_extension not in ALLOWED_UPLOAD_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Formato de arquivo inválido. Envie .csv, .xlsx ou .parquet.",
        )

    max_upload_bytes = settings.MAX_BATCH_UPLOAD_BYTES
    megabyte = 1024 * 1024
    too_large_detail = (
        f"Uploaded file exceeds the {max_upload_bytes // megabyte} MB size limit."
        if max_upload_bytes >= megabyte and max_upload_bytes % megabyte == 0
        else None
    )
    file_bytes = await read_upload_file_with_limit(
        file,
        max_upload_bytes,
        empty_detail="O arquivo enviado está vazio.",
        too_large_detail=too_large_detail,
    )
    await run_in_threadpool(validate_spreadsheet_file, file_bytes, filename)

    try:
        validated_dataframe = await run_in_threadpool(
            parse_and_validate_batch_dataframe,
            file_bytes,
            filename,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Failed to parse the uploaded spreadsheet file.",
        ) from exc

    background_tasks.add_task(
        process_upload_in_background,
        file_bytes,
        filename,
        validated_dataframe,
    )
    return {"message": "Upload recebido e processamento iniciado em background"}


@router.get(
    "",
    response_model=list[PessoaResponse],
    dependencies=[Depends(RoleChecker([PerfilOperador.ADMIN]))],
)
def list_people(
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=200),
    db: Session = Depends(get_db),
):
    return (
        db.query(Pessoa)
        .filter(Pessoa.deleted_at.is_(None))
        .offset(skip)
        .limit(limit)
        .all()
    )


@router.get("/{matricula}", response_model=PessoaDetailResponse)
@limiter.limit(get_person_read_rate_limit)
def get_person_by_matricula(
    request: Request,
    person: Pessoa = Depends(verify_person_read_access),
    actor: UsuarioSistema | Pessoa = Depends(get_current_actor),
) -> PessoaDetailResponse:
    movement_responses = (
        build_person_movement_responses(person.movimentacoes)
        if isinstance(actor, Pessoa)
        else build_movement_responses(person.movimentacoes)
    )

    return PessoaDetailResponse(
        id=person.id,
        matricula=person.matricula,
        nome=person.nome,
        cpf=person.cpf,
        tipo_vinculo=person.tipo_vinculo,
        modalidade=person.modalidade,
        curso=person.curso,
        data_nascimento=person.data_nascimento,
        status_matricula=person.status_matricula,
        is_interno=person.is_interno,
        email=person.email,
        foto_url=person.foto_url,
        status=person.status,
        qr_code_hash=person.qr_code_hash,
        card_version=person.card_version,
        created_at=person.created_at,
        updated_at=person.updated_at,
        movimentacoes=movement_responses,
    )


def _get_active_person_or_404(db: Session, matricula: str) -> Pessoa:
    person = (
        db.query(Pessoa)
        .filter(Pessoa.matricula == matricula, Pessoa.deleted_at.is_(None))
        .first()
    )
    if not person:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Pessoa não encontrado"
        )
    return person


def _build_printed_qr_response(person: Pessoa) -> PrintedQrCardResponse:
    return PrintedQrCardResponse(
        matricula=person.matricula,
        card_version=person.card_version,
        qr_token=generate_printed_qr_token(person.id, person.card_version),
    )


@router.get("/me/printed-qr", response_model=PrintedQrCardResponse)
def get_my_printed_qr_card(
    current_person: Pessoa = Depends(get_current_person),
) -> PrintedQrCardResponse:
    validate_student_status(current_person)
    return _build_printed_qr_response(current_person)


@router.get(
    "/{matricula}/printed-qr",
    response_model=PrintedQrCardResponse,
    dependencies=[Depends(RoleChecker([PerfilOperador.ADMIN]))],
)
def get_printed_qr_card(
    matricula: str,
    db: Session = Depends(get_db),
) -> PrintedQrCardResponse:
    person = _get_active_person_or_404(db, matricula)
    return _build_printed_qr_response(person)


@router.post(
    "/{matricula}/reissue-card",
    response_model=PrintedQrCardResponse,
    dependencies=[Depends(RoleChecker([PerfilOperador.ADMIN]))],
)
def reissue_printed_qr_card(
    matricula: str,
    db: Session = Depends(get_db),
) -> PrintedQrCardResponse:
    person = _get_active_person_or_404(db, matricula)
    person.card_version += 1
    db.commit()
    db.refresh(person)
    return _build_printed_qr_response(person)


@router.patch(
    "/{matricula}",
    response_model=PessoaResponse,
    dependencies=[Depends(RoleChecker([PerfilOperador.ADMIN]))],
)
def update_person(
    matricula: str,
    person_in: PessoaUpdate,
    db: Session = Depends(get_db),
):
    person = _get_active_person_or_404(db, matricula)

    update_data = person_in.model_dump(exclude_unset=True)

    for non_nullable in ("nome", "cpf", "tipo_vinculo"):
        if non_nullable in update_data and update_data[non_nullable] is None:
            del update_data[non_nullable]

    if "cpf" in update_data and update_data["cpf"] != person.cpf:
        existing_by_cpf = (
            db.query(Pessoa)
            .filter(Pessoa.cpf == update_data["cpf"], Pessoa.id != person.id)
            .first()
        )
        if existing_by_cpf:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Já existe uma pessoa cadastrada com este CPF.",
            )

    if (
        "email" in update_data
        and update_data["email"] is not None
        and update_data["email"] != (person.email or "").strip().lower()
    ):
        existing_by_email = find_by_email(
            db, update_data["email"], exclude_person_id=person.id
        )
        if existing_by_email:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Já existe uma pessoa cadastrada com este e-mail.",
            )

    for field, value in update_data.items():
        setattr(person, field, value)

    db.commit()
    db.refresh(person)
    return person
