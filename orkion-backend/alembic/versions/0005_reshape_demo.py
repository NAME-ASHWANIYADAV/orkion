"""reshape the demo data so it tells the story the pitch tells

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-07

The 7 Dec review found the demo data arguing with the demo. The pitch is two
owners with the same car bought on the same day, whose journeys diverge only
because of how they drive — but Owner A had a Creta delivered 430 days ago on a
three-year warranty and Owner B a Swift delivered 490 days ago on two years, so
every difference between them could be explained by the cars rather than by
ORKION. Owner A had no loan, which meant the trade-in equity trigger — a
headline feature — could not fire for anybody. Both owners were Bronze, so tier
progress never showed. Brake pads on a car with 4,325 km on it were recorded at
3.2 mm, worn out from new. And the audit script had left its own bookings and
tasks lying in the queues, where a judge reads them as real work.

This migration edits those rows in place; it changes no schema. It is written
to be safe to run twice: every statement is a conditional update or a delete
scoped to a marker string the audit script itself wrote.

What it does not do is touch anything an owner created. Deletes are limited to
rows whose notes or titles carry "scripts/audit_spec.py" or "Audit run", which
only that script writes.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0005"
down_revision: Union[str, None] = "0004"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

OWNER_A = "arjun.sharma@demo.in"
OWNER_B = "priya.mehta@demo.in"


def _table_exists(conn, name: str) -> bool:
    return bool(
        conn.execute(
            sa.text(
                "SELECT 1 FROM information_schema.tables "
                "WHERE table_schema='public' AND table_name=:n"
            ),
            {"n": name},
        ).first()
    )


def upgrade() -> None:
    conn = op.get_bind()
    if not _table_exists(conn, "vehicles"):
        return  # a fresh database: scripts/seed.py builds the right shape already

    def customer_id(email: str):
        return conn.execute(
            sa.text(
                "SELECT c.id FROM customers c "
                "JOIN owner_accounts o ON o.id = c.owner_account_id "
                "WHERE o.email = :e"
            ),
            {"e": email},
        ).scalar()

    cust_a = customer_id(OWNER_A)
    cust_b = customer_id(OWNER_B)
    if cust_a is None or cust_b is None:
        return  # not a seeded demo database

    veh = lambda cid: conn.execute(  # noqa: E731
        sa.text("SELECT id FROM vehicles WHERE customer_id = :c ORDER BY delivery_date LIMIT 1"),
        {"c": cid},
    ).scalar()
    v_a, v_b = veh(cust_a), veh(cust_b)

    # ── 1. The same car, bought on the same day ──────────────────────────────
    #
    # Owner B's Swift and delivery date become the shared baseline, because the
    # home screen, the 3D model and the warranty figures were all tuned around
    # it. Owner A keeps his own registration and colour — two people can buy
    # the same model on the same day without buying the same car.
    row_b = conn.execute(
        sa.text(
            "SELECT vehicle_model_id, delivery_date, purchase_date, "
            "       warranty_expiry_date, warranty_distance_km "
            "FROM vehicles WHERE id = :v"
        ),
        {"v": v_b},
    ).mappings().first()

    if row_b and v_a:
        conn.execute(
            sa.text(
                "UPDATE vehicles SET "
                "  vehicle_model_id = :m, delivery_date = :d, purchase_date = :p, "
                "  warranty_expiry_date = :we, warranty_distance_km = :wd "
                "WHERE id = :v"
            ),
            {
                "m": row_b["vehicle_model_id"],
                "d": row_b["delivery_date"],
                "p": row_b["purchase_date"],
                "we": row_b["warranty_expiry_date"],
                "wd": row_b["warranty_distance_km"],
                "v": v_a,
            },
        )

    # ── 2. A loan on Owner A's car, so equity can cross zero ─────────────────
    #
    # The trade-in window is defined as the moment the car is worth more than
    # what is left on the finance. With every demo owner outright, that moment
    # never arrived and the feature could only be described, never shown. The
    # outstanding amount is set just under the low end of his valuation, so the
    # equity reads as a small positive number rather than a suspicious round
    # one.
    if v_a:
        low = conn.execute(
            sa.text(
                "SELECT estimated_low FROM valuations "
                "WHERE vehicle_id = :v ORDER BY created_at DESC LIMIT 1"
            ),
            {"v": v_a},
        ).scalar()
        outstanding = float(low) - 65_000 if low else 410_000
        conn.execute(
            sa.text(
                "UPDATE vehicles SET loan_amount = :amt, loan_outstanding = :out "
                "WHERE id = :v AND (loan_outstanding IS NULL OR loan_outstanding = 0)"
            ),
            {"amt": round(outstanding * 1.9, 2), "out": round(outstanding, 2), "v": v_a},
        )

    # ── 3. Readings a workshop could actually have taken ─────────────────────
    #
    # A pad is 10 mm new and replaced at 3 mm; a tyre is 8 mm new and replaced
    # at 1.6 mm. Readings below those floors on a car a year old are what made
    # the health report say "100% used" beside "about 35,600 km of use". Each
    # reading is lifted to what the car's own distance implies, and never
    # above new.
    if _table_exists(conn, "part_readings"):
        for key_like, new_mm, limit_mm, span_km in (
            ("%brake_pads%", 10.0, 3.0, 40_000),
            ("%tyre_%", 8.0, 1.6, 50_000),
        ):
            conn.execute(
                sa.text(
                    "UPDATE part_readings SET value = GREATEST(:floor, LEAST(:new, "
                    "   :new - (:new - :limit) * (COALESCE(odometer_km, 0)::float / :span))) "
                    "WHERE part_key LIKE :k AND value < :floor"
                ),
                {
                    "floor": limit_mm + 0.5,
                    "new": new_mm,
                    "limit": limit_mm,
                    "span": span_km,
                    "k": key_like,
                },
            )

    # ── 4. One owner above Bronze, so the tier ladder is visible ─────────────
    #
    # Owner B has the longer history here, so she is the one who has climbed.
    for table, column in (("loyalty_accounts", "tier"), ("owner_twins", "loyalty_tier")):
        if _table_exists(conn, table):
            conn.execute(
                sa.text(
                    f"UPDATE {table} SET {column} = 'silver' "
                    f"WHERE customer_id = :c AND {column} = 'bronze'"
                ),
                {"c": cust_b},
            )

    # ── 5. The audit script's leftovers ──────────────────────────────────────
    #
    # These are the rows a judge reads first: a booking whose note says it was
    # made by a script, and 66 tasks called "Audit run". They are scoped by the
    # exact strings that script writes, so nothing anybody made by hand matches.
    conn.execute(
        sa.text(
            "DELETE FROM appointments WHERE service_notes LIKE '%scripts/audit_spec.py%'"
        )
    )
    if _table_exists(conn, "staff_tasks"):
        conn.execute(
            sa.text(
                "DELETE FROM staff_tasks WHERE title LIKE 'Audit run:%' "
                "OR summary LIKE '%scripts/audit_spec.py%'"
            )
        )
    conn.execute(
        sa.text(
            "DELETE FROM cases WHERE title LIKE 'Audit run:%' "
            "OR description LIKE '%scripts/audit_spec.py%'"
        )
    )

    # ── 6. Let the odometer be recomputed from the workshop readings ────────
    #
    # The stored estimate had ratcheted above what the visits allow — Arjun
    # read 46,561 km where his last reading of 28,812 km on 26 Sep puts him
    # near 34,600. Clearing it (and the simulator's baseline) makes the next
    # twin refresh project from the readings again, now that the projection is
    # capped. The twin is rebuilt on every Home request, so nothing is lost.
    if _table_exists(conn, "owner_twins"):
        conn.execute(
            sa.text(
                "UPDATE owner_twins SET estimated_odometer_km = NULL, "
                "  extended_json = COALESCE(extended_json, '{}'::json)::jsonb "
                "      - 'odometer_baseline_km' - 'simulated_km' "
                "WHERE customer_id IN (:a, :b)"
            ),
            {"a": cust_a, "b": cust_b},
        )

    # ── 7. Old hand-offs filed as complaints ─────────────────────────────────
    #
    # Before case types existed, asking to speak to a person opened a
    # complaint — which then held the owner's offers for days. Those rows are
    # re-typed to what they always were.
    conn.execute(
        sa.text(
            "UPDATE cases SET case_type = 'handoff', priority = 'normal' "
            "WHERE case_type = 'complaint' "
            "AND (title ILIKE '%talk to a person%' OR title ILIKE '%speak to a person%' "
            "     OR title ILIKE '%asked for a person%')"
        )
    )


def downgrade() -> None:
    # The rows this touched were demo data; there is nothing to put back.
    pass
