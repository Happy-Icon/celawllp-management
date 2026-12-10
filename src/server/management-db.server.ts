import postgres from "postgres";
import { parseManagementDatabaseUrl } from "@/lib/management-db-config.mjs";
import type { WorkspaceIdentityRow } from "@/lib/workspace-identity";

let database: ReturnType<typeof postgres> | undefined;
let roleVerifiedForEnv: "local" | "production" | "staging" | null = null;
let roleVerifiedAt = 0;
const ROLE_VERIFY_CACHE_TTL_MS = 5 * 60 * 1000;

function resolvePostgresSsl(validated: {
  environment: string;
  sslMode: "disable" | "require" | "verify-full";
}): false | "require" | "verify-full" | { ca: string; rejectUnauthorized: true } {
  if (validated.environment === "local") {
    return false;
  }

  const customCaCert = process.env["MANAGEMENT_DATABASE_CA_CERT"]?.trim();
  if (customCaCert) {
    return {
      ca: customCaCert.replace(/\\n/g, "\n"),
      rejectUnauthorized: true,
    };
  }

  if (validated.environment === "production" && validated.sslMode === "require") {
    return "require";
  }

  return "verify-full";
}

function managementDatabase(): {
  sql: ReturnType<typeof postgres>;
  environment: "local" | "production" | "staging";
} {
  const connectionString = process.env["MANAGEMENT_DATABASE_URL"];
  if (!connectionString) {
    const error = new Error("Restricted management database access is not configured.") as Error & {
      code?: string;
    };
    error.code = "DB_URL_MISSING";
    throw error;
  }

  const localRehearsal = process.env["MANAGEMENT_LOCAL_REHEARSAL"] === "true";
  const productionCutover = process.env["MANAGEMENT_PRODUCTION_CUTOVER"] === "true";
  const validated = parseManagementDatabaseUrl(connectionString, {
    localRehearsal,
    productionCutover,
    nodeEnv: process.env["NODE_ENV"],
  });
  if (!database) {
    database = postgres(validated.connectionString, {
      ssl: resolvePostgresSsl(validated),
      connect_timeout: 10,
      idle_timeout: 5,
      max_lifetime: 60,
      max: 1,
      prepare: false,
    });
  }
  return {
    sql: database,
    environment: validated.environment as "local" | "production" | "staging",
  };
}

function isoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function nullableIsoString(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  return isoString(value);
}

async function assertRestrictedDatabaseRole(
  sql: ReturnType<typeof postgres>,
  environment: "local" | "production" | "staging",
): Promise<void> {
  if (
    roleVerifiedForEnv === environment &&
    Date.now() - roleVerifiedAt < ROLE_VERIFY_CACHE_TTL_MS
  ) {
    return;
  }

  const expectedRole =
    environment === "local"
      ? "management_local_login"
      : environment === "production"
        ? "management_prod_login"
        : "management_staging_login";
  const [role] = await sql`
    SELECT
      session_user::text AS session_user,
      current_user::text AS current_user,
      login.rolsuper AS is_superuser,
      login.rolbypassrls AS bypasses_rls,
      login.rolcanlogin AS can_login,
      pg_catalog.pg_has_role(session_user, executor.oid, 'USAGE') AS inherits_executor,
      pg_catalog.has_function_privilege(
        session_user,
        scoped_function.oid,
        'EXECUTE'
      ) AS can_call_identity_read,
      NOT pg_catalog.has_table_privilege(session_user, profile_table.oid, 'SELECT') AS cannot_read_profiles_directly,
      NOT pg_catalog.has_table_privilege(session_user, roles_table.oid, 'SELECT') AS cannot_read_roles_directly,
      owner.rolname AS function_owner,
      owner.rolsuper AS owner_is_superuser,
      owner.rolbypassrls AS owner_bypasses_rls,
      owner.rolcanlogin AS owner_can_login
    FROM pg_catalog.pg_roles AS login
    JOIN pg_catalog.pg_roles AS executor
      ON executor.rolname = 'management_workspace_executor'
    JOIN pg_catalog.pg_roles AS owner
      ON owner.rolname = 'management_identity_owner'
    JOIN pg_catalog.pg_proc AS scoped_function
      ON scoped_function.oid = pg_catalog.to_regprocedure(
        'management_private.read_workspace_identity(uuid)'
      )
    JOIN pg_catalog.pg_class AS profile_table
      ON profile_table.oid = 'public.profiles'::regclass
    JOIN pg_catalog.pg_class AS roles_table
      ON roles_table.oid = 'public.user_roles'::regclass
    WHERE login.rolname = session_user
      AND scoped_function.proowner = owner.oid
      AND scoped_function.prosecdef
      AND profile_table.relowner <> owner.oid
      AND roles_table.relowner <> owner.oid
  `;

  if (
    !role ||
    role.session_user !== expectedRole ||
    role.current_user !== role.session_user ||
    role.is_superuser ||
    role.bypasses_rls ||
    !role.can_login ||
    !role.inherits_executor ||
    !role.can_call_identity_read ||
    !role.cannot_read_profiles_directly ||
    !role.cannot_read_roles_directly ||
    role.function_owner !== "management_identity_owner" ||
    role.owner_is_superuser ||
    role.owner_bypasses_rls ||
    role.owner_can_login
  ) {
    roleVerifiedForEnv = null;
    roleVerifiedAt = 0;
    const error = new Error(
      "Restricted management database role configuration failed verification.",
    ) as Error & { code?: string; diagnostic?: Record<string, unknown> };
    error.code = "ROLE_VERIFY_FAILED";
    error.diagnostic = {
      rowFound: Boolean(role),
      sessionUserMatches: role ? role.session_user === expectedRole : false,
      currentUserMatches: role ? role.current_user === role.session_user : false,
      isSuperuser: role ? Boolean(role.is_superuser) : null,
      bypassesRls: role ? Boolean(role.bypasses_rls) : null,
      canLogin: role ? Boolean(role.can_login) : null,
      inheritsExecutor: role ? Boolean(role.inherits_executor) : null,
      canCallIdentityRead: role ? Boolean(role.can_call_identity_read) : null,
      cannotReadProfiles: role ? Boolean(role.cannot_read_profiles_directly) : null,
      cannotReadRoles: role ? Boolean(role.cannot_read_roles_directly) : null,
      ownerMatches: role ? role.function_owner === "management_identity_owner" : null,
      ownerRestricted: role
        ? !role.owner_is_superuser && !role.owner_bypasses_rls && !role.owner_can_login
        : null,
    };
    throw error;
  }

  roleVerifiedForEnv = environment;
  roleVerifiedAt = Date.now();
}

export async function readWorkspaceIdentity(actorId: string): Promise<WorkspaceIdentityRow | null> {
  const { sql, environment } = managementDatabase();
  await assertRestrictedDatabaseRole(sql, environment);

  const rows = await sql<WorkspaceIdentityRow[]>`
    SELECT *
    FROM management_private.read_workspace_identity(${actorId}::uuid)
  `;
  return rows[0] ?? null;
}

export interface WorkspaceActorContext {
  actorId: string;
  assuranceLevel: string | null;
  issuedAt: number;
}

export interface WorkspaceClientInput {
  fullName: string;
  clientType: "individual" | "company";
  idNumber: string | null;
  kraPin: string | null;
  phone: string | null;
  email: string | null;
  postalAddress: string | null;
  physicalAddress: string | null;
  notes: string | null;
}

export interface MatterFileInput {
  clientId: string;
  matterType: "land" | "litigation" | "family" | "immigration" | "compliance" | "advisory";
  title: string;
  responsibleAdvocate: string;
  notes: string | null;
  externalCaseNumber: string | null;
}

export interface WorkspaceClientRow {
  id: string;
  client_number: string;
  full_name: string;
  client_type: string;
  email: string | null;
  phone: string | null;
}

export interface MatterRegisterRow {
  id: string;
  matter_number: string;
  external_case_number: string | null;
  client_id: string;
  client_name: string;
  matter_type: string;
  title: string;
  status: string;
  responsible_advocate: string;
  responsible_lawyer_name: string | null;
  opened_on: string;
  current_stage: string | null;
  category_code: string | null;
  category_label: string | null;
  opposing_party: string | null;
  court_or_registry: string | null;
  brief_description: string | null;
  legal_status: string | null;
  financial_status: string | null;
}

export interface MatterCategoryRow {
  code: string;
  label: string;
  file_prefix: string;
  base_matter_type: string;
  is_court_going: boolean;
  is_enabled: boolean;
  display_order: number;
}

export interface CategoryStageTemplateRow {
  stage_code: string;
  display_order: number;
  label: string;
  is_enabled: boolean;
}

export interface MatterFileV2Input {
  clientId: string;
  categoryCode: string;
  title: string;
  responsibleAdvocate: string;
  opposingParty: string | null;
  courtOrRegistry: string | null;
  briefDescription: string | null;
  externalCaseNumber: string | null;
}

export interface MatterStageCatalogRow {
  stage_code: string;
  display_order: number;
  label: string;
}

export interface MatterStageHistoryRow {
  id: string;
  previous_stage: string | null;
  new_stage: string | null;
  action: string;
  description: string;
  document_id: string | null;
  document_name: string | null;
  actor_id: string;
  actor_name: string | null;
  occurred_at: string;
}

export interface MatterDocumentRow {
  id: string;
  matter_id: string;
  name: string;
  category: string;
  mime_type: string | null;
  size_bytes: number | null;
  uploaded_by: string | null;
  uploader_name: string | null;
  created_at: string;
}

export interface AuthorizedDocumentDownload {
  id: string;
  matter_id: string;
  name: string;
  storage_path: string;
  mime_type: string | null;
  size_bytes: number | null;
}

export interface FinancialPostingInput {
  matterId: string;
  entryKind: "receipt" | "expense";
  purpose: string;
  fundClass: "legal_fee" | "client_funds" | "third_party_disbursement";
  amount: string;
  method: "mpesa" | "bank_transfer" | "cheque" | "other";
  methodDetails: Record<string, string>;
  reference: string | null;
  evidenceDocumentId: string | null;
  requestId: string;
}

export interface FinancialPostingV2Input extends FinancialPostingInput {
  transactionDate: string | null;
}

export interface FinancialAgreementInput {
  matterId: string;
  categoryLabel: string;
  description: string;
  fundClass: "legal_fee" | "client_funds" | "third_party_disbursement";
  amount: string;
  attendanceId: string | null;
  requestId: string;
}

export interface PaymentPurposeCategoryRow {
  id: string;
  practice_group: string;
  label: string;
  is_enabled: boolean;
  display_order: number;
}

export interface FinancialAgreementItem {
  id: string;
  category_label: string;
  description: string;
  fund_class: "legal_fee" | "client_funds" | "third_party_disbursement";
  amount: number;
  attendance_id: string | null;
  recorded_at: string;
}

export interface FinancialBreakdownRow {
  received: number;
  expenses: number;
}

export interface FinancialStatementMethodDetails {
  transaction_code?: string;
  payer_name?: string;
  bank_name?: string;
  cheque_number?: string;
  description?: string;
}

export interface FinancialStatementTransaction {
  id: string;
  entry_kind: "receipt" | "expense";
  purpose: string;
  fund_class: "legal_fee" | "client_funds" | "third_party_disbursement";
  amount: number;
  method: "mpesa" | "bank_transfer" | "cheque" | "other";
  method_details: FinancialStatementMethodDetails;
  reference: string | null;
  transaction_date: string;
  recorded_at: string;
  actor_id: string;
  actor_name: string | null;
  evidence_document_id: string | null;
  verification: "cleared" | "rejected" | null;
}

export interface FinancialStatementAgreementTotals {
  total_billed: number;
  total_received: number;
  outstanding_balance: number;
  legal_fees_billed: number;
  client_funds_billed: number;
  third_party_billed: number;
}

export interface FinancialStatementTotals {
  legal_fees_received: number;
  client_funds_received: number;
  third_party_received: number;
  legal_fee_expenses: number;
  client_funds_expenses: number;
  third_party_expenses: number;
  expenses: number;
  pending_cheque_amount: number;
}

export interface FinancialStatement {
  firm_name: string;
  generated_at: string;
  matter_id: string;
  matter_number: string;
  external_case_number: string | null;
  matter_title: string;
  matter_type: string;
  legal_status: string;
  financial_status:
    "NOT BILLED" | "PARTIALLY PAID" | "PAID IN FULL" | "OUTSTANDING" | "REFUND PENDING";
  client_name: string;
  responsible_lawyer_name: string | null;
  posting_enabled: boolean;
  agreements: FinancialAgreementItem[];
  transactions: FinancialStatementTransaction[];
  method_breakdown: Array<FinancialBreakdownRow & { method: string }>;
  purpose_breakdown: Array<FinancialBreakdownRow & { purpose: string }>;
  agreement_totals: FinancialStatementAgreementTotals;
  totals: FinancialStatementTotals;
  legacy_items_unreconciled: boolean;
}

export interface CourtDiaryRow {
  attendance_id: string;
  matter_id: string;
  matter_number: string;
  external_case_number: string | null;
  client_name: string;
  matter_title: string;
  responsible_advocate: string;
  lawyer_name: string | null;
  assigned_secretaries: string | null;
  court: string | null;
  venue: string | null;
  purpose: string;
  scheduled_at: string;
  expected_stage: string | null;
  expected_action: string | null;
  outcome: string | null;
  directions: string | null;
  next_action: string | null;
  next_scheduled_at: string | null;
  status: string;
}

export interface CourtAttendanceHistoryRow {
  id: string;
  attendance_id: string;
  outcome: string;
  directions: string | null;
  next_action: string | null;
  next_scheduled_at: string | null;
  note: string;
  follow_up_attendance_id: string | null;
  actor_id: string;
  actor_name: string | null;
  occurred_at: string;
}

export interface FileSecretaryAccessRow {
  access_id: string;
  matter_id: string;
  secretary_id: string;
  secretary_name: string | null;
  status: string;
  invited_by: string;
  invited_at: string;
  activated_at: string | null;
  revoked_at: string | null;
  pending_revocation_request_id: string | null;
  pending_revocation_reason: string | null;
}

export interface PendingSecretaryAccessRow {
  access_id: string;
  matter_id: string;
  matter_number: string | null;
  matter_title: string | null;
  client_name: string | null;
  responsible_advocate: string | null;
  lawyer_name: string | null;
  secretary_id: string;
  secretary_name: string | null;
  invited_by: string;
  invited_by_name: string | null;
  status: string;
  invited_at: string;
  pending_revocation_request_id: string | null;
  pending_revocation_reason: string | null;
}

export interface WorkspaceNotificationRow {
  id: string;
  matter_id: string;
  matter_number: string;
  matter_title: string;
  attendance_history_id: string | null;
  outcome: string | null;
  note: string;
  next_scheduled_at: string | null;
  notification_type: string;
  message: string | null;
  created_at: string;
  read_at: string | null;
}

export type WorkspaceDashboardData =
  | {
      role: "admin";
      indicators: {
        total_lawyers: number;
        active_matters: number;
        civil_cases: number;
        criminal_cases: number;
        conveyancing_files: number;
        other_matters: number;
        upcoming_court_appearances: number;
        matters_requiring_attention: number;
        closed_files: number;
        total_billed_fees: number;
        total_payments_received: number;
        outstanding_balances: number;
        pending_secretary_approvals: number;
        pending_lawyer_approvals: number;
      };
      lawyers: Array<{
        lawyer_id: string;
        lawyer_name: string;
        total_active_files: number;
        upcoming_court_appearances: number;
        cases_concluded: number;
        outstanding_payments: number;
        recent_activity_at: string | null;
      }>;
    }
  | {
      role: "advocate";
      indicators: {
        active_files: number;
        upcoming_court_appearances: number;
        total_billed_fees: number;
        total_payments_received: number;
        outstanding_balances: number;
        unread_notifications: number;
        pending_invitations: number;
      };
    }
  | {
      role: "secretary";
      indicators: {
        assigned_files: number;
        upcoming_court_appearances: number;
        pending_attendance_updates: number;
        pending_invitations: number;
        unread_notifications: number;
      };
    };

export interface WorkspaceAuditEventRow {
  source: string;
  action: string;
  entity_type: string;
  entity_id: string;
  actor_id: string;
  actor_name: string | null;
  occurred_at: string;
}

export interface AttendanceFeeTaskRow {
  attendance_id: string;
  matter_id: string;
  matter_number: string;
  matter_title: string;
  matter_type: string;
  scheduled_at: string;
  court: string | null;
  purpose: string;
  created_at: string;
}

async function withWorkspaceRole<T>(
  actor: WorkspaceActorContext,
  operation: (sql: ReturnType<typeof postgres>) => Promise<T>,
): Promise<T> {
  const { sql, environment } = managementDatabase();
  await assertRestrictedDatabaseRole(sql, environment);
  return operation(sql);
}

export function listWorkspaceClients(
  actor: WorkspaceActorContext,
  search: string | null,
): Promise<WorkspaceClientRow[]> {
  return withWorkspaceRole(
    actor,
    (sql) =>
      sql<WorkspaceClientRow[]>`
      SELECT * FROM management_private.list_workspace_clients(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint, ${search}::text
      )
    `,
  );
}

export function registerWorkspaceClient(
  actor: WorkspaceActorContext,
  input: WorkspaceClientInput,
): Promise<WorkspaceClientRow[]> {
  return withWorkspaceRole(
    actor,
    (sql) =>
      sql<WorkspaceClientRow[]>`
      SELECT * FROM management_private.register_client(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${input.fullName}::text, ${input.clientType}::text, ${input.idNumber}::text,
        ${input.kraPin}::text, ${input.phone}::text, ${input.email}::text,
        ${input.postalAddress}::text, ${input.physicalAddress}::text, ${input.notes}::text
      )
    `,
  );
}

export async function listMatterRegister(
  actor: WorkspaceActorContext,
  search: string | null,
  responsibleAdvocate: string | null,
): Promise<MatterRegisterRow[]> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<Array<Omit<MatterRegisterRow, "opened_on"> & { opened_on: Date | string }>>`
      SELECT * FROM management_private.list_matter_register(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${search}::text, ${responsibleAdvocate}::uuid
      )
    `,
  );
  return rows.map((row) => ({ ...row, opened_on: isoString(row.opened_on).slice(0, 10) }));
}

export function openWorkspaceMatter(
  actor: WorkspaceActorContext,
  input: MatterFileInput,
): Promise<
  Array<{
    id: string;
    matter_number: string;
    client_id: string;
    matter_type: string;
    title: string;
  }>
> {
  return withWorkspaceRole(
    actor,
    (sql) =>
      sql`
      SELECT * FROM management_private.open_matter_file(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${input.clientId}::uuid, ${input.matterType}::public.matter_type,
        ${input.title}::text, ${input.responsibleAdvocate}::uuid,
        ${input.notes}::text, ${input.externalCaseNumber}::text
      )
    `,
  );
}

export function listActiveLawyers(
  actor: WorkspaceActorContext,
): Promise<Array<{ user_id: string; full_name: string }>> {
  return withWorkspaceRole(
    actor,
    (sql) =>
      sql`
      SELECT * FROM management_private.list_active_lawyers(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint
      )
    `,
  );
}

export function listMatterStages(
  actor: WorkspaceActorContext,
  matterType: MatterFileInput["matterType"],
): Promise<MatterStageCatalogRow[]> {
  return withWorkspaceRole(
    actor,
    (sql) =>
      sql<MatterStageCatalogRow[]>`
      SELECT * FROM management_private.list_matter_stages(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${matterType}::public.matter_type
      )
    `,
  );
}

export async function listMatterStageHistory(
  actor: WorkspaceActorContext,
  matterId: string,
): Promise<MatterStageHistoryRow[]> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<Array<Omit<MatterStageHistoryRow, "occurred_at"> & { occurred_at: Date | string }>>`
      SELECT * FROM management_private.list_matter_stage_history(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${matterId}::uuid
      )
    `,
  );
  return rows.map((row) => ({ ...row, occurred_at: isoString(row.occurred_at) }));
}

export async function advanceMatterStage(
  actor: WorkspaceActorContext,
  input: {
    matterId: string;
    expectedStage: string | null;
    newStage: string;
    description: string;
    documentId: string | null;
    requestId: string;
  },
): Promise<{
  matter_id: string;
  previous_stage: string | null;
  new_stage: string;
  occurred_at: string;
}> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<
        Array<{
          matter_id: string;
          previous_stage: string | null;
          new_stage: string;
          occurred_at: Date | string;
        }>
      >`
      SELECT * FROM management_private.advance_matter_stage(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${input.matterId}::uuid, ${input.expectedStage}::text, ${input.newStage}::text,
        ${input.description}::text, ${input.documentId}::uuid, ${input.requestId}::uuid
      )
    `,
  );
  const first = rows[0];
  if (!first) throw new Error("Stage update did not return a confirmation.");
  return { ...first, occurred_at: isoString(first.occurred_at) };
}

export async function listMatterDocuments(
  actor: WorkspaceActorContext,
  matterId: string,
): Promise<MatterDocumentRow[]> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<
        Array<
          Omit<MatterDocumentRow, "size_bytes" | "created_at"> & {
            size_bytes: string | number | null;
            created_at: Date | string;
          }
        >
      >`
      SELECT * FROM management_private.list_matter_documents(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${matterId}::uuid
      )
    `,
  );
  return rows.map((row) => ({
    ...row,
    size_bytes: row.size_bytes == null ? null : Number(row.size_bytes),
    created_at: isoString(row.created_at),
  }));
}

export async function authorizeMatterDocumentUpload(
  actor: WorkspaceActorContext,
  matterId: string,
  category: string,
): Promise<{ matter_id: string; client_id: string }> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<Array<{ matter_id: string; client_id: string }>>`
      SELECT * FROM management_private.authorize_matter_document_upload(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${matterId}::uuid, ${category}::text
      )
    `,
  );
  if (!rows[0]) throw new Error("Document upload authorization failed.");
  return rows[0];
}

export async function recordMatterDocument(
  actor: WorkspaceActorContext,
  input: {
    documentId: string;
    matterId: string;
    name: string;
    storagePath: string;
    category: string;
    mimeType: string;
    sizeBytes: number;
  },
): Promise<{
  id: string;
  matter_id: string;
  name: string;
  category: string;
  mime_type: string | null;
  size_bytes: number;
  created_at: string;
}> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<
        Array<{
          id: string;
          matter_id: string;
          name: string;
          category: string;
          mime_type: string | null;
          size_bytes: string | number;
          created_at: Date | string;
        }>
      >`
      SELECT * FROM management_private.record_matter_document(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${input.documentId}::uuid, ${input.matterId}::uuid, ${input.name}::text,
        ${input.storagePath}::text, ${input.category}::text,
        ${input.mimeType}::text, ${input.sizeBytes}::bigint
      )
    `,
  );
  const first = rows[0];
  if (!first) throw new Error("Document recording did not return metadata.");
  return {
    ...first,
    size_bytes: Number(first.size_bytes),
    created_at: isoString(first.created_at),
  };
}

export async function authorizeMatterDocumentRead(
  actor: WorkspaceActorContext,
  documentId: string,
): Promise<AuthorizedDocumentDownload> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<
        Array<
          Omit<AuthorizedDocumentDownload, "size_bytes"> & { size_bytes: string | number | null }
        >
      >`
      SELECT * FROM management_private.authorize_matter_document_read(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${documentId}::uuid
      )
    `,
  );
  const first = rows[0];
  if (!first) throw new Error("Document access denied.");
  return {
    ...first,
    size_bytes: first.size_bytes == null ? null : Number(first.size_bytes),
  };
}

export async function postFinancialTransaction(
  actor: WorkspaceActorContext,
  input: FinancialPostingInput,
): Promise<{ id: string; matter_id: string; recorded_at: string; replayed: boolean }> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<Array<{ id: string; matter_id: string; recorded_at: Date | string; replayed: boolean }>>`
      SELECT * FROM management_private.post_financial_transaction(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${input.matterId}::uuid, ${input.entryKind}::text, ${input.purpose}::text,
        ${input.fundClass}::text, ${input.amount}::numeric, ${input.method}::text,
        ${sql.json(input.methodDetails)}::jsonb, ${input.reference}::text,
        ${input.evidenceDocumentId}::uuid, ${input.requestId}::uuid
      )
    `,
  );
  const first = rows[0];
  if (!first) throw new Error("Financial transaction did not return a posting record.");
  return { ...first, recorded_at: isoString(first.recorded_at) };
}

export async function verifyFinancialPosting(
  actor: WorkspaceActorContext,
  input: {
    postingId: string;
    outcome: "cleared" | "rejected";
    reason: string;
    requestId: string;
  },
): Promise<{ id: string; outcome: string; occurred_at: string; replayed: boolean }> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<Array<{ id: string; outcome: string; occurred_at: Date | string; replayed: boolean }>>`
      SELECT * FROM management_private.verify_financial_posting(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${input.postingId}::uuid, ${input.outcome}::text, ${input.reason}::text,
        ${input.requestId}::uuid
      )
    `,
  );
  const first = rows[0];
  if (!first) throw new Error("Financial verification did not return a confirmation.");
  return { ...first, occurred_at: isoString(first.occurred_at) };
}

export async function readFinancialStatement(
  actor: WorkspaceActorContext,
  matterId: string,
): Promise<FinancialStatement> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<Array<{ read_financial_statement: FinancialStatement }>>`
      SELECT management_private.read_financial_statement(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${matterId}::uuid
      ) AS read_financial_statement
    `,
  );
  const statement = rows[0]?.read_financial_statement;
  if (!statement) throw new Error("Financial statement is unavailable.");
  return statement;
}

export async function listCourtDiary(
  actor: WorkspaceActorContext,
  search: string | null,
  responsibleAdvocate: string | null,
): Promise<CourtDiaryRow[]> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<
        Array<
          Omit<CourtDiaryRow, "scheduled_at" | "next_scheduled_at"> & {
            scheduled_at: Date | string;
            next_scheduled_at: Date | string | null;
          }
        >
      >`
      SELECT * FROM management_private.list_court_diary(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${search}::text, ${responsibleAdvocate}::uuid
      )
    `,
  );
  return rows.map((row) => ({
    ...row,
    scheduled_at: isoString(row.scheduled_at),
    next_scheduled_at: nullableIsoString(row.next_scheduled_at),
  }));
}

export async function createCourtDiaryEvent(
  actor: WorkspaceActorContext,
  input: {
    matterId: string;
    scheduledAt: string;
    court: string | null;
    venue: string | null;
    purpose: string;
    expectedStage: string | null;
    expectedAction: string;
    externalCaseNumber: string | null;
    requestId: string;
  },
): Promise<{ attendance_id: string; scheduled_at: string; replayed: boolean }> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<Array<{ attendance_id: string; scheduled_at: Date | string; replayed: boolean }>>`
      SELECT * FROM management_private.create_court_diary_event(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${input.matterId}::uuid, ${input.scheduledAt}::timestamptz,
        ${input.court}::text, ${input.venue}::text, ${input.purpose}::text,
        ${input.expectedStage}::text, ${input.expectedAction}::text,
        ${input.externalCaseNumber}::text, ${input.requestId}::uuid
      )
    `,
  );
  const first = rows[0];
  if (!first) throw new Error("Court event creation did not return confirmation.");
  return { ...first, scheduled_at: isoString(first.scheduled_at) };
}

export async function recordCourtAttendance(
  actor: WorkspaceActorContext,
  input: {
    attendanceId: string;
    outcome: "proceeded" | "adjourned" | "mentioned";
    directions: string | null;
    nextAction: string | null;
    nextScheduledAt: string | null;
    note: string;
    requestId: string;
  },
): Promise<{
  history_id: string;
  follow_up_attendance_id: string | null;
  occurred_at: string;
  replayed: boolean;
}> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<
        Array<{
          history_id: string;
          follow_up_attendance_id: string | null;
          occurred_at: Date | string;
          replayed: boolean;
        }>
      >`
      SELECT * FROM management_private.record_court_attendance(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${input.attendanceId}::uuid, ${input.outcome}::text, ${input.directions}::text,
        ${input.nextAction}::text, ${input.nextScheduledAt}::timestamptz,
        ${input.note}::text, ${input.requestId}::uuid
      )
    `,
  );
  const first = rows[0];
  if (!first) throw new Error("Attendance recording did not return confirmation.");
  return { ...first, occurred_at: isoString(first.occurred_at) };
}

export async function listCourtAttendanceHistory(
  actor: WorkspaceActorContext,
  attendanceId: string,
): Promise<CourtAttendanceHistoryRow[]> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<
        Array<
          Omit<CourtAttendanceHistoryRow, "next_scheduled_at" | "occurred_at"> & {
            next_scheduled_at: Date | string | null;
            occurred_at: Date | string;
          }
        >
      >`
      SELECT * FROM management_private.list_court_attendance_history(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${attendanceId}::uuid
      )
    `,
  );
  return rows.map((row) => ({
    ...row,
    next_scheduled_at: nullableIsoString(row.next_scheduled_at),
    occurred_at: isoString(row.occurred_at),
  }));
}

export function listActiveSecretaries(
  actor: WorkspaceActorContext,
): Promise<Array<{ user_id: string; full_name: string }>> {
  return withWorkspaceRole(
    actor,
    (sql) =>
      sql`
      SELECT * FROM management_private.list_active_secretaries(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint
      )
    `,
  );
}

export async function listFileSecretaryAccess(
  actor: WorkspaceActorContext,
  matterId: string,
): Promise<FileSecretaryAccessRow[]> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<
        Array<
          Omit<FileSecretaryAccessRow, "invited_at" | "activated_at" | "revoked_at"> & {
            invited_at: Date | string;
            activated_at: Date | string | null;
            revoked_at: Date | string | null;
          }
        >
      >`
      SELECT * FROM management_private.list_file_secretary_access(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${matterId}::uuid
      )
    `,
  );
  return rows.map((row) => ({
    ...row,
    invited_at: isoString(row.invited_at),
    activated_at: nullableIsoString(row.activated_at),
    revoked_at: nullableIsoString(row.revoked_at),
  }));
}

export async function inviteSecretaryToFile(
  actor: WorkspaceActorContext,
  input: { matterId: string; secretaryId: string; requestId: string },
): Promise<{ access_id: string; status: string; replayed: boolean }> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<Array<{ access_id: string; status: string; replayed: boolean }>>`
      SELECT * FROM management_private.invite_secretary_to_file(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${input.matterId}::uuid, ${input.secretaryId}::uuid, ${input.requestId}::uuid
      )
    `,
  );
  if (!rows[0]) throw new Error("Secretary invitation did not return confirmation.");
  return rows[0];
}

export async function decideSecretaryFileInvite(
  actor: WorkspaceActorContext,
  input: { accessId: string; approve: boolean; requestId: string },
): Promise<{ access_id: string; status: string; replayed: boolean }> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<Array<{ access_id: string; status: string; replayed: boolean }>>`
      SELECT * FROM management_private.decide_secretary_file_invite(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${input.accessId}::uuid, ${input.approve}::boolean, ${input.requestId}::uuid
      )
    `,
  );
  if (!rows[0]) throw new Error("Invitation decision did not return confirmation.");
  return rows[0];
}

export async function requestSecretaryAccessRevocation(
  actor: WorkspaceActorContext,
  input: { accessId: string; reason: string; requestId: string },
): Promise<{ request_id: string; decision: string | null; replayed: boolean }> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<Array<{ request_id: string; decision: string | null; replayed: boolean }>>`
      SELECT * FROM management_private.request_secretary_access_revocation(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${input.accessId}::uuid, ${input.reason}::text, ${input.requestId}::uuid
      )
    `,
  );
  if (!rows[0]) throw new Error("Revocation request did not return confirmation.");
  return rows[0];
}

export async function decideSecretaryAccessRevocation(
  actor: WorkspaceActorContext,
  input: { accessRequestId: string; approve: boolean; requestId: string },
): Promise<{ access_request_id: string; decision: string; replayed: boolean }> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<Array<{ access_request_id: string; decision: string; replayed: boolean }>>`
      SELECT * FROM management_private.decide_secretary_access_revocation(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${input.accessRequestId}::uuid, ${input.approve}::boolean, ${input.requestId}::uuid
      )
    `,
  );
  if (!rows[0]) throw new Error("Revocation decision did not return confirmation.");
  return rows[0];
}

export async function listWorkspaceNotifications(
  actor: WorkspaceActorContext,
): Promise<WorkspaceNotificationRow[]> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<
        Array<
          Omit<WorkspaceNotificationRow, "next_scheduled_at" | "created_at" | "read_at"> & {
            next_scheduled_at: Date | string | null;
            created_at: Date | string;
            read_at: Date | string | null;
          }
        >
      >`
      SELECT * FROM management_private.list_workspace_notifications(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint
      )
    `,
  );
  return rows.map((row) => ({
    ...row,
    next_scheduled_at: nullableIsoString(row.next_scheduled_at),
    created_at: isoString(row.created_at),
    read_at: nullableIsoString(row.read_at),
  }));
}

export async function markWorkspaceNotificationRead(
  actor: WorkspaceActorContext,
  notificationId: string,
): Promise<boolean> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<Array<{ mark_workspace_notification_read: boolean }>>`
      SELECT management_private.mark_workspace_notification_read(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${notificationId}::uuid
      ) AS mark_workspace_notification_read
    `,
  );
  return Boolean(rows[0]?.mark_workspace_notification_read);
}

export async function listAttendanceFeeTasks(
  actor: WorkspaceActorContext,
): Promise<AttendanceFeeTaskRow[]> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<
        Array<
          Omit<AttendanceFeeTaskRow, "scheduled_at" | "created_at"> & {
            scheduled_at: Date | string;
            created_at: Date | string;
          }
        >
      >`
      SELECT * FROM management_private.list_attendance_fee_tasks(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint
      )
    `,
  );
  return rows.map((row) => ({
    ...row,
    scheduled_at: isoString(row.scheduled_at),
    created_at: isoString(row.created_at),
  }));
}

export async function listPendingSecretaryAccess(
  actor: WorkspaceActorContext,
): Promise<PendingSecretaryAccessRow[]> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<
        Array<
          Omit<PendingSecretaryAccessRow, "invited_at"> & {
            invited_at: Date | string;
          }
        >
      >`
      SELECT * FROM management_private.list_pending_secretary_access(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint
      )
    `,
  );
  return rows.map((row) => ({
    ...row,
    invited_at: isoString(row.invited_at),
  }));
}

export async function setMyMfaEnabled(
  actor: WorkspaceActorContext,
  enabled: boolean,
): Promise<boolean> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<Array<{ set_my_mfa_enabled: boolean }>>`
      SELECT management_private.set_my_mfa_enabled(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${enabled}::boolean
      ) AS set_my_mfa_enabled
    `,
  );
  return Boolean(rows[0]?.set_my_mfa_enabled);
}

export async function setFirmMfaRequired(
  actor: WorkspaceActorContext,
  required: boolean,
): Promise<boolean> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<Array<{ set_firm_mfa_required: boolean }>>`
      SELECT management_private.set_firm_mfa_required(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${required}::boolean
      ) AS set_firm_mfa_required
    `,
  );
  return Boolean(rows[0]?.set_firm_mfa_required);
}

export async function listMatterCategories(
  actor: WorkspaceActorContext,
): Promise<MatterCategoryRow[]> {
  return withWorkspaceRole(
    actor,
    (sql) =>
      sql<MatterCategoryRow[]>`
      SELECT * FROM management_private.list_matter_categories(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint
      )
    `,
  );
}

export async function upsertMatterCategory(
  actor: WorkspaceActorContext,
  input: {
    code: string;
    label: string;
    filePrefix: string;
    baseMatterType: "land" | "litigation" | "family" | "immigration" | "compliance" | "advisory";
    isCourtGoing: boolean;
    isEnabled: boolean;
    displayOrder: number;
  },
): Promise<string> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<Array<{ upsert_matter_category: string }>>`
      SELECT management_private.upsert_matter_category(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${input.code}::text, ${input.label}::text, ${input.filePrefix}::text,
        ${input.baseMatterType}::public.matter_type, ${input.isCourtGoing}::boolean,
        ${input.isEnabled}::boolean, ${input.displayOrder}::integer
      ) AS upsert_matter_category
    `,
  );
  if (!rows[0]?.upsert_matter_category) throw new Error("Category could not be saved.");
  return rows[0].upsert_matter_category;
}

export async function listCategoryStages(
  actor: WorkspaceActorContext,
  categoryCode: string,
): Promise<CategoryStageTemplateRow[]> {
  return withWorkspaceRole(
    actor,
    (sql) =>
      sql<CategoryStageTemplateRow[]>`
      SELECT * FROM management_private.list_category_stages(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${categoryCode}::text
      )
    `,
  );
}

export async function upsertCategoryStage(
  actor: WorkspaceActorContext,
  input: {
    categoryCode: string;
    stageCode: string;
    displayOrder: number;
    label: string;
    isEnabled: boolean;
  },
): Promise<string> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<Array<{ upsert_category_stage: string }>>`
      SELECT management_private.upsert_category_stage(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${input.categoryCode}::text, ${input.stageCode}::text, ${input.displayOrder}::integer,
        ${input.label}::text, ${input.isEnabled}::boolean
      ) AS upsert_category_stage
    `,
  );
  if (!rows[0]?.upsert_category_stage) throw new Error("Stage template could not be saved.");
  return rows[0].upsert_category_stage;
}

export async function openWorkspaceMatterV2(
  actor: WorkspaceActorContext,
  input: MatterFileV2Input,
): Promise<
  Array<{
    id: string;
    matter_number: string;
    client_id: string;
    matter_type: string;
    category_code: string;
    title: string;
  }>
> {
  return withWorkspaceRole(
    actor,
    (sql) =>
      sql`
      SELECT * FROM management_private.open_workspace_matter_v2(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${input.clientId}::uuid, ${input.categoryCode}::text, ${input.title}::text,
        ${input.responsibleAdvocate}::uuid, ${input.opposingParty}::text,
        ${input.courtOrRegistry}::text, ${input.briefDescription}::text,
        ${input.externalCaseNumber}::text
      )
    `,
  );
}

export async function listPaymentPurposeCategories(
  actor: WorkspaceActorContext,
  practiceGroup: string | null,
): Promise<PaymentPurposeCategoryRow[]> {
  return withWorkspaceRole(
    actor,
    (sql) =>
      sql<PaymentPurposeCategoryRow[]>`
      SELECT * FROM management_private.list_payment_purpose_categories(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${practiceGroup}::text
      )
    `,
  );
}

export async function upsertPaymentPurposeCategory(
  actor: WorkspaceActorContext,
  input: {
    practiceGroup: "civil_litigation" | "criminal_litigation" | "conveyancing" | "general";
    label: string;
    isEnabled: boolean;
    displayOrder: number;
  },
): Promise<string> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<Array<{ upsert_payment_purpose_category: string }>>`
      SELECT management_private.upsert_payment_purpose_category(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${input.practiceGroup}::text, ${input.label}::text,
        ${input.isEnabled}::boolean, ${input.displayOrder}::integer
      ) AS upsert_payment_purpose_category
    `,
  );
  if (!rows[0]?.upsert_payment_purpose_category) {
    throw new Error("Payment purpose category could not be saved.");
  }
  return rows[0].upsert_payment_purpose_category;
}

export async function recordFinancialAgreement(
  actor: WorkspaceActorContext,
  input: FinancialAgreementInput,
): Promise<{ id: string; matter_id: string; recorded_at: string; replayed: boolean }> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<Array<{ id: string; matter_id: string; recorded_at: Date | string; replayed: boolean }>>`
      SELECT * FROM management_private.record_financial_agreement(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${input.matterId}::uuid, ${input.categoryLabel}::text, ${input.description}::text,
        ${input.fundClass}::text, ${input.amount}::numeric,
        ${input.attendanceId}::uuid, ${input.requestId}::uuid
      )
    `,
  );
  const first = rows[0];
  if (!first) throw new Error("Fee agreement did not return a confirmation.");
  return { ...first, recorded_at: isoString(first.recorded_at) };
}

export async function postFinancialTransactionV2(
  actor: WorkspaceActorContext,
  input: FinancialPostingV2Input,
): Promise<{ id: string; matter_id: string; recorded_at: string; replayed: boolean }> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<Array<{ id: string; matter_id: string; recorded_at: Date | string; replayed: boolean }>>`
      SELECT * FROM management_private.post_financial_transaction_v2(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${input.matterId}::uuid, ${input.entryKind}::text, ${input.purpose}::text,
        ${input.fundClass}::text, ${input.amount}::numeric, ${input.method}::text,
        ${sql.json(input.methodDetails)}::jsonb, ${input.reference}::text,
        ${input.evidenceDocumentId}::uuid, ${input.transactionDate}::date, ${input.requestId}::uuid
      )
    `,
  );
  const first = rows[0];
  if (!first) throw new Error("Financial transaction did not return a confirmation.");
  return { ...first, recorded_at: isoString(first.recorded_at) };
}

export async function readWorkspaceDashboard(
  actor: WorkspaceActorContext,
): Promise<WorkspaceDashboardData> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<Array<{ read_workspace_dashboard: WorkspaceDashboardData }>>`
      SELECT management_private.read_workspace_dashboard(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint
      ) AS read_workspace_dashboard
    `,
  );
  const dashboard = rows[0]?.read_workspace_dashboard;
  if (!dashboard) throw new Error("Dashboard overview is unavailable.");
  return dashboard;
}

export async function listWorkspaceAuditEvents(
  actor: WorkspaceActorContext,
  limit = 100,
): Promise<WorkspaceAuditEventRow[]> {
  const rows = await withWorkspaceRole(
    actor,
    (sql) =>
      sql<
        Array<
          Omit<WorkspaceAuditEventRow, "occurred_at"> & {
            occurred_at: Date | string;
          }
        >
      >`
      SELECT * FROM management_private.list_workspace_audit_events(
        ${actor.actorId}::uuid, ${actor.assuranceLevel}::text, ${actor.issuedAt}::bigint,
        ${limit}::integer
      )
    `,
  );
  return rows.map((row) => ({ ...row, occurred_at: isoString(row.occurred_at) }));
}
