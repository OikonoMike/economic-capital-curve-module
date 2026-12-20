import re
from math import isfinite
import csv
from io import StringIO, BytesIO
from datetime import date, datetime, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from sqlalchemy import text
from sqlalchemy.engine import Connection
from openpyxl import Workbook

from src.curves_api.database import get_db
from src.curves_api.schemas import (
    CurveRow,
    CustomScenarioRequest,
    CustomScenarioResponse,
)
from src.interpolate_curve import (
    calculate_discount_factor,
    get_base_rate,
)


router = APIRouter()


# Общая проверка даты для обоих endpoint
def parse_report_date(date_str: str) -> date:
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date_str):
        raise HTTPException(
            status_code=400,
            detail="Неверный формат даты. Используйте YYYY-MM-DD",
        )

    try:
        return date.fromisoformat(date_str)
    except ValueError:
        raise HTTPException(
            status_code=400,
            detail="Некорректная дата",
        )

def get_report_date(
    date_str: str = Query(..., alias="date"),
) -> date:
    return parse_report_date(date_str)


# Общий запрос к базе
def fetch_curves(
    db: Connection,
    report_date: date,
    scenario: int | None = None,
):
    query = """
        SELECT
            cl.report_date,
            cl.scenario_id,
            cl.scenario_code,
            cl.tenor_label,
            cl.tenor_years,
            cl.t_mid_years,
            cl.rate_pct,
            cl.discount_factor,
            cl.method,
            cl.is_interpolated,
            cl.is_extrapolated,
            cl.calculated_at,
            cr.run_type,
            cr.started_by,
            cr.started_at
        FROM curve_latest cl
        JOIN curve_run cr ON cr.run_id = cl.run_id
        WHERE cl.report_date = :report_date
    """

    params = {"report_date": report_date}

    if scenario is not None:
        query += " AND cl.scenario_id = :scenario"
        params["scenario"] = scenario

    query += " ORDER BY cl.scenario_id, cl.order_no"

    result = db.execute(text(query), params)
    return [dict(row) for row in result.mappings().all()]


@router.get("/curves", response_model=list[CurveRow])
def get_curves(
    report_date: date = Depends(get_report_date),
    scenario: int | None = Query(None, ge=0, le=6),
    db: Connection = Depends(get_db),
):
    rows = fetch_curves(db, report_date, scenario)

    if not rows:
        raise HTTPException(
            status_code=404,
            detail=f"Кривые за дату {report_date.isoformat()} не найдены",
        )

    return rows


@router.get("/curves/export")
def export_curves(
    report_date: date = Depends(get_report_date),
    export_format: str = Query(..., alias="format", pattern="^(csv|xlsx)$"),
    scenario: int | None = Query(None, ge=0, le=6),
    db: Connection = Depends(get_db),
):
    rows = fetch_curves(db, report_date, scenario)

    if not rows:
        raise HTTPException(
            status_code=404,
            detail=f"Кривые за дату {report_date.isoformat()} не найдены",
        )

    columns = list(rows[0].keys())
    filename = f"curves_{report_date.isoformat()}"

    if export_format == "csv":
        output = StringIO()
        writer = csv.DictWriter(output, fieldnames=columns)

        writer.writeheader()
        writer.writerows(rows)

        content = output.getvalue().encode("utf-8-sig")

        return Response(
            content=content,
            media_type="text/csv; charset=utf-8",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}.csv"'
            },
        )

    workbook = Workbook()
    worksheet = workbook.active
    worksheet.title = "Curves"

    worksheet.append(columns)

    for row in rows:
        excel_row = []

        for column in columns:
            value = row[column]

            # Excel не поддерживает datetime с часовым поясом
            if hasattr(value, "tzinfo") and value.tzinfo is not None:
                value = value.replace(tzinfo=None)

            excel_row.append(value)

        worksheet.append(excel_row)

    output = BytesIO()
    workbook.save(output)

    return Response(
        content=output.getvalue(),
        media_type=(
            "application/vnd.openxmlformats-officedocument."
            "spreadsheetml.sheet"
        ),
        headers={
            "Content-Disposition": f'attachment; filename="{filename}.xlsx"'
        },
    )

@router.post(
    "/v1/curves/custom-scenario",
    response_model=CustomScenarioResponse,
)
def calculate_custom_scenario(
    request: CustomScenarioRequest,
    db: Connection = Depends(get_db),
):
    if not any(
        item.tenor_months is not None or item.shift_pp != 0
        for item in request.shifts
    ):
        raise HTTPException(
            status_code=422,
            detail="Добавьте новый срок или укажите хотя бы один ненулевой сдвиг",
        )

    # Получаем базовую кривую вместе с run_id
    query = text("""
        SELECT
            run_id,
            LOWER(tenor_label) AS tenor_label,
            tenor_years,
            t_mid_years,
            rate_pct,
            discount_factor,
            method,
            is_interpolated,
            is_extrapolated,
            order_no
        FROM curve_latest
        WHERE report_date = :report_date
          AND scenario_id = 0
        ORDER BY order_no
    """)

    result = db.execute(
        query,
        {"report_date": request.report_date},
    )

    base_rows = [dict(row) for row in result.mappings().all()]

    if not base_rows:
        raise HTTPException(
            status_code=404,
            detail=(
                f"Базовая кривая за дату "
                f"{request.report_date.isoformat()} не найдена"
            ),
        )

    run_id = base_rows[0]["run_id"]

    # Проверяем, что все точки относятся к одному запуску
    if any(row["run_id"] != run_id for row in base_rows):
        raise HTTPException(
            status_code=500,
            detail="Базовая кривая содержит точки из разных запусков",
        )

    # Подготавливаем стандартные бакеты
    available_rows = {
        row["tenor_label"]: row
        for row in base_rows
    }

    # Получаем пользовательские сдвиги
    standard_shifts = {}
    additional_shifts = {}
    used_tenors = set()

    for item in request.shifts:
        if item.tenor_label is not None:
            label = item.tenor_label

            if label not in available_rows:
                raise HTTPException(
                    status_code=422,
                    detail=f"Неизвестный бакет: {label}",
                )

            tenor_years = Decimal(
                str(available_rows[label]["tenor_years"])
            )

            target = standard_shifts

        else:
            tenor_years = (
                Decimal(str(item.tenor_months)) / Decimal("12")
            )

            label = f"{item.tenor_months:g}m"

            target = additional_shifts

        # Проверяем повторение сроков, включая разные форматы записи
        if tenor_years in used_tenors:
            raise HTTPException(
                status_code=422,
                detail=f"Срок {label} указан повторно",
            )

        used_tenors.add(tenor_years)
        if target is additional_shifts:
            target[label] = (float(tenor_years), item.shift_pp)
        else:
            target[label] = item.shift_pp

    # Стандартные бакеты не должны повторяться в дополнительных точках
    standard_tenors = {
        Decimal(str(row["tenor_years"]))
        for row in base_rows
    }

    for label in additional_shifts:
        tenor_years = Decimal(str(float(label[:-1]) / 12))

        if tenor_years in standard_tenors:
            raise HTTPException(
                status_code=422,
                detail=(
                    f"Срок {label} уже представлен "
                    "в стандартной кривой. Используйте tenor_label."
                ),
            )

    # Получаем исходные точки MOEX только для дополнительных сроков
    x_moex = []
    y_moex = []

    if additional_shifts:
        moex_query = text("""
            SELECT tenor_years, rate_pct
            FROM moex_raw
            WHERE run_id = :run_id
            ORDER BY tenor_years
        """)

        moex_result = db.execute(
            moex_query,
            {"run_id": run_id},
        )

        moex_rows = moex_result.mappings().all()

        if len(moex_rows) < 2:
            raise HTTPException(
                status_code=500,
                detail="Недостаточно исходных точек MOEX для расчёта",
            )

        x_moex = [
            float(row["tenor_years"])
            for row in moex_rows
        ]
        y_moex = [
            float(row["rate_pct"])
            for row in moex_rows
        ]
    points = []
    # Рассчитываем стандартные точки
    for row in base_rows:
        label = row["tenor_label"]

        base_rate = Decimal(str(row["rate_pct"]))
        shift = standard_shifts.get(label, 0.0)

        rate = float(base_rate + Decimal(str(shift)))

        if not isfinite(rate) or rate <= -100:
            raise HTTPException(
                status_code=422,
                detail=(
                    f"Итоговая ставка для бакета {label} "
                    "должна быть конечной и больше −100%"
                ),
            )

        try:
            discount_factor = (
                calculate_discount_factor(
                    rate,
                    float(row["t_mid_years"]),
                )
                if shift
                else float(row["discount_factor"])
            )
        except OverflowError as exc:
            raise HTTPException(
                status_code=422,
                detail=f"Ставка для бакета {label} слишком близка к −100%",
            ) from exc

        points.append({
            "tenor_label": label,
            "tenor_years": float(row["tenor_years"]),
            "base_rate_pct": float(base_rate),
            "shift_pp": shift,
            "rate_pct": rate,
            "base_discount_factor": float(row["discount_factor"]),
            "discount_factor": discount_factor,
            "method": row["method"],
            "is_interpolated": bool(row["is_interpolated"]),
            "is_extrapolated": bool(row["is_extrapolated"]),
        })

    # Рассчитываем дополнительные точки
    for label, (tenor_years, shift) in additional_shifts.items():

        base_rate, method = get_base_rate(
            tenor_years,
            x_moex,
            y_moex,
        )

        base_rate = float(base_rate)
        rate = base_rate + shift

        if not isfinite(rate) or rate <= -100:
            raise HTTPException(
                status_code=422,
                detail=(
                    f"Итоговая ставка для срока {label} "
                    "должна быть конечной и больше −100%"
                ),
            )

        try:
            base_discount_factor = calculate_discount_factor(
                base_rate,
                tenor_years,
            )
            discount_factor = calculate_discount_factor(
                rate,
                tenor_years,
            )
        except OverflowError as exc:
            raise HTTPException(
                status_code=422,
                detail=f"Ставка для срока {label} слишком близка к −100%",
            ) from exc

        points.append({
            "tenor_label": label,
            "tenor_years": tenor_years,
            "base_rate_pct": base_rate,
            "shift_pp": shift,
            "rate_pct": rate,
            "base_discount_factor": base_discount_factor,
            "discount_factor": discount_factor,
            "method": method,
            "is_interpolated": method == "Интерполяция",
            "is_extrapolated": method == "Экстраполяция",
        })

    calculated_at = datetime.now(timezone.utc)
    return {
        "report_date": request.report_date,
        "points": [{**point, "calculated_at": calculated_at} for point in points],
    }
