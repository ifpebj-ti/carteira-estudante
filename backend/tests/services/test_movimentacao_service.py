from datetime import datetime
from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException

from app.models.enums import SentidoMovimentacao
from app.models.movimentacao import Movimentacao
from app.models.pessoa import Pessoa
from app.services.movimentacao_service import (
    determine_next_movement_type,
    validate_student_status,
)


def test_validate_student_status_succeeds_when_student_is_active():
    student = Pessoa(status=True, status_matricula="Ativo")
    validate_student_status(student)


def test_validate_student_status_raises_403_when_student_is_inactive():
    student = Pessoa(status=False, status_matricula="Ativo")
    with pytest.raises(HTTPException) as exc_info:
        validate_student_status(student)
    assert exc_info.value.status_code == 403
    assert "inativa" in exc_info.value.detail


@pytest.mark.parametrize(
    "enrollment_status",
    [
        "Suspenso",
        "Cancelado",
        "Trancado",
        "Inativo",
        "Expulso",
        "Formado",
        None,
        "",
        "Desconhecido",
    ],
)
def test_validate_student_status_raises_403_when_enrollment_status_is_not_active(
    enrollment_status,
):
    student = Pessoa(status=True, status_matricula=enrollment_status)
    with pytest.raises(HTTPException) as exc_info:
        validate_student_status(student)
    assert exc_info.value.status_code == 403
    assert "irregular" in exc_info.value.detail


def test_determine_next_movement_type_returns_entrada_for_external_first_access():
    db_mock = MagicMock()
    mock_query = db_mock.query.return_value.filter.return_value.filter.return_value
    mock_query.order_by.return_value.first.return_value = None

    student = Pessoa(id=1, is_interno=False)
    movement_type = determine_next_movement_type(student, db_mock)
    assert movement_type == SentidoMovimentacao.ENTRADA


def test_determine_next_movement_type_returns_saida_for_internal_first_access():
    db_mock = MagicMock()
    mock_query = db_mock.query.return_value.filter.return_value.filter.return_value
    mock_query.order_by.return_value.first.return_value = None

    student = Pessoa(id=1, is_interno=True)
    movement_type = determine_next_movement_type(student, db_mock)
    assert movement_type == SentidoMovimentacao.SAIDA


def test_determine_next_movement_type_returns_saida_after_previous_entrada():
    db_mock = MagicMock()
    last_mov = Movimentacao(tipo=SentidoMovimentacao.ENTRADA, data_hora=datetime.now())
    mock_query = db_mock.query.return_value.filter.return_value.filter.return_value
    mock_query.order_by.return_value.first.return_value = last_mov

    student = Pessoa(id=1, is_interno=False)
    movement_type = determine_next_movement_type(student, db_mock)
    assert movement_type == SentidoMovimentacao.SAIDA


def test_determine_next_movement_type_returns_entrada_after_previous_saida():
    db_mock = MagicMock()
    last_mov = Movimentacao(tipo=SentidoMovimentacao.SAIDA, data_hora=datetime.now())
    mock_query = db_mock.query.return_value.filter.return_value.filter.return_value
    mock_query.order_by.return_value.first.return_value = last_mov

    student = Pessoa(id=1, is_interno=False)
    movement_type = determine_next_movement_type(student, db_mock)
    assert movement_type == SentidoMovimentacao.ENTRADA
