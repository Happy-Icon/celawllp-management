import { describe, expect, it } from "vitest";
import {
  formatBookingReference,
  renderClientBookingReceivedEmail,
  renderConsultationStatusEmail,
  renderFirmBookingAlertEmail,
} from "./consultation-email";

describe("consultation branded email builders", () => {
  const sample = {
    id: "a1b2c3d4-e5f6-4789-9012-abcdef123456",
    clientName: 'Grace Wanjiku & <script>alert("xss")</script>',
    clientEmail: "grace@example.com",
    clientPhone: "+254 712 345 678",
    practiceAreaLabel: "Civil Litigation",
    preferredDate: "2026-12-18",
    preferredTime: "10:30 AM",
    notes: "Contract breach & urgent demand notice.",
    advocateName: "Ezra Nyariki",
    meetUrl: "https://meet.google.com/abc-defg-hij",
    portalUrl: "https://app.celawllp.com/consultations",
  };

  it("formats deterministic booking references", () => {
    expect(formatBookingReference(sample.id)).toBe("CONS-A1B2C3D4");
  });

  it("includes full details and escapes HTML in client booking confirmation email", () => {
    const email = renderClientBookingReceivedEmail(sample);
    expect(email.subject).toContain("CONS-A1B2C3D4");
    expect(email.html).toContain("CONS-A1B2C3D4");
    expect(email.html).toContain("Civil Litigation");
    expect(email.html).toContain("10:30 AM");
    expect(email.html).toContain("+254 712 345 678");
    expect(email.html).toContain("Contract breach &amp; urgent demand notice.");
    expect(email.html).toContain("What Happens Next");
    expect(email.html).toContain("5597-80401, Diani Beach, Kenya");
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("&lt;script&gt;");
    expect(email.text).toContain("CONS-A1B2C3D4");
    expect(email.text).toContain("Civil Litigation");
  });

  it("includes clickable client contacts, notes, and portal CTA in firm booking alert email", () => {
    const email = renderFirmBookingAlertEmail(sample);
    expect(email.subject).toContain("CONS-A1B2C3D4");
    expect(email.subject).toContain("Civil Litigation");
    expect(email.html).toContain('href="mailto:grace@example.com"');
    expect(email.html).toContain('href="tel:+254712345678"');
    expect(email.html).toContain("Contract breach &amp; urgent demand notice.");
    expect(email.html).toContain('href="https://app.celawllp.com/consultations"');
    expect(email.text).toContain("https://app.celawllp.com/consultations");
  });

  it("renders tailored confirmation emails for both client and assigned advocate with Google Meet", () => {
    const clientConfirmed = renderConsultationStatusEmail(
      "consultation-confirmed",
      "client",
      sample,
    );
    expect(clientConfirmed.subject).toContain("CONS-A1B2C3D4");
    expect(clientConfirmed.html).toContain("Ezra Nyariki");
    expect(clientConfirmed.html).toContain("https://meet.google.com/abc-defg-hij");
    expect(clientConfirmed.html).not.toContain("Client Matter Notes");

    const advocateConfirmed = renderConsultationStatusEmail(
      "consultation-confirmed",
      "advocate",
      sample,
    );
    expect(advocateConfirmed.subject).toContain("[Staff Copy]");
    expect(advocateConfirmed.html).toContain("Client Matter Notes");
    expect(advocateConfirmed.html).toContain("+254 712 345 678");
    expect(advocateConfirmed.html).toContain("Open Consultation in Practice Portal");

    const cancelled = renderConsultationStatusEmail("consultation-cancelled", "client", sample);
    expect(cancelled.html).not.toContain("Join Google Meet");
    expect(cancelled.html).toContain("Cancelled");
  });
});
