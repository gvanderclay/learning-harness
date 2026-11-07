#!/usr/bin/env python3
"""Drive one LearningHarness window through cua-driver's accessibility route.

Background input only: nothing is focused or raised. Always pass the window you
launched; never touch an owner's instance. See ../app-notes.md for limits.

  LH_PID=<pid> LH_WINDOW=<window id> cua.py windows
  LH_PID=... LH_WINDOW=... cua.py state [N]           # last N text/controls
  LH_PID=... LH_WINDOW=... cua.py type "<field label>" "<text>" [--return]
  LH_PID=... LH_WINDOW=... cua.py click "<label substring>"
  LH_PID=... LH_WINDOW=... cua.py pick "<option prefix>"   # radio, then Submit answer
  LH_PID=... LH_WINDOW=... cua.py shot <path.png>
"""

import base64
import json
import os
import subprocess
import sys
import time

CONTROLS = ("AXStaticText", "AXTextField", "AXButton", "AXRadioButton", "AXLink")


def call(tool, args):
    out = subprocess.run(
        ["cua-driver", "call", tool, json.dumps(args)],
        capture_output=True,
        text=True,
        check=False,
    ).stdout
    return json.loads(out)


def target():
    return {"pid": int(os.environ["LH_PID"]), "window_id": int(os.environ["LH_WINDOW"])}


def state():
    return call("get_window_state", target())


def press(snapshot, element):
    result = call(
        "click",
        {**target(), "snapshot_id": snapshot["snapshot_id"], "element_index": element},
    )
    return result.get("effect")


def find(snapshot, label, role=None):
    return [
        e
        for e in snapshot["elements"]
        if "element_index" in e
        and label in (e.get("label") or e.get("value") or "")
        and (role is None or e.get("role") == role)
        and e.get("role") != "AXStaticText"
    ]


def main():
    command, *args = sys.argv[1:] or ["state"]
    if command == "windows":
        for w in call("list_windows", {}).get("windows", []):
            if w.get("app_name") == "learning-harness":
                print(w.get("pid"), w.get("window_id"), repr(w.get("title")))
    elif command == "state":
        limit = int(args[0]) if args else 25
        rows = [
            f'{e.get("element_index", "-")} {e["role"]} {(e.get("value") or e.get("label") or "")[:600]}'
            for e in state()["elements"]
            if e.get("role") in CONTROLS and (e.get("value") or e.get("label"))
        ]
        print("\n".join(rows[-limit:]))
    elif command == "type":
        label, text = args[0], args[1]
        snapshot = state()
        fields = find(snapshot, label, "AXTextField")
        if not fields:
            sys.exit(f"no field {label!r}")
        typed = call(
            "type_text",
            {**target(), "snapshot_id": snapshot["snapshot_id"],
             "element_index": fields[0]["element_index"], "text": text},
        )
        print("type", typed.get("effect"), typed.get("code", ""))
        if "--return" in args:
            print("return", call("press_key", {**target(), "key": "return"}).get("effect"))
    elif command == "click":
        snapshot = state()
        matches = find(snapshot, args[0])
        if not matches:
            sys.exit(f"not found {args[0]!r}")
        print("click", matches[-1]["role"], press(snapshot, matches[-1]["element_index"]))
    elif command == "pick":
        snapshot = state()
        radios = [
            e for e in snapshot["elements"]
            if e.get("role") == "AXRadioButton" and (e.get("label") or "").startswith(args[0])
        ]
        if not radios:
            sys.exit(f"no option {args[0]!r}")
        print("option", press(snapshot, radios[0]["element_index"]))
        time.sleep(1)
        snapshot = state()
        print("submit", press(snapshot, find(snapshot, "Submit answer")[-1]["element_index"]))
    elif command == "shot":
        with open(args[0], "wb") as png:
            png.write(base64.b64decode(state()["screenshot_png_b64"]))
        print(args[0])
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
