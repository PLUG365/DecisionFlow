import { expect, it } from "vitest";
import { closeAction, routeIssue } from "./application-form";

it("keeps changes until explicitly discarded and never closes during save", () => {
  expect(closeAction(false, "old", "old")).toBe("close");
  expect(closeAction(false, "old", "new")).toBe("confirm");
  expect(closeAction(true, "old", "new")).toBe("wait");
  expect(closeAction(true, "old", "old")).toBe("wait");
});

it("distinguishes an empty route from a missing or stale choice", () => {
  expect(routeIssue("", [], "")).toBeNull();
  expect(routeIssue("g", [], "")).toContain("管理者");
  expect(routeIssue("g", [{value:"a"}], "b")).toContain("選択");
  expect(routeIssue("g", [{value:"a"}], "a")).toBeNull();
});
