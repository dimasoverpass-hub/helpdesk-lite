"""Cloudflare Python Worker entry point for HelpDesk Lite."""
from workers import asgi
from app.main import app

Default = asgi.entrypoint(app)
