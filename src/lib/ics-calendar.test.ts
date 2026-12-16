import { describe, expect, it } from "vitest";
import { buildIcsCalendar, escapeIcsText, foldIcsLine, formatIcsUtcTimestamp } from "./ics-calendar";

describe("RFC 5545 ICS calendar feed generator", () => {
  it("formats UTC timestamps, escapes special characters, and folds long lines with CRLF", () => {
    expect(formatIcsUtcTimestamp("2026-12-20T06:00:00.000Z")).toBe("20261220T060000Z");
    expect(escapeIcsText("Hearing, Court 3; Witness\nLine 2")).toBe(
      "Hearing\\, Court 3\\; Witness\\nLine 2",
    );

    const folded = foldIcsLine(`DESCRIPTION:${"A".repeat(120)}`);
    expect(folded).toContain("\r\n ");
  });

  it("generates a valid VCALENDAR feed with court and consultation VEVENTs", () => {
    const ics = buildIcsCalendar({
      calendarName: "C & E Law Diary",
      generatedAt: new Date("2026-12-16T12:00:00Z"),
      events: [
        {
          uid: "court-123@celawllp.com",
          summary: "[Court] Hearing — LIT-00012 · Republic v Otieno",
          location: "Mombasa Law Courts — Court 3",
          description: "Main Hearing\nBring exhibits",
          startIso: "2026-12-20T06:00:00.000Z",
          endIso: "2026-12-20T08:00:00.000Z",
          url: "https://app.celawllp.com/workspace?tab=files&matterId=m1",
          categories: ["Court Appearance"],
          alarmMinutesBefore: [1440, 60],
        },
      ],
    });

    expect(ics).toContain("BEGIN:VCALENDAR\r\n");
    expect(ics).toContain("X-WR-CALNAME:C & E Law Diary\r\n");
    expect(ics).toContain("UID:court-123@celawllp.com\r\n");
    expect(ics).toContain("DTSTART:20261220T060000Z\r\n");
    expect(ics).toContain("DTEND:20261220T080000Z\r\n");
    expect(ics).toContain("TRIGGER:-PT1440M\r\n");
    expect(ics).toContain("END:VCALENDAR\r\n");
  });
});
