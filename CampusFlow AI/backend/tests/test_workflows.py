from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)

def test_health():
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"

def test_demo_workflow_and_approval():
    response = client.post("/api/documents/demo")
    assert response.status_code == 200
    created = response.json()["created"]
    assert len(created) == 3
    pending = client.get("/api/approvals").json()
    approval = next(item for item in pending if item["status"] == "pending")
    decision = client.post(f"/api/approvals/{approval['id']}", json={"status": "approved"})
    assert decision.status_code == 200
    assert decision.json()["status"] == "approved"
