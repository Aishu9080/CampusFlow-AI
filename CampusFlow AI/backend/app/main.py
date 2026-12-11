import io, json, os, re, uuid
from datetime import datetime
from typing import Optional
from fastapi import FastAPI, Depends, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlalchemy.orm import Session
from jose import jwt
import fitz
from docx import Document as DocxDocument
from passlib.context import CryptContext
from .database import Base, engine, get_db
from .models import *

Base.metadata.create_all(bind=engine)
app = FastAPI(title="CampusFlow AI", version="1.0.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=True, allow_methods=["*"], allow_headers=["*"])
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
SECRET = os.getenv("JWT_SECRET", "development-secret-change-me")

class AuthRequest(BaseModel):
    name: Optional[str] = None
    email: str
    password: str
    department: Optional[str] = ""
    year: Optional[str] = ""
    cgpa: Optional[float] = 0.0

class ApprovalRequest(BaseModel):
    status: str

def extract_text(filename: str, data: bytes) -> str:
    lower = filename.lower()
    if lower.endswith(".pdf"):
        with fitz.open(stream=data, filetype="pdf") as doc:
            return "\n".join(page.get_text() for page in doc)
    if lower.endswith(".docx"):
        doc = DocxDocument(io.BytesIO(data))
        return "\n".join(p.text for p in doc.paragraphs)
    return data.decode("utf-8", errors="replace")

def classify(text: str):
    low = text.lower()
    if any(k in low for k in ("placement", "company", "job role", "campus drive", "registration")):
        return "Placement announcement", 0.92
    if any(k in low for k in ("examination", "exam timetable", "subject", "paper")):
        return "Examination timetable", 0.90
    if any(k in low for k in ("assignment", "submission", "deadline")):
        return "Assignment notification", 0.91
    return "Uncertain", 0.35

def extract_info(text: str, category: str):
    dates = re.findall(r"\b(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|(?:\d{1,2}\s+[A-Za-z]+\s+\d{4}))\b", text)
    info = {"title": None, "organization": None, "category": category, "important_dates": dates,
            "eligibility": None, "location": None, "required_actions": [], "target_audience": None,
            "review_required": category == "Uncertain"}
    title_match = re.search(r"(?:Notice|Announcement)[：:\-]\s*(.+)", text, re.I)
    company_match = re.search(r"(?:Company|Organization)[：:\-]\s*(.+)", text, re.I)
    role_match = re.search(r"(?:Job Role|Position)[：:\-]\s*(.+)", text, re.I)
    if title_match: info["title"] = title_match.group(1).strip()
    if company_match: info["organization"] = company_match.group(1).strip()
    info["role"] = role_match.group(1).strip() if role_match else None
    if "placement" in category.lower():
        info["required_actions"] = ["register", "create placement record", "schedule reminder", "prepare notification"]
    elif "examination" in category.lower():
        info["required_actions"] = ["create calendar events", "detect conflicts", "create preparation tasks"]
    elif "assignment" in category.lower():
        info["required_actions"] = ["create task", "add calendar deadline", "generate checklist"]
    return info

@app.get("/api/health")
def health(): return {"status": "ok", "mode": "development"}

@app.post("/api/auth/register")
def register(req: AuthRequest, db: Session = Depends(get_db)):
    if db.query(User).filter(User.email == req.email.lower()).first():
        raise HTTPException(409, "Email already registered")
    user = User(name=req.name or req.email.split("@")[0], email=req.email.lower(),
                password_hash=pwd_context.hash(req.password), department=req.department or "",
                year=req.year or "", cgpa=req.cgpa or 0)
    db.add(user); db.commit(); db.refresh(user)
    token = jwt.encode({"sub": str(user.id)}, SECRET, algorithm="HS256")
    return {"access_token": token, "user": {"id": user.id, "name": user.name, "email": user.email, "role": user.role}}

@app.post("/api/auth/login")
def login(req: AuthRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == req.email.lower()).first()
    if not user or not pwd_context.verify(req.password, user.password_hash):
        raise HTTPException(401, "Invalid email or password")
    token = jwt.encode({"sub": str(user.id)}, SECRET, algorithm="HS256")
    return {"access_token": token, "user": {"id": user.id, "name": user.name, "email": user.email, "role": user.role}}

@app.get("/api/dashboard")
def dashboard(db: Session = Depends(get_db)):
    docs = db.query(Document).count(); workflows = db.query(Workflow).count()
    success = db.query(Workflow).filter(Workflow.status == "awaiting_approval").count()
    return {"documents": docs, "tasks": db.query(Task).count(), "events": db.query(CalendarEvent).count(),
            "notifications": db.query(ExecutionLog).filter(ExecutionLog.action.contains("email")).count(),
            "successful": db.query(Workflow).filter(Workflow.status == "completed").count(),
            "failed": db.query(Workflow).filter(Workflow.status == "failed").count(),
            "pending_approvals": db.query(Approval).filter(Approval.status == "pending").count(),
            "recent": [{"agent": l.agent, "action": l.action, "status": l.status, "time": l.created_at.isoformat()}
                       for l in db.query(ExecutionLog).order_by(ExecutionLog.id.desc()).limit(8)],
            "categories": [
                {"name": "Placement", "value": db.query(Document).filter(Document.category.ilike("%Placement%")).count()},
                {"name": "Examination", "value": db.query(Document).filter(Document.category.ilike("%Examination%")).count()},
                {"name": "Assignment", "value": db.query(Document).filter(Document.category.ilike("%Assignment%")).count()}
            ]}

@app.post("/api/documents")
async def upload_document(file: UploadFile = File(...), db: Session = Depends(get_db)):
    allowed = {".pdf": "application/pdf", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".txt": "text/plain"}
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in allowed: raise HTTPException(400, "Only PDF, DOCX and TXT files are allowed")
    data = await file.read()
    if len(data) > 10 * 1024 * 1024: raise HTTPException(413, "File exceeds 10 MB")
    text = extract_text(file.filename or "document.txt", data)
    category, confidence = classify(text)
    extracted = extract_info(text, category)
    document = Document(user_id=1, filename=file.filename or "document", content=text[:50000],
                        category=category, confidence=confidence, status="understood", extracted=json.dumps(extracted))
    db.add(document); db.commit(); db.refresh(document)

    workflow = Workflow(user_id=1, document_id=document.id, status="awaiting_approval",
                        stages=json.dumps(["understanding","classification","planning","routing","approval"]))
    db.add(workflow); db.commit(); db.refresh(workflow)
    actions = []
    if "placement" in category.lower():
        actions.append(("Create placement tracker record", "Google Sheets", {"company": extracted["organization"], "role": extracted["role"], "deadline": extracted["important_dates"][0] if extracted["important_dates"] else None}))
        actions.append(("Create deadline reminder", "Google Calendar", {"title": f"{extracted['organization'] or 'Placement'} registration", "date": extracted["important_dates"][0] if extracted["important_dates"] else None}))
        actions.append(("Prepare eligible student notification", "Gmail", {"mode": "prepared-only", "subject": "Placement opportunity"}))
    elif "examination" in category.lower():
        actions.append(("Create examination calendar events", "Google Calendar", {"dates": extracted["important_dates"]}))
        actions.append(("Create preparation tasks", "Task Manager", {"dates": extracted["important_dates"]}))
    elif "assignment" in category.lower():
        actions.append(("Create assignment task", "Task Manager", {"deadline": extracted["important_dates"][0] if extracted["important_dates"] else None}))
        actions.append(("Add deadline reminder", "Google Calendar", {"date": extracted["important_dates"][0] if extracted["important_dates"] else None}))
    else:
        actions.append(("Request human classification confirmation", "Approval Center", {"reason": "Confidence is below threshold"}))
    for action, destination, payload in actions:
        db.add(Approval(workflow_id=workflow.id, action=action, destination=destination, payload=json.dumps(payload)))
    db.add(ExecutionLog(workflow_id=workflow.id, agent="Document Understanding Agent", action="extract_document", status="success", details=json.dumps({"filename": file.filename, "category": category})))
    db.add(ExecutionLog(workflow_id=workflow.id, agent="Workflow Planning Agent", action="plan_workflow", status="success", details=json.dumps({"actions": len(actions)})))
    db.commit()
    return {"id": document.id, "filename": document.filename, "category": category, "confidence": confidence,
            "status": document.status, "extracted": extracted, "workflow_id": workflow.id}

@app.get("/api/documents")
def documents(db: Session = Depends(get_db)):
    return [{"id": d.id, "filename": d.filename, "category": d.category, "confidence": d.confidence,
             "status": d.status, "created_at": d.created_at.isoformat(), "extracted": json.loads(d.extracted)}
            for d in db.query(Document).order_by(Document.id.desc()).all()]

@app.get("/api/workflows")
def workflows(db: Session = Depends(get_db)):
    return [{"id": w.id, "document_id": w.document_id, "status": w.status, "stages": json.loads(w.stages),
             "created_at": w.created_at.isoformat()} for w in db.query(Workflow).order_by(Workflow.id.desc()).all()]

@app.get("/api/approvals")
def approvals(db: Session = Depends(get_db)):
    return [{"id": a.id, "workflow_id": a.workflow_id, "action": a.action, "destination": a.destination,
             "payload": json.loads(a.payload), "status": a.status} for a in db.query(Approval).order_by(Approval.id.desc()).all()]

@app.post("/api/approvals/{approval_id}")
def decide_approval(approval_id: int, req: ApprovalRequest, db: Session = Depends(get_db)):
    approval = db.query(Approval).filter(Approval.id == approval_id).first()
    if not approval:
        raise HTTPException(404, "Approval not found")
    if req.status not in {"approved", "rejected"}:
        raise HTTPException(400, "Status must be approved or rejected")
    approval.status = req.status
    history = json.loads(approval.history)
    history.append({"status": req.status, "timestamp": datetime.utcnow().isoformat()})
    approval.history = json.dumps(history)
    if req.status == "approved":
        payload = json.loads(approval.payload)
        if approval.destination == "Google Calendar":
            date = payload.get("date") or payload.get("dates", [None])[0] or "review-required"
            event = CalendarEvent(user_id=1, title=approval.action, category="deadline", date=date)
            db.add(event)
        elif approval.destination == "Task Manager":
            task = Task(user_id=1, title=approval.action, category="assignment",
                        deadline=str(payload.get("deadline") or "review-required"))
            db.add(task)
        elif approval.destination == "Google Sheets":
            placement = Placement(user_id=1, company=str(payload.get("company") or "Review required"),
                                  role=str(payload.get("role") or "Role not specified"),
                                  eligibility="Profile check pending", deadline=str(payload.get("deadline") or "review-required"))
            db.add(placement)
        db.add(ExecutionLog(workflow_id=approval.workflow_id, agent="Tool Execution Agent",
                            action=approval.action, status="success",
                            details=json.dumps({"destination": approval.destination, "mode": "mock"})))
    else:
        db.add(ExecutionLog(workflow_id=approval.workflow_id, agent="Human Approval System",
                            action="reject_action", status="rejected",
                            details=json.dumps({"action": approval.action})))
    pending = db.query(Approval).filter(Approval.workflow_id == approval.workflow_id,
                                        Approval.status == "pending").count()
    workflow = db.query(Workflow).filter(Workflow.id == approval.workflow_id).first()
    if not pending:
        workflow.status = "completed"
        workflow.stages = json.dumps(["understanding","classification","planning","routing","approval","execution","verification"])
        db.add(ExecutionLog(workflow_id=workflow.id, agent="Verification Agent",
                            action="verify_execution", status="success",
                            details=json.dumps({"idempotency_key": str(uuid.uuid4())})))
    db.commit()
    return {"id": approval.id, "status": approval.status}

@app.get("/api/tasks")
def tasks(db: Session = Depends(get_db)):
    return [{"id": t.id, "title": t.title, "category": t.category, "deadline": t.deadline,
             "priority": t.priority, "completed": t.completed}
            for t in db.query(Task).order_by(Task.id.desc()).all()]

@app.post("/api/tasks")
def create_task(payload: dict, db: Session = Depends(get_db)):
    task = Task(user_id=1, title=payload["title"], category=payload.get("category", "general"),
                deadline=payload.get("deadline", ""), priority=payload.get("priority", "medium"))
    db.add(task); db.commit(); db.refresh(task)
    return {"id": task.id, "title": task.title}

@app.post("/api/tasks/{task_id}/toggle")
def toggle_task(task_id: int, db: Session = Depends(get_db)):
    task = db.query(Task).filter(Task.id == task_id).first()
    if not task: raise HTTPException(404, "Task not found")
    task.completed = not task.completed
    db.commit()
    return {"id": task.id, "completed": task.completed}

@app.get("/api/calendar")
def calendar(db: Session = Depends(get_db)):
    return [{"id": e.id, "title": e.title, "category": e.category, "date": e.date, "conflict": e.conflict}
            for e in db.query(CalendarEvent).order_by(CalendarEvent.id.desc()).all()]

@app.get("/api/placements")
def placements(db: Session = Depends(get_db)):
    return [{"id": p.id, "company": p.company, "role": p.role, "eligibility": p.eligibility,
             "deadline": p.deadline, "status": p.status}
            for p in db.query(Placement).order_by(Placement.id.desc()).all()]

@app.get("/api/history")
def history(db: Session = Depends(get_db)):
    return [{"id": l.id, "workflow_id": l.workflow_id, "agent": l.agent, "action": l.action,
             "status": l.status, "details": json.loads(l.details),
             "created_at": l.created_at.isoformat()}
            for l in db.query(ExecutionLog).order_by(ExecutionLog.id.desc()).all()]

@app.get("/api/settings")
def settings():
    return {"mock_integrations": not os.getenv("GOOGLE_CREDENTIALS_JSON"),
            "groq_configured": bool(os.getenv("GROQ_API_KEY")),
            "database": "PostgreSQL" if os.getenv("DATABASE_URL", "").startswith("postgres") else "SQLite (development)",
            "notification_preferences": {"email": True, "calendar": True, "task": True}}

@app.post("/api/documents/demo")
def create_demo(db: Session = Depends(get_db)):
    samples = [
        ("Placement_Drive_TCS.txt", "Placement Announcement: TCS\nCompany: TCS\nJob Role: Graduate Trainee\nRegistration deadline: 20-12-2026\nEligibility: CGPA 7.0 and above"),
        ("Examination_Timetable.txt", "Examination timetable\nSubject: Mathematics\nExam date: 15-01-2027\nSubject: Computer Science\nExam date: 16-01-2027"),
        ("Assignment_Notification.txt", "Assignment notification\nTitle: Database Systems Project\nSubmission deadline: 22-12-2026")
    ]
    created = []
    for filename, text in samples:
        category, confidence = classify(text)
        extracted = extract_info(text, category)
        doc = Document(user_id=1, filename=filename, content=text, category=category,
                       confidence=confidence, status="understood", extracted=json.dumps(extracted))
        db.add(doc); db.commit(); db.refresh(doc)
        wf = Workflow(user_id=1, document_id=doc.id, status="awaiting_approval",
                      stages=json.dumps(["understanding","classification","planning","routing","approval"]))
        db.add(wf); db.commit(); db.refresh(wf)
        if "Placement" in category:
            actions = [("Create placement tracker record","Google Sheets",{"company": extracted["organization"],"role": extracted["role"],"deadline": extracted["important_dates"][0]}),
                       ("Create deadline reminder","Google Calendar",{"date": extracted["important_dates"][0]}),
                       ("Prepare eligible student notification","Gmail",{"subject":"Placement opportunity","mode":"approval-required"})]
        elif "Examination" in category:
            actions = [("Create examination calendar events","Google Calendar",{"dates": extracted["important_dates"]}),
                       ("Create preparation tasks","Task Manager",{"dates": extracted["important_dates"]})]
        else:
            actions = [("Create assignment task","Task Manager",{"deadline": extracted["important_dates"][0]}),
                       ("Add deadline reminder","Google Calendar",{"date": extracted["important_dates"][0]})]
        for action,destination,payload in actions:
            db.add(Approval(workflow_id=wf.id, action=action, destination=destination, payload=json.dumps(payload)))
        db.add(ExecutionLog(workflow_id=wf.id, agent="Document Understanding Agent", action="extract_document",
                            status="success", details=json.dumps({"filename": filename,"category":category})))
        db.commit()
        created.append({"filename": filename, "workflow_id": wf.id, "category": category})
    return {"created": created}
