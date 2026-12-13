"""
Labels the exercises in free-exercise-db with the AI coach's movement types, so the app
can suggest a movement for a custom exercise from its name (src/lib/ai/movement.ts).

    ml/.venv/Scripts/python ml/movement_labels.py

Input (git-ignored, see ml/DATA_SOURCES.md for the download link):
  ml/data/sources/free-exercise-db/exercises.json   876 exercises, public domain (Unlicense)

Output: src/lib/ai/data/movement-names.json, a list of [name, movement] pairs.
Stretches and exercises that train no movement the coach plans (neck, forearm grip, shrugs,
adductors) are left out, so their names suggest nothing rather than something wrong.

The labels come from the dataset's own fields (category, first primary muscle, push/pull)
plus a few name rules where a muscle alone is ambiguous (a lat exercise can be a row or a
pulldown). src/lib/ai/movement.test.ts checks the result on the app's built-in exercises.
"""

from __future__ import annotations

import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / "data" / "sources" / "free-exercise-db" / "exercises.json"
OUT = ROOT.parent / "src" / "lib" / "ai" / "data" / "movement-names.json"


def has(name: str, *words: str) -> bool:
    return any(re.search(rf"\b{w}", name) for w in words)


def label(ex: dict) -> str | None:
    name = ex["name"].lower()
    category = ex.get("category")
    muscle = (ex.get("primaryMuscles") or [None])[0]
    force = ex.get("force")

    if category == "stretching":
        return None
    if category == "cardio":
        return "cardio"
    if has(name, "burpee", "mountain climber", "jumping jack", "sprint"):
        return "conditioning"
    if has(name, "swing"):
        return "glutes"  # the app files kettlebell swings under glutes (catalog.ts)
    if category == "plyometrics":
        # Loaded throws and hops still train a movement; most plyometrics are jumps.
        return "conditioning"

    if has(name, "upright row", "lateral raise", "side lateral", "laterals"):
        return "delts"
    if muscle == "chest":
        return "triceps" if has(name, "dip") and has(name, "tricep") else "h_push"
    if muscle == "shoulders":
        if has(name, "raise", "fly", "flye", "lateral", "rear delt", "face pull", "reverse fly"):
            return "delts"
        if force == "push" or has(name, "press", "push"):
            return "v_push"
        return "delts"
    if muscle == "triceps":
        return "triceps"
    if muscle == "biceps":
        return "biceps"
    if muscle == "forearms":
        return "biceps" if has(name, "curl") and not has(name, "wrist") else None
    if muscle == "lats":
        if has(name, "row"):
            return "h_pull"
        return "v_pull"
    if muscle == "middle back":
        if has(name, "pull-up", "pullup", "chin", "pulldown"):
            return "v_pull"
        return "h_pull"
    if muscle == "traps":
        return "h_pull" if has(name, "row") else None
    if muscle == "lower back":
        return "hinge" if force != "static" else "core"
    if muscle == "quadriceps":
        if has(name, "lunge", "split squat", "step-up", "step up", "stepup", "bulgarian"):
            return "lunge"
        return "squat"
    if muscle == "hamstrings":
        if has(name, "lunge", "split squat", "step-up", "step up"):
            return "lunge"
        return "hinge"
    if muscle == "glutes":
        if has(name, "lunge", "split squat", "step-up", "step up"):
            return "lunge"
        if has(name, "deadlift", "good morning", "swing"):
            return "hinge"
        return "glutes"
    if muscle == "abductors":
        return "glutes"
    if muscle == "calves":
        return "calves"
    if muscle == "abdominals":
        return "core"
    return None  # neck, adductors, or no muscle listed


def main() -> int:
    if not SOURCE.exists():
        print(f"Missing {SOURCE}. Download free-exercise-db first (see ml/DATA_SOURCES.md).", file=sys.stderr)
        return 1
    data = json.loads(SOURCE.read_text(encoding="utf8"))
    pairs = sorted({(ex["name"].strip(), m) for ex in data if (m := label(ex))})
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(
        json.dumps(
            {
                "source": "free-exercise-db (github.com/yuhonas/free-exercise-db), public domain. Labels by ml/movement_labels.py.",
                "names": [list(p) for p in pairs],
            },
            ensure_ascii=False,
            separators=(",", ":"),
        )
        + "\n",
        encoding="utf8",
    )
    counts = Counter(m for _, m in pairs)
    print(f"{len(data)} exercises, {len(pairs)} labelled, {len(data) - len(pairs)} left out")
    for m, n in counts.most_common():
        print(f"  {m:13} {n}")
    print(f"Wrote {OUT.relative_to(ROOT.parent)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
