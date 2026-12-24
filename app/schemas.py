from pydantic import BaseModel, ConfigDict, EmailStr, Field

STATUSES = ("Новое", "В работе", "Решено")
PRIORITIES = ("Низкий", "Средний", "Высокий")

class TicketCreate(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    email: EmailStr
    subject: str = Field(min_length=3, max_length=180)
    message: str = Field(min_length=10, max_length=5000)
    priority: str = "Средний"

class TicketUpdate(BaseModel):
    status: str | None = None
    priority: str | None = None

class TicketOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    email: str
    subject: str
    message: str
    status: str
    priority: str
    created_at: str
