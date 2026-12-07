"""Captures the README screens from the real TeamFlow development build on the dedicated TeamFlow_API35 AVD.

tools/android-screens.ts seeds a fictional business through the HTTP API and starts this driver. The driver only
signs in as each role, opens the screen, waits for its text and takes the screenshot. It changes no app code.
Before the first run, turn off the development client's Tools button in its menu so no build-only overlay is drawn.
"""

import os
from pathlib import Path
import re
import subprocess
import time
from xml.etree import ElementTree

serial = os.environ["TEAMFLOW_SERIAL"]
adb = os.environ["TEAMFLOW_ADB"]
package = "com.localportfolio.teamflow.dev"
launch_uri = "teamflow-dev://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A5752"
evidence = Path(os.environ["TEAMFLOW_SCREENS_DIR"])
evidence.mkdir(parents=True, exist_ok=True)
business = os.environ["TEAMFLOW_BUSINESS"]
password = os.environ["TEAMFLOW_PASSWORD"]
api_port = os.environ["TEAMFLOW_WITNESS_PORT"]
staff = os.environ["TEAMFLOW_STAFF_HANDLE"], os.environ["TEAMFLOW_STAFF_NAME"]
lead = os.environ["TEAMFLOW_LEAD_HANDLE"], os.environ["TEAMFLOW_LEAD_NAME"]
admin = os.environ["TEAMFLOW_ADMIN_HANDLE"], os.environ["TEAMFLOW_ADMIN_NAME"]
task_title = os.environ["TEAMFLOW_TASK_TITLE"]
week_file = os.environ["TEAMFLOW_WEEK_FILE"]
published = "Published · Revision 2"


def device(*args, binary=False, check=True):
    result = subprocess.run([adb, "-s", serial, *args], capture_output=True, check=check, timeout=35)
    return result.stdout if binary else result.stdout.decode("utf-8", errors="replace")


def launch():
    device("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", launch_uri, package)


def nodes():
    result = device("shell", "uiautomator", "dump", "/data/local/tmp/teamflow-window.xml", check=False)
    if "dumped to:" not in result:
        return []
    xml = device("shell", "cat", "/data/local/tmp/teamflow-window.xml", check=False)
    try:
        return list(ElementTree.fromstring(xml).iter("node"))
    except ElementTree.ParseError:
        return []


def center(node):
    points = [int(value) for value in re.findall(r"\d+", node.attrib.get("bounds", ""))]
    if len(points) == 4 and points[0] < points[2] and points[1] < points[3]:
        return str((points[0] + points[2]) // 2), str((points[1] + points[3]) // 2)
    return None


def find(label, *, kind=None, scroll=False, timeout=35, prefix=False, enabled=False):
    deadline = time.monotonic() + timeout
    wanted = label.casefold()
    while time.monotonic() < deadline:
        for node in nodes():
            attrs = node.attrib
            if kind and not attrs.get("class", "").endswith(kind):
                continue
            if enabled and attrs.get("enabled") != "true":
                continue
            names = (attrs.get("text", "").casefold(), attrs.get("content-desc", "").casefold())
            hit = any(name.startswith(wanted) for name in names) if prefix else wanted in names
            if hit and center(node):
                return node
        if scroll:
            device("shell", "input", "swipe", "500", "1900", "500", "650", "350")
        else:
            time.sleep(0.4)
    raise AssertionError(f"Screen capture did not find: {label}")


def tap(label, **options):
    device("shell", "input", "tap", *center(find(label, **options)))


def enter(label, value):
    node = find(label, kind="EditText", scroll=True)
    device("shell", "input", "tap", *center(node))
    device("shell", "input", "text", value)
    device("shell", "input", "keyevent", "111")


def to_top():
    for _ in range(2):
        device("shell", "input", "swipe", "500", "600", "500", "2000", "280")


def shot(name):
    time.sleep(1.2)
    # Demo mode freezes the status-bar clock at the moment it was entered, so set it to the device's current time.
    now = device("shell", "date", "+%H%M").strip()
    device("shell", "am", "broadcast", "-a", "com.android.systemui.demo", "-e", "command", "clock", "-e", "hhmm", now, check=False)
    time.sleep(0.6)
    (evidence / name).write_bytes(device("exec-out", "screencap", "-p", binary=True))
    print(f"Captured {name}", flush=True)


def sign_in(person, landing):
    enter("Business handle", business)
    enter("Account handle", person[0])
    enter("Password", password)
    tap("Sign in", scroll=True)
    find(landing)


def sign_out():
    to_top()
    tap("Account", scroll=True)
    tap("Sign out", scroll=True)
    find("Sign out of TeamFlow?")
    tap("Sign out")
    find("Sign in to TeamFlow")


def confirm_punch(button):
    tap(button, enabled=True)
    find("Confirm")
    tap("Confirm")


def staff_screens():
    sign_in(staff, f"Hi, {staff[1]}")
    find("Clocked out")
    find(published)
    find("Clock in", enabled=True)
    shot("staff-today.png")
    confirm_punch("Clock in")
    find("Clocked in", timeout=40)
    find("Last confirmed punch", prefix=True)
    shot("clock-staff-online.png")
    time.sleep(8)
    confirm_punch("Clock out")
    find("Clocked out", timeout=40)
    device("reverse", "--remove", "tcp:5751")
    # The app may reuse a kept-alive connection. The API closes idle ones after five seconds, so wait them out.
    time.sleep(8)
    tap("Sync time records", enabled=True)
    find("Connection unavailable.", prefix=True, timeout=40)
    confirm_punch("Clock in")
    find("Clock-in", prefix=True)
    time.sleep(6)
    confirm_punch("Clock out")
    find("Clock-out", prefix=True)
    to_top()
    shot("clock-staff-offline.png")
    device("reverse", "tcp:5751", f"tcp:{api_port}")
    tap("Sync time records", enabled=True)
    find("Awaiting review", timeout=40)
    print("Android: staff online punch, offline pair and reconnect delivery passed.", flush=True)
    sign_out()


def supervisor_screens():
    sign_in(lead, "Shift agenda")
    tap(published, scroll=True)
    find("Current times")
    shot("supervisor-publication.png")
    device("shell", "input", "keyevent", "4")
    find("Shift agenda")
    tap("Clock review", scroll=True)
    find("Accept both punches", scroll=True)
    to_top()
    shot("clock-supervisor-review.png")
    device("shell", "input", "keyevent", "4")
    find("Shift agenda")
    tap("Tasks", scroll=True)
    tap(f"Open {task_title}", scroll=True)
    find("Edit task")
    to_top()
    shot("task-assigned.png")
    device("shell", "input", "keyevent", "4")
    print("HANDOFF task-flow", flush=True)
    input()
    tap("Refresh", scroll=True)
    find("Completion report reviewed", scroll=True)
    to_top()
    device("shell", "input", "swipe", "500", "1700", "500", "1100", "300")
    shot("task-completion-reviewed.png")
    device("shell", "input", "keyevent", "4")
    find("Shift agenda")
    print("Android: supervisor shift, clock review and task screens passed.", flush=True)
    sign_out()


def admin_screens():
    print("HANDOFF payroll-week", flush=True)
    input()
    sign_in(admin, "Business setup")
    shot("administrator-setup.png")
    tap("Timesheets", scroll=True)
    tap("View timesheet", scroll=True)
    find("Prepare approved CSV")
    to_top()
    shot("timesheet-approved.png")
    tap("Prepare approved CSV")
    find(week_file, timeout=40)
    to_top()
    shot("timesheet-export.png")
    print("Android: administrator approved week and CSV passed.", flush=True)
    for _ in range(2):
        device("shell", "input", "keyevent", "4")
    find("Business setup")
    sign_out()


def run():
    device("shell", "settings", "put", "global", "sysui_demo_allowed", "1")
    device("shell", "am", "broadcast", "-a", "com.android.systemui.demo", "-e", "command", "enter", check=False)
    device(
        "shell", "am", "broadcast", "-a", "com.android.systemui.demo",
        "-e", "command", "notifications", "-e", "visible", "false", check=False,
    )
    try:
        device("shell", "am", "force-stop", package)
        launch()
        find("Sign in to TeamFlow", timeout=70)
        staff_screens()
        supervisor_screens()
        admin_screens()
    finally:
        device("shell", "am", "broadcast", "-a", "com.android.systemui.demo", "-e", "command", "exit", check=False)
        device("shell", "settings", "put", "global", "sysui_demo_allowed", "0", check=False)


if __name__ == "__main__":
    run()
