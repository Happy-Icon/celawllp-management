import { describe, expect, it } from "vitest";
import {
  canRoleAccessWorkspaceTab,
  defaultCategoryCodeForFilter,
  matchesCategoryFilter,
  parseWorkspaceSearch,
} from "./workspace-navigation";

describe("workspace navigation helpers", () => {
  it("parses valid workspace tabs and category filters while ignoring unknown params", () => {
    expect(parseWorkspaceSearch({ tab: "finance" })).toEqual({ tab: "finance" });
    expect(parseWorkspaceSearch({ tab: "files", category: "criminal_litigation" })).toEqual({
      tab: "files",
      category: "criminal_litigation",
    });
    expect(parseWorkspaceSearch({ tab: "bogus", category: "unknown" })).toEqual({});
  });

  it("keeps civil and criminal litigation distinct and groups other practice areas cleanly", () => {
    expect(matchesCategoryFilter("civil_litigation", "litigation", "litigation")).toBe(true);
    expect(matchesCategoryFilter("criminal_litigation", "litigation", "litigation")).toBe(true);
    expect(matchesCategoryFilter("civil_litigation", "litigation", "civil_litigation")).toBe(true);
    expect(matchesCategoryFilter("criminal_litigation", "litigation", "civil_litigation")).toBe(
      false,
    );
    expect(matchesCategoryFilter("criminal_litigation", "litigation", "criminal_litigation")).toBe(
      true,
    );
    expect(matchesCategoryFilter("conveyancing", "land", "conveyancing")).toBe(true);
    expect(matchesCategoryFilter("conveyancing", "land", "other")).toBe(false);

    for (const code of [
      "commercial_law",
      "family_law",
      "employment_labour",
      "succession_probate",
      "other_legal_matters",
    ]) {
      expect(matchesCategoryFilter(code, "advisory", "other")).toBe(true);
      expect(matchesCategoryFilter(code, "advisory", "litigation")).toBe(false);
    }
  });

  it("maps category filters to expected default practice codes for file creation", () => {
    expect(defaultCategoryCodeForFilter("all")).toBe("civil_litigation");
    expect(defaultCategoryCodeForFilter("criminal_litigation")).toBe("criminal_litigation");
    expect(defaultCategoryCodeForFilter("conveyancing")).toBe("conveyancing");
    expect(defaultCategoryCodeForFilter("other")).toBe("commercial_law");
  });

  it("blocks secretaries from financial and firm client registry tabs while allowing admin and lawyers", () => {
    expect(canRoleAccessWorkspaceTab("secretary", "dashboard")).toBe(true);
    expect(canRoleAccessWorkspaceTab("secretary", "files")).toBe(true);
    expect(canRoleAccessWorkspaceTab("secretary", "diary")).toBe(true);
    expect(canRoleAccessWorkspaceTab("secretary", "approvals")).toBe(true);
    expect(canRoleAccessWorkspaceTab("secretary", "clients")).toBe(false);
    expect(canRoleAccessWorkspaceTab("secretary", "finance")).toBe(false);

    for (const tab of ["dashboard", "clients", "files", "diary", "finance", "approvals"] as const) {
      expect(canRoleAccessWorkspaceTab("admin", tab)).toBe(true);
      expect(canRoleAccessWorkspaceTab("advocate", tab)).toBe(true);
    }
  });
});
