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
      appBaseUrl: {
        state: "ok",
        definitionId: "def-1",
        configuredUrl: "https://apps.powerapps.com/play/e/env-1/app/app-1",
        expectedUrl: "https://apps.powerapps.com/play/e/env-1/app/app-1",
      },
    });
    expect(countSetupErrors(items)).toBe(0);
    expect(items.find((i) => i.id === "admin-role")?.status).toBe("ok");
    expect(items.find((i) => i.id === "decision-options")?.status).toBe("ok");
    expect(items.find((i) => i.id === "approval-groups")?.status).toBe("ok");
    expect(items.find((i) => i.id === "group-categories")?.status).toBe("ok");
    expect(items.find((i) => i.id === "app-base-url")?.status).toBe("ok");
    expect(items.find((i) => i.id === "ai-probe")?.summary).toContain("3.2 秒");
    expect(items.find((i) => i.id === "manual-post-import")?.status).toBe("manual");
  });

  it("flags missing approval groups, missing decision options, missing definition, and 403 AI probe", () => {
    const items = evaluateSetupChecks({
      isAdmin: true,
      decisionOptions: [{ ds_decisionoptionid: "1", ds_name: "承認" }],
      approvalGroups: [],
      categories: [],
      aiProbe: { state: "error", message: "403 Forbidden", isForbidden: true },
      appBaseUrl: {
        state: "definition-missing",
        expectedUrl: "https://apps.powerapps.com/play/e/env-1/app/app-1",
      },
    });
    expect(countSetupErrors(items)).toBe(4);
    expect(items.find((i) => i.id === "approval-groups")?.status).toBe("error");
    expect(items.find((i) => i.id === "decision-options")?.summary).toContain("却下");
    expect(items.find((i) => i.id === "app-base-url")?.status).toBe("error");
    expect(items.find((i) => i.id === "ai-probe")?.actionHint).toContain("実行専用ユーザー");
  });

  it("warns about non-standard decision options, which the approval plugin refuses", () => {
    const items = evaluateSetupChecks({
      isAdmin: true,
      decisionOptions: [...fullOptions, { ds_decisionoptionid: "4", ds_name: "保留" }],
      approvalGroups: [activeGroup],
      categories: [groupCategory],
      aiProbe: { state: "idle" },
    });
    const item = items.find((i) => i.id === "decision-options");
    expect(item?.status).toBe("warning");
    expect(item?.summary).toContain("保留");
    expect(item?.actionHint).toContain("判断できません");
  });

  it("warns when an active group has no categories or appBaseUrl is missing/mismatched", () => {
    const items = evaluateSetupChecks({
      isAdmin: true,
      decisionOptions: fullOptions,
      approvalGroups: [activeGroup],
      categories: [],
      aiProbe: { state: "idle" },
      appBaseUrl: {
        state: "mismatch",
        definitionId: "def-1",
        valueId: "val-1",
        configuredUrl: "https://apps.powerapps.com/play/e/old/app/old",
        expectedUrl: "https://apps.powerapps.com/play/e/new/app/new",
      },
    });
    expect(countSetupErrors(items)).toBe(0);
    const catCheck = items.find((i) => i.id === "group-categories");
    expect(catCheck?.status).toBe("warning");
    expect(catCheck?.summary).toContain("総務");
    const urlCheck = items.find((i) => i.id === "app-base-url");
    expect(urlCheck?.status).toBe("warning");
    expect(urlCheck?.summary).toContain("old");
  });
});
