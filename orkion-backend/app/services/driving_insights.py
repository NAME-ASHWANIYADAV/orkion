"""Driving insights service — computes wear forecasts and weather recommendations."""
from __future__ import annotations

from datetime import date


def compute_wear_forecast(
    avg_daily_km: float,
    estimated_odometer_km: int,
    highway_ratio: float = 0.5,
    rough_road_exposure: float = 0.0,
) -> dict:
    """Estimate wear for key consumables based on driving profile."""
    city_ratio = 1 - highway_ratio

    # Tyre wear — highway easier, city harder, rough road much harder
    tyre_wear_factor = 0.5 + city_ratio * 0.3 + rough_road_exposure * 0.6
    tyre_life_km = int(50000 / tyre_wear_factor)
    tyre_remaining_pct = max(0, min(100, int((1 - estimated_odometer_km / tyre_life_km) * 100)))

    # Brake pads — city driving wears faster
    brake_life_km = int(40000 / (0.4 + city_ratio * 0.8))
    brake_remaining_pct = max(0, min(100, int((1 - estimated_odometer_km / brake_life_km) * 100)))

    # Battery — typically 3–5 years, city stop-start stress
    battery_life_km = int(60000 / (0.6 + city_ratio * 0.4))
    battery_remaining_pct = max(0, min(100, int((1 - estimated_odometer_km / battery_life_km) * 100)))

    # Timing belt (if applicable) — 80,000–100,000 km
    timing_belt_due_km = 80000
    timing_belt_remaining_pct = max(0, min(100, int((1 - estimated_odometer_km / timing_belt_due_km) * 100)))

    return {
        "tyres": {
            "remaining_pct": tyre_remaining_pct,
            "life_km": tyre_life_km,
            "status": _wear_status(tyre_remaining_pct),
        },
        "brake_pads": {
            "remaining_pct": brake_remaining_pct,
            "life_km": brake_life_km,
            "status": _wear_status(brake_remaining_pct),
        },
        "battery": {
            "remaining_pct": battery_remaining_pct,
            "life_km": battery_life_km,
            "status": _wear_status(battery_remaining_pct),
        },
        "timing_belt": {
            "remaining_pct": timing_belt_remaining_pct,
            "due_km": timing_belt_due_km,
            "status": _wear_status(timing_belt_remaining_pct),
        },
    }


def _wear_status(pct: int) -> str:
    if pct <= 10:
        return "critical"
    if pct <= 30:
        return "warning"
    if pct <= 60:
        return "good"
    return "excellent"


def get_weather_recommendations(city: str, month: int | None = None) -> list[dict]:
    """Return season-appropriate recommendations for the given city context."""
    if month is None:
        month = date.today().month

    recs = []

    # Monsoon (June–September in India)
    if 6 <= month <= 9:
        recs += [
            {"type": "safety", "title": "Check wiper blades", "detail": "Worn wipers reduce visibility in heavy rain. Replace if streaking."},
            {"type": "maintenance", "title": "Anti-rust undercoat", "detail": "Protect the underbody from monsoon water and mud damage."},
            {"type": "tyre", "title": "Tyre tread depth check", "detail": "Minimum 1.6mm tread is essential for wet-road grip."},
        ]

    # Winter (November–February)
    elif month in (11, 12, 1, 2):
        recs += [
            {"type": "fluid", "title": "Coolant level check", "detail": "Ensure correct antifreeze concentration for cold mornings."},
            {"type": "battery", "title": "Battery load test", "detail": "Cold weather reduces battery capacity. Test before it fails you."},
            {"type": "fluid", "title": "Windshield washer fluid", "detail": "Top up with winter-rated fluid to prevent freezing."},
        ]

    # Summer (March–May)
    else:
        recs += [
            {"type": "fluid", "title": "AC service check", "detail": "Ensure refrigerant levels are correct before peak heat."},
            {"type": "coolant", "title": "Radiator coolant flush", "detail": "Prevent overheating on long summer drives."},
            {"type": "tyre", "title": "Tyre pressure check", "detail": "Heat increases tyre pressure. Check more frequently in summer."},
        ]

    return recs
