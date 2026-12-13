// Suggests a movement type for a custom exercise from its name, by matching it against
// ~700 labelled exercise names (free-exercise-db, public domain, labelled by
// ml/movement_labels.py) plus the app's own built-in exercises.
//
// Matching is word overlap weighted by rarity: "zottman" or "pulldown" say a lot, "dumbbell"
// says little. The best few matches vote. No match strong enough → no suggestion.

import names from "./data/movement-names.json";
import { CATALOG } from "./catalog";
import { MOVEMENTS, type ExerciseKind, type Movement } from "../types";

/** Short forms people type, spelled out the way the labelled names spell them. */
const SYNONYMS: Record<string, string[]> = {
  db: ["dumbbell"],
  bb: ["barbell"],
  kb: ["kettlebell"],
  ez: ["ez"],
  ohp: ["overhead", "press"],
  rdl: ["romanian", "deadlift"],
  sldl: ["stiff", "leg", "deadlift"],
  pullup: ["pull", "up"],
  chinup: ["chin", "up"],
  pushup: ["push", "up"],
  situp: ["sit", "up"],
  stepup: ["step", "up"],
  pulldown: ["pulldown"],
  flye: ["fly"],
  tricep: ["triceps"],
  bicep: ["biceps"],
  delt: ["deltoid"],
  lat: ["lat"],
};

/** Lowercase words without punctuation, short forms expanded, simple plurals dropped. */
export function words(name: string): string[] {
  const raw = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  const out: string[] = [];
  for (const w of raw) {
    const singular = w.length >= 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") ? w.slice(0, -1) : w;
    out.push(...(SYNONYMS[singular] ?? SYNONYMS[w] ?? [singular]));
  }
  return [...new Set(out)];
}

export interface MovementIndex {
  entries: { words: Set<string>; movement: Movement }[];
  idf: Map<string, number>;
}

/** Builds a searchable index from [name, movement] pairs. */
export function buildIndex(pairs: [string, Movement][]): MovementIndex {
  const entries = pairs.map(([name, movement]) => ({ words: new Set(words(name)), movement }));
  const df = new Map<string, number>();
  for (const e of entries) for (const w of e.words) df.set(w, (df.get(w) ?? 0) + 1);
  const idf = new Map([...df].map(([w, n]) => [w, Math.log(1 + entries.length / n)]));
  return { entries, idf };
}

/** The labelled dataset only (the movement test measures this on names it hasn't seen). */
export function datasetPairs(): [string, Movement][] {
  return (names.names as [string, string][]).filter((p): p is [string, Movement] => (MOVEMENTS as readonly string[]).includes(p[1]));
}

/** Built-in exercises by slug ("db-row" → "db row"), labelled with their catalog movement. */
function builtInPairs(): [string, Movement][] {
  return Object.entries(CATALOG).map(([slug, c]) => [slug.replace(/-/g, " "), c.pattern]);
}

let defaultIndex: MovementIndex | undefined;
const index = () => (defaultIndex ??= buildIndex([...datasetPairs(), ...builtInPairs()]));

/** Below this share of matching (weighted) words, a match is too weak to suggest anything. */
const MIN_SCORE = 0.3;
const VOTERS = 5;
/** Matches that share the name's head word (usually its last: press, row, curl) count this much more. */
const HEAD_BONUS = 1.5;
/** Words that describe the setup, not the exercise, so they're never the head word. */
const SETUP_WORDS = new Set(["machine", "cable", "barbell", "dumbbell", "kettlebell", "band", "smith", "seated", "standing", "lying", "weighted", "with", "on", "the", "a"]);

/**
 * The most likely movement for an exercise name, or null when nothing matches well.
 * Words the labelled names never use (a brand, a coach's name) are ignored.
 * Cardio exercises are always "cardio"; other kinds never get "cardio".
 */
export function suggestMovement(name: string, kind: ExerciseKind, idx: MovementIndex = index()): Movement | null {
  if (kind === "cardio") return "cardio";
  const query = words(name).filter((w) => idx.idf.has(w));
  if (!query.length) return null;
  const head = query.findLast((w) => !SETUP_WORDS.has(w));
  const weight = (w: string) => idx.idf.get(w)!;
  const scored = idx.entries
    .filter((e) => e.movement !== "cardio")
    .map((e) => {
      let shared = 0;
      let union = 0;
      for (const w of new Set([...query, ...e.words])) {
        const v = weight(w);
        union += v;
        if (e.words.has(w) && query.includes(w)) shared += v;
      }
      return { movement: e.movement, score: (shared / union) * (head && e.words.has(head) ? HEAD_BONUS : 1) };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, VOTERS);
  if (!scored.length || scored[0].score < MIN_SCORE) return null;
  const votes = new Map<Movement, number>();
  for (const s of scored) votes.set(s.movement, (votes.get(s.movement) ?? 0) + s.score);
  return [...votes].sort((a, b) => b[1] - a[1])[0][0];
}

/** Labels for the exercise form, in plain words. */
export const MOVEMENT_LABEL: Record<Movement, string> = {
  squat: "Squat (squats, leg press)",
  hinge: "Hinge (deadlifts, leg curls)",
  lunge: "Lunge (lunges, split squats)",
  h_push: "Horizontal push (chest press, push-ups)",
  v_push: "Vertical push (overhead press)",
  h_pull: "Horizontal pull (rows)",
  v_pull: "Vertical pull (pull-ups, pulldowns)",
  biceps: "Biceps (curls)",
  triceps: "Triceps (extensions, dips)",
  delts: "Shoulder raise (lateral raises)",
  calves: "Calves (calf raises)",
  glutes: "Glutes (hip thrusts, bridges)",
  core: "Core (planks, crunches)",
  conditioning: "Conditioning (burpees, jumps)",
  cardio: "Cardio",
};
