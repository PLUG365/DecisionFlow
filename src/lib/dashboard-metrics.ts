import { calendarDateKey, currentCalendarDateKey } from "@/lib/calendar-date";
import { comparableGuid } from "@/lib/dashboard-actions";
import { normalizeApplicationStage } from "@/lib/decisionflow-utils";
import {
  ApplicationStage,
  type Application,
  type ApprovalGroup,
  type Decision,
} from "@/types/decisionflow";

export type DashboardKpis = {
  totalCount: number;
  pendingCount: number;
  overdueCount: number;
  overduePendingCount: number;
  decidedCount: number;
  avgDecisionDays: number | null;
};

export type GroupDashboardMetric = DashboardKpis & {
  groupId: string;
  groupName: string;
  active: boolean;
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function filterApplicationsByGroup(
  applications: Application[],
  selectedGroupId: string,
): Application[] {
  if (!selectedGroupId || selectedGroupId === "all") return applications;
  const target = comparableGuid(selectedGroupId);
  if (!target) return applications;
  return applications.filter(
    (app) => comparableGuid(app._ds_approvalgroupid_value) === target,
  );
}

function buildLatestDecisionTimestampMap(decisions: Decision[]): Map<string, number> {
  const latestByApp = new Map<string, number>();
  for (const decision of decisions) {
    const appId = comparableGuid(decision._ds_applicationid_value);
    if (!appId || !decision.ds_decidedat) continue;
    const ms = Date.parse(decision.ds_decidedat);
    if (Number.isNaN(ms)) continue;
    const prev = latestByApp.get(appId);
    if (prev === undefined || ms > prev) {
      latestByApp.set(appId, ms);
    }
  }
  return latestByApp;
}

export function computeDashboardKpis({
  applications,
  decisions,
  now,
}: {
  applications: Application[];
  decisions: Decision[];
  now: Date;
}): DashboardKpis {
  const today = currentCalendarDateKey(now);
  const latestDecisionMs = buildLatestDecisionTimestampMap(decisions);

  let pendingCount = 0;
  let overdueCount = 0;
  let overduePendingCount = 0;
  let decidedCount = 0;
  let totalDecisionDays = 0;
  let decisionDaySamples = 0;

  for (const app of applications) {
    const stage = normalizeApplicationStage(app.ds_stage);
    const dueKey = calendarDateKey(app.ds_duedate);
    const isOverdue = dueKey !== null && dueKey < today;

    if (stage === ApplicationStage.Submitted) {
      pendingCount += 1;
      if (isOverdue) {
        overdueCount += 1;
        overduePendingCount += 1;
      }
    } else if (stage === ApplicationStage.Draft) {
      if (isOverdue) {
        overdueCount += 1;
      }
    } else if (stage === ApplicationStage.Decided) {
      decidedCount += 1;
      const startIso = app.ds_submittedat || app.createdon;
      const startMs = startIso ? Date.parse(startIso) : Number.NaN;
      const appKey = comparableGuid(app.ds_applicationid);
      const endMs =
        (appKey ? latestDecisionMs.get(appKey) : undefined) ??
        (app.modifiedon ? Date.parse(app.modifiedon) : Number.NaN);
      if (!Number.isNaN(startMs) && !Number.isNaN(endMs)) {
        const days = Math.max(0, (endMs - startMs) / MS_PER_DAY);
        totalDecisionDays += days;
        decisionDaySamples += 1;
      }
    }
  }

  return {
    totalCount: applications.length,
    pendingCount,
    overdueCount,
    overduePendingCount,
    decidedCount,
    avgDecisionDays:
      decisionDaySamples > 0
        ? Math.round((totalDecisionDays / decisionDaySamples) * 10) / 10
        : null,
  };
}

export function computeGroupMetrics({
  applications,
  approvalGroups,
  decisions,
  now,
}: {
  applications: Application[];
  approvalGroups: ApprovalGroup[];
  decisions: Decision[];
  now: Date;
}): GroupDashboardMetric[] {
  return approvalGroups.map((group) => {
    const groupApps = filterApplicationsByGroup(
      applications,
      group.ds_approvalgroupid,
    );
    const kpis = computeDashboardKpis({
      applications: groupApps,
      decisions,
      now,
    });
    return {
      groupId: group.ds_approvalgroupid,
      groupName: group.ds_name,
      active: group.active,
      ...kpis,
    };
  });
}
