import { describe, expect, it } from "vitest";
import {
  buildConsultationEvent,
  buildCourtAttendanceEvent,
  buildReminderEvent,
  parseNairobiDateTime,
} from "@/lib/google-calendar-utils";
import { decryptToken, encryptToken } from "@/lib/google-calendar.server";

describe("Google Calendar utilities", () => {
  it("parses Nairobi local dates and 12h/24h times into UTC", () => {
    const am = parseNairobiDateTime("2026-12-10", "10:00 AM");
    expect(am?.toISOString()).toBe("2026-12-10T07:00:00.000Z");

    const pm = parseNairobiDateTime("2026-12-10", "02:30 PM");
    expect(pm?.toISOString()).toBe("2026-12-10T11:30:00.000Z");

    const noon = parseNairobiDateTime("2026-12-10", "12:00 PM");
    expect(noon?.toISOString()).toBe("2026-12-10T09:00:00.000Z");

    const h24 = parseNairobiDateTime("2026-12-10", "16:15");
    expect(h24?.toISOString()).toBe("2026-12-10T13:15:00.000Z");

    expect(parseNairobiDateTime("invalid", "10:00 AM")).toBeNull();
    expect(parseNairobiDateTime("2026-12-10", "not-a-time")).toBeNull();
  });

  it("builds court attendance event with legal diary title, duration, and reminders", () => {
    const ev = buildCourtAttendanceEvent({
      id: "att-1",
      matterId: "mat-1",
      matterNumber: "LIT-00012",
      matterTitle: "Republic v Otieno",
      clientName: "David Ochieng Otieno",
      scheduledAt: "2026-12-10T06:00:00.000Z",
      court: "Milimani Law Courts",
      venue: "Court 4",
      purpose: "hearing",
      status: "scheduled",
      reminderLeadHours: 24,
      outcome: null,
      notes: "PW2 cross-examination",
      appOrigin: "https://app.celawllp.com",
    });

    expect(ev.summary).toBe("[Court] Hearing — LIT-00012 · Republic v Otieno");
    expect(ev.location).toBe("Milimani Law Courts — Court 4");
    expect(ev.start.dateTime).toBe("2026-12-10T06:00:00.000Z");
    expect(ev.end.dateTime).toBe("2026-12-10T08:00:00.000Z"); // 2 hours for hearings
    expect(ev.description).toContain("https://app.celawllp.com/workspace?tab=files&matterId=mat-1");
    expect(ev.reminders.overrides).toEqual([
      { method: "popup", minutes: 1440 },
      { method: "popup", minutes: 60 },
    ]);

    const attended = buildCourtAttendanceEvent({
      id: "att-2",
      matterId: "mat-1",
      matterNumber: "LIT-00012",
      matterTitle: "Republic v Otieno",
      clientName: null,
      scheduledAt: "2026-12-10T06:00:00.000Z",
      court: null,
      venue: null,
      purpose: "mention",
      status: "attended",
      reminderLeadHours: 24,
      outcome: "Adjourned to Jan",
      notes: null,
    });
    expect(attended.summary.startsWith("✓ [Court] Mention")).toBe(true);
    expect(attended.end.dateTime).toBe("2026-12-10T07:00:00.000Z"); // 1 hour for mentions
  });

  it("builds consultation event with optional client invite and Google Meet", () => {
    const inPerson = buildConsultationEvent({
      id: "cons-1",
      clientName: "Anthony Kibe",
      clientEmail: "anthony@example.com",
      clientPhone: "+254 722 410 998",
      practiceArea: "land",
      preferredDate: "2026-12-12",
      preferredTime: "10:00 AM",
      status: "confirmed",
      notes: "Diani land due diligence",
      includeClientInvite: false,
    });
    expect(inPerson?.summary).toBe("[Consultation] Conveyancing / Land — Anthony Kibe");
    expect(inPerson?.attendees).toBeUndefined();
    expect(inPerson?.conferenceData).toBeUndefined();

    const virtual = buildConsultationEvent({
      id: "cons-2",
      clientName: "Anthony Kibe",
      clientEmail: "anthony@example.com",
      clientPhone: "+254 722 410 998",
      practiceArea: "land",
      preferredDate: "2026-12-12",
      preferredTime: "10:00 AM",
      status: "confirmed",
      notes: null,
      includeClientInvite: true,
    });
    expect(virtual?.attendees).toEqual([{ email: "anthony@example.com", displayName: "Anthony Kibe" }]);
    expect(virtual?.conferenceData?.createRequest.conferenceSolutionKey.type).toBe("hangoutsMeet");
  });

  it("builds reminder event with 30-minute window and done prefix", () => {
    const ev = buildReminderEvent({
      id: "rem-1",
      title: "Follow up LCB consent",
      details: "Call Kiambu lands office",
      dueAt: "2026-12-12T08:00:00.000Z",
      recurrence: "weekly",
      status: "done",
      matterId: "mat-33",
      matterNumber: "LT-00033",
      matterTitle: "Sale of Ruaka Plot",
      clientName: "James Kamau",
    });

    expect(ev.summary).toBe("✓ [Reminder] Follow up LCB consent — LT-00033");
    expect(ev.end.dateTime).toBe("2026-12-12T08:30:00.000Z");
    expect(ev.description).toContain("Recurrence: Weekly");
  });

  it("encrypts and decrypts OAuth tokens with AES-256-GCM and rejects tampering", () => {
    const key = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const original = "ya29.a0AfH6SMC_sample_refresh_token_12345";
    const encrypted = encryptToken(original, key);

    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(encrypted).not.toContain(original);
    expect(decryptToken(encrypted, key)).toBe(original);

    const tampered = `${encrypted.slice(0, -2)}AA`;
    expect(() => decryptToken(tampered, key)).toThrow();
  });
});
