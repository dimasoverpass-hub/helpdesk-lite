from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path

from fastapi import Depends, FastAPI, Form, HTTPException, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from .database import Base, SessionLocal, engine, get_db
from .models import Ticket
from .schemas import TicketCreate, TicketUpdate, STATUSES, PRIORITIES
from .seed import seed_demo_data

ROOT = Path(__file__).resolve().parent

@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        seed_demo_data(db)
    yield

app = FastAPI(title="HelpDesk Lite", version="1.0.0", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")
templates = Jinja2Templates(directory=ROOT / "templates")

def ticket_dict(ticket: Ticket):
    return {
        "id": ticket.id, "name": ticket.name, "email": ticket.email,
        "subject": ticket.subject, "message": ticket.message,
        "status": ticket.status, "priority": ticket.priority,
        "created_at": ticket.created_at.strftime("%d.%m.%Y %H:%M"),
    }

@app.get("/", response_class=HTMLResponse)
def dashboard(request: Request, q: str = "", status: str = "", db: Session = Depends(get_db)):
    query = select(Ticket)
    if q.strip():
        term = f"%{q.strip()}%"
        query = query.where(or_(
            Ticket.name.ilike(term), Ticket.email.ilike(term),
            Ticket.subject.ilike(term)
        ))
    if status in STATUSES:
        query = query.where(Ticket.status == status)
    tickets = db.scalars(query.order_by(Ticket.created_at.desc())).all()
    total = db.scalar(select(func.count(Ticket.id))) or 0
    stats = {
        "total": total,
        "new": db.scalar(select(func.count(Ticket.id)).where(Ticket.status == "Новое")) or 0,
        "progress": db.scalar(select(func.count(Ticket.id)).where(Ticket.status == "В работе")) or 0,
        "resolved": db.scalar(select(func.count(Ticket.id)).where(Ticket.status == "Решено")) or 0,
    }
    return templates.TemplateResponse("index.html", {
        "request": request, "tickets": tickets, "stats": stats,
        "q": q, "selected_status": status, "statuses": STATUSES,
    })

@app.get("/tickets/new", response_class=HTMLResponse)
def new_ticket_page(request: Request):
    return templates.TemplateResponse("new_ticket.html", {
        "request": request, "priorities": PRIORITIES
    })

@app.post("/tickets")
def create_ticket(
    name: str = Form(..., min_length=2, max_length=100),
    email: str = Form(...),
    subject: str = Form(..., min_length=3, max_length=180),
    message: str = Form(..., min_length=10, max_length=5000),
    priority: str = Form("Средний"),
    db: Session = Depends(get_db),
):
    from pydantic import EmailStr, TypeAdapter, ValidationError
    if priority not in PRIORITIES:
        raise HTTPException(status_code=422, detail="Некорректный приоритет")
    try:
        email = str(TypeAdapter(EmailStr).validate_python(email))
    except ValidationError:
        raise HTTPException(status_code=422, detail="Некорректный email")
    ticket = Ticket(name=name, email=email, subject=subject, message=message,
                    priority=priority, status="Новое")
    db.add(ticket)
    db.commit()
    db.refresh(ticket)
    return RedirectResponse(url=f"/tickets/{ticket.id}", status_code=303)

@app.get("/tickets/{ticket_id}", response_class=HTMLResponse)
def ticket_detail(ticket_id: int, request: Request, db: Session = Depends(get_db)):
    ticket = db.get(Ticket, ticket_id)
    if not ticket:
        raise HTTPException(status_code=404, detail="Обращение не найдено")
    return templates.TemplateResponse("ticket_detail.html", {
        "request": request, "ticket": ticket, "statuses": STATUSES,
        "priorities": PRIORITIES,
    })

@app.post("/tickets/{ticket_id}/update")
def update_ticket(ticket_id: int, status: str = Form(...), priority: str = Form(...), db: Session = Depends(get_db)):
    ticket = db.get(Ticket, ticket_id)
    if not ticket:
        raise HTTPException(status_code=404, detail="Обращение не найдено")
    if status not in STATUSES or priority not in PRIORITIES:
        raise HTTPException(status_code=422, detail="Некорректные значения")
    ticket.status, ticket.priority = status, priority
    db.commit()
    return RedirectResponse(url=f"/tickets/{ticket_id}", status_code=303)

@app.get("/api/tickets")
def api_tickets(q: str = "", status: str = "", db: Session = Depends(get_db)):
    query = select(Ticket)
    if q.strip():
        term = f"%{q.strip()}%"
        query = query.where(or_(Ticket.name.ilike(term), Ticket.email.ilike(term), Ticket.subject.ilike(term)))
    if status in STATUSES:
        query = query.where(Ticket.status == status)
    return [ticket_dict(t) for t in db.scalars(query.order_by(Ticket.created_at.desc())).all()]

@app.get("/api/stats")
def api_stats(db: Session = Depends(get_db)):
    return {
        "total": db.scalar(select(func.count(Ticket.id))) or 0,
        "new": db.scalar(select(func.count(Ticket.id)).where(Ticket.status == "Новое")) or 0,
        "in_progress": db.scalar(select(func.count(Ticket.id)).where(Ticket.status == "В работе")) or 0,
        "resolved": db.scalar(select(func.count(Ticket.id)).where(Ticket.status == "Решено")) or 0,
    }

@app.get("/health")
def health():
    return {"status": "ok"}
