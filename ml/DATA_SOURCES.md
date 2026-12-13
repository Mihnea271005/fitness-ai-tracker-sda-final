# Training data sources

Openly licensed data the AI coach could learn from, beyond the OpenPowerlifting model it ships today.
Researched in November 2026. The step sections below say which sources the app now uses and how.

Downloads are kept in `ml/data/sources/` (git-ignored, re-download from the links if it's missing).
Every CC BY 4.0 source that ends up in a shipped model must be credited in the README.

## Main finding

There is no large, free, multi-user workout log. The big ones (for example Fitbod's) are private or
available only on request. Several smaller datasets are usable, and each one improves a different part of the AI.

## Ranked sources

| Rank | Source | Licence | Size | Improves | Local folder |
|---|---|---|---|---|---|
| 1 | [free-exercise-db](https://github.com/yuhonas/free-exercise-db) | Public domain | 876 exercises | Movement-type labels for matching custom exercise names (used since step 3). Don't use its images. | `free-exercise-db/` |
| 2 | [Hardy Strength Progression Report 2026](https://hardy.app/strength-report) | CC BY 4.0 | 10,407 lifters, 5.8M sets (aggregate tables only) | Strength ratios between lifts, progression over time. No bodyweight, age or sex. | `hardy-2026/` |
| 2 | [Aalborg University strength tests](https://doi.org/10.5281/zenodo.3253731) | CC BY 4.0 | 28 people, 15 exercises | Measured ratios between exercises. Also the ground truth for testing the guesses for other exercises. | `aalborg-strength/` |
| 3 | [Wiedenmann et al., RIR in younger and older adults](https://doi.org/10.5281/zenodo.18506148) | CC BY 4.0 | 26 people, 6 weekly sessions | Checks how reps and "how it felt" (reps in reserve) turn into an estimated max | `wiedenmann-rir/` |
| 3 | [Amdi et al.](https://doi.org/10.5281/zenodo.24265019) | CC BY 4.0 | Per-set study data | Same check, from a second study | `amdi/` |

### Also worth knowing

- **fit20** (CC BY 4.0, 14,690 people, machines only): strength progression by age and sex. Not downloaded.
- **[hasaneyldrm/exercises-dataset](https://github.com/hasaneyldrm/exercises-dataset)**: the text is MIT licensed, the images and GIFs are not. The muscle data is rough. Possible starting point for a muscle map, not for a full import. Text copy in `exercises-dataset-text/`.
- **[Nuzzo](https://osf.io/download/9mzwn/)**: no data licence. Use it only to test against, never to train on or redistribute. Kept in `nuzzo-test-only/`.
- `other-unverified/`: other study files found on OSF, Zenodo, Figshare and Harvard Dataverse during the search. Check each licence before using any of them.

### Ruled out

- Strength Level and Symmetric Strength: their terms forbid reuse.
- RepDB, MuscleWiki and ExerciseDB: paid or restricted.

## Planned use

1. Label movement types and add an optional movement type to custom exercises, so the generator can pick them and give a first weight guess.
2. Replace the hand-set ratios between exercises with ratios measured from rank 2.
3. Check the reps and feel to estimated-max logic against rank 3.
4. Train here in `ml/`, ship the result as JSON, and keep a change only if the evaluation shows an improvement.

## Baseline (before any of this)

| Part of the AI | Check | Mean error |
|---|---|---|
| First guess for squat, bench and deadlift | Held-out OpenPowerlifting lifters | 14–20% |
| First guess for bench, ordinary gym-goers | Aalborg, 28 people | 21.2%, and **15% too heavy on average** |
| Exercise guess from the true bench, app's hand-set ratios | Aalborg, 28 people | 28–49% (lat pulldown 28, row 30, lateral raise 31, curl 32, triceps 49) |
| Same, with ratios measured on the other 27 people | Aalborg, leave-one-out | 15–18% |
| Prediction from history | `src/lib/ai/history-eval.test.ts`, held-out half | 14.35% (the last session alone gives 16.42%) |

Notes on the Aalborg numbers (measured 2026-11-28):

- The bench guess is too heavy for people with training experience: +16% on average for 1–3 years and +23% for 3 or more years.
  6 of 28 people got a guess more than 40% over their measured max, more than the ~5 reps in reserve that the first session allows.
  The experience factors in `population.ts` (0.75 and 0.9) are the likely cause.
  **Fixed 2026-11-28:** factors lowered to 0.4 / 0.46 / 0.52 / 0.6. The first bench set is now doable for 27 of 28
  people (was 19 of 28). The starting estimate is now about 17% under the real max on average (10% for new, 18% for
  1+ years). This is checked by `src/lib/ai/cold-start-eval.test.ts`. Only Sub02 (137.5 kg body weight) still gets
  an 8-rep first set slightly over their max (1.02×).
  The new factors were chosen on these same 28 people, so a second dataset should confirm them.
- The study doesn't document whether curls, raises and rows used dumbbells, a barbell or machines, so the measured ratios
  can't be copied straight into the catalog. The size of the gap still shows that the hand-set ratios are the weakest part.
  **Resolved 2026-12-08:** the weights themselves show the equipment (see step 2 below).
- Small sample (28 people, 21 men, mostly students). Treat these as a direction, not final numbers.

## Step 2: measured exercise ratios (2026-12-08)

Script: `ml/exercise_ratios.py` (prints the report; `--write` rebuilds `src/lib/ai/data/aalborg-exercises.csv`).
Check: `src/lib/ai/exercise-ratio-eval.test.ts`.

**Aalborg equipment, read from the weights.** Curls and triceps extensions come in steps of 2.926 kg, the row in steps of
8.39 kg and the pulldown in steps of 7.81 kg. These are cable or machine stacks converted to kg. The lateral raise uses whole
dumbbell sizes (5, 6, 7 ... 17.5 kg). So the Aalborg lateral raise matches the catalog's dumbbell lateral raise, and the
pulldown and triceps extension match the cable lat pulldown and triceps pushdown. The cable curl and the machine row don't
match a catalog exercise.

**Hardy cross-check.** Hardy only publishes the median logged set per exercise, warm-ups included. The big lifts have more
warm-up sets, so ratios of accessories to them run high. The one exercise in both sources with the same equipment, the dumbbell
lateral raise, gives 0.168 in Hardy and 0.142 in Aalborg, so Hardy ratios were scaled by 0.85. That factor rests on a single
exercise. The overhead press to bench ratio from Hardy's per-lifter percentiles (0.63) matches the catalog (0.62).

| Exercise | Old | Aalborg | Hardy × 0.85 | New | Source |
|---|---|---|---|---|---|
| Lateral raise (DB) | 0.10 | 0.142 | 0.14 | 0.14 | both agree |
| Lat pulldown | 0.75 | 0.60 | 0.80 | 0.60 | Aalborg, lower |
| Triceps pushdown | 0.35 | 0.233 | 0.43 | 0.23 | Aalborg, lower |
| Barbell row | 0.75 | | 0.70 | 0.80 | Hardy unscaled (0.83); two lab studies measured 0.91–0.92 |
| Biceps curl (DB) | 0.17 | | 0.20 | 0.20 | Hardy |
| DB bench press | 0.37 | | 0.42 | 0.40 | Hardy, rounded down |
| Incline DB press | 0.33 | | 0.39 | 0.37 | Hardy, rounded down |
| DB shoulder press | 0.25 | | 0.32 | 0.30 | Hardy, rounded down |
| DB row | 0.38 | | 0.35 | 0.35 | Hardy |
| Romanian deadlift (to deadlift) | 0.60 | | 0.73 | 0.70 | Hardy, rounded down |
| Hip thrust (to deadlift) | 0.80 | | 0.76 | 0.75 | Hardy |
| Leg press (to squat) | 1.80 | | 1.49 | 1.45 | Hardy, rounded down |
| Bulgarian split squat (DB, to squat) | 0.15 | | 0.24 | 0.20 | Hardy, rounded down |

Unchanged: the calf raise (Hardy's is a barbell calf raise, the catalog's is a machine one), the dumbbell triceps extension
(unclear whether Hardy's is one or two dumbbells), and the goblet squat, lunge, dumbbell RDL and kettlebell swing (no data).

Where the two sources disagree (pulldown, triceps), the lower one wins. A cable stack's printed weight varies between gyms
and with pulley ratios, and a first set that's too light only costs one easy session.

**Result on the 28 Aalborg people:**

| Exercise | Error, old ratio | Error, new ratio | First set doable from the profile, old | New |
|---|---|---|---|---|
| Lateral raise | 30.5% (30% too light) | 18.2% | 96–100% | 96% |
| Lat pulldown | 28.0% (20% too heavy) | 17.1% | 75–82% | 96% |
| Triceps pushdown | 49.3% (49% too heavy) | 14.3% | 57–61% | 96% |

The new pulldown and triceps ratios are medians of these same 28 people, so the error above is in-sample. With each person
left out of their own ratio, the errors are 18.4% and 14.8%. The Hardy-based ratios have no ground-truth test yet.

**Independent check (2026-12-08).** All the numbers above were recomputed from the raw files with separate code and matched.
What the check added:

- Ground truth exists for the row only. A prone bench pull (`other-unverified/pone288649.xlsx`, 28 people) and a chest-supported
  row (`ac37g.xlsx`, 36 people) both measured about 0.91 of bench. That's why the barbell row is 0.80 and not Hardy's 0.70.
  Those licences aren't verified, so they're used only to test against. Nothing with ground truth came out too heavy.
- The 0.85 scale fits isolation lifts. For barbell accessories it's probably too harsh: between the big lifts, Hardy's
  median-set ratios come out lower than its per-lifter ratios (overhead press to bench 0.59 vs 0.63). So the Hardy-based
  compound ratios probably err light, which is the safe side.
- Women and beginners have higher ratios than men and experienced lifters in Aalborg (for example, lat pulldown to bench is
  0.80 for women vs 0.58 for men, and 0.85 for 0 years vs 0.56 for 3+ years). One ratio for everyone under-guesses for them by
  about 30–40%. That's safe, and the first logged session corrects it, but a per-group ratio could help later. Only 7 women
  and 4 beginners, so this needs more data first.
- The Aalborg stack weights look like measured resistance, not the number printed on the stack (7.81 kg is not a plate size).
  A gym-goer reads a higher number, so the cable guesses probably come out a little light.
- Squat and deadlift relative to bench in four other datasets: about 1.5 and 1.85. Useful to check the cold-start model's
  three predictions against each other later.
- Pre-existing gap, not caused by the ratios: for a new, light user the first barbell row or overhead press can be below an
  empty 20 kg bar, and a leg press below the empty sled. That needs a minimum load per equipment type.

## Step 3: movement types for custom exercises (2026-12-09)

Script: `ml/movement_labels.py` (writes `src/lib/ai/data/movement-names.json`).
Code: `src/lib/ai/movement.ts` (name → movement suggestion), `customEntry` in `src/lib/ai/catalog.ts` (what the AI knows
about a custom exercise). Checks: `src/lib/ai/movement.test.ts`, the custom-exercise case in `exercise-ratio-eval.test.ts`,
and the custom-exercise generator tests in `ai.test.ts`. Database: migration `0008_exercise_movement.sql`.

**Labels.** free-exercise-db's 876 exercises were labelled with the coach's 15 movement types from the dataset's own fields
(category, first primary muscle, push/pull) plus name rules where a muscle alone is ambiguous (a lat exercise can be a row or a
pulldown; a shoulder exercise can be a press or a raise). 713 are labelled. Stretches and exercises outside the coach's movements
(neck, grip, shrugs, adductors) are left out on purpose, so they suggest nothing instead of something wrong. Kettlebell swings
are filed under glutes to match the catalog.

**Matching.** Word overlap between the typed name and the labelled names, weighted by how rare each word is. Matches that share
the name's head word (usually its last: press, row, curl) count 1.5×. The five best matches vote. Words the data never uses
(a brand or a coach's name, like "Pendlay") are ignored, and a weak best match gives no suggestion.

| Check (dataset only, built-ins left out of the index) | Result |
|---|---|
| The app's 44 built-in names | 39 right, 2 no suggestion, 3 wrong (Pike Push-up, Dead Hang, Wall Sit: not in the dataset) |
| 27 common custom names (hack squat, face pull, Zottman curl, ...) | 27 right |

A naive Bayes classifier over the same words was tried and was clearly worse (25 of 44 right): it favoured movements with few
labelled names and was too unsure to answer most names. The matching rules were tuned while looking at these same checks, so
expect somewhat lower accuracy on new names. That is acceptable for a suggestion the user sees and can change.

**First guess.** A custom exercise borrows the most cautious built-in with the same movement and the same equipment level,
then goes 20% lighter (`CUSTOM_CAUTION`). Without a same-level match, a gym exercise may borrow a dumbbell ratio (per dumbbell,
so light); a dumbbell exercise never borrows a barbell ratio, and band or no-equipment loads get no kg guess. Unknown cardio
machines get no pace guess.
Treating the Aalborg bench, lateral raise, lat pulldown and triceps extension as custom exercises (movement and equipment only),
the first set at 8 or 12 reps is doable for 96–100% of the 28 people, at about half their max. That is lighter than the
built-in guess on purpose: after one logged session, the person's own history takes over.

**Generator.** Custom exercises with a movement can fill a slot. An unlogged one ranks just below the built-ins (−1); a logged
one gets the usual "familiar" bonus and wins. Custom goal exercises are now scheduled too.
