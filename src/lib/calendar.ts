// Workout reminders without any server: an iCalendar (.ics) file with one weekly repeating
// event per training day. The phone's own calendar shows it and sends the reminder.

import { DAY_LABEL, splitFor, weekdaysFor, type DayType } from "./ai/generator";

const BYDAY = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

/** Escape text per RFC 5545 (backslash, comma, semicolon, newline). */
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\r?\n/g, "\\n");

/** Fold lines longer than 75 octets (RFC 5545 §3.1). Our lines are ASCII apart from user text. */
function fold(line: string): string {
  const parts: string[] = [];
  let rest = line;
  while (rest.length > 74) {
    parts.push(rest.slice(0, 74));
    rest = " " + rest.slice(74);
  }
  parts.push(rest);
  return parts.join("\r\n");
}

/* ------------------------------------------------------------------ time zone (VTIMEZONE)
 * RFC 5545 needs a VTIMEZONE for every TZID used. Apple and Google Calendar know IANA names
 * anyway, but Outlook relies on this block. It's built from Intl, so no time zone database
 * ships with the app. */

const DAY_MS = 86_400_000;

/** UTC offset of `tz` at instant `ms`, in minutes (Bucharest in summer = 180). */
const offsetFormats = new Map<string, Intl.DateTimeFormat>();
function offsetAt(tz: string, ms: number): number {
  let f = offsetFormats.get(tz);
  if (!f) offsetFormats.set(tz, (f = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" })));
  const name = f.formatToParts(ms).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(name);
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0;
}

interface Transition {
  at: number; // UTC ms
  from: number; // offset before, minutes
  to: number; // offset after
}

/** Offset changes in a calendar year, to the minute. */
function transitionsIn(tz: string, year: number): Transition[] {
  const out: Transition[] = [];
  const end = Date.UTC(year + 1, 0, 1);
  for (let t = Date.UTC(year, 0, 1); t < end; t += DAY_MS) {
    const a = offsetAt(tz, t);
    const b = offsetAt(tz, t + DAY_MS);
    if (a === b) continue;
    let lo = t;
    let hi = t + DAY_MS; // offset(lo) = a, offset(hi) = b
    while (hi - lo > 60_000) {
      const mid = lo + Math.floor((hi - lo) / 120_000) * 60_000;
      if (offsetAt(tz, mid) === a) lo = mid;
      else hi = mid;
    }
    out.push({ at: hi, from: a, to: b });
  }
  return out;
}

const fmtOffset = (min: number) => `${min < 0 ? "-" : "+"}${String(Math.floor(Math.abs(min) / 60)).padStart(2, "0")}${String(Math.abs(min) % 60).padStart(2, "0")}`;
/** Wall-clock time (in the offset that applied before the change) as YYYYMMDDTHHMMSS. */
const localStamp = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, "");

function observance(kind: "STANDARD" | "DAYLIGHT", start: string, from: number, to: number, rrule?: string): string[] {
  return [`BEGIN:${kind}`, `DTSTART:${start}`, `TZOFFSETFROM:${fmtOffset(from)}`, `TZOFFSETTO:${fmtOffset(to)}`, ...(rrule ? [rrule] : []), `END:${kind}`];
}

/** "Last Sunday of March" style yearly rule for a change at local wall-clock `local`. */
function yearlyRule(local: Date): string {
  const day = local.getUTCDate();
  const daysInMonth = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 0)).getUTCDate();
  const nth = day + 7 > daysInMonth ? -1 : Math.ceil(day / 7);
  const weekday = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"][local.getUTCDay()];
  return `RRULE:FREQ=YEARLY;BYMONTH=${local.getUTCMonth() + 1};BYDAY=${nth}${weekday}`;
}

/** VTIMEZONE lines for `tz`, valid from the year before `year` onwards. */
export function vtimezone(tz: string, year: number): string[] {
  const lines = ["BEGIN:VTIMEZONE", `TZID:${tz}`];
  const years = [year - 1, year, year + 1, year + 2, year + 3, year + 4].map((y) => transitionsIn(tz, y));
  const kind = (t: Transition) => (t.to > t.from ? "DAYLIGHT" : "STANDARD");
  const localOf = (t: Transition) => new Date(t.at + t.from * 60_000);
  // What a yearly rule has to reproduce: same weekday rule, same wall-clock time, same offsets.
  const signature = (ts: Transition[]) => ts.map((t) => `${yearlyRule(localOf(t))}@${localStamp(localOf(t).getTime()).slice(9)}:${t.from}>${t.to}`).join("|");

  if (years.every((ts) => ts.length === 0)) {
    const off = offsetAt(tz, Date.UTC(year, 0, 1));
    lines.push(...observance("STANDARD", "19700101T000000", off, off));
  } else if (years.every((ts) => ts.length === 2 && signature(ts) === signature(years[0]))) {
    // The usual case: one change into summer time and one back, on the same rule every year.
    for (const t of years[0]) lines.push(...observance(kind(t), localStamp(localOf(t).getTime()), t.from, t.to, yearlyRule(localOf(t))));
  } else {
    // Rules a yearly weekday rule can't express (a pause for Ramadan, "Friday before the
    // last Sunday", "Sunday on or after the 2nd"): list each change for the next few years.
    for (const t of years.flat()) lines.push(...observance(kind(t), localStamp(localOf(t).getTime()), t.from, t.to));
  }
  lines.push("END:VTIMEZONE");
  return lines;
}

export interface CalendarOptions {
  daysPerWeek: number;
  sessionMinutes: number;
  /** "HH:MM", local time in `tz` */
  time: string;
  tz: string;
  /** weekly plan: name each day ("Push", "Upper Body"); session mode: just "Workout" */
  planMode: "session" | "weekly";
  /** minutes before the workout to remind (0 = at the start time) */
  remindBefore: number;
  /** today, YYYY-MM-DD in `tz`: the series starts on the first training day from here */
  today: string;
  /** stable per user, so re-importing updates the events instead of duplicating them */
  uidSeed: string;
  appUrl: string;
  now?: Date;
}

export function trainingCalendar(o: CalendarOptions): string {
  const [hh, mm] = o.time.split(":").map(Number);
  const cycle = splitFor(o.daysPerWeek);
  const stamp = (o.now ?? new Date()).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const todayMs = Date.parse(`${o.today}T12:00:00Z`);
  const todayDow = (new Date(todayMs).getUTCDay() + 6) % 7; // 0 = Monday

  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Fitness AI Tracker//Training days//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:Workouts", ...vtimezone(o.tz, Number(o.today.slice(0, 4)))];
  weekdaysFor(o.daysPerWeek).forEach((dow, k) => {
    const first = new Date(todayMs + ((dow - todayDow + 7) % 7) * 86_400_000).toISOString().slice(0, 10).replace(/-/g, "");
    const day: DayType = cycle[k % cycle.length];
    const summary = o.planMode === "weekly" ? `Workout: ${DAY_LABEL[day]}` : "Workout";
    lines.push(
      "BEGIN:VEVENT",
      `UID:${o.uidSeed}-${BYDAY[dow]}@fitness-ai-tracker`,
      `DTSTAMP:${stamp}`,
      `DTSTART;TZID=${o.tz}:${first}T${String(hh).padStart(2, "0")}${String(mm).padStart(2, "0")}00`,
      `DURATION:PT${Math.max(15, Math.round(o.sessionMinutes))}M`,
      `RRULE:FREQ=WEEKLY;BYDAY=${BYDAY[dow]}`,
      `SUMMARY:${esc(summary)}`,
      `DESCRIPTION:${esc(`Your AI coach has today's workout ready: ${o.appUrl}/workout`)}`,
      `URL:${o.appUrl}/workout`,
    );
    if (o.remindBefore >= 0) lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(summary)}`, `TRIGGER:-PT${o.remindBefore}M`, "END:VALARM");
    lines.push("END:VEVENT");
  });
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
