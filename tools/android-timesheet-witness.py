"""Drive the native timesheet workflow on the dedicated synthetic TeamFlow AVD."""

import os
from pathlib import Path
import runpy

ui = runpy.run_path(str(Path(__file__).with_name("android-witness.py")))
device, launch, find, tap, enter = (ui[name] for name in ("device", "launch", "find", "tap", "enter"))
login, sign_out, screenshot = (ui[name] for name in ("login", "sign_out", "screenshot"))
week = os.environ["TEAMFLOW_WITNESS_WEEK"]


def leave_timesheets():
    device("shell", "input", "keyevent", "4")
    device("shell", "input", "keyevent", "4")
    find("Account", scroll=True)
    sign_out()


def run():
    device("shell", "am", "force-stop", ui["package"])
    launch()
    find("Sign in to TeamFlow", timeout=70, dismiss_dev_menu=True)
    login("period-worker")
    tap("Timesheets")
    tap("Submit week")
    find("Submitted · Revision 1")
    find("Total 8 hours")
    screenshot("timesheet-submitted.png")
    leave_timesheets()

    login("period-lead")
    find("Shift agenda")
    tap("Timesheets")
    tap("View timesheet")
    enter("Reason", "Confirmed%sthe%ssynthetic%sinterval")
    tap("Approve timesheet")
    find("Approved · Revision 1")
    screenshot("timesheet-approved.png")
    leave_timesheets()

    login("owner")
    find("Business setup")
    tap("Timesheets")
    tap("View timesheet")
    tap("Prepare approved CSV")
    find(f"teamflow-{week}-r1.csv", scroll=True)
    screenshot("timesheet-export.png")
    leave_timesheets()


if __name__ == "__main__":
    run()
