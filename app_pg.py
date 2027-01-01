"""PostgreSQL-backed Expense Tracker API.

Required environment variables:
  DATABASE_URL   PostgreSQL connection URL
  JWT_SECRET_KEY Long random secret used to sign login tokens

This file intentionally does not read or write the JSON data files.
"""

from datetime import date, datetime, timedelta, timezone
from pathlib import Path
import hashlib
import os
import secrets

import jwt
import psycopg
from psycopg.rows import dict_row
from fastapi import Depends, FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field


BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
DATABASE_URL = os.getenv("DATABASE_URL")
SECRET_KEY = os.getenv("JWT_SECRET_KEY")
ALGORITHM = "HS256"
TOKEN_EXPIRE_MINUTES = 60

if not DATABASE_URL:
    raise RuntimeError("DATABASE_URL environment variable is not set.")
if not SECRET_KEY:
    raise RuntimeError("JWT_SECRET_KEY environment variable is not set.")
if not STATIC_DIR.is_dir():
    raise RuntimeError(f"Static folder not found: {STATIC_DIR}")

app = FastAPI(title="Expense Tracker")
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")
security = HTTPBearer(auto_error=False)


def get_connection():
    # Render PostgreSQL connections require TLS. This also works for local
    # PostgreSQL servers configured to accept SSL.
    return psycopg.connect(DATABASE_URL, sslmode="require", row_factory=dict_row)


def hash_password(password: str, salt: bytes) -> str:
    return hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, 600000
    ).hex()


def verify_password(password: str, user: dict) -> bool:
    try:
        salt = bytes.fromhex(user["password_salt"])
        calculated = hash_password(password, salt)
        return secrets.compare_digest(calculated, user["password_hash"])
    except (KeyError, TypeError, ValueError):
        return False


class LoginRequest(BaseModel):
    username: str
    password: str


class PasswordChange(BaseModel):
    current_password: str
    new_password: str = Field(min_length=12)


class Expense(BaseModel):
    person: str | None = None
    amount: float = Field(gt=0)
    category: str = Field(min_length=1)
    date: date


class PersonCreate(BaseModel):
    name: str = Field(min_length=1, max_length=50)


class UserCreate(BaseModel):
    username: str = Field(min_length=3, max_length=50)
    person: str
    temporary_password: str = Field(min_length=12)


def get_user_by_username(username: str):
    with get_connection() as conn:
        return conn.execute(
            """SELECT username, person, role, password_salt, password_hash,
                      active, must_change_password
               FROM users WHERE username = %s""",
            (username,),
        ).fetchone()


def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security),
):
    if credentials is None:
        raise HTTPException(status_code=401, detail="Please log in")
    try:
        payload = jwt.decode(
            credentials.credentials, SECRET_KEY, algorithms=[ALGORITHM]
        )
        username = payload.get("sub")
        if not username:
            raise HTTPException(status_code=401, detail="Invalid login token")
        user = get_user_by_username(username)
        if user is None or not user["active"]:
            raise HTTPException(
                status_code=401, detail="Account not found or inactive"
            )
        return user
    except jwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=401, detail="Login expired. Please log in again."
        )
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid login token")


def get_ready_user(user=Depends(get_current_user)):
    if user["must_change_password"]:
        raise HTTPException(
            status_code=403,
            detail="Please change your temporary password first",
        )
    return user


def require_admin(user=Depends(get_ready_user)):
    if user["role"] != "admin":
        raise HTTPException(
            status_code=403, detail="Administrator permission required"
        )
    return user


def active_people():
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT name FROM people WHERE active = TRUE ORDER BY name"
        ).fetchall()
    return [row["name"] for row in rows]


@app.get("/website")
def website():
    return FileResponse(str(STATIC_DIR / "index.html"))


@app.get("/")
def home():
    return {
        "message": "Welcome to Expense Tracker!",
        "application": "Expense Tracker",
        "maximum_users": 10,
        "status": "Running successfully",
    }


@app.post("/auth/login")
def login(request: LoginRequest):
    user = get_user_by_username(request.username.strip().lower())
    if user is None or not user["active"] or not verify_password(request.password, user):
        raise HTTPException(status_code=401, detail="Incorrect username or password")

    expiry = datetime.now(timezone.utc) + timedelta(minutes=TOKEN_EXPIRE_MINUTES)
    token = jwt.encode(
        {"sub": user["username"], "exp": expiry}, SECRET_KEY, algorithm=ALGORITHM
    )
    return {
        "message": "Login successful",
        "access_token": token,
        "token_type": "bearer",
        "username": user["username"],
        "person": user["person"],
        "role": user["role"],
        "must_change_password": user["must_change_password"],
    }


@app.get("/auth/me")
def my_account(user=Depends(get_current_user)):
    return {
        "username": user["username"],
        "person": user["person"],
        "role": user["role"],
        "must_change_password": user["must_change_password"],
    }


@app.post("/auth/change-password")
def change_password(request: PasswordChange, user=Depends(get_current_user)):
    if not verify_password(request.current_password, user):
        raise HTTPException(status_code=400, detail="Current password is incorrect")
    if request.current_password == request.new_password:
        raise HTTPException(status_code=400, detail="New password must be different")

    salt = secrets.token_bytes(16)
    new_hash = hash_password(request.new_password, salt)
    with get_connection() as conn:
        conn.execute(
            """UPDATE users SET password_salt = %s, password_hash = %s,
                      must_change_password = FALSE WHERE username = %s""",
            (salt.hex(), new_hash, user["username"]),
        )
    return {"message": "Password changed successfully. Please log in again."}


@app.get("/people")
def view_people(user=Depends(get_ready_user)):
    names = active_people()
    return {"total_people": len(names), "maximum_people": 10, "people": names}


@app.post("/people")
def add_person(person: PersonCreate, user=Depends(require_admin)):
    name = person.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Person name cannot be empty")
    with get_connection() as conn:
        existing = conn.execute(
            "SELECT name, active FROM people WHERE lower(name) = lower(%s)",
            (name,),
        ).fetchone()
        if existing and existing["active"]:
            raise HTTPException(status_code=400, detail="Person already exists")
        count = conn.execute(
            "SELECT COUNT(*) AS count FROM people WHERE active = TRUE"
        ).fetchone()["count"]
        if count >= 10:
            raise HTTPException(status_code=400, detail="Maximum 10 people allowed")
        if existing:
            conn.execute("UPDATE people SET active = TRUE WHERE name = %s", (existing["name"],))
            name = existing["name"]
        else:
            conn.execute("INSERT INTO people (name, active) VALUES (%s, TRUE)", (name,))
    return {"message": "Person added successfully", "person": name}


@app.delete("/people/{person_name}")
def delete_person(person_name: str, user=Depends(require_admin)):
    with get_connection() as conn:
        person = conn.execute(
            "SELECT name FROM people WHERE lower(name) = lower(%s) AND active = TRUE",
            (person_name,),
        ).fetchone()
        if person is None:
            raise HTTPException(status_code=404, detail="Person not found")
        if person["name"].lower() == user["person"].lower():
            raise HTTPException(
                status_code=400, detail="You cannot delete your own person record"
            )
        conn.execute("UPDATE people SET active = FALSE WHERE name = %s", (person["name"],))
        conn.execute(
            "UPDATE users SET active = FALSE WHERE lower(person) = lower(%s)",
            (person["name"],),
        )
    return {
        "message": "Person removed from active list",
        "person": person["name"],
        "old_expenses_preserved": True,
    }


@app.get("/users")
def view_users(user=Depends(require_admin)):
    with get_connection() as conn:
        rows = conn.execute(
            """SELECT username, person, role, active FROM users
               ORDER BY username"""
        ).fetchall()
    return {
        "total_users": sum(1 for row in rows if row["active"]),
        "users": rows,
    }


@app.post("/users")
def create_user(request: UserCreate, user=Depends(require_admin)):
    username = request.username.strip().lower()
    person = request.person.strip()
    with get_connection() as conn:
        if conn.execute(
            "SELECT 1 FROM users WHERE lower(username) = lower(%s)", (username,)
        ).fetchone():
            raise HTTPException(status_code=400, detail="Username already exists")
        person_row = conn.execute(
            "SELECT name FROM people WHERE lower(name) = lower(%s) AND active = TRUE",
            (person,),
        ).fetchone()
        if person_row is None:
            raise HTTPException(
                status_code=404, detail="Person not found. Add the person first."
            )
        person = person_row["name"]
        if conn.execute(
            "SELECT 1 FROM users WHERE lower(person) = lower(%s) AND active = TRUE",
            (person,),
        ).fetchone():
            raise HTTPException(
                status_code=400, detail="This person already has an active account"
            )
        active_count = conn.execute(
            "SELECT COUNT(*) AS count FROM users WHERE active = TRUE"
        ).fetchone()["count"]
        if active_count >= 10:
            raise HTTPException(status_code=400, detail="Maximum 10 active accounts allowed")
        salt = secrets.token_bytes(16)
        conn.execute(
            """INSERT INTO users
               (username, person, role, password_salt, password_hash, active, must_change_password)
               VALUES (%s, %s, 'user', %s, %s, TRUE, TRUE)""",
            (username, person, salt.hex(), hash_password(request.temporary_password, salt)),
        )
    return {
        "message": "User account created successfully",
        "username": username,
        "person": person,
        "role": "user",
        "must_change_password": True,
    }


@app.post("/expenses")
def add_expense(expense: Expense, user=Depends(get_ready_user)):
    with get_connection() as conn:
        people = active_people()
        if user["role"] == "admin":
            person_name = expense.person
            if not person_name or person_name not in people:
                raise HTTPException(status_code=404, detail="Select a valid active person")
        else:
            person_name = user["person"]
            if person_name not in people:
                raise HTTPException(status_code=403, detail="Your person account is inactive")

        row = conn.execute(
            """INSERT INTO expenses (person, amount, category, expense_date)
               VALUES (%s, %s, %s, %s) RETURNING id, person, amount, category, expense_date""",
            (person_name, expense.amount, expense.category, expense.date),
        ).fetchone()
    return {
        "message": "Expense added successfully",
        "expense": {
            "id": row["id"], "person": row["person"], "amount": float(row["amount"]),
            "category": row["category"], "date": row["expense_date"].isoformat(),
        },
    }


def expense_to_dict(row):
    return {
        "id": row["id"],
        "person": row["person"],
        "amount": float(row["amount"]),
        "category": row["category"],
        "date": row["expense_date"].isoformat(),
    }


@app.get("/expenses")
def view_expenses(user=Depends(get_ready_user)):
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT id, person, amount, category, expense_date FROM expenses ORDER BY id"
        ).fetchall()
    records = [expense_to_dict(row) for row in rows]
    return {"total_expenses": len(records), "expenses": records}


@app.get("/expenses/mine")
def view_my_expenses(user=Depends(get_ready_user)):
    with get_connection() as conn:
        rows = conn.execute(
            """SELECT id, person, amount, category, expense_date FROM expenses
               WHERE lower(person) = lower(%s) ORDER BY id""",
            (user["person"],),
        ).fetchall()
    records = [expense_to_dict(row) for row in rows]
    return {"total_expenses": len(records), "expenses": records}


@app.put("/expenses/{expense_id}")
def edit_expense(expense_id: int, updated_expense: Expense, user=Depends(require_admin)):
    with get_connection() as conn:
        people = active_people()
        if updated_expense.person not in people:
            raise HTTPException(status_code=404, detail="Person not found")
        row = conn.execute(
            """UPDATE expenses SET person = %s, amount = %s, category = %s,
                      expense_date = %s WHERE id = %s
               RETURNING id, person, amount, category, expense_date""",
            (updated_expense.person, updated_expense.amount, updated_expense.category,
             updated_expense.date, expense_id),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Expense not found")
    return {"message": "Expense updated successfully", "expense": expense_to_dict(row)}


@app.delete("/expenses/{expense_id}")
def delete_expense(expense_id: int, user=Depends(require_admin)):
    with get_connection() as conn:
        row = conn.execute(
            "DELETE FROM expenses WHERE id = %s RETURNING id", (expense_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Expense not found")
    return {"message": "Expense deleted successfully", "deleted_expense_id": expense_id}
