import os
from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker
from sqlalchemy.pool import NullPool


def database_url() -> str:
    url = os.getenv("DATABASE_URL", "sqlite:///./helpdesk.db")
    if url.startswith("postgres://"):
        url = url.replace("postgres://", "postgresql+psycopg://", 1)
    elif url.startswith("postgresql://"):
        url = url.replace("postgresql://", "postgresql+psycopg://", 1)
    return url


_db_url = database_url()
_connect_args = {"check_same_thread": False} if _db_url.startswith("sqlite") else {}
_engine_options = {"pool_pre_ping": True, "connect_args": _connect_args}

# Serverless instances should not retain a per-process pool of database
# connections. Supabase Transaction Pooler is recommended for this setup.
if os.getenv("VERCEL"):
    _engine_options["poolclass"] = NullPool

engine = create_engine(_db_url, **_engine_options)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
