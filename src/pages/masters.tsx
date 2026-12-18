import { useMemo, useState } from "react";
import { Users } from "lucide-react";

import { GroupAdmin } from "@/components/group-admin";
import { SetupCheckPanel } from "@/components/setup-check-panel";
import {
  CategoryAdmin,
  type CategoryDraft,
  type CategoryItem,
} from "@/components/category-admin";
import {
  InlineEditTable,
  type EditableColumn,
} from "@/components/inline-edit-table";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  useAppBaseUrlStatus,
  useCategories,
  useCreateCategory,
  useCurrentSystemUser,
  useDecisionFlowData,
  useDecisionOptions,
  useDeleteCategory,
  useIsAdmin,
  useUpdateCategory,
} from "@/hooks/use-decisionflow";
import {
  canEditGroupCategories,
  defaultMasterGroupId,
  eligiblePatterns,
  formatApprovalGroupLabel,
  memberApprovalGroups,
  sortApprovalGroups,
} from "@/lib/approval-groups";
import { validateCategoryRegulationInput } from "@/lib/decisionflow-utils";
import { isFixedDecisionOptionName } from "@/lib/decision-options";
import { getOperationErrorMessage } from "@/lib/operation-error";
import { countSetupErrors, evaluateSetupChecks } from "@/lib/setup-check";
import { useNotification } from "@/hooks/use-notification";

type MasterRow = Record<string, unknown> & { id: string };

export default function MastersPage() {
  const toast = useNotification();
  const { data: isAdmin, isLoading: isAdminLoading } = useIsAdmin();
  const { data: appBaseUrlStatus } = useAppBaseUrlStatus(!!isAdmin);
  const { systemUserId } = useCurrentSystemUser();
  const { data: categories = [] } = useCategories();
  const { data: decisionOptions = [] } = useDecisionOptions();
  const { data: flowData } = useDecisionFlowData();
  const createCategory = useCreateCategory();
  const updateCategory = useUpdateCategory();
  const deleteCategory = useDeleteCategory();
  const [selectedGroupState, setSelectedGroupState] = useState<string>("");

  const approvalGroups = useMemo(
    () => sortApprovalGroups(flowData?.approvalGroups ?? []),
    [flowData?.approvalGroups],
  );
  const myGroups = useMemo(
    () => memberApprovalGroups(approvalGroups, systemUserId),
    [approvalGroups, systemUserId],
  );
  const selectedGroupId = useMemo(() => {
    if (
      selectedGroupState &&
      approvalGroups.some((g) => g.ds_approvalgroupid === selectedGroupState)
    ) {
      return selectedGroupState;
    }
    return defaultMasterGroupId(approvalGroups, systemUserId, !!isAdmin);
  }, [selectedGroupState, approvalGroups, systemUserId, isAdmin]);

  const selectedGroup = useMemo(
    () => approvalGroups.find((g) => g.ds_approvalgroupid === selectedGroupId),
    [approvalGroups, selectedGroupId],
  );
  const selectedGroupLabel = formatApprovalGroupLabel(selectedGroup);
  const canEditSelectedGroup = canEditGroupCategories(
    selectedGroup,
    systemUserId,
    !!isAdmin,
  );
  const canDeleteSelectedGroup = !!isAdmin && !!selectedGroup;
  const canEditAnyGroup = !!isAdmin || myGroups.length > 0;
  const setupErrorCount = useMemo(
    () =>
      isAdmin
        ? countSetupErrors(
            evaluateSetupChecks({
              isAdmin: true,
              decisionOptions,
              approvalGroups,
              categories,
              aiProbe: { state: "idle" },
              appBaseUrl: appBaseUrlStatus,
            }),
          )
        : 0,
    [isAdmin, decisionOptions, approvalGroups, categories, appBaseUrlStatus],
  );

  const categoryItems: CategoryItem[] = useMemo(() => {
    if (!selectedGroupId) return [];
    return [...eligiblePatterns(categories, selectedGroupId)]
      .sort(
        (left, right) =>
          (left.ds_sortorder ?? 0) - (right.ds_sortorder ?? 0) ||
          left.ds_name.localeCompare(right.ds_name, "ja"),
      )
      .map((item) => ({
        id: item.ds_categoryid,
        name: item.ds_name ?? "",
        description: item.ds_description ?? "",
        template: item.ds_template ?? "",
        regulationText: item.ds_regulationtext ?? "",
        sortOrder: item.ds_sortorder ?? 0,
        groupLabel: selectedGroupLabel,
      }));
  }, [categories, selectedGroupId, selectedGroupLabel]);

  if (isAdminLoading) return <div />;

  const decisionRows: MasterRow[] = decisionOptions.map((item) => ({
    id: item.ds_decisionoptionid,
    name: item.ds_name,
    description: item.ds_description,
    sortOrder: item.ds_sortorder,
  }));

  const optionColumns: EditableColumn<MasterRow>[] = [
    {
      key: "name",
      label: "名前",
      editable: false,
      type: "text",
      render: (value) => {
        const label = String(value ?? "");
        return isFixedDecisionOptionName(label) ? label : `${label}（非標準）`;
      },
    },
    { key: "description", label: "説明", editable: false, type: "textarea" },
    { key: "sortOrder", label: "並び順", editable: false, type: "number" },
  ];

  const requireName = (value: unknown) => {
    const name = String(value ?? "").trim();
    if (!name) {
      toast.error("名前は必須です");
      return null;
    }
    return name;
  };

  const handleSaveCategory = (id: string, row: CategoryDraft) => {
    const name = requireName(row.name);
    if (!name) return;
    const regulationValidation = validateCategoryRegulationInput(
      String(row.regulationText ?? ""),
    );
    if (!regulationValidation.valid) {
      toast.error(Object.values(regulationValidation.fieldErrors)[0]);
      return;
    }
    updateCategory.mutate(
      {
        id,
        ds_name: name,
        ds_description: String(row.description ?? "") || undefined,
        ds_template: String(row.template ?? "") || undefined,
        ds_regulationtext: String(row.regulationText ?? "") || undefined,
        ds_sortorder: Number(row.sortOrder ?? 0),
      },
      {
        onSuccess: () => toast.success("カテゴリを保存しました"),
        onError: (error) =>
          toast.error(
            getOperationErrorMessage(error, "カテゴリの保存に失敗しました。"),
          ),
      },
    );
  };

  const handleAddCategory = (row: CategoryDraft) => {
    if (!selectedGroupId) {
      toast.error("先に承認グループを選択してください");
      return;
    }
    const name = requireName(row.name);
    if (!name) return;
    const regulationValidation = validateCategoryRegulationInput(
      String(row.regulationText ?? ""),
    );
    if (!regulationValidation.valid) {
      toast.error(Object.values(regulationValidation.fieldErrors)[0]);
      return;
    }
    createCategory.mutate(
      {
        _ds_approvalgroupid_value: selectedGroupId,
        ds_name: name,
        ds_description: String(row.description ?? "") || undefined,
        ds_template: String(row.template ?? "") || undefined,
        ds_regulationtext: String(row.regulationText ?? "") || undefined,
        ds_sortorder: Number(row.sortOrder ?? 0),
      },
      {
        onSuccess: () => toast.success("カテゴリを追加しました"),
        onError: (error) =>
          toast.error(
            getOperationErrorMessage(error, "カテゴリの追加に失敗しました。"),
          ),
      },
    );
  };

  const handleDeleteCategory = (id: string) => {
    deleteCategory.mutate(id, {
      onSuccess: () => toast.success("カテゴリを削除しました"),
      onError: (error) =>
        toast.error(
          getOperationErrorMessage(
            error,
            "カテゴリの削除に失敗しました。既存の申請で参照されている可能性があります。",
          ),
        ),
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">マスタ管理</h2>
        <p className="text-sm text-muted-foreground">
          {isAdmin
            ? "承認グループとグループごとのカテゴリ・規程を保守します。判断選択肢は固定値として参照のみ表示します。"
            : canEditAnyGroup
              ? "所属する承認グループのカテゴリと規程を追加・編集できます（削除は管理者のみ）。"
              : "各承認グループのカテゴリと規程を参照できます。編集は各グループの承認者または管理者が行えます。"}
        </p>
      </div>
      <Tabs defaultValue={isAdmin ? "groups" : "categories"} className="min-w-0">
        <TabsList>
          {isAdmin && <TabsTrigger value="groups">承認グループ</TabsTrigger>}
          <TabsTrigger value="categories">カテゴリ</TabsTrigger>
          <TabsTrigger value="decisions">判断選択肢</TabsTrigger>
          {isAdmin && (
            <TabsTrigger value="setup">
              {setupErrorCount > 0
                ? `導入チェック（要対応 ${setupErrorCount}）`
                : "導入チェック"}
            </TabsTrigger>
          )}
        </TabsList>
        {isAdmin && (
          <TabsContent value="groups">
            <GroupAdmin />
          </TabsContent>
        )}
        <TabsContent value="categories" className="space-y-4">
            <Card>
              <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Users
                      className="h-4 w-4 text-primary shrink-0"
                      aria-hidden="true"
                    />
                    <span className="text-sm font-semibold">
                      編集する承認グループ
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    カテゴリは承認グループごとに管理します。グループの付け替えはできません。
                  </p>
                </div>
                {approvalGroups.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {isAdmin
                      ? "まず承認グループを作成してください。"
                      : "承認グループがまだ登録されていません。"}
                  </p>
                ) : (
                  <div className="flex flex-col gap-1.5 sm:items-end">
                    <Select
                      value={selectedGroupId}
                      onValueChange={setSelectedGroupState}
                    >
                      <SelectTrigger
                        className="w-full sm:w-[280px]"
                        aria-label="編集する承認グループ"
                      >
                        <SelectValue placeholder="承認グループを選択" />
                      </SelectTrigger>
                      <SelectContent>
                        {approvalGroups.map((group) => {
                          const editable = canEditGroupCategories(
                            group,
                            systemUserId,
                            !!isAdmin,
                          );
                          return (
                            <SelectItem
                              key={group.ds_approvalgroupid}
                              value={group.ds_approvalgroupid}
                            >
                              {`${formatApprovalGroupLabel(group)}${!isAdmin && editable ? "（編集可）" : ""}`}
                            </SelectItem>
                          );
                        })}
                      </SelectContent>
                    </Select>
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Badge
                        variant={canEditSelectedGroup ? "secondary" : "outline"}
                        className="text-[11px]"
                      >
                        {canEditSelectedGroup ? "編集可" : "閲覧のみ"}
                      </Badge>
                      <span>
                        {canEditSelectedGroup
                          ? isAdmin
                            ? "追加・編集・削除ができます"
                            : "このグループの承認者として追加・編集できます"
                          : "このグループの承認者・管理者のみ編集できます"}
                      </span>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {selectedGroup ? (
              <CategoryAdmin
                key={selectedGroupId}
                items={categoryItems}
                title={`${selectedGroupLabel} のカテゴリ`}
                targetGroupLabel={selectedGroupLabel}
                description={
                  canEditSelectedGroup
                    ? "カテゴリ別レギュレーションは申請者の提出前確認と判断者向けAI判断に利用します。"
                    : "このグループのカテゴリは参照専用です。"
                }
                canEdit={canEditSelectedGroup}
                onSave={canEditSelectedGroup ? handleSaveCategory : undefined}
                onAdd={canEditSelectedGroup ? handleAddCategory : undefined}
                onDelete={
                  canDeleteSelectedGroup ? handleDeleteCategory : undefined
                }
              />
            ) : (
              <Card>
                <CardContent className="p-6 text-center text-sm text-muted-foreground">
                  {isAdmin
                    ? "承認グループを作成すると、標準の5カテゴリが自動で追加されます。"
                    : "表示できる承認グループがありません。"}
                </CardContent>
              </Card>
            )}
          </TabsContent>
          <TabsContent value="decisions">
            <InlineEditTable
              data={decisionRows}
              columns={optionColumns}
              title="判断選択肢"
              description="承認 / 却下 / 差し戻しは固定のシステムマスタです。名称や件数を変更すると、Power Automate フローやプラグインの判定と整合しなくなります。"
            />
          </TabsContent>
          {isAdmin && (
            <TabsContent value="setup">
              <SetupCheckPanel
                isAdmin={!!isAdmin}
                decisionOptions={decisionOptions}
                approvalGroups={approvalGroups}
                categories={categories}
                appBaseUrl={appBaseUrlStatus}
              />
            </TabsContent>
          )}
      </Tabs>
    </div>
  );
}
