
"""Drive assignment, offline completion and reconciliation on the TeamFlow AVD."""

import json
import os
from pathlib import Path
import runpy
from urllib.request import Request, urlopen
from uuid import uuid4

ui = runpy.run_path(str(Path(__file__).with_name("android-witness.py")))
device, launch, find, tap, enter = (ui[name] for name in ("device", "launch", "find", "tap", "enter"))
login, sign_out, screenshot = (ui[name] for name in ("login", "sign_out", "screenshot"))
port = os.environ["TEAMFLOW_WITNESS_PORT"]
title = "Check display cards"
pending = "Completion saved on this device. Awaiting sync."


def lead_request(path, body=None):
    headers = {"Authorization": "Bearer " + os.environ["TEAMFLOW_WITNESS_LEAD"]}
    if body:
        headers.update({"Content-Type": "application/json", "Idempotency-Key": str(uuid4())})
    request = Request(f"http://127.0.0.1:{port}{path}",
                      data=json.dumps(body).encode() if body else None, headers=headers)
    with urlopen(request, timeout=15) as response:
        return json.load(response)


def back():
    device("shell", "input", "keyevent", "4")


def run():
    device("shell", "am", "force-stop", ui["package"])
    launch()
    find("Sign in to TeamFlow", timeout=70, dismiss_dev_menu=True)
    login("task-lead")
    find("Shift agenda")
    tap("Tasks")
    tap("New task")
    tap("Fixture task-first", scroll=True)
    enter("Task title", "Check%sdisplay%scards")
    enter("Instructions (optional)", "Use%sthe%ssynthetic%scards")
    enter("Local due date and time (YYYY-MM-DDTHH:mm)", "2026-12-01T14:30")
    tap("High priority", scroll=True)
    tap("Save task", scroll=True)
    find("Task created")
    tap("View created task")
    find("Revision 1")
    screenshot("task-assigned.png")
    back()
    back()
    find("Shift agenda")
    sign_out()

    login("task-first")
    find("Hi, Fixture task-first")
    tap("Tasks")
    tap(f"Open {title}", scroll=True)
    tap("Start task", scroll=True)
    find("In progress")
    enter("Completion note (optional)", "Counted%sthe%sdisplay%soffline")
    device("reverse", "--remove", "tcp:5751")
    tap("Complete task", scroll=True)
    find(pending)
    screenshot("task-completion-pending.png")
    device("shell", "am", "force-stop", ui["package"])
    launch()
    find("Try again", timeout=65, dismiss_dev_menu=True)
    task = lead_request("/v1/tasks")[0]
    assert task["state"] == "in_progress" and task["version"] == 2
    changed = lead_request(f"/v1/tasks/{task['id']}/transitions", {
        "action": "reassign", "assigneeId": os.environ["TEAMFLOW_WITNESS_NEXT"],
        "expectedRevision": 2, "reason": "Fixture coverage moved",
    })
    assert changed["task"]["state"] == "assigned" and changed["task"]["version"] == 3
    device("reverse", "tcp:5751", f"tcp:{port}")
    tap("Try again")
    find("Hi, Fixture task-first")
    tap("Tasks")
    find("Completion awaiting supervisor review", scroll=True, timeout=60)
    find("Counted the display offline")
    screenshot("task-completion-reconciliation.png")
    back()
    find("Hi, Fixture task-first")
    sign_out()

    login("task-lead")
    find("Shift agenda")
    tap("Tasks")
    find("Completion awaiting supervisor review", scroll=True)
    enter("Reason for reviewing this report", "Confirmed%sthe%sreport%sand%sretained%sreassignment")
    tap("Mark report reviewed", scroll=True)
    find("Completion report reviewed")
    screenshot("task-completion-reviewed.png")
    back()
    find("Shift agenda")
    sign_out()

    login("task-second")
    find("Hi, Fixture task-second")
    tap("Tasks")
    tap(f"Open {title}", scroll=True)
    find("Assigned to Fixture task-second")
    find("Revision 3")
    back()
    back()
    find("Hi, Fixture task-second")
    sign_out()


if __name__ == "__main__":
    run()
