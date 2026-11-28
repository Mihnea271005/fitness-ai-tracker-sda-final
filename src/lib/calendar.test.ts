import { describe, expect, it } from "vitest";
import { trainingCalendar, vtimezone, type CalendarOptions } from "./calendar";

const base: CalendarOptions = {
  daysPerWeek: 3,
  sessionMinutes: 60,
  time: "18:30",
  tz: "Europe/Bucharest",
  planMode: "weekly",
  remindBefore: 30,
  today: "2026-11-18", // a Wednesday
  uidSeed: "user-1",
  appUrl: "https://example.test",
  now: new Date("2026-11-18T10:00:00Z"),
};

describe("training calendar (.ics)", () => {
  it("one weekly repeating event per training day, starting from today onwards", () => {
    const ics = trainingCalendar(base);
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(3);
    // 3 days = Mon / Wed / Fri; from Wednesday the 18th: Mon 23rd, Wed 18th, Fri 20th.
    expect(ics).toContain("DTSTART;TZID=Europe/Bucharest:20261123T183000");
    expect(ics).toContain("DTSTART;TZID=Europe/Bucharest:20261118T183000");
    expect(ics).toContain("DTSTART;TZID=Europe/Bucharest:20261120T183000");
    expect(ics).toContain("RRULE:FREQ=WEEKLY;BYDAY=FR");
    expect(ics).toContain("DURATION:PT60M");
    expect(ics).toContain("TRIGGER:-PT30M");
  });

  it("names the day in weekly mode, plain 'Workout' in session mode", () => {
    expect(trainingCalendar(base)).toContain("SUMMARY:Workout: Full Body A");
    expect(trainingCalendar({ ...base, planMode: "session" })).toMatch(/SUMMARY:Workout\r\n/);
  });

  it("stable UIDs, so re-importing updates instead of duplicating", () => {
    expect(trainingCalendar(base)).toContain("UID:user-1-MO@fitness-ai-tracker");
  });

  it("uses CRLF and keeps every line within 75 octets", () => {
    const ics = trainingCalendar({ ...base, appUrl: "https://a-very-long-host-name-for-testing-line-folding.example.test" });
    for (const line of ics.split("\r\n")) expect(line.length).toBeLessThanOrEqual(75);
    expect(ics.includes("\n") && !/[^\r]\n/.test(ics)).toBe(true);
  });

  it("includes a VTIMEZONE for the TZID it uses (Outlook needs it)", () => {
    const lines = trainingCalendar(base).split("\r\n");
    const at = lines.indexOf("BEGIN:VTIMEZONE");
    expect(lines[at + 1]).toBe("TZID:Europe/Bucharest");
    expect(lines.indexOf("END:VTIMEZONE")).toBeLessThan(lines.indexOf("BEGIN:VEVENT"));
  });
});

describe("VTIMEZONE", () => {
  // one string per zone, lines joined with "|"
  const block = (tz: string, year = 2026) => vtimezone(tz, year).join("|");

  it("EU summer time: last Sunday of March and October", () => {
    const z = block("Europe/Bucharest");
    expect(z).toContain("BEGIN:DAYLIGHT|DTSTART:20250330T030000|TZOFFSETFROM:+0200|TZOFFSETTO:+0300|RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU");
    expect(z).toContain("BEGIN:STANDARD|DTSTART:20251026T040000|TZOFFSETFROM:+0300|TZOFFSETTO:+0200|RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU");
  });

  it("US daylight time: second Sunday of March, first Sunday of November", () => {
    const z = block("America/New_York");
    expect(z).toContain("DTSTART:20250309T020000|TZOFFSETFROM:-0500|TZOFFSETTO:-0400|RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU");
    expect(z).toContain("DTSTART:20251102T020000|TZOFFSETFROM:-0400|TZOFFSETTO:-0500|RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU");
  });

  it("southern hemisphere: summer time across the new year", () => {
    const z = block("Australia/Sydney");
    expect(z).toContain("TZOFFSETFROM:+1000|TZOFFSETTO:+1100|RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=1SU");
    expect(z).toContain("TZOFFSETFROM:+1100|TZOFFSETTO:+1000|RRULE:FREQ=YEARLY;BYMONTH=4;BYDAY=1SU");
  });

  it("irregular rules get the exact change dates instead of a yearly rule", () => {
    // Morocco drops an hour for Ramadan (15 Feb to 22 Mar in 2026), which moves every year.
    const ma = block("Africa/Casablanca");
    expect(ma).not.toContain("RRULE");
    expect(ma).toContain("DTSTART:20260215T030000|TZOFFSETFROM:+0100|TZOFFSETTO:+0000");
    expect(ma).toContain("DTSTART:20260322T020000|TZOFFSETFROM:+0000|TZOFFSETTO:+0100");
    // Israel: "Friday before the last Sunday of March", 23 Mar 2029 (not the last Friday, the 30th).
    const il = block("Asia/Jerusalem");
    expect(il).not.toContain("RRULE");
    expect(il).toContain("DTSTART:20290323T020000");
  });

  it("zones without summer time get one fixed offset", () => {
    expect(vtimezone("UTC", 2026)).toEqual(["BEGIN:VTIMEZONE", "TZID:UTC", "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:+0000", "TZOFFSETTO:+0000", "END:STANDARD", "END:VTIMEZONE"]);
    expect(block("Asia/Tokyo")).toContain("TZOFFSETTO:+0900");
    expect(block("Asia/Tokyo")).not.toContain("DAYLIGHT");
  });
});
