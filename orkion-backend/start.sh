#!/bin/sh
set -e

echo "Running database migrations..."

# Check if alembic_version table exists (i.e., if any migration ran before)
python -c "
import os, asyncio
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy import text

async def check():
    url = os.environ['DATABASE_URL']
    engine = create_async_engine(url)
    async with engine.connect() as conn:
        try:
            result = await conn.execute(text(\"SELECT version_num FROM alembic_version LIMIT 1\"))
            rows = result.fetchall()
            print('VERSION:' + (rows[0][0] if rows else 'EMPTY'))
        except Exception:
            print('VERSION:NOTEXIST')
    await engine.dispose()

asyncio.run(check())
" 2>/dev/null | grep -q "VERSION:EMPTY" && {
    echo "Partial migration detected (alembic_version empty). Stamping head..."
    alembic stamp head
}

# Now run migrations normally (will be no-op if already at head)
alembic upgrade head

echo "Starting server..."
exec uvicorn app.main:app --host 0.0.0.0 --port 8000
