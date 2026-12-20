from datetime import date, datetime

from pydantic import BaseModel, Field, model_validator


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


class CustomScenarioShift(BaseModel):
    tenor_label: str | None = None
    tenor_months: float | None = Field(
        default=None,
        gt=0,
        allow_inf_nan=False,
    )
    shift_pp: float = Field(allow_inf_nan=False)

    @model_validator(mode="after")
    def validate_tenor(self):
        if (self.tenor_label is None) == (self.tenor_months is None):
            raise ValueError(
                "Укажите ровно один параметр: tenor_label или tenor_months"
            )

        if self.tenor_label is not None:
            self.tenor_label = self.tenor_label.strip().lower()

            if not self.tenor_label:
                raise ValueError("Название срока не может быть пустым")

        return self


class CustomScenarioRequest(BaseModel):
    report_date: date
    shifts: list[CustomScenarioShift]


class CustomScenarioPoint(BaseModel):
    tenor_label: str
    tenor_years: float
    base_rate_pct: float
    shift_pp: float
    rate_pct: float
    base_discount_factor: float
    discount_factor: float
    method: str
    is_interpolated: bool
    is_extrapolated: bool
    calculated_at: datetime


class CustomScenarioResponse(BaseModel):
    report_date: date
    points: list[CustomScenarioPoint]
