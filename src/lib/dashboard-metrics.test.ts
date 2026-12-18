import { describe, expect, it } from "vitest";

import { ApplicationStage, type Application, type ApprovalGroup, type Decision } from "@/types/decisionflow";
import {
  computeDashboardKpis,
  computeGroupMetrics,
  filterApplicationsByGroup,
} from "./dashboard-metrics";

const now = new Date("2026-12-18T12:00:00+09:00");

const groups: ApprovalGroup[] = [
  { ds_approvalgroupid: "g-1", ds_name: "総務", _ds_deciderid_value: "u-1", active: true, approverIds: ["u-1"] },
  { ds_approvalgroupid: "g-2", ds_name: "経理", _ds_deciderid_value: "u-2", active: true, approverIds: ["u-2"] },
];

const applications: Application[] = [
  {
    ds_applicationid: "a-1",
    ds_name: "期限超過の提出済み",
    ds_stage: ApplicationStage.Submitted,
    ds_duedate: "2026-12-17",
    _ds_approvalgroupid_value: "g-1",
  },
  {
    ds_applicationid: "a-2",
    ds_name: "期限内の提出済み",
    ds_stage: ApplicationStage.Submitted,
    ds_duedate: "2026-12-20",
    _ds_approvalgroupid_value: "g-1",
  },
  {
    ds_applicationid: "a-3",
    ds_name: "判断済み（2日）",
    ds_stage: ApplicationStage.Decided,
    ds_submittedat: "2026-12-10T00:00:00Z",
    ds_duedate: "2026-12-12",
    _ds_approvalgroupid_value: "g-1",
  },
  {
    ds_applicationid: "a-4",
    ds_name: "期限超過の下書き",
    ds_stage: ApplicationStage.Draft,
    ds_duedate: "2026-12-15",
    _ds_approvalgroupid_value: "g-2",
  },
  {
    ds_applicationid: "a-5",
    ds_name: "判断済み（4日）",
    ds_stage: ApplicationStage.Decided,
    ds_submittedat: "2026-12-10T00:00:00Z",
    _ds_approvalgroupid_value: "g-2",
  },
];

const decisions: Decision[] = [
  {
    ds_decisionid: "d-1",
    ds_name: "判断1",
    _ds_applicationid_value: "a-3",
    ds_decidedat: "2026-12-12T00:00:00Z",
  },
  {
    ds_decisionid: "d-2",
    ds_name: "判断2",
    _ds_applicationid_value: "a-5",
    ds_decidedat: "2026-12-14T00:00:00Z",
  },
];

describe("dashboard-metrics", () => {
  it("filters applications by approval group", () => {
    expect(filterApplicationsByGroup(applications, "all")).toHaveLength(5);
    expect(filterApplicationsByGroup(applications, "g-1").map((a) => a.ds_applicationid)).toEqual([
      "a-1",
      "a-2",
      "a-3",
    ]);
    expect(filterApplicationsByGroup(applications, "G-2").map((a) => a.ds_applicationid)).toEqual([
      "a-4",
      "a-5",
    ]);
  });

  it("computes pending, overdue, and average decision days", () => {
    const kpis = computeDashboardKpis({ applications, decisions, now });
    expect(kpis).toEqual({
      totalCount: 5,
      pendingCount: 2,
      overdueCount: 2,
      overduePendingCount: 1,
      decidedCount: 2,
      avgDecisionDays: 3,
    });
  });

  it("returns null avgDecisionDays when there are no decided applications", () => {
    const kpis = computeDashboardKpis({
      applications: applications.slice(0, 2),
      decisions: [],
      now,
    });
    expect(kpis.avgDecisionDays).toBeNull();
  });

  it("computes per-group metrics", () => {
    const metrics = computeGroupMetrics({
      applications,
      approvalGroups: groups,
      decisions,
      now,
    });
    expect(metrics).toEqual([
      {
        groupId: "g-1",
        groupName: "総務",
        active: true,
        totalCount: 3,
        pendingCount: 2,
        overdueCount: 1,
        overduePendingCount: 1,
        decidedCount: 1,
        avgDecisionDays: 2,
      },
      {
        groupId: "g-2",
        groupName: "経理",
        active: true,
        totalCount: 2,
        pendingCount: 0,
        overdueCount: 1,
        overduePendingCount: 0,
        decidedCount: 1,
        avgDecisionDays: 4,
      },
    ]);
  });
});
