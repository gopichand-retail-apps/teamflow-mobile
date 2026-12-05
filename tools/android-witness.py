"""TeamFlow UI Automator witness on the dedicated, synthetic Android AVD."""

import os
from pathlib import Path
import re
import subprocess
import time
from xml.etree import ElementTree

serial = os.environ["TEAMFLOW_SERIAL"]
adb = os.environ["TEAMFLOW_ADB"]
package = os.environ.get("TEAMFLOW_WITNESS_ANDROID_PACKAGE", "com.localportfolio.teamflow.dev")
launch_uri = "teamflow-dev://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A5752"
evidence = Path(".local/android-evidence")
evidence.mkdir(parents=True, exist_ok=True)


def device(*args, binary=False, check=True):
    result = subprocess.run(
        [adb, "-s", serial, *args],
        capture_output=True,
        check=check,
        timeout=35,
    )
    return result.stdout if binary else result.stdout.decode("utf-8", errors="replace")


def launch():
    if package == "com.localportfolio.teamflow.rehearsal":
        device("shell", "am", "start", "-n", f"{package}/.MainActivity")
    else:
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


def find(label, *, kind=None, scroll=False, timeout=35, dismiss_dev_menu=False):
    deadline = time.monotonic() + timeout
    waited_for_system_ui = False
    while time.monotonic() < deadline:
        tree = nodes()
        if package.endswith(".rehearsal") and not waited_for_system_ui:
            stalled = any(node.attrib.get("text") == "System UI isn't responding" for node in tree)
            wait = next((node for node in tree if node.attrib.get("text") == "Wait" and center(node)), None)
            if stalled and wait is not None:
                print("Android emulator: continued after a System UI timeout.", flush=True)
                device("shell", "input", "tap", *center(wait))
                waited_for_system_ui = True
                continue
        if dismiss_dev_menu:
            dev_menu = any(node.attrib.get("text", "").startswith("Runtime version: exposdk:") for node in tree)
            if dev_menu:
                button = next((node for node in tree if node.attrib.get("content-desc") == "Close" and center(node)), None)
                if button is not None:
                    device("shell", "input", "tap", *center(button))
                    continue
        for node in tree:
            attrs = node.attrib
            if kind and not attrs.get("class", "").endswith(kind):
                continue
            names = (attrs.get("text", "").casefold(), attrs.get("content-desc", "").casefold())
            if label.casefold() in names and center(node):
                return node
        if scroll:
            device("shell", "input", "swipe", "500", "1900", "500", "650", "350")
        else:
            time.sleep(0.4)
    raise AssertionError(f"Native witness did not find: {label}")


def tap(label, *, scroll=False):
    node = find(label, scroll=scroll)
    device("shell", "input", "tap", *center(node))


def transition(button, field):
    for _ in range(3):
        tap(button)
        try:
            find(field, kind="EditText", timeout=5)
            return
        except AssertionError:
            continue
    raise AssertionError(f"Native witness did not open form: {field}")


def enter(label, value):
    node = find(label, kind="EditText", scroll=True)
    device("shell", "input", "tap", *center(node))
    device("shell", "input", "text", value)
    device("shell", "input", "keyevent", "111")


def login(account):
    enter("Business handle", os.environ["TEAMFLOW_WITNESS_BUSINESS"])
    enter("Account handle", account)
    enter("Password", os.environ["TEAMFLOW_WITNESS_PASSWORD"])
    tap("Sign in", scroll=True)


def sign_out():
    device("shell", "input", "swipe", "500", "600", "500", "2000", "280")
    tap("Account")
    tap("Sign out")
    find("Sign out of TeamFlow?")
    tap("Sign out")
    find("Sign in to TeamFlow")


def screenshot(name):
    (evidence / name).write_bytes(device("exec-out", "screencap", "-p", binary=True))


def invitation(role):
    tap(role, scroll=True)
    tap("Create enrollment code", scroll=True)
    find("Dismiss", scroll=True)
    for node in nodes():
        code = node.attrib.get("text", "")
        if re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", code):
            tap("Dismiss")
            return code
    raise AssertionError("Generated enrollment code was not visible")


def enroll(handle, code, landing):
    transition("Join a business", "Enrollment code")
    enter("Enrollment code", code)
    enter("Display name", f"Fixture%s{handle}")
    enter("Account handle", handle)
    enter("Password", os.environ["TEAMFLOW_WITNESS_PASSWORD"])
    tap("Join business", scroll=True)
    find(landing)


def onboard():
    transition("Set up a business", "Local setup code")
    enter("Local setup code", os.environ["TEAMFLOW_WITNESS_SETUP_CODE"])
    enter("Business name", "Fixture%sNorth")
    enter("Business handle", os.environ["TEAMFLOW_WITNESS_BUSINESS"])
    enter("First location name", "Test%sFloor")
    enter("Display name", "Fixture%sOwner")
    enter("Account handle", "witness-owner")
    enter("Password", os.environ["TEAMFLOW_WITNESS_PASSWORD"])
    tap("Create business", scroll=True)
    find("Business setup")
    screenshot("administrator-setup.png")
    staff = invitation("Staff")
    supervisor = invitation("Supervisor")
    sign_out()
    enroll("witness-staff", staff, "Hi, Fixture witness-staff")
    sign_out()
    enroll("witness-lead", supervisor, "Shift agenda")
    print("Android: native bootstrap, enrollment codes and both scoped accounts passed.", flush=True)


def run():
    device("shell", "am", "force-stop", package)
    launch()
    # The development menu can appear after the JS runtime starts.
    find("Sign in to TeamFlow", timeout=70, dismiss_dev_menu=True)
    onboard()
    tap("New shift")
    tap("Fixture witness-staff", scroll=True)
    enter("Local start (YYYY-MM-DDTHH:mm)", os.environ["TEAMFLOW_WITNESS_START"])
    enter("Local end (YYYY-MM-DDTHH:mm)", os.environ["TEAMFLOW_WITNESS_END"])
    find("8 h 0 min", scroll=True)
    tap("Save draft", scroll=True)
    find("Draft · Revision 1")
    tap("Publish shift", scroll=True)
    find("Publish this shift?")
    tap("Publish shift")
    find("Published · Revision 2")
    screenshot("supervisor-publication.png")
    print("Android: supervisor saved and published revision 2.", flush=True)
    device("shell", "input", "keyevent", "4")
    find("Shift agenda")
    sign_out()
    login("witness-staff")
    find("Hi, Fixture witness-staff")
    find("Published · Revision 2", scroll=True)
    screenshot("staff-today.png")
    device("shell", "am", "force-stop", package)
    launch()
    find("Hi, Fixture witness-staff", timeout=55)
    find("Published · Revision 2", scroll=True)
    print("Android: second principal and cold launch read the committed revision.", flush=True)
    device("reverse", "--remove", "tcp:5751")
    device("shell", "input", "keyevent", "3")
    launch()
    find("Try again", timeout=30)
    device("reverse", "tcp:5751", f"tcp:{os.environ['TEAMFLOW_WITNESS_PORT']}")
    tap("Try again")
    find("Published · Revision 2", scroll=True)
    sign_out()
    print("Android: loss/reconnect, logout, and protected screen reset passed.", flush=True)


if __name__ == "__main__":
    run()
