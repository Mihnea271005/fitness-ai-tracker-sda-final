# Training data sources

Openly licensed data the AI coach could learn from, beyond the OpenPowerlifting model it ships today.
Researched in November 2026. Nothing below is used by the app yet.

Downloads are kept in `ml/data/sources/` (git-ignored, re-download from the links if it's missing).
Every CC BY 4.0 source that ends up in a shipped model must be credited in the README.

## Main finding

There is no large, free, multi-user workout log. The big ones (for example Fitbod's) are private or
available only on request. Several smaller datasets are usable, and each one improves a different part of the AI.

## Ranked sources

| Rank | Source | Licence | Size | Improves | Local folder |
|---|---|---|---|---|---|
| 1 | [free-exercise-db](https://github.com/yuhonas/free-exercise-db) | Public domain | 876 exercises | Movement-type labels for the built-in exercises, matching messy exercise names. Don't use its images. | `free-exercise-db/` |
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
- Small sample (28 people, 21 men, mostly students). Treat these as a direction, not final numbers.
