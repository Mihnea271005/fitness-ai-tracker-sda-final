"""
Measures strength ratios between exercises, to replace the hand-set ratios in
src/lib/ai/catalog.ts (estimated 1RM of an exercise = anchor lift's 1RM x ratio).

    ml/.venv/Scripts/python ml/exercise_ratios.py

Inputs (git-ignored, see ml/DATA_SOURCES.md for the download links):
  ml/data/sources/aalborg-strength/Data.xlsx          28 people, 3-7RM tests (CC BY 4.0)
  ml/data/sources/hardy-2026/strength-report-2026.csv  aggregate app data (CC BY 4.0)

Output: a printed report, plus src/lib/ai/data/aalborg-exercises.csv (the per-person
rows the TypeScript eval needs). Nothing in the catalog is changed automatically.

Equipment: the Aalborg file doesn't say which equipment was used, but the weights do.
Curls and triceps extensions come in steps of 2.926 kg, the row in steps of 8.39 kg
and the pulldown in steps of 7.81 kg: machine or cable stacks converted to kg. The
lateral raise uses whole dumbbell sizes (5, 6, 7 ... 17.5 kg). So the Aalborg ratios
fit cable or machine versions, except the lateral raise, which fits dumbbells.
"""

from __future__ import annotations

import csv
import statistics as st
import sys
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent
AALBORG = ROOT / "data" / "sources" / "aalborg-strength" / "Data.xlsx"
HARDY = ROOT / "data" / "sources" / "hardy-2026" / "strength-report-2026.csv"
OUT_CSV = ROOT.parent / "src" / "lib" / "ai" / "data" / "aalborg-exercises.csv"


def epley(kg: float, reps: int) -> float:
    return kg if reps <= 1 else kg * (1 + reps / 30)


# Aalborg column -> the catalog exercise it informs, or a note when none matches.
AALBORG_MAP = {
    "Biceps curls": "cable curl (no catalog match)",
    "Lateral raise": "lateral-raise",
    "Lateral pull down": "lat-pulldown",
    "Row": "seated machine row",
    "Tricpes extension": "triceps-pushdown",
}

# Current hand-set ratios to bench, for comparison.
CURRENT = {"lateral-raise": 0.10, "lat-pulldown": 0.75, "barbell-row": 0.75, "triceps-pushdown": 0.35, "bicep-curl": 0.17}


def load_aalborg():
    wb = openpyxl.load_workbook(AALBORG, read_only=True, data_only=True)
    rows = list(wb["3-7RM"].iter_rows(values_only=True))
    names = list(rows[0][3::2])
    people = {}
    for r in rows[2:]:
        if not r[0] or not str(r[0]).startswith("Sub"):
            continue
        maxes = {}
        for j, n in enumerate(names):
            kg, reps = r[3 + 2 * j], r[4 + 2 * j]
            if isinstance(kg, (int, float)) and isinstance(reps, (int, float)) and kg > 0:
                maxes[n] = (float(kg), int(reps), epley(float(kg), int(reps)))
        people[r[0]] = maxes
    return people


def aalborg_report(people):
    print("== Aalborg: ratio of each exercise's estimated 1RM to bench (28 people)\n")
    print(f"{'exercise':22} {'n':>3} {'median':>7} {'p25':>6} {'p75':>6} {'LOO err':>8} {'hand-set':>9} {'hand err':>9}")
    out = {}
    for name, slug in AALBORG_MAP.items():
        pairs = [(m[name][2], m["Bench press"][2]) for m in people.values() if name in m and "Bench press" in m]
        ratios = [e / b for e, b in pairs]
        q = st.quantiles(ratios, n=4)
        # leave-one-out: ratio from the other people, applied to this person's bench
        loo = [abs(st.median(ratios[:i] + ratios[i + 1 :]) * b - e) / e for i, (e, b) in enumerate(pairs)]
        cur = CURRENT.get(slug)
        hand = f"{st.mean(abs(cur * b - e) / e for e, b in pairs) * 100:8.1f}%" if cur else f"{'':>9}"
        print(f"{name:22} {len(ratios):3} {st.median(ratios):7.3f} {q[0]:6.3f} {q[2]:6.3f} {st.mean(loo) * 100:7.1f}% {cur or '':>9} {hand}")
        out[name] = st.median(ratios)
    print()
    return out


def load_hardy():
    tops = {}
    with open(HARDY, newline="", encoding="utf8") as f:
        for r in csv.DictReader(f):
            if r["dataset"] == "top-exercises" and r["metric"] in ("medianKg", "medianReps", "users"):
                tops.setdefault((r["key1"].lower(), r["key2"]), {})[r["metric"]] = r["value"]
    return {k: (float(v["medianKg"]), int(float(v["medianReps"])), int(float(v["users"]))) for k, v in tops.items() if v.get("medianKg")}


# catalog slug -> (Hardy exercise, Hardy type, anchor lift as a Hardy key)
HARDY_MAP = {
    "overhead-press": ("overhead press", "barbell", "bench press"),
    "incline-db-press": ("incline bench press", "dumbbell", "bench press"),
    "lateral-raise": ("lateral raise", "dumbbell", "bench press"),
    "barbell-row": ("barbell row", "barbell", "bench press"),
    "lat-pulldown": ("lat pulldown", "machine", "bench press"),
    "bicep-curl": ("curl", "dumbbell", "bench press"),
    "triceps-pushdown": ("tricep pushdown", "machine", "bench press"),
    "db-bench-press": ("bench press", "dumbbell", "bench press"),
    "db-shoulder-press": ("seated shoulder press", "dumbbell", "bench press"),
    "db-row": ("dumbbell row", "dumbbell", "bench press"),
    "db-triceps-extension": ("overhead triceps extensions", "dumbbell", "bench press"),
    "romanian-deadlift": ("romanian deadlift", "barbell", "deadlift"),
    "hip-thrust": ("hip thrust", "barbell", "deadlift"),
    "leg-press": ("leg press", "plate", "squat"),
    "calf-raise": ("calf raise", "barbell", "squat"),
    "bulgarian-split-squat": ("bulgarian split squat", "dumbbell", "squat"),
}
CATALOG_NOW = {
    "overhead-press": 0.62, "incline-db-press": 0.33, "lateral-raise": 0.10, "barbell-row": 0.75, "lat-pulldown": 0.75,
    "bicep-curl": 0.17, "triceps-pushdown": 0.35, "db-bench-press": 0.37, "db-shoulder-press": 0.25, "db-row": 0.38,
    "db-triceps-extension": 0.20, "romanian-deadlift": 0.6, "hip-thrust": 0.8, "leg-press": 1.8, "calf-raise": 0.8,
    "bulgarian-split-squat": 0.15,
}


def hardy_report(tops):
    print("== Hardy: ratio of median-set estimated 1RMs (all logged sets, warm-ups included)\n")
    print("Rough: the anchor lifts' medians include more warm-up sets, so these ratios run high for accessories.\n")
    print(f"{'slug':22} {'exercise':28} {'set':>11} {'anchor set':>11} {'ratio':>6} {'catalog':>8}")
    for slug, (name, kind, anchor) in HARDY_MAP.items():
        ex, an = tops.get((name, kind)), tops.get((anchor, "barbell"))
        if not ex or not an:
            print(f"{slug:22} missing")
            continue
        ratio = epley(ex[0], ex[1]) / epley(an[0], an[1])
        print(f"{slug:22} {name + ' (' + kind + ')':28} {ex[0]:6.1f}x{ex[1]:<4} {an[0]:6.1f}x{an[1]:<4} {ratio:6.3f} {CATALOG_NOW[slug]:8}")
    print()


def write_eval_csv(people):
    wb = openpyxl.load_workbook(AALBORG, read_only=True, data_only=True)
    desc = {r[2]: r for r in wb["General descriptives"].iter_rows(values_only=True) if r[2] and str(r[2]).startswith("Sub")}
    cols = [("Bench press", "bench"), ("Lateral raise", "lateral_raise"), ("Lateral pull down", "lat_pulldown"), ("Tricpes extension", "triceps")]
    with open(OUT_CSV, "w", newline="", encoding="utf8") as f:
        f.write("# 3-7RM tests of 28 adults (Aalborg University), the exercises that match the app's catalog.\n")
        f.write("# Source: Jensen, C. B., Jensen, B. K. & Pedersen, M. K. (2019). 3-7-repetition-maximum weight and repetitions\n")
        f.write("# from strength exercise tests. Zenodo. https://doi.org/10.5281/zenodo.3253731. Licence: CC BY 4.0.\n")
        f.write("# Changes: only these columns kept, sex recoded from 1/2, weights rounded to 0.01 kg. Lat pulldown and triceps were on cable stacks,\n")
        f.write("# the lateral raise used dumbbells. Built by ml/exercise_ratios.py.\n")
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["id", "sex", "age", "bodyweight_kg", "years_training"] + [f"{c}_{x}" for _, c in cols for x in ("kg", "reps")])
        for sid, m in people.items():
            d = desc[sid]
            row = [sid, "male" if d[3] == 1 else "female", d[4], d[5], d[10]]
            for name, _ in cols:
                kg, reps, _ = m.get(name, (None, None, None))
                row += [f"{kg:.2f}".rstrip("0").rstrip(".") if kg else "", reps or ""]
            w.writerow(row)
    print(f"Wrote {OUT_CSV.relative_to(ROOT.parent)}")


if __name__ == "__main__":
    for p in (AALBORG,) if "--write" in sys.argv else (AALBORG, HARDY):
        if not p.exists():
            sys.exit(f"Missing {p}. See ml/DATA_SOURCES.md for the download link.")
    people = load_aalborg()
    aalborg_report(people)
    if HARDY.exists():
        hardy_report(load_hardy())
    if "--write" in sys.argv:
        write_eval_csv(people)
