"""Drive the native clock and review workflow through the dedicated TeamFlow emulator."""

from pathlib import Path
import os
import runpy
import time
from PIL import Image

ui = runpy.run_path(str(Path(__file__).with_name("android-witness.py")))
device, launch, nodes = (ui[name] for name in ("device", "launch", "nodes"))
find, tap, enter = (ui[name] for name in ("find", "tap", "enter"))
center, sign_out, screenshot = (ui[name] for name in ("center", "sign_out", "screenshot"))
package = ui["package"]


def login(account):
    business = os.environ["TEAMFLOW_WITNESS_BUSINESS"]
    for index in range(3):
        target = find("Business handle", kind="EditText")
        device("shell", "input", "tap", *center(target))
        device("shell", "input", "keycombination", "KEYCODE_CTRL_LEFT", "KEYCODE_A")
        for part in (business,) if index == 0 else (business[:2], business[2:]):
            device("shell", "input", "text", part)
        device("shell", "input", "keyevent", "111")
        try:
            find(business, kind="EditText", timeout=5)
            break
        except AssertionError:
            if index == 2:
                raise
    enter("Account handle", account)
    enter("Password", os.environ["TEAMFLOW_WITNESS_PASSWORD"])
    tap("Sign in", scroll=True)


def wait_for_captures(total):
    deadline = time.monotonic() + 35
    matching = set()
    while time.monotonic() < deadline:
        for node in nodes():
            label = node.attrib.get("text") or node.attrib.get("content-desc", "")
            if "Awaiting sync" in label:
                matching.add(label)
        if len(matching) == total:
            return
        device("shell", "input", "swipe", "540", "1880", "540", "1200", "300")
    raise AssertionError(f"Expected {total} locally queued punches")


def punch(label):
    tap(label, scroll=True)
    tap("Confirm")


def return_to_top():
    for _ in range(3):
        device("shell", "input", "swipe", "540", "750", "540", "2100", "330")


def compact_dark_clock():
    original_scale = device("shell", "settings", "get", "system", "font_scale").strip()
    original_night = device("shell", "cmd", "uimode", "night").strip().removeprefix("Night mode: ")
    original_density = device("shell", "wm", "density").strip()
    if "Override density" in original_density or not original_scale or original_night not in {"auto", "yes", "no", "custom"}:
        raise AssertionError("Unexpected settings on the dedicated QA device")
    try:
        device("shell", "wm", "density", "540")
        device("shell", "cmd", "uimode", "night", "yes")
        device("shell", "settings", "put", "system", "font_scale", "2.0")
        device("shell", "am", "force-stop", package)
        launch()
        find("Hi, Fixture clock-worker", timeout=60, dismiss_dev_menu=True)
        device("shell", "input", "swipe", "540", "1800", "540", "850", "350")
        tap("Clock in", scroll=True)
        find("Confirm this punch for Test Floor.")
        tap("Dismiss")
        find("Clock in", scroll=True)
        screenshot("clock-dark-large-text.png")
        image = Image.open(Path(".local/android-evidence/clock-dark-large-text.png")).convert("RGB")
        if image.getpixel((10, image.height // 2)) != (17, 18, 29):
            raise AssertionError("Expected dark palette on the native clock screen")
        print("Android: clock action opened confirmation at 320 dp and 200% text in dark mode.", flush=True)
    finally:
        device("shell", "settings", "put", "system", "font_scale", original_scale)
        device("shell", "cmd", "uimode", "night", original_night)
        device("shell", "wm", "density", "reset")
    return_to_top()


def online_clock():
    find("Clocked out", scroll=True)
    enter("Reason for this unscheduled punch", "Synthetic%swalkthrough")
    punch("Clock in")
    find("Clocked in", scroll=True)
    screenshot("clock-staff-online.png")
    punch("Clock out")
    find("Clocked out", scroll=True)
    print("Android: online clock-in and clock-out confirmed.", flush=True)


def offline_clock():
    device("reverse", "--remove", "tcp:5751")
    tap("Sync time records", scroll=True)
    warning = "Connection unavailable. Device observations stay on this device until they can be sent for review."
    find(warning, scroll=True)
    punch("Clock in")
    punch("Clock out")
    wait_for_captures(2)
    screenshot("clock-staff-offline.png")
    packed = b""
    for extension in ("", "-wal"):
        packed += device("exec-out", "run-as", package, "cat", "files/SQLite/teamflow-clock.db" + extension,
                         binary=True, check=False)
    if b"SQLite format 3" not in packed or b"clock_outbox" not in packed or b"capturedAt" in packed:
        raise AssertionError("Device journal did not show the expected encrypted SQLite structure")
    device("shell", "am", "force-stop", package)
    device("reverse", "tcp:5751", f"tcp:{os.environ['TEAMFLOW_WITNESS_PORT']}")
    launch()
    find("Hi, Fixture clock-worker", timeout=60, dismiss_dev_menu=True)
    find("Awaiting review", scroll=True)
    print("Android: the encrypted offline pair survived process death and reached review.", flush=True)


def supervise():
    return_to_top()
    sign_out()
    login("clock-reviewer")
    find("Shift agenda")
    tap("Clock review")
    find("Fixture clock-worker")
    screenshot("clock-supervisor-review.png")
    enter("Review reason", "Synthetic%sobservation%schecked")
    tap("Accept both punches", scroll=True)
    find("Record the time between these two device captures?")
    tap("Confirm")
    find("No observations are waiting for review.")
    print("Android: a separate supervisor accepted the linked pair.", flush=True)


def run():
    device("shell", "am", "force-stop", package)
    launch()
    find("Sign in to TeamFlow", timeout=70, dismiss_dev_menu=True)
    login("clock-worker")
    find("Hi, Fixture clock-worker")
    compact_dark_clock()
    online_clock()
    offline_clock()
    supervise()


if __name__ == "__main__":
    run()
