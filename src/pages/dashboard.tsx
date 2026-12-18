import { useMemo, useState, type CSSProperties } from "react";
import { useNavigate } from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  FileText,
  Hourglass,
  Users,
} from "lucide-react";

import { ListTable, type TableColumn } from "@/components/list-table";
import { LoadingSkeletonGrid } from "@/components/loading-skeleton";
import { StageBadge } from "@/components/stage-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useApplications,
  useCategories,
  useCurrentSystemUser,
  useDecisionFlowData,
  useDecisionOptions,
  useDecisions,
  useIsAdmin,
  useSystemUsers,
} from "@/hooks/use-decisionflow";
import {
  formatApprovalGroupLabel,
  selectableDashboardGroups,
} from "@/lib/approval-groups";
import {
  groupDashboardActionApplications,
  type DashboardActionScope,
} from "@/lib/dashboard-actions";
import {
  computeDashboardKpis,
  computeGroupMetrics,
  filterApplicationsByGroup,
} from "@/lib/dashboard-metrics";
import {
  buildLatestDecisionOptionNameLookup,
  normalizeApplicationStage,
} from "@/lib/decisionflow-utils";
import {
  stageMeta,
  type Application,
  type ApplicationStageValue,
} from "@/types/decisionflow";

type ApplicationRow = Application & Record<string, unknown>;

const chartColors = ["#2563eb", "#d97706", "#ea580c", "#059669", "#71717a"];
const chartTooltipContentStyle = {
  backgroundColor: "rgba(24, 24, 27, 0.9)",
  border: "1px solid rgba(255, 255, 255, 0.18)",
  borderRadius: "8px",
  boxShadow: "0 12px 32px rgba(0, 0, 0, 0.22)",
  color: "rgba(255, 255, 255, 0.96)",
  backdropFilter: "blur(8px)",
} satisfies CSSProperties;
const chartTooltipTextStyle = {
  color: "rgba(255, 255, 255, 0.96)",
} satisfies CSSProperties;

export default function DashboardPage() {
  const navigate = useNavigate();
  const { data: applications = [], isLoading } = useApplications();
  const { data: categories = [] } = useCategories();
  const { data: decisions = [] } = useDecisions();
  const { data: decisionOptions = [] } = useDecisionOptions();
  const { data: users = [] } = useSystemUsers();
  const { data: flowData } = useDecisionFlowData();
  const { data: isAdmin = false } = useIsAdmin();
  const [selectedGroupState, setSelectedGroupState] = useState<string>("all");
  const [actionScope, setActionScope] =
    useState<DashboardActionScope>("mine");
  const {
    systemUserId,
    isLoading: isCurrentUserLoading,
    isError: isCurrentUserError,
  } = useCurrentSystemUser();

  const approvalGroups = useMemo(
    () => flowData?.approvalGroups ?? [],
    [flowData?.approvalGroups],
  );
  const targetGroups = useMemo(
    () =>
      selectableDashboardGroups(
        approvalGroups,
        applications,
        systemUserId,
        isAdmin,
      ),
    [approvalGroups, applications, systemUserId, isAdmin],
  );
  const isSingleGroupLocked = targetGroups.length === 1;
  const effectiveGroupId = useMemo(() => {
    if (isSingleGroupLocked) return targetGroups[0].ds_approvalgroupid;
    if (
      selectedGroupState !== "all" &&
      targetGroups.some((g) => g.ds_approvalgroupid === selectedGroupState)
    ) {
      return selectedGroupState;
    }
    return "all";
  }, [isSingleGroupLocked, targetGroups, selectedGroupState]);

  const groupMap = useMemo(
    () =>
      new Map(
        approvalGroups.map((group) => [
          group.ds_approvalgroupid,
          formatApprovalGroupLabel(group),
        ]),
      ),
    [approvalGroups],
  );
  const categoryMap = useMemo(
    () => new Map(categories.map((item) => [item.ds_categoryid, item.ds_name])),
    [categories],
  );
  const userMap = useMemo(
    () =>
      new Map(
        users.map((item) => [
          item.systemuserid,
          item.fullname || item.internalemailaddress || "",
        ]),
      ),
    [users],
  );

  const getLatestDecisionOptionName = useMemo(
    () => buildLatestDecisionOptionNameLookup(decisions, decisionOptions),
    [decisions, decisionOptions],
  );

  const filteredApplications = useMemo(
    () => filterApplicationsByGroup(applications, effectiveGroupId),
    [applications, effectiveGroupId],
  );

  const kpis = useMemo(
    () =>
      computeDashboardKpis({
        applications: filteredApplications,
        decisions,
        now: new Date(),
      }),
    [filteredApplications, decisions],
  );

  const groupMetrics = useMemo(
    () =>
      computeGroupMetrics({
        applications,
        approvalGroups: targetGroups,
        decisions,
        now: new Date(),
      }),
    [applications, targetGroups, decisions],
  );

  const stageCounts = useMemo(() => {
    const counts = new Map<ApplicationStageValue, number>();
    filteredApplications.forEach((application) => {
      const stage = normalizeApplicationStage(application.ds_stage);
      counts.set(stage, (counts.get(stage) ?? 0) + 1);
    });
    return counts;
  }, [filteredApplications]);

  const actionGroups = useMemo(
    () =>
      groupDashboardActionApplications({
        applications: filteredApplications,
        scope: actionScope,
        currentSystemUserId: systemUserId,
        now: new Date(),
      }),
    [filteredApplications, actionScope, systemUserId],
  );

  const isMineIdentityPending =
    actionScope === "mine" && isCurrentUserLoading;
  const isMineIdentityUnavailable =
    actionScope === "mine" &&
    !isCurrentUserLoading &&
    (isCurrentUserError || !systemUserId);

  const categoryChartData = useMemo(() => {
    const counts = new Map<string, number>();
    filteredApplications.forEach((application) => {
      const name = application._ds_categoryid_value
        ? (categoryMap.get(application._ds_categoryid_value) ?? "未分類")
        : "未分類";
      counts.set(name, (counts.get(name) ?? 0) + 1);
    });
    return Array.from(counts.entries()).map(([name, count]) => ({
      name,
      count,
    }));
  }, [filteredApplications, categoryMap]);

  const deciderChartData = useMemo(() => {
    const counts = new Map<string, number>();
    filteredApplications.forEach((application) => {
      const name = application._ds_deciderid_value
        ? (userMap.get(application._ds_deciderid_value) ?? "未割当")
        : "未割当";
      counts.set(name, (counts.get(name) ?? 0) + 1);
    });
    return Array.from(counts.entries()).map(([name, count]) => ({
      name,
      count,
    }));
  }, [filteredApplications, userMap]);

  const stageChartData = Array.from(stageCounts.entries()).map(
    ([stage, count]) => ({
      name: stageMeta[stage].shortLabel,
      value: count,
    }),
  );

  const columns: TableColumn<ApplicationRow>[] = [
    { key: "ds_name", label: "タイトル", sortable: true },
    {
      key: "_ds_approvalgroupid_value",
      label: "承認グループ",
      render: (item) => {
        const value = item._ds_approvalgroupid_value as string | undefined;
        return value ? (groupMap.get(value) ?? "") : "";
      },
    },
    {
      key: "ds_stage",
      label: "ステージ",
      render: (item) => (
        <StageBadge
          stage={item.ds_stage}
          latestDecisionOptionName={getLatestDecisionOptionName(
            item.ds_applicationid,
          )}
        />
      ),
    },
    {
      key: "_ds_categoryid_value",
      label: "カテゴリ",
      render: (item) => {
        const value = item._ds_categoryid_value as string | undefined;
        return value ? (categoryMap.get(value) ?? "") : "";
      },
    },
    {
      key: "_ds_deciderid_value",
      label: "判断者",
      render: (item) => {
        const value = item._ds_deciderid_value as string | undefined;
        return value ? (userMap.get(value) ?? "") : "未割当";
      },
    },
  ];

  if (isLoading) {
    return <LoadingSkeletonGrid columns={4} count={8} variant="compact" />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">
            ダッシュボード
          </h2>
          <p className="text-sm text-muted-foreground">
            承認グループごとの滞留件数、期限超過、平均判断日数、カテゴリ別件数を確認します。
          </p>
        </div>
        <Button onClick={() => navigate("/applications")}>
          申請リストへ
          <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
      </div>

      {/* 対象グループバー */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Users className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
            <span className="text-sm font-semibold">対象グループ</span>
          </div>
          {targetGroups.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              対象の承認グループはまだありません。
            </p>
          ) : isSingleGroupLocked ? (
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary" className="text-sm px-3 py-1">
                {formatApprovalGroupLabel(targetGroups[0])}
              </Badge>
              <span className="text-xs text-muted-foreground">
                所属グループに固定表示しています
              </span>
            </div>
          ) : (
            <Select
              value={effectiveGroupId}
              onValueChange={setSelectedGroupState}
            >
              <SelectTrigger
                className="w-full sm:w-[280px]"
                aria-label="対象グループ"
              >
                <SelectValue placeholder="対象グループを選択" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">
                  {`すべてのグループ（${targetGroups.length}件）`}
                </SelectItem>
                {targetGroups.map((group) => (
                  <SelectItem
                    key={group.ds_approvalgroupid}
                    value={group.ds_approvalgroupid}
                  >
                    {formatApprovalGroupLabel(group)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </CardContent>
      </Card>

      {/* KPI サマリーカード */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              滞留件数（判断待ち）
            </CardTitle>
            <Hourglass className="h-4 w-4 text-sky-600" aria-hidden="true" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{kpis.pendingCount} 件</div>
            <p className="mt-1 text-xs text-muted-foreground">
              提出済みで判断待ちの申請
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              期限超過
            </CardTitle>
            <AlertTriangle
              className={
                kpis.overdueCount > 0
                  ? "h-4 w-4 text-destructive"
                  : "h-4 w-4 text-muted-foreground"
              }
              aria-hidden="true"
            />
          </CardHeader>
          <CardContent>
            <div
              className={`text-2xl font-bold ${
                kpis.overdueCount > 0 ? "text-destructive" : ""
              }`}
            >
              {kpis.overdueCount} 件
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              うち判断待ち {kpis.overduePendingCount} 件
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              平均判断日数
            </CardTitle>
            <Clock className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {kpis.avgDecisionDays !== null ? `${kpis.avgDecisionDays} 日` : "—"}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              判断済み {kpis.decidedCount} 件の平均
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              申請件数（合計）
            </CardTitle>
            <FileText className="h-4 w-4 text-primary" aria-hidden="true" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{kpis.totalCount} 件</div>
            <p className="mt-1 text-xs text-muted-foreground">
              下書き・提出済み・判断済みの合計
            </p>
          </CardContent>
        </Card>
      </div>

      {/* グループ別集計（複数グループがあるとき） */}
      {groupMetrics.length > 1 && effectiveGroupId === "all" && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">承認グループ別の集計</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-4 font-medium">承認グループ</th>
                    <th className="py-2 px-3 font-medium text-right">滞留件数</th>
                    <th className="py-2 px-3 font-medium text-right">期限超過</th>
                    <th className="py-2 px-3 font-medium text-right">平均判断日数</th>
                    <th className="py-2 pl-3 font-medium text-right">合計</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {groupMetrics.map((metric) => (
                    <tr
                      key={metric.groupId}
                      className="cursor-pointer hover:bg-muted/50"
                      onClick={() => setSelectedGroupState(metric.groupId)}
                    >
                      <td className="py-2.5 pr-4 font-medium">
                        {metric.groupName}
                        {!metric.active && (
                          <Badge variant="outline" className="ml-2 text-[10px]">
                            受付停止中
                          </Badge>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {metric.pendingCount} 件
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right ${
                          metric.overdueCount > 0
                            ? "font-semibold text-destructive"
                            : ""
                        }`}
                      >
                        {metric.overdueCount} 件
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {metric.avgDecisionDays !== null
                          ? `${metric.avgDecisionDays} 日`
                          : "—"}
                      </td>
                      <td className="py-2.5 pl-3 text-right">
                        {metric.totalCount} 件
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">ステージ分布</CardTitle>
          </CardHeader>
          <CardContent>
            {stageChartData.length === 0 ? (
              <p className="py-12 text-center text-sm text-muted-foreground">
                対象の申請がありません。
              </p>
            ) : (
              <ResponsiveContainer width="100%" height={240}>
                <PieChart>
                  <Pie
                    data={stageChartData}
                    dataKey="value"
                    innerRadius={55}
                    outerRadius={90}
                  >
                    {stageChartData.map((entry, index) => (
                      <Cell
                        key={entry.name}
                        fill={chartColors[index % chartColors.length]}
                      />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={chartTooltipContentStyle}
                    labelStyle={chartTooltipTextStyle}
                    itemStyle={chartTooltipTextStyle}
                    formatter={(value) => [`${value} 件`, "件数"]}
                  />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">カテゴリ別件数</CardTitle>
          </CardHeader>
          <CardContent>
            {categoryChartData.length === 0 ? (
              <p className="py-12 text-center text-sm text-muted-foreground">
                対象の申請がありません。
              </p>
            ) : (
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={categoryChartData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis
                    dataKey="name"
                    interval={0}
                    tick={{ fontSize: 11 }}
                    tickFormatter={(value: string) =>
                      value.length > 7 ? `${value.slice(0, 7)}…` : value
                    }
                  />
                  <YAxis allowDecimals={false} />
                  <Tooltip
                    contentStyle={chartTooltipContentStyle}
                    labelStyle={chartTooltipTextStyle}
                    itemStyle={chartTooltipTextStyle}
                  />
                  <Bar
                    dataKey="count"
                    name="件数"
                    fill="#2563eb"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">判断者別件数</CardTitle>
          </CardHeader>
          <CardContent>
            {deciderChartData.length === 0 ? (
              <p className="py-12 text-center text-sm text-muted-foreground">
                対象の申請がありません。
              </p>
            ) : (
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={deciderChartData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis
                    dataKey="name"
                    interval={0}
                    tick={{ fontSize: 11 }}
                    tickFormatter={(value: string) =>
                      value.length > 7 ? `${value.slice(0, 7)}…` : value
                    }
                  />
                  <YAxis allowDecimals={false} />
                  <Tooltip
                    contentStyle={chartTooltipContentStyle}
                    labelStyle={chartTooltipTextStyle}
                    itemStyle={chartTooltipTextStyle}
                  />
                  <Bar
                    dataKey="count"
                    name="件数"
                    fill="#059669"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      <section className="space-y-3" aria-labelledby="dashboard-actions-heading">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h3 id="dashboard-actions-heading" className="text-lg font-semibold">
              対応が必要な申請
            </h3>
            <p className="text-sm text-muted-foreground">
              希望期限を過ぎ、提出・修正または判断が必要な申請です。
            </p>
          </div>
          <div
            className="inline-flex w-fit rounded-md border p-1"
            role="group"
            aria-label="申請の表示範囲"
          >
            <Button
              type="button"
              size="sm"
              variant={actionScope === "mine" ? "default" : "ghost"}
              aria-pressed={actionScope === "mine"}
              onClick={() => setActionScope("mine")}
            >
              自分
            </Button>
            <Button
              type="button"
              size="sm"
              variant={actionScope === "all" ? "default" : "ghost"}
              aria-pressed={actionScope === "all"}
              onClick={() => setActionScope("all")}
            >
              全体
            </Button>
          </div>
        </div>

        {isMineIdentityPending ? (
          <Card>
            <CardContent className="p-6 text-sm text-muted-foreground">
              本人情報を確認しています。
            </CardContent>
          </Card>
        ) : isMineIdentityUnavailable ? (
          <Card>
            <CardContent className="p-6 text-sm text-muted-foreground">
              本人情報を取得できませんでした。「全体」に切り替えると、閲覧可能な申請を確認できます。
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <ListTable
              data={actionGroups.submitOrRevise as ApplicationRow[]}
              columns={columns}
              title="提出・修正が必要"
              description={
                actionScope === "mine"
                  ? "自分が作成した、希望期限超過の下書き・差し戻し申請"
                  : "希望期限超過の下書き・差し戻し申請"
              }
              searchKeys={["ds_name"]}
              itemsPerPage={5}
              emptyMessage={
                actionScope === "mine"
                  ? "自分が提出・修正する期限超過申請はありません"
                  : "提出・修正が必要な期限超過申請はありません"
              }
              onRowClick={(row) =>
                navigate(`/applications/${row.ds_applicationid}`)
              }
            />
            <ListTable
              data={actionGroups.decide as ApplicationRow[]}
              columns={columns}
              title="判断が必要"
              description={
                actionScope === "mine"
                  ? "自分が判断者の、希望期限超過の提出済み申請"
                  : "希望期限超過の提出済み申請"
              }
              searchKeys={["ds_name"]}
              itemsPerPage={5}
              emptyMessage={
                actionScope === "mine"
                  ? "自分が判断する期限超過申請はありません"
                  : "判断が必要な期限超過申請はありません"
              }
              onRowClick={(row) =>
                navigate(`/applications/${row.ds_applicationid}`)
              }
            />
          </div>
        )}
      </section>
    </div>
  );
}
