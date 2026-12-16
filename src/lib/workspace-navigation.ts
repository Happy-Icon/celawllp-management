export type WorkspaceTab =
  | "dashboard"
  | "clients"
  | "files"
  | "diary"
  | "reminders"
  | "finance"
  | "reports"
  | "approvals";

export type WorkspaceCategoryFilter =
  "all" | "litigation" | "civil_litigation" | "criminal_litigation" | "conveyancing" | "other";

const VALID_TABS = new Set<WorkspaceTab>([
  "dashboard",
  "clients",
  "files",
  "diary",
  "reminders",
  "finance",
  "reports",
  "approvals",
]);

const VALID_CATEGORIES = new Set<WorkspaceCategoryFilter>([
  "all",
  "litigation",
  "civil_litigation",
  "criminal_litigation",
  "conveyancing",
  "other",
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validates `/workspace` URL search parameters for TanStack Router. */
export function parseWorkspaceSearch(search: Record<string, unknown>): {
  tab?: WorkspaceTab;
  category?: WorkspaceCategoryFilter;
  matterId?: string;
} {
  const result: { tab?: WorkspaceTab; category?: WorkspaceCategoryFilter; matterId?: string } = {};
  const tab = search["tab"];
  const category = search["category"];
  const matterId = search["matterId"];
  if (typeof tab === "string" && VALID_TABS.has(tab as WorkspaceTab)) {
    result.tab = tab as WorkspaceTab;
  }
  if (typeof category === "string" && VALID_CATEGORIES.has(category as WorkspaceCategoryFilter)) {
    result.category = category as WorkspaceCategoryFilter;
  }
  if (typeof matterId === "string" && UUID_RE.test(matterId)) {
    result.matterId = matterId;
  }
  return result;
}

/** Filters matter rows by sidebar category bucket while preserving all 8 PDF practice areas. */
export function matchesCategoryFilter(
  categoryCode: string | null | undefined,
  matterType: string,
  filter: WorkspaceCategoryFilter,
): boolean {
  if (filter === "all") return true;
  if (filter === "litigation") {
    return (
      categoryCode === "civil_litigation" ||
      categoryCode === "criminal_litigation" ||
      (!categoryCode && matterType === "litigation")
    );
  }
  if (filter === "civil_litigation") {
    return categoryCode === "civil_litigation" || (!categoryCode && matterType === "litigation");
  }
  if (filter === "criminal_litigation") {
    return categoryCode === "criminal_litigation";
  }
  if (filter === "conveyancing") {
    return categoryCode === "conveyancing" || (!categoryCode && matterType === "land");
  }
  return (
    !matchesCategoryFilter(categoryCode, matterType, "litigation") &&
    !matchesCategoryFilter(categoryCode, matterType, "conveyancing")
  );
}

/** Chooses a sensible default category code when opening a file from a filtered view. */
export function defaultCategoryCodeForFilter(filter: WorkspaceCategoryFilter): string {
  switch (filter) {
    case "conveyancing":
      return "conveyancing";
    case "criminal_litigation":
      return "criminal_litigation";
    case "other":
      return "commercial_law";
    default:
      return "civil_litigation";
  }
}

/** Enforces PDF role scope for mediated workspace tabs (Secretaries have zero financial/client scope). */
export function canRoleAccessWorkspaceTab(
  role: "admin" | "advocate" | "secretary",
  tab: WorkspaceTab,
): boolean {
  if (role === "admin" || role === "advocate") return true;
  return (
    tab === "dashboard" ||
    tab === "files" ||
    tab === "diary" ||
    tab === "reminders" ||
    tab === "reports" ||
    tab === "approvals"
  );
}
