"""Verify TeamFlow task create reply loss and retained staff outboxes on Android."""

import os
from pathlib import Path
import runpy
from time import monotonic, sleep
from urllib.request import Request, urlopen

ui = runpy.run_path(str(Path(__file__).with_name("android-witness.py")))
device, launch, find, tap, enter, login = (ui[name] for name in ("device", "launch", "find", "tap", "enter", "login"))

TITLE = "Handover checklist"
LEAD = "handover-lead"
FIRST = "handover-first"
SECOND = "handover-second"
RELEASE = os.environ.get("TEAMFLOW_WITNESS_RELEASE") == "1"
COUNTS = f"Clock records: {2 if RELEASE else 1}. Task completions: 1. Need attention: 0."
EMPTY = "Clock records: 0. Task completions: 0. Need attention: 0."


def back():
    device("shell", "input", "keyevent", "4")


def reopen():
    device("shell", "am", "force-stop", ui["package"])
    launch()


def control(action):
    port = os.environ["TEAMFLOW_WITNESS_PORT"]
    with urlopen(Request(f"http://127.0.0.1:{port}/witness/{action}", method="POST"), timeout=15):
        pass


def sign_out():
    tap("Sign out", scroll=True)
    find("Sign out of TeamFlow?")
    tap("Sign out")
    find("Sign in to TeamFlow")


def fill_task():
    tap("Fixture handover-first", scroll=True)
    enter("Task title", "Handover%schecklist")
    enter("Local due date and time (YYYY-MM-DDTHH:mm)", "2026-12-01T14:30")
    tap("Save task", scroll=True)


def task_creation():
    login(LEAD)
    find("Shift agenda")
    tap("Tasks")
    tap("New task")
    fill_task()
    find("Task creation pending", scroll=True)
    back()
    reopen()
    find("Shift agenda", timeout=65, dismiss_dev_menu=True)
    tap("Tasks")
    tap("New task")
    find("Task creation pending")
    find(TITLE)
    if RELEASE:
        control("resume-task-create")
    tap("Retry task creation")
    find("Task created")
    tap("View created task")
    find("Revision 1")
    if RELEASE:
        control("check-original-task")
    back()
    tap("New task")
    fill_task()
    find("Task created")
    tap("View created task")
    find("Revision 1")
    print("Android: recovered the original intent after process stop and saved one deliberate repeat.", flush=True)
    back()
    back()
    tap("Account")
    sign_out()


def staff_handover():
    login(FIRST)
    find("Hi, Fixture handover-first")
    if RELEASE:
        find("Published · Revision 2", scroll=True)
        device("shell", "input", "swipe", "500", "540", "500", "2050", "300")
    tap("Tasks")
    tap(f"Open {TITLE}", scroll=True)
    tap("Start task", scroll=True)
    find("In progress")
    enter("Completion note (optional)", "Completed%soffline")
    control("offline")
    tap("Complete task", scroll=True)
    find("Completion saved on this device. Awaiting sync.")
    reopen()
    find("Hi, Fixture handover-first", timeout=75, dismiss_dev_menu=True)
    find("Connection unavailable. Device observations stay on this device until they can be sent for review.", scroll=True)
    tap("Clock in", scroll=True)
    tap("Confirm")
    find("Sync time records", scroll=True)
    if RELEASE:
        tap("Clock out", scroll=True)
        tap("Confirm")
    device("shell", "input", "swipe", "500", "540", "500", "2050", "300")
    tap("Account")
    find(COUNTS, timeout=45)
    tap("Sign out", scroll=True)
    tap("Dismiss")
    find(COUNTS)
    control("interrupt-logout")
    tap("Sign out", scroll=True)
    tap("Sign out")
    find("Sign out on this device", scroll=True)
    control("resume-logout")
    reopen()
    find("Sign in to TeamFlow", timeout=75, dismiss_dev_menu=True)

    login(SECOND)
    find("Hi, Fixture handover-second")
    tap("Account")
    find(EMPTY)
    sign_out()

    login(FIRST)
    find("Hi, Fixture handover-first")
    tap("Account")
    find(COUNTS)
    update = os.environ.get("TEAMFLOW_WITNESS_UPGRADE_APK")
    if update:
        deadline = monotonic() + 240
        while not Path(update).is_file() and monotonic() < deadline:
            sleep(2)
        if not Path(update).is_file():
            raise RuntimeError("The signed update APK was not available for the upgrade step")
        device("install", "-r", update)
        reopen()
        find("Hi, Fixture handover-first", timeout=85)
        tap("Account")
        find(COUNTS)
        print("Android: same-signer upgrade preserved the session and both pending records.", flush=True)
    if RELEASE:
        control("restart")
    control("expire-staff")
    reopen()
    find("Sign in to TeamFlow", timeout=75, dismiss_dev_menu=True)
    login(FIRST)
    find("Hi, Fixture handover-first")
    tap("Account")
    find(COUNTS)
    control("online")
    tap("Review or sync clock records")
    tap("Sync time records", scroll=True)
    find("Awaiting review", scroll=True, timeout=65)
    device("shell", "input", "swipe", "500", "540", "500", "2050", "300")
    tap("Account")
    find(EMPTY, timeout=65)
    print("Android: cancellation, other-user isolation, retained work and same-user sync passed.", flush=True)
    if RELEASE:
        sign_out()
        login(LEAD)
        find("Shift agenda")
        tap("Clock review")
        find("Fixture handover-first", scroll=True)
        enter("Review reason", "Synthetic%spair%schecked")
        tap("Accept both punches", scroll=True)
        find("Record the time between these two device captures?")
        tap("Confirm")
        find("No observations are waiting for review.")
        print("Android: an independent supervisor accepted the original offline pair.", flush=True)


if __name__ == "__main__":
    if RELEASE:
        launch()
    else:
        reopen()
    find("Sign in to TeamFlow", timeout=95, dismiss_dev_menu=True)
    if os.environ.get("TEAMFLOW_WITNESS_STAFF_ONLY") != "1":
        task_creation()
    staff_handover()
