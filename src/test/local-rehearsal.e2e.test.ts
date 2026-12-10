import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { detectAllowedDocumentFile, FINANCIAL_EVIDENCE_MAX_BYTES } from "@/lib/file-signature";
import { resolveWorkspaceIdentity } from "@/lib/workspace-identity";
import {
  advanceMatterStage,
  authorizeMatterDocumentRead,
  authorizeMatterDocumentUpload,
  createCourtDiaryEvent,
  decideSecretaryAccessRevocation,
  decideSecretaryFileInvite,
  inviteSecretaryToFile,
  listAttendanceFeeTasks,
  listCategoryStages,
  listCourtAttendanceHistory,
  listCourtDiary,
  listFileSecretaryAccess,
  listMatterCategories,
  listMatterDocuments,
  listMatterRegister,
  listMatterStageHistory,
  listMatterStages,
  listPendingSecretaryAccess,
  listWorkspaceAuditEvents,
  listWorkspaceClients,
  listWorkspaceNotifications,
  markWorkspaceNotificationRead,
  openWorkspaceMatter,
  openWorkspaceMatterV2,
  postFinancialTransaction,
  readFinancialStatement,
  readWorkspaceDashboard,
  readWorkspaceIdentity,
  recordCourtAttendance,
  recordFinancialAgreement,
  recordMatterDocument,
  registerWorkspaceClient,
  requestSecretaryAccessRevocation,
  setFirmMfaRequired,
  setMyMfaEnabled,
  verifyFinancialPosting,
  type WorkspaceActorContext,
} from "@/server/management-db.server";

const RUN_LOCAL_REHEARSAL = process.env["MANAGEMENT_LOCAL_REHEARSAL"] === "true";

describe.skipIf(!RUN_LOCAL_REHEARSAL)("local mediated workspace E2E rehearsal", () => {
  const runTag = crypto.randomUUID().slice(0, 8);
  const localDbUrl = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
  let adminSql: ReturnType<typeof postgres>;

  const uploadedPaths: string[] = [];
  const createdUserIds: string[] = [];
  let priorPostingEnabled = false;
  let adminActor: WorkspaceActorContext;
  let adminAal1Actor: WorkspaceActorContext;
  let lawyer1Actor: WorkspaceActorContext;
  let lawyer2Actor: WorkspaceActorContext;
  let secretaryActor: WorkspaceActorContext;
  let applicantUserId: string;

  const issuedAt = Math.floor(Date.now() / 1000) + 60;
  let clientId = "";
  let litigationMatterId = "";
  let landMatterId = "";
  let civilV2MatterId = "";
  let pleadingDocId = "";
  let mpesaDocId = "";
  let chequePostingId = "";
  let firstAttendanceId = "";
  let secretaryAccessId = "";

  beforeAll(async () => {
    adminSql = postgres(localDbUrl, { ssl: false, max: 2, prepare: false });
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const [settingsRow] = await adminSql<Array<{ posting_enabled: boolean }>>`
      SELECT posting_enabled FROM management_private.financial_settings WHERE singleton = true
    `;
    priorPostingEnabled = Boolean(settingsRow?.posting_enabled);

    const createTestUser = async (
      email: string,
      fullName: string,
      role: "admin" | "advocate" | "secretary" | null,
      active = true,
    ) => {
      const password = `Rehearsal-${crypto.randomUUID()}!9`;
      const { data, error } = await supabaseAdmin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName },
      });
      if (error || !data.user)
        throw new Error(`Could not create test user ${email}: ${error?.message}`);
      const id = data.user.id;
      createdUserIds.push(id);

      await adminSql`
        UPDATE public.profiles
        SET full_name = ${fullName},
            account_status = ${active ? "active" : "pending"},
            is_active = ${active}
        WHERE id = ${id}::uuid
      `;
      if (role) {
        await adminSql`
          INSERT INTO public.user_roles (user_id, role)
          VALUES (${id}::uuid, ${role}::public.app_role)
          ON CONFLICT (user_id, role) DO NOTHING
        `;
      }
      return { id, email, password };
    };

    const adminUser = await createTestUser(
      `e2e-admin-${runTag}@celawllp.com`,
      "E2E Admin",
      "admin",
    );
    const lawyer1User = await createTestUser(
      `e2e-lawyer1-${runTag}@celawllp.com`,
      "E2E Lawyer 1",
      "advocate",
    );
    const lawyer2User = await createTestUser(
      `e2e-lawyer2-${runTag}@celawllp.com`,
      "E2E Lawyer 2",
      "advocate",
    );
    const secretaryUser = await createTestUser(
      `e2e-sec-${runTag}@celawllp.com`,
      "E2E Secretary",
      "secretary",
    );
    const applicantUser = await createTestUser(
      `e2e-applicant-${runTag}@example.com`,
      "E2E Applicant",
      null,
      false,
    );

    adminActor = { actorId: adminUser.id, assuranceLevel: "aal2", issuedAt };
    adminAal1Actor = { actorId: adminUser.id, assuranceLevel: "aal1", issuedAt };
    lawyer1Actor = { actorId: lawyer1User.id, assuranceLevel: "aal1", issuedAt };
    lawyer2Actor = { actorId: lawyer2User.id, assuranceLevel: "aal1", issuedAt };
    secretaryActor = { actorId: secretaryUser.id, assuranceLevel: "aal1", issuedAt };
    applicantUserId = applicantUser.id;

    // Sign in applicant with local Supabase Auth and submit a real lawyer application via PostgREST RPC
    const supabaseUrl = process.env["SUPABASE_URL"]!;
    const publishableKey = process.env["SUPABASE_PUBLISHABLE_KEY"]!;
    const applicantClient = createClient(supabaseUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const signIn = await applicantClient.auth.signInWithPassword({
      email: applicantUser.email,
      password: applicantUser.password,
      options: { captchaToken: "XXXX.DUMMY.TOKEN.XXXX" },
    });
    if (signIn.error) throw signIn.error;

    const appSubmit = await applicantClient.rpc("submit_lawyer_application", {
      _full_name: "E2E Applicant",
      _phone: "+254700000099",
      _application_statement: "Practising advocate applying for mediated portal access.",
    });
    if (appSubmit.error) throw appSubmit.error;
  }, 30_000);

  afterAll(async () => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      if (uploadedPaths.length > 0) {
        await supabaseAdmin.storage
          .from("documents")
          .remove(uploadedPaths)
          .catch(() => undefined);
      }
      await adminSql`
        UPDATE management_private.financial_settings
        SET posting_enabled = ${priorPostingEnabled},
            enabled_at = CASE WHEN ${priorPostingEnabled} THEN enabled_at ELSE NULL END,
            approved_by = CASE WHEN ${priorPostingEnabled} THEN approved_by ELSE NULL END
        WHERE singleton = true
      `.catch(() => undefined);

      const matterIds = [litigationMatterId, landMatterId, civilV2MatterId].filter(Boolean);
      if (matterIds.length > 0) {
        await adminSql`
          DELETE FROM management_private.workspace_notifications WHERE matter_id = ANY(${matterIds}::uuid[])
        `;
        await adminSql`
          DELETE FROM management_private.attendance_fee_tasks WHERE matter_id = ANY(${matterIds}::uuid[])
        `;
        await adminSql`
          DELETE FROM management_private.court_attendance_history
          WHERE attendance_id IN (SELECT id FROM public.court_attendances WHERE matter_id = ANY(${matterIds}::uuid[]))
        `;
        await adminSql`
          DELETE FROM management_private.court_diary_schedule_history
          WHERE attendance_id IN (SELECT id FROM public.court_attendances WHERE matter_id = ANY(${matterIds}::uuid[]))
        `;
        await adminSql`
          DELETE FROM management_private.court_diary_event_details
          WHERE attendance_id IN (SELECT id FROM public.court_attendances WHERE matter_id = ANY(${matterIds}::uuid[]))
        `;
        await adminSql`
          DELETE FROM management_private.court_diary_commands
          WHERE attendance_id IN (SELECT id FROM public.court_attendances WHERE matter_id = ANY(${matterIds}::uuid[]))
        `;
        await adminSql`DELETE FROM public.court_attendances WHERE matter_id = ANY(${matterIds}::uuid[])`;
        await adminSql`
          DELETE FROM management_private.financial_agreements WHERE matter_id = ANY(${matterIds}::uuid[])
        `;
        await adminSql`
          DELETE FROM management_private.financial_verification_events
          WHERE posting_id IN (SELECT id FROM management_private.financial_postings WHERE matter_id = ANY(${matterIds}::uuid[]))
        `;
        await adminSql`
          DELETE FROM management_private.financial_postings WHERE matter_id = ANY(${matterIds}::uuid[])
        `;
        await adminSql`
          DELETE FROM management_private.secretary_access_requests
          WHERE access_id IN (SELECT id FROM management_private.secretary_file_access WHERE matter_id = ANY(${matterIds}::uuid[]))
        `;
        await adminSql`
          DELETE FROM management_private.secretary_file_access WHERE matter_id = ANY(${matterIds}::uuid[])
        `;
        await adminSql`
          DELETE FROM management_private.matter_stage_history WHERE matter_id = ANY(${matterIds}::uuid[])
        `;
        await adminSql`
          DELETE FROM management_private.matter_stage_state WHERE matter_id = ANY(${matterIds}::uuid[])
        `;
        await adminSql`DELETE FROM public.documents WHERE matter_id = ANY(${matterIds}::uuid[])`;
        await adminSql`DELETE FROM public.matters WHERE id = ANY(${matterIds}::uuid[])`;
      }
      if (clientId) {
        await adminSql`DELETE FROM public.clients WHERE id = ${clientId}::uuid`;
      }
      if (createdUserIds.length > 0) {
        await adminSql`
          DELETE FROM management_private.audit_events WHERE actor_id = ANY(${createdUserIds}::uuid[])
        `;
        await adminSql`
          DELETE FROM management_private.matter_stage_catalog WHERE stage_code LIKE ${`e2e_${runTag}_%`}
        `;
        for (const uid of createdUserIds) {
          await supabaseAdmin.auth.admin.deleteUser(uid).catch(() => undefined);
        }
      }
    } finally {
      await adminSql.end({ timeout: 2 }).catch(() => undefined);
    }
  }, 30_000);

  it("enforces restricted identity read, admin AAL2 gating, and pending applicant denial", async () => {
    expect(await readWorkspaceIdentity(applicantUserId)).toBeNull();

    const [pendingRow] = await adminSql<Array<{ id: string }>>`
      SELECT id FROM public.lawyer_applications WHERE applicant_id = ${applicantUserId}::uuid AND status = 'pending'
    `;
    expect(pendingRow?.id).toBeTruthy();

    const adminRow = await readWorkspaceIdentity(adminActor.actorId);
    expect(
      resolveWorkspaceIdentity(adminActor.actorId, adminRow, { aal: "aal1", iat: issuedAt })?.state,
    ).toBe("ready");
    expect(
      resolveWorkspaceIdentity(
        adminActor.actorId,
        { ...adminRow!, mfa_enabled: true },
        { aal: "aal1", iat: issuedAt },
      )?.state,
    ).toBe("mfa_required");
    expect(
      resolveWorkspaceIdentity(adminActor.actorId, adminRow, { aal: "aal2", iat: issuedAt })?.state,
    ).toBe("ready");

    const secRow = await readWorkspaceIdentity(secretaryActor.actorId);
    expect(
      resolveWorkspaceIdentity(secretaryActor.actorId, secRow, { aal: "aal1", iat: issuedAt })
        ?.roles,
    ).toEqual(["secretary"]);
  });

  it("runs Phase 2 file register, stage workflow, and private Storage upload/download with strict isolation", async () => {
    const [client] = await registerWorkspaceClient(lawyer1Actor, {
      fullName: `E2E Client ${runTag}`,
      clientType: "individual",
      idNumber: "ID-9090",
      kraPin: null,
      phone: "+254711000111",
      email: `client-${runTag}@example.test`,
      postalAddress: null,
      physicalAddress: null,
      notes: null,
    });
    clientId = client!.id;

    const [lit] = await openWorkspaceMatter(lawyer1Actor, {
      clientId,
      matterType: "litigation",
      title: `E2E Civil Claim ${runTag}`,
      responsibleAdvocate: lawyer1Actor.actorId,
      notes: null,
      externalCaseNumber: null,
    });
    litigationMatterId = lit!.id;

    const [land] = await openWorkspaceMatter(lawyer1Actor, {
      clientId,
      matterType: "land",
      title: `E2E Land Transfer ${runTag}`,
      responsibleAdvocate: lawyer1Actor.actorId,
      notes: null,
      externalCaseNumber: null,
    });
    landMatterId = land!.id;

    expect((await listMatterRegister(lawyer1Actor, runTag, null)).length).toBe(2);
    expect((await listMatterRegister(lawyer2Actor, runTag, null)).length).toBe(0);
    expect((await listMatterRegister(secretaryActor, runTag, null)).length).toBe(0);
    expect((await listMatterRegister(adminAal1Actor, runTag, lawyer1Actor.actorId)).length).toBe(2);

    expect(await setMyMfaEnabled(adminAal1Actor, true)).toBe(true);
    await expect(listMatterRegister(adminAal1Actor, runTag, null)).rejects.toThrow();
    expect(await setMyMfaEnabled(adminActor, false)).toBe(false);

    expect(await setFirmMfaRequired(adminActor, true)).toBe(true);
    await expect(listMatterRegister(lawyer1Actor, runTag, null)).rejects.toThrow();
    expect(await setFirmMfaRequired(adminActor, false)).toBe(false);

    expect((await listMatterRegister(adminActor, runTag, lawyer1Actor.actorId)).length).toBe(2);
    expect((await listWorkspaceClients(lawyer2Actor, runTag)).length).toBe(0);

    // Stage catalog + advancement + optimistic concurrency
    const stage1 = `e2e_${runTag}_consult`;
    const stage2 = `e2e_${runTag}_pleadings`;
    await adminSql`
      INSERT INTO management_private.matter_stage_catalog (matter_type, stage_code, display_order, label)
      VALUES
        ('litigation', ${stage1}, 1001, 'Consultation'),
        ('litigation', ${stage2}, 1002, 'Pleadings')
    `;
    const catalog = await listMatterStages(lawyer1Actor, "litigation");
    expect(catalog.some((s) => s.stage_code === stage1)).toBe(true);

    const stageReq = crypto.randomUUID();
    const adv = await advanceMatterStage(lawyer1Actor, {
      matterId: litigationMatterId,
      expectedStage: null,
      newStage: stage1,
      description: "Consultation recorded",
      documentId: null,
      requestId: stageReq,
    });
    expect(adv.new_stage).toBe(stage1);
    await expect(
      advanceMatterStage(lawyer1Actor, {
        matterId: litigationMatterId,
        expectedStage: null,
        newStage: stage2,
        description: "Stale stage attempt",
        documentId: null,
        requestId: crypto.randomUUID(),
      }),
    ).rejects.toThrow();

    const history = await listMatterStageHistory(lawyer1Actor, litigationMatterId);
    expect(history.length).toBe(2);
    expect(history[0]?.actor_name).toBe("E2E Lawyer 1");

    // Private Storage upload & byte-verified download
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]);
    const pdfDetected = detectAllowedDocumentFile(pdfBytes, "pleading.pdf");
    expect(pdfDetected?.mimeType).toBe("application/pdf");

    pleadingDocId = crypto.randomUUID();
    const pdfPath = `matters/${litigationMatterId}/${pleadingDocId}.pdf`;
    await authorizeMatterDocumentUpload(lawyer1Actor, litigationMatterId, "pleading");
    const upPdf = await supabaseAdmin.storage
      .from("documents")
      .upload(pdfPath, pdfBytes, { contentType: pdfDetected!.mimeType, upsert: false });
    if (upPdf.error) throw upPdf.error;
    uploadedPaths.push(pdfPath);
    await recordMatterDocument(lawyer1Actor, {
      documentId: pleadingDocId,
      matterId: litigationMatterId,
      name: "pleading.pdf",
      storagePath: pdfPath,
      category: "pleading",
      mimeType: pdfDetected!.mimeType,
      sizeBytes: pdfBytes.byteLength,
    });

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    const pngDetected = detectAllowedDocumentFile(
      pngBytes,
      "mpesa.png",
      FINANCIAL_EVIDENCE_MAX_BYTES,
    );
    expect(pngDetected?.mimeType).toBe("image/png");

    mpesaDocId = crypto.randomUUID();
    const pngPath = `payments/${litigationMatterId}/${mpesaDocId}.png`;
    await authorizeMatterDocumentUpload(lawyer1Actor, litigationMatterId, "financial_evidence");
    const upPng = await supabaseAdmin.storage
      .from("documents")
      .upload(pngPath, pngBytes, { contentType: pngDetected!.mimeType, upsert: false });
    if (upPng.error) throw upPng.error;
    uploadedPaths.push(pngPath);
    await recordMatterDocument(lawyer1Actor, {
      documentId: mpesaDocId,
      matterId: litigationMatterId,
      name: "mpesa.png",
      storagePath: pngPath,
      category: "financial_evidence",
      mimeType: pngDetected!.mimeType,
      sizeBytes: pngBytes.byteLength,
    });

    const docs = await listMatterDocuments(lawyer1Actor, litigationMatterId);
    expect(docs.length).toBe(2);

    const authRead = await authorizeMatterDocumentRead(lawyer1Actor, pleadingDocId);
    const dl = await supabaseAdmin.storage.from("documents").download(authRead.storage_path);
    if (dl.error || !dl.data) throw new Error("Storage download failed.");
    const blobToBytes = async (blob: Blob): Promise<Uint8Array> => {
      if (typeof blob.arrayBuffer === "function") {
        return new Uint8Array(await blob.arrayBuffer());
      }
      const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error ?? new Error("FileReader failed."));
        reader.readAsArrayBuffer(blob);
      });
      return new Uint8Array(buffer);
    };
    const downloadedBytes = await blobToBytes(dl.data);
    expect(Array.from(downloadedBytes)).toEqual(Array.from(pdfBytes));

    await expect(authorizeMatterDocumentRead(lawyer2Actor, pleadingDocId)).rejects.toThrow();
  });

  it("runs Phase 3 separated per-file ledger, cheque clearance, and financial isolation", async () => {
    await expect(
      postFinancialTransaction(lawyer1Actor, {
        matterId: litigationMatterId,
        entryKind: "receipt",
        purpose: "Legal fees",
        fundClass: "legal_fee",
        amount: "10000.00",
        method: "mpesa",
        methodDetails: { transaction_code: "QAB12345", payer_name: "E2E Client" },
        reference: "QAB12345",
        evidenceDocumentId: mpesaDocId,
        requestId: crypto.randomUUID(),
      }),
    ).rejects.toThrow();

    await adminSql`
      UPDATE management_private.financial_settings
      SET posting_enabled = true, enabled_at = now(), approved_by = 'Local Rehearsal'
      WHERE singleton = true
    `;

    const mpesaReqId = crypto.randomUUID();
    const firstPost = await postFinancialTransaction(lawyer1Actor, {
      matterId: litigationMatterId,
      entryKind: "receipt",
      purpose: "Instruction fees",
      fundClass: "legal_fee",
      amount: "10000.00",
      method: "mpesa",
      methodDetails: { transaction_code: "QAB12345", payer_name: "E2E Client" },
      reference: "QAB12345",
      evidenceDocumentId: mpesaDocId,
      requestId: mpesaReqId,
    });
    expect(firstPost.replayed).toBe(false);

    const replayPost = await postFinancialTransaction(lawyer1Actor, {
      matterId: litigationMatterId,
      entryKind: "receipt",
      purpose: "Instruction fees",
      fundClass: "legal_fee",
      amount: "10000.00",
      method: "mpesa",
      methodDetails: { transaction_code: "QAB12345", payer_name: "E2E Client" },
      reference: "QAB12345",
      evidenceDocumentId: mpesaDocId,
      requestId: mpesaReqId,
    });
    expect(replayPost.replayed).toBe(true);

    await postFinancialTransaction(lawyer1Actor, {
      matterId: litigationMatterId,
      entryKind: "receipt",
      purpose: "Court deposit",
      fundClass: "client_funds",
      amount: "20000.00",
      method: "bank_transfer",
      methodDetails: { bank_name: "KCB", payer_name: "E2E Client" },
      reference: "BNK-901",
      evidenceDocumentId: null,
      requestId: crypto.randomUUID(),
    });

    const chequePost = await postFinancialTransaction(lawyer1Actor, {
      matterId: litigationMatterId,
      entryKind: "receipt",
      purpose: "Process server",
      fundClass: "third_party_disbursement",
      amount: "5000.00",
      method: "cheque",
      methodDetails: { cheque_number: "CHQ-404", bank_name: "Equity" },
      reference: "CHQ-404",
      evidenceDocumentId: null,
      requestId: crypto.randomUUID(),
    });
    chequePostingId = chequePost.id;

    await postFinancialTransaction(lawyer1Actor, {
      matterId: litigationMatterId,
      entryKind: "expense",
      purpose: "Filing transport",
      fundClass: "third_party_disbursement",
      amount: "1500.00",
      method: "other",
      methodDetails: { description: "Voucher" },
      reference: null,
      evidenceDocumentId: null,
      requestId: crypto.randomUUID(),
    });

    const verification = await verifyFinancialPosting(adminActor, {
      postingId: chequePostingId,
      outcome: "rejected",
      reason: "Dishonoured cheque",
      requestId: crypto.randomUUID(),
    });
    expect(verification.outcome).toBe("rejected");

    const statement = await readFinancialStatement(lawyer1Actor, litigationMatterId);
    expect(statement.firm_name).toBe("C & E Law LLP Advocates");
    expect(statement.totals.legal_fees_received).toBe(10000);
    expect(statement.totals.client_funds_received).toBe(20000);
    expect(statement.totals.third_party_received).toBe(0);
    expect(statement.totals.expenses).toBe(1500);

    await expect(readFinancialStatement(lawyer2Actor, litigationMatterId)).rejects.toThrow();
    await expect(readFinancialStatement(secretaryActor, litigationMatterId)).rejects.toThrow();
  });

  it("runs Phase 4 secretary file assignment, court diary, notifications, and revocation", async () => {
    const invite = await inviteSecretaryToFile(lawyer1Actor, {
      matterId: litigationMatterId,
      secretaryId: secretaryActor.actorId,
      requestId: crypto.randomUUID(),
    });
    expect(invite.status).toBe("pending");
    secretaryAccessId = invite.access_id;
    expect((await listMatterRegister(secretaryActor, runTag, null)).length).toBe(0);
    expect((await listPendingSecretaryAccess(adminActor)).length).toBe(1);
    const secPending = await listPendingSecretaryAccess(secretaryActor);
    expect(secPending.length).toBe(1);
    expect(secPending[0]?.matter_title).toBe("Pending administrator approval");

    const decision = await decideSecretaryFileInvite(adminActor, {
      accessId: secretaryAccessId,
      approve: true,
      requestId: crypto.randomUUID(),
    });
    expect(decision.status).toBe("active");
    expect((await listPendingSecretaryAccess(secretaryActor)).length).toBe(0);

    const secMatters = await listMatterRegister(secretaryActor, runTag, null);
    expect(secMatters.map((m) => m.id)).toEqual([litigationMatterId]);

    // Secretary sees only non-financial documents on assigned file
    const secDocs = await listMatterDocuments(secretaryActor, litigationMatterId);
    expect(secDocs.map((d) => d.id)).toEqual([pleadingDocId]);
    await expect(authorizeMatterDocumentRead(secretaryActor, mpesaDocId)).rejects.toThrow();

    const scheduled = await createCourtDiaryEvent(secretaryActor, {
      matterId: litigationMatterId,
      scheduledAt: "2027-02-10T06:00:00.000Z",
      court: "Mombasa Law Courts",
      venue: "Court 3",
      purpose: "Mention",
      expectedStage: null,
      expectedAction: "Confirm compliance",
      externalCaseNumber: "CIV/001/2026",
      requestId: crypto.randomUUID(),
    });
    firstAttendanceId = scheduled.attendance_id;

    await expect(
      createCourtDiaryEvent(secretaryActor, {
        matterId: litigationMatterId,
        scheduledAt: "2027-02-12T06:00:00.000Z",
        court: "Mombasa Law Courts",
        venue: "Court 3",
        purpose: "Hearing",
        expectedStage: null,
        expectedAction: "Proceed",
        externalCaseNumber: "CIV/OVERWRITE/2026",
        requestId: crypto.randomUUID(),
      }),
    ).rejects.toThrow();

    const att = await recordCourtAttendance(secretaryActor, {
      attendanceId: firstAttendanceId,
      outcome: "adjourned",
      directions: "File submissions in 14 days",
      nextAction: "Submissions hearing",
      nextScheduledAt: "2027-03-01T06:00:00.000Z",
      note: "Adjourned by consent",
      requestId: crypto.randomUUID(),
    });
    expect(att.follow_up_attendance_id).toBeTruthy();

    const diaryHistory = await listCourtAttendanceHistory(secretaryActor, firstAttendanceId);
    expect(diaryHistory.length).toBe(1);
    expect(diaryHistory[0]?.outcome).toBe("adjourned");

    const secDiary = await listCourtDiary(secretaryActor, runTag, null);
    expect(secDiary.length).toBe(2);
    expect((await listCourtDiary(lawyer2Actor, runTag, null)).length).toBe(0);

    const notifs = await listWorkspaceNotifications(lawyer1Actor);
    expect(notifs.length).toBe(1);
    expect(notifs[0]?.read_at).toBeNull();
    expect(await markWorkspaceNotificationRead(lawyer1Actor, notifs[0]!.id)).toBe(true);

    expect((await listAttendanceFeeTasks(lawyer1Actor)).length).toBe(2);
    await expect(listAttendanceFeeTasks(secretaryActor)).rejects.toThrow();

    const revReq = await requestSecretaryAccessRevocation(lawyer1Actor, {
      accessId: secretaryAccessId,
      reason: "Completed diary task",
      requestId: crypto.randomUUID(),
    });
    const accessRows = await listFileSecretaryAccess(lawyer1Actor, litigationMatterId);
    expect(accessRows[0]?.pending_revocation_request_id).toBe(revReq.request_id);

    const revDec = await decideSecretaryAccessRevocation(adminActor, {
      accessRequestId: revReq.request_id,
      approve: true,
      requestId: crypto.randomUUID(),
    });
    expect(revDec.decision).toBe("approved");
    expect((await listMatterRegister(secretaryActor, runTag, null)).length).toBe(0);
    expect((await listCourtDiary(secretaryActor, runTag, null)).length).toBe(0);
  });

  it("verifies Phase 4C categories, 18-stage templates, agreed fee status, dashboards, and audit feed", async () => {
    const categories = await listMatterCategories(lawyer1Actor);
    expect(categories.length).toBeGreaterThanOrEqual(8);
    expect(categories.some((c) => c.code === "criminal_litigation")).toBe(true);

    const civilStages = await listCategoryStages(lawyer1Actor, "civil_litigation");
    expect(civilStages.length).toBe(18);

    const [v2Matter] = await openWorkspaceMatterV2(lawyer1Actor, {
      clientId,
      categoryCode: "civil_litigation",
      title: `E2E Phase4C Civil ${runTag}`,
      responsibleAdvocate: lawyer1Actor.actorId,
      opposingParty: "Metro Defendants Ltd",
      courtOrRegistry: "Milimani Commercial Court",
      briefDescription: "Full PDF category file",
      externalCaseNumber: "HCCC E909 of 2026",
    });
    expect(v2Matter?.matter_number.startsWith("CIV-")).toBe(true);
    civilV2MatterId = v2Matter!.id;

    await recordFinancialAgreement(lawyer1Actor, {
      matterId: civilV2MatterId,
      categoryLabel: "Legal fees",
      description: "Agreed retainer",
      fundClass: "legal_fee",
      amount: "75000.00",
      attendanceId: null,
      requestId: crypto.randomUUID(),
    });
    const stmt = await readFinancialStatement(lawyer1Actor, civilV2MatterId);
    expect(stmt.financial_status).toBe("OUTSTANDING");
    expect(stmt.agreement_totals.total_billed).toBe(75000);
    expect(stmt.agreement_totals.outstanding_balance).toBe(75000);

    const adminDash = await readWorkspaceDashboard(adminActor);
    expect(adminDash.role).toBe("admin");
    if (adminDash.role === "admin") {
      expect(adminDash.lawyers.length).toBeGreaterThanOrEqual(2);
    }

    const secDash = await readWorkspaceDashboard(secretaryActor);
    expect(secDash.role).toBe("secretary");
    expect("total_billed_fees" in secDash.indicators).toBe(false);

    const auditFeed = await listWorkspaceAuditEvents(adminActor, 20);
    expect(auditFeed.length).toBeGreaterThan(0);
    await expect(listWorkspaceAuditEvents(lawyer1Actor, 20)).rejects.toThrow();
  });
});
