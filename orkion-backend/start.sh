#!/bin/sh
set -e

echo "Running database migrations..."

# Check if core tables exist but alembic_version is empty (partial migration state)
python << 'EOF'
import os, asyncio, sys
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy import text

async def check_and_stamp():
    url = os.environ["DATABASE_URL"]
    engine = create_async_engine(url)
    async with engine.connect() as conn:
        # Check if 'tenants' table exists
        r = await conn.execute(text(
            "SELECT COUNT(*) FROM information_schema.tables "
            "WHERE table_name='tenants' AND table_schema='public'"
        ))
        tables_exist = r.scalar() > 0

        if tables_exist:
            # Check if alembic_version has an entry
            try:
                r2 = await conn.execute(text("SELECT COUNT(*) FROM alembic_version"))
                alembic_count = r2.scalar()
            except Exception:
                alembic_count = 0

            if alembic_count == 0:
                print("PARTIAL_MIGRATION_DETECTED")
            else:
                print("ALEMBIC_OK")
        else:
            print("FRESH_DB")
    await engine.dispose()

result = asyncio.run(check_and_stamp())
EOF

STAMP_STATUS=$(python << 'EOF'
import os, asyncio
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy import text

async def check():
    url = os.environ["DATABASE_URL"]
    engine = create_async_engine(url)
    async with engine.connect() as conn:
        r = await conn.execute(text(
            "SELECT COUNT(*) FROM information_schema.tables "
            "WHERE table_name='tenants' AND table_schema='public'"
        ))
        tables_exist = r.scalar() > 0
        if tables_exist:
            try:
                r2 = await conn.execute(text("SELECT COUNT(*) FROM alembic_version"))
                alembic_count = r2.scalar()
            except Exception:
                alembic_count = 0
            if alembic_count == 0:
                print("PARTIAL")
            else:
                print("OK")
        else:
            print("FRESH")
    await engine.dispose()

asyncio.run(check())
EOF
)

echo "DB state: $STAMP_STATUS"

if [ "$STAMP_STATUS" = "PARTIAL" ]; then
    echo "Partial migration detected — stamping head to sync alembic state..."
    alembic stamp head
fi

alembic upgrade head

echo "Starting server..."
exec uvicorn app.main:app --host 0.0.0.0 --port 8000
