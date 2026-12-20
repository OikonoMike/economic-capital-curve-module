from datetime import date, datetime, timezone

import pytest
from fastapi.testclient import TestClient

from src.curves_api.main import app
from src.curves_api.database import get_db
from src.interpolate_curve import GRID


class FakeResult:
    def __init__(self, rows):
        self.rows = rows

    def mappings(self):
        return self

    def all(self):
        return self.rows


class FakeConnection:
    def __init__(self, rows, moex_rows=None):
        self.rows = rows
        self.moex_rows = moex_rows or [
            {"tenor_years": 0.25, "rate_pct": 13.5384},
            {"tenor_years": 1.0, "rate_pct": 14.1835},
            {"tenor_years": 10.0, "rate_pct": 17.0535},
            {"tenor_years": 30.0, "rate_pct": 17.5},
        ]

    def execute(self, query, params):
        sql = str(query).lower()

        if "from moex_raw" in sql:
            return FakeResult(self.moex_rows)

        return FakeResult(self.rows)


def test_get_curves_success():
    app.dependency_overrides[get_db] = (
        lambda: FakeConnection([
            {
                "report_date": date(2026, 10, 30),
                "calculated_at": datetime(2026, 10, 30, 12, 0, 0),
                "run_type": "scheduled",
                "started_by": "test",
                "started_at": datetime(2026, 10, 30, 12, 0, 0),
                "scenario_id": 0,
                "scenario_code": "BASE",
                "tenor_label": "3m",
                "tenor_years": 0.25,
                "t_mid_years": 0.25,
                "rate_pct": 13.5384,
                "discount_factor": 0.968,
                "method": "moex",
                "is_interpolated": False,
                "is_extrapolated": False,
                "order_no": 1,
            }
        ])
    )

    try:
        client = TestClient(app)
        response = client.get("/curves?date=2026-10-30")

        assert response.status_code == 200
        assert len(response.json()) == 1
        assert response.json()[0]["scenario_id"] == 0
        assert response.json()[0]["scenario_code"] == "BASE"
    finally:
        app.dependency_overrides.clear()


def test_get_curves_invalid_date():
    client = TestClient(app)

    response = client.get("/curves?date=30-10-2026")

    assert response.status_code == 400


def test_get_curves_not_found():
    app.dependency_overrides[get_db] = lambda: FakeConnection([])

    try:
        client = TestClient(app)
        response = client.get("/curves?date=2026-10-30")

        assert response.status_code == 404
        assert "не найдены" in response.json()["detail"]
    finally:
        app.dependency_overrides.clear()

def make_custom_curve_rows():
    """Тестовая базовая кривая из 19 точек."""
    rates = {"3m": 13.5384, "1y": 14.1835, "10y": 17.0535}

    return [
        {
            "run_id": 1,
            "tenor_label": label,
            "tenor_years": tenor,
            "t_mid_years": t_mid,
            "rate_pct": rates.get(label, 13.0),
            "discount_factor": round(
                (1 + rates.get(label, 13.0) / 100) ** -t_mid,
                6,
            ),
            "method": "moex",
            "is_interpolated": False,
            "is_extrapolated": False,
            "order_no": index,
        }
        for index, (label, tenor, t_mid) in enumerate(GRID, start=1)
    ]


def test_custom_scenario_success():
    app.dependency_overrides[get_db] = (
        lambda: FakeConnection(make_custom_curve_rows())
    )

    try:
        client = TestClient(app)

        response = client.post(
            "/v1/curves/custom-scenario",
            json={
                "report_date": "2026-11-20",
                "shifts": [
                    {"tenor_label": "3m", "shift_pp": 2},
                    {"tenor_label": "10y", "shift_pp": -0.5},
                ],
            },
        )

        assert response.status_code == 200

        data = response.json()
        assert data["report_date"] == "2026-11-20"
        assert len(data["points"]) == 19

        points = {
            point["tenor_label"]: point
            for point in data["points"]
        }

        assert points["3m"]["base_rate_pct"] == 13.5384
        assert points["3m"]["shift_pp"] == 2
        assert points["3m"]["rate_pct"] == 15.5384
        assert points["3m"]["discount_factor"] == 0.976211

        assert points["1y"]["base_rate_pct"] == 14.1835
        assert points["1y"]["shift_pp"] == 0
        assert points["1y"]["rate_pct"] == 14.1835
        assert points["1y"]["discount_factor"] == 0.890424

        assert points["10y"]["base_rate_pct"] == 17.0535
        assert points["10y"]["shift_pp"] == -0.5
        assert points["10y"]["rate_pct"] == 16.5535
        assert points["10y"]["discount_factor"] == 0.233351

    finally:
        app.dependency_overrides.clear()


def test_custom_scenario_returns_same_calculation_time_for_all_points():
    app.dependency_overrides[get_db] = (
        lambda: FakeConnection(make_custom_curve_rows())
    )

    try:
        started_at = datetime.now(timezone.utc)
        response = TestClient(app).post(
            "/v1/curves/custom-scenario",
            json={
                "report_date": "2026-11-20",
                "shifts": [{"tenor_months": 1.5, "shift_pp": 2}],
            },
        )
        finished_at = datetime.now(timezone.utc)

        assert response.status_code == 200
        data = response.json()
        assert data["report_date"] == "2026-11-20"
        assert len(data["points"]) == 20
        assert any(point["tenor_label"] == "1.5m" for point in data["points"])
        timestamps = {point["calculated_at"] for point in data["points"]}
        assert len(timestamps) == 1
        timestamp = timestamps.pop()
        assert timestamp.endswith("Z")
        assert started_at <= datetime.fromisoformat(timestamp) <= finished_at
    finally:
        app.dependency_overrides.clear()


def test_custom_scenario_not_found():
    app.dependency_overrides[get_db] = lambda: FakeConnection([])

    try:
        client = TestClient(app)

        response = client.post(
            "/v1/curves/custom-scenario",
            json={
                "report_date": "2026-11-20",
                "shifts": [
                    {"tenor_label": "3m", "shift_pp": 2},
                ],
            },
        )

        assert response.status_code == 404

    finally:
        app.dependency_overrides.clear()


def test_custom_scenario_unknown_tenor():
    app.dependency_overrides[get_db] = (
        lambda: FakeConnection(make_custom_curve_rows())
    )

    try:
        client = TestClient(app)

        response = client.post(
            "/v1/curves/custom-scenario",
            json={
                "report_date": "2026-11-20",
                "shifts": [
                    {"tenor_label": "99y", "shift_pp": 2},
                ],
            },
        )

        assert response.status_code == 422
        assert "Неизвестный бакет" in response.json()["detail"]

    finally:
        app.dependency_overrides.clear()


def test_custom_scenario_duplicate_tenor():
    app.dependency_overrides[get_db] = (
        lambda: FakeConnection(make_custom_curve_rows())
    )

    try:
        client = TestClient(app)

        response = client.post(
            "/v1/curves/custom-scenario",
            json={
                "report_date": "2026-11-20",
                "shifts": [
                    {"tenor_label": "3m", "shift_pp": 2},
                    {"tenor_label": "3m", "shift_pp": 1},
                ],
            },
        )

        assert response.status_code == 422
        assert "повторно" in response.json()["detail"]

    finally:
        app.dependency_overrides.clear()


@pytest.mark.parametrize("standard_shift", [0, 2])
def test_custom_tenor_with_zero_shift(standard_shift):
    app.dependency_overrides[get_db] = (
        lambda: FakeConnection(make_custom_curve_rows())
    )

    try:
        shifts = [{"tenor_months": 1.5, "shift_pp": 0}]
        if standard_shift:
            shifts.append({"tenor_label": "3m", "shift_pp": standard_shift})
        response = TestClient(app).post(
            "/v1/curves/custom-scenario",
            json={"report_date": "2026-11-20", "shifts": shifts},
        )

        assert response.status_code == 200
        points = {point["tenor_label"]: point for point in response.json()["points"]}
        assert len(points) == 20
        assert points["1.5m"]["tenor_years"] == 0.125
        assert points["1.5m"]["rate_pct"] == points["1.5m"]["base_rate_pct"]
        assert points["1.5m"]["discount_factor"] == points["1.5m"]["base_discount_factor"]
        assert points["3m"]["shift_pp"] == standard_shift
    finally:
        app.dependency_overrides.clear()


def test_custom_scenario_all_zero_shifts():
    app.dependency_overrides[get_db] = (
        lambda: FakeConnection(make_custom_curve_rows())
    )

    try:
        client = TestClient(app)

        response = client.post(
            "/v1/curves/custom-scenario",
            json={
                "report_date": "2026-11-20",
                "shifts": [
                    {"tenor_label": "3m", "shift_pp": 0},
                    {"tenor_label": "10y", "shift_pp": 0},
                ],
            },
        )

        assert response.status_code == 422
        assert "ненулевой сдвиг" in response.json()["detail"]

    finally:
        app.dependency_overrides.clear()


def test_custom_scenario_rejects_rate_below_discounting_limit():
    app.dependency_overrides[get_db] = lambda: FakeConnection(make_custom_curve_rows())

    try:
        response = TestClient(app).post(
            "/v1/curves/custom-scenario",
            json={
                "report_date": "2026-11-20",
                "shifts": [{"tenor_label": "3m", "shift_pp": -120}],
            },
        )

        assert response.status_code == 422
        assert "3m" in response.json()["detail"]
    finally:
        app.dependency_overrides.clear()
