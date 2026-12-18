import { describe, expect, it } from "vitest";

import { countSetupErrors, evaluateSetupChecks } from "./setup-check";

const fullOptions = [
  { ds_decisionoptionid: "1", ds_name: "承認" },
  { ds_decisionoptionid: "2", ds_name: "却下" },
  { ds_decisionoptionid: "3", ds_name: "差し戻し" },
];

const activeGroup = {
  ds_approvalgroupid: "g-1",
  ds_name: "総務",
  _ds_deciderid_value: "u-1",
  active: true,
  approverIds: ["u-1"],
};

const groupCategory = {
  ds_categoryid: "c-1",
  ds_name: "稟議・決裁",
  _ds_approvalgroupid_value: "g-1",
};

describe("evaluateSetupChecks", () => {
  it("reports all automated checks ok when environment is ready", () => {
    const items = evaluateSetupChecks({
      isAdmin: true,
      decisionOptions: fullOptions,
      approvalGroups: [activeGroup],
      categories: [groupCategory],
      aiProbe: { state: "ok", elapsedMs: 3200 },
    });
    expect(countSetupErrors(items)).toBe(0);
    expect(items.find((i) => i.id === "admin-role")?.status).toBe("ok");
    expect(items.find((i) => i.id === "decision-options")?.status).toBe("ok");
    expect(items.find((i) => i.id === "approval-groups")?.status).toBe("ok");
    expect(items.find((i) => i.id === "group-categories")?.status).toBe("ok");
    expect(items.find((i) => i.id === "ai-probe")?.summary).toContain("3.2 秒");
    expect(items.find((i) => i.id === "manual-post-import")?.status).toBe("manual");
  });

  it("flags missing approval groups, missing decision options, and 403 AI probe", () => {
    const items = evaluateSetupChecks({
      isAdmin: true,
      decisionOptions: [{ ds_decisionoptionid: "1", ds_name: "承認" }],
      approvalGroups: [],
      categories: [],
      aiProbe: { state: "error", message: "403 Forbidden", isForbidden: true },
    });
    expect(countSetupErrors(items)).toBe(3);
    expect(items.find((i) => i.id === "approval-groups")?.status).toBe("error");
    expect(items.find((i) => i.id === "decision-options")?.summary).toContain("却下");
    expect(items.find((i) => i.id === "ai-probe")?.actionHint).toContain("実行専用ユーザー");
  });

  it("warns when an active group has no categories", () => {
    const items = evaluateSetupChecks({
      isAdmin: true,
      decisionOptions: fullOptions,
      approvalGroups: [activeGroup],
      categories: [],
      aiProbe: { state: "idle" },
    });
    expect(countSetupErrors(items)).toBe(0);
    const catCheck = items.find((i) => i.id === "group-categories");
    expect(catCheck?.status).toBe("warning");
    expect(catCheck?.summary).toContain("総務");
  });
});
