from datetime import date, datetime

from pydantic import BaseModel, Field


class CurveRow(BaseModel):
    report_date: date
    scenario_id: int
    scenario_code: str
    tenor_label: str
    tenor_years: float
    t_mid_years: float
    rate_pct: float
    discount_factor: float
    method: str
    is_interpolated: bool
    is_extrapolated: bool
    calculated_at: datetime
    run_type: str
    started_by: str | None
    started_at: datetime

from pydantic import Field


class CustomScenarioShift(BaseModel):
    tenor_label: str
    shift_pp: float = Field(allow_inf_nan=False)


class CustomScenarioRequest(BaseModel):
    report_date: date
    shifts: list[CustomScenarioShift]


class CustomScenarioPoint(BaseModel):
    tenor_label: str
    tenor_years: float
    base_rate_pct: float
    shift_pp: float
    rate_pct: float


class CustomScenarioResponse(BaseModel):
    report_date: date
    points: list[CustomScenarioPoint]