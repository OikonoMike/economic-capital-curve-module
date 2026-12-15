from datetime import date, datetime, timezone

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
    def __init__(self, rows):
        self.rows = rows

    def execute(self, query, params):
        return FakeResult(self.rows)


sample_row = {
    "report_date": date(2026, 10, 30),
    "scenario_id": 0,
    "scenario_code": "BASE",
    "tenor_label": "1Y",
    "tenor_years": 1.0,
    "t_mid_years": 1.0,
    "rate_pct": 10.5,
    "discount_factor": 0.9,
    "method": "moex",
    "is_interpolated": False,
    "is_extrapolated": False,
    "calculated_at": datetime(2026, 10, 30, tzinfo=timezone.utc),
    "run_type": "manual",
    "started_by": "test",
    "started_at": datetime(2026, 10, 30, tzinfo=timezone.utc),
}


def test_get_curves_success():
    app.dependency_overrides[get_db] = lambda: FakeConnection([sample_row])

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
            "tenor_label": label,
            "tenor_years": tenor,
            "t_mid_years": t_mid,
            "rate_pct": rates.get(label, 13.0),
            "discount_factor": round((1 + rates.get(label, 13.0) / 100) ** -t_mid, 6),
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
        assert "Неизвестные бакеты" in response.json()["detail"]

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
