import { describe, expect, it } from "vitest";
import {
  buildCourtReminderEmail,
  formatReminderKindLabel,
  normalizeLeadDays,
  previewReminderDates,
} from "./reminder-templates";

describe("buildCourtReminderEmail & configurable reminder helpers", () => {
  const samplePayload = {
    lawyer_name: "Advocate Jane Doe",
    client_name: "Coastal Holdings Ltd",
    internal_file_number: "CIV/001/2026",
    court_case_number: "HCCC E120 of 2026",
    court_station: "Mombasa Law Courts",
    courtroom: "Court 3",
    court_date: "15/01/2027",
    court_time: "09:00 EAT",
    current_matter_stage: "hearing",
    purpose_of_appearance: "Main Hearing",
    required_action: "Proceed with plaintiff witnesses",
  };

  it("formats 15-day reminder subject and all 10 mandatory PDF Section 8 fields", () => {
    const email = buildCourtReminderEmail({
      reminderKind: "court_15d",
      milestoneDays: 15,
      matterId: "00000000-0000-4000-8000-000000000001",
      payload: samplePayload,
    });

    expect(email.subject).toBe("COURT REMINDER – File CIV/001/2026 – 15 DAYS TO APPEAR");
    expect(email.bodyHtml).toContain("Advocate Jane Doe");
    expect(email.bodyHtml).toContain("Coastal Holdings Ltd");
    expect(email.bodyHtml).toContain("CIV/001/2026");
    expect(email.bodyHtml).toContain("HCCC E120 of 2026");
    expect(email.bodyHtml).toContain("Mombasa Law Courts");
    expect(email.bodyHtml).toContain("15/01/2027");
    expect(email.bodyHtml).toContain("09:00 EAT");
    expect(email.bodyHtml).toContain("hearing");
    expect(email.bodyHtml).toContain("Main Hearing");
    expect(email.bodyHtml).toContain("Proceed with plaintiff witnesses");
    expect(email.bodyHtml).toContain("/workspace?tab=diary");
  });

  it("formats custom milestones (30d, 14d, 1d singular) and secretary operational notices", () => {
    const r30 = buildCourtReminderEmail({
      reminderKind: "court_30d",
      milestoneDays: 30,
      matterId: "m1",
      payload: samplePayload,
    });
    expect(r30.subject).toBe("COURT REMINDER – File CIV/001/2026 – 30 DAYS TO APPEAR");

    const r1 = buildCourtReminderEmail({
      reminderKind: "court_1d",
      milestoneDays: 1,
      matterId: "m1",
      payload: samplePayload,
    });
    expect(r1.subject).toBe("COURT REMINDER – File CIV/001/2026 – 1 DAY TO APPEAR");
    expect(r1.heading).toBe("Court Reminder — 1 Day to Appear");

    const sec = buildCourtReminderEmail({
      reminderKind: "secretary_court_rescheduled",
      milestoneDays: null,
      matterId: "m1",
      payload: { ...samplePayload, recipient_name: "Grace Secretary" },
    });
    expect(sec.subject).toContain("Rescheduled");
    expect(sec.bodyHtml).toContain("Grace Secretary");
  });

  it("normalizes lead days, generates timeline previews, and formats reminder labels", () => {
    expect(normalizeLeadDays([3, 15, 7, 7, 0, 200, 1])).toEqual([15, 7, 3, 1]);
    expect(formatReminderKindLabel("court_14d")).toBe("14-Day Court Reminder");
    expect(formatReminderKindLabel("court_1d")).toBe("1-Day Court Reminder");

    const preview = previewReminderDates(
      [15, 3, 1],
      "07:30",
      new Date("2027-02-20T06:00:00Z"),
    );
    expect(preview).toHaveLength(3);
    expect(preview[0]?.sendAtLabel).toContain("07:30 EAT");
    expect(preview[2]?.label).toBe("1 day before");
  });
});
