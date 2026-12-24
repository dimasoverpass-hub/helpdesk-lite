import asyncio
import os

from sqlalchemy import create_engine
from sqlalchemy.engine import URL
from sqlalchemy.orm import DeclarativeBase, sessionmaker
from sqlalchemy.pool import NullPool

_db_lock = asyncio.Lock()
_engine = None
_SessionLocal = None
_initialized = False


class Base(DeclarativeBase):
    pass


def _build_engine(request):
    """Build a SQLAlchemy engine from Cloudflare Hyperdrive or local DATABASE_URL."""
    env = request.scope.get("env")
    hyperdrive = getattr(env, "HYPERDRIVE", None) if env is not None else None

    if hyperdrive is not None:
        url = URL.create(
            "postgresql+pg8000",
            username=hyperdrive.user,
            password=hyperdrive.password,
            host=hyperdrive.host,
            port=int(hyperdrive.port),
            database=hyperdrive.database,
        )
        return create_engine(
            url,
            poolclass=NullPool,
            connect_args={"ssl_context": False},
        )

    database_url = os.getenv("DATABASE_URL")
    if database_url:
        if database_url.startswith("postgres://"):
            database_url = database_url.replace("postgres://", "postgresql+pg8000://", 1)
        elif database_url.startswith("postgresql://"):
            database_url = database_url.replace("postgresql://", "postgresql+pg8000://", 1)
        return create_engine(database_url, poolclass=NullPool)

    raise RuntimeError(
        "Не найдена привязка HYPERDRIVE. Сначала подключите Supabase через Cloudflare Hyperdrive."
    )


async def get_db(request):
    """Serialize synchronous SQLAlchemy access as required by Python Workers."""
    global _engine, _SessionLocal, _initialized

    async with _db_lock:
        if _engine is None:
            _engine = _build_engine(request)
            _SessionLocal = sessionmaker(bind=_engine, autoflush=False, autocommit=False)

        db = _SessionLocal()
        try:
            if not _initialized:
                Base.metadata.create_all(bind=_engine)
                from .seed import seed_demo_data
                seed_demo_data(db)
                _initialized = True
            yield db
        finally:
            db.close()
