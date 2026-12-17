import { GroupPicker } from "@/components/group-picker";
import { closeAction, routeIssue } from "@/lib/application-form";
import { eligiblePatterns, validateRoute } from "@/lib/approval-groups";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Info, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";

import { FormColumns, FormModal, FormSection } from "@/components/form-modal";
import { RegulationCheckPanel } from "@/components/regulation-check-panel";
import { ListTable, type TableColumn } from "@/components/list-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { StageBadge } from "@/components/stage-badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  useApplications,
  useDecisionFlowData,
  useCategories,
  useCreateApplication,
  useCurrentSystemUser,
  useApplicationCreation,
  useDeciders,
  useDeleteApplication,
  useDecisionOptions,
  useDecisions,
  useConfirmFinalSubmit,
  useCheckRegulation,
  useSaveDraft,
  useSystemUsers,
  useUpdateApplication,
} from "@/hooks/use-decisionflow";
import {
  applicantSelectableStageValues,
  canEditApplication,
  canReturnApplicationToDraft,
  buildApplicationListRow,
  filterApplicationsByScope,
  type ApplicationListScope,
  getApplicationBodyPlaceholder,
  getSelectedCategoryRegulationInfo,
  buildLatestDecisionOptionNameLookup,
  EMPTY_CATEGORY_REGULATION_MESSAGE,
  normalizeApplicationStage,
  shouldRequireCategoryForSubmission,
  validateApplicationInput,
} from "@/lib/decisionflow-utils";
import {
  appendTemplateToBody,
  canInsertTemplate,
  getApplicationTemplate,
  getBodyPlaceholder,
} from "@/lib/application-template";
import {
  ApplicationStage,
  stageMeta,
  type Application,
  type ApplicationStageValue,
} from "@/types/decisionflow";
import { getOperationErrorMessage } from "@/lib/operation-error";
import type { RegulationCheckView } from "@/lib/ai-decision-input";
import { useNotification } from "@/hooks/use-notification";

type ApplicationRow = Application & Record<string, unknown>;
type RegulationCheckState = { key: string; view: RegulationCheckView };

export default function ApplicationsPage() {
  const toast = useNotification();
  const navigate = useNavigate();
  const { data: applications = [] } = useApplications();
  const { data: categories = [] } = useCategories();
  const { data: decisions = [] } = useDecisions();
  const { data: decisionOptions = [] } = useDecisionOptions();
  const { data: users = [] } = useSystemUsers();
  const { data: deciders = [] } = useDeciders();
  const { systemUserId } = useCurrentSystemUser();
  const creation = useApplicationCreation(systemUserId);
  const canCreate = creation.isSuccess && creation.data;
  const [discardOpen, setDiscardOpen] = useState(false);
  const createApplication = useCreateApplication();
  const updateApplication = useUpdateApplication();
  const deleteApplication = useDeleteApplication();
  const saveDraft = useSaveDraft();
  const confirmFinalSubmit = useConfirmFinalSubmit();
  const checkRegulation = useCheckRegulation();
  const [regulationCheck, setRegulationCheck] = useState<RegulationCheckState | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingApplication, setEditingApplication] =
    useState<Application | null>(null);
  const [applicationToDelete, setApplicationToDelete] =
    useState<Application | null>(null);
  const [formName, setFormName] = useState("");
  const [formBody, setFormBody] = useState("");
  const {data: flowData} = useDecisionFlowData();
  const approvalGroups = flowData?.approvalGroups ?? [];
  const [groupId, setGroupId] = useState("");
  // 承認グループより前に作られた申請だけは、グループなしの旧フォームで編集する。
  const groupForm = !editingApplication || !!editingApplication._ds_approvalgroupid_value;
  const group = approvalGroups.find(g => g.ds_approvalgroupid === groupId);
  const [formCategoryId, setFormCategoryId] = useState("");
  const [formDeciderId, setFormDeciderId] = useState("");
  const [formDueDate, setFormDueDate] = useState("");
  const [formStage, setFormStage] = useState<ApplicationStageValue>(
    ApplicationStage.Draft,
  );
  const [isRegulationDialogOpen, setIsRegulationDialogOpen] = useState(false);

  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    categories.forEach((category) =>
      map.set(category.ds_categoryid, category.ds_name),
    );
    return map;
  }, [categories]);

  const userMap = useMemo(() => {
    const map = new Map<string, string>();
    users.forEach((user) => {
      map.set(
        user.systemuserid,
        user.fullname || user.internalemailaddress || "",
      );
    });
    return map;
  }, [users]);

  /**
   * 既定は「自分」。判断者は `Read=Global` なので「全体」にすると一気に全件並び、
   * 判断キューとの違いが分からなくなる。開いた瞬間の見え方は今までどおりにする。
   */
  const [listScope, setListScope] = useState<ApplicationListScope>("mine");

  const scopedApplications = useMemo(
    () => filterApplicationsByScope(applications, listScope, systemUserId),
    [applications, listScope, systemUserId],
  );

  const applicationRows = useMemo(
    () =>
      scopedApplications.map((application) =>
        buildApplicationListRow(application, (id) =>
          id ? (userMap.get(id) ?? "") : "",
        ),
      ),
    [scopedApplications, userMap],
  );

  const getLatestDecisionOptionName = useMemo(
    () => buildLatestDecisionOptionNameLookup(decisions, decisionOptions),
    [decisions, decisionOptions],
  );

  const columns: TableColumn<ApplicationRow>[] = [
    { key: "ds_name", label: "タイトル", sortable: true,
      render: (item: ApplicationRow) => {
        const destination = approvalGroups.find(g => g.ds_approvalgroupid === item._ds_approvalgroupid_value);
        return <>{item.ds_name}{destination && <div className="text-sm text-muted-foreground">{destination.ds_name}</div>}</>;
      } },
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
      key: "decisionResult",
      label: "判断結果",
      render: (item) => {
        const decisionOptionName = getLatestDecisionOptionName(
          item.ds_applicationid,
        );
        return decisionOptionName ? (
          <Badge variant="outline">{decisionOptionName}</Badge>
        ) : (
          <span className="text-muted-foreground">未判断</span>
        );
      },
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
      key: "applicantName",
      label: "申請者",
      sortable: true,
    },
    {
      key: "deciderName",
      label: "判断者",
      sortable: true,
    },
    {
      key: "appliedAt",
      label: "申請日",
      sortable: true,
      render: (item) => {
        const value = item.appliedAt as string | undefined;
        return value ? new Date(value).toLocaleDateString("ja-JP") : "";
      },
    },
    {
      key: "ds_duedate",
      label: "希望期限",
      render: (item) =>
        item.ds_duedate
          ? new Date(item.ds_duedate).toLocaleDateString("ja-JP")
          : "",
    },
    {
      key: "actions",
      label: "操作",
      render: (item) => {
        const canEdit = canEditApplication({
          application: item,
          currentSystemUserId: systemUserId,
        });
        const canReturnToDraft = canReturnApplicationToDraft({
          application: item,
          currentSystemUserId: systemUserId,
        });

        if (canReturnToDraft) {
          return (
            <Button
              variant="outline"
              size="sm"
              onClick={(event) => {
                event.stopPropagation();
                handleReturnToDraft(item);
              }}
              disabled={updateApplication.isPending}
            >
              <RotateCcw className="mr-2 h-4 w-4" />
              下書きに戻す
            </Button>
          );
        }

        if (!canEdit) return null;

        return (
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={(event) => {
                event.stopPropagation();
                openEdit(item);
              }}
              aria-label="申請を編集"
            >
              <Pencil className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={(event) => {
                event.stopPropagation();
                setApplicationToDelete(item);
              }}
              aria-label="申請を削除"
            >
              <Trash2 className="h-4 w-4 text-destructive" />
            </Button>
          </div>
        );
      },
    },
  ];

  const filterStageOptions = Object.values(ApplicationStage).map((stage) => ({
    value: String(stage),
    label: stageMeta[stage].label,
  }));
  const applicantStageOptions = applicantSelectableStageValues.map((stage) => ({
    value: String(stage),
    label: stageMeta[stage].label,
  }));
  const patterns = eligiblePatterns(categories, groupForm ? groupId : "");
  const categoryOptions = patterns.map((category) => ({
    value: category.ds_categoryid,
    label: category.ds_name,
  }));
  const selectedCategoryRegulationInfo = getSelectedCategoryRegulationInfo(
    categories,
    formCategoryId,
  );
  const applicationBodyPlaceholder = getApplicationBodyPlaceholder(
    categories,
    formCategoryId,
  );
  const applicationTemplate = getApplicationTemplate(categories, formCategoryId);
  const bodyPlaceholder = getBodyPlaceholder(
    applicationBodyPlaceholder,
    applicationTemplate,
  );
  const formAuthorId = editingApplication?._createdby_value ?? systemUserId;
  const userOptions = (groupForm
    ? users.filter(u => group?.approverIds.includes(u.systemuserid) && u.systemuserid !== formAuthorId)
    : deciders)
    .filter((user) => Boolean(user.azureactivedirectoryobjectid?.trim()))
    .map((user) => ({
      value: user.systemuserid,
      label: user.fullname || user.internalemailaddress || "名前なし",
    }));

  const issue = groupForm ? routeIssue(groupId, userOptions, formDeciderId) : null;
  const initialStage = editingApplication
    ? normalizeApplicationStage(editingApplication.ds_stage)
    : ApplicationStage.Draft;
  const initial = JSON.stringify([
    editingApplication?._ds_approvalgroupid_value ?? "", editingApplication?.ds_name ?? "",
    editingApplication?.ds_body ?? "", editingApplication?._ds_categoryid_value ?? "",
    editingApplication?._ds_deciderid_value ?? "", editingApplication?.ds_duedate?.slice(0, 10) ?? "",
    applicantSelectableStageValues.includes(initialStage) ? initialStage : ApplicationStage.Submitted,
  ]);
  const current = JSON.stringify([groupId, formName, formBody, formCategoryId, formDeciderId, formDueDate, formStage]);

  const resetForm = () => {
    setDiscardOpen(false);
    setEditingApplication(null);
    setGroupId("");
    setFormName("");
    setFormBody("");
    setFormCategoryId("");
    setFormDeciderId("");
    setFormDueDate("");
    setFormStage(ApplicationStage.Draft);
    setIsRegulationDialogOpen(false);
    setRegulationCheck(null);
  };

  const openCreate = () => {
    if (!canCreate || creation.isFetching) return;
    resetForm();
    setIsFormOpen(true);
  };

  const openEdit = (application: Application) => {
    setEditingApplication(application);
    setRegulationCheck(null);
    setGroupId(application._ds_approvalgroupid_value ?? "");
    setFormName(application.ds_name ?? "");
    setFormBody(application.ds_body ?? "");
    setFormCategoryId(application._ds_categoryid_value ?? "");
    setFormDeciderId(application._ds_deciderid_value ?? "");
    setFormDueDate(application.ds_duedate?.slice(0, 10) ?? "");
    setFormStage(
      applicantSelectableStageValues.includes(
        normalizeApplicationStage(application.ds_stage),
      )
        ? normalizeApplicationStage(application.ds_stage)
        : ApplicationStage.Submitted,
    );
    setIsFormOpen(true);
  };

  const buildFormPayload = (stage: ApplicationStageValue) => ({
    ds_name: formName.trim(),
    ds_body: formBody.trim(),
    ds_stage: stage,
    ds_duedate: formDueDate || undefined,
    ds_submittedat:
      stage === ApplicationStage.Submitted
        ? (editingApplication?.ds_submittedat ?? new Date().toISOString())
        : null,
    ...(groupForm ? { _ds_approvalgroupid_value: groupId } : {}),
    _ds_categoryid_value: formCategoryId || undefined,
    _ds_deciderid_value: formDeciderId || undefined,
  });

  const validateForm = (stage: ApplicationStageValue) => {
    if (groupForm) {
      const error = validateRoute(approvalGroups, categories, groupId, formDeciderId, formCategoryId, formAuthorId);
      if (error) { toast.error(error); return false; }
    }
    const validation = validateApplicationInput({
      name: formName,
      body: formBody,
      stage,
      deciderId: formDeciderId,
      categoryId: formCategoryId,
      categoriesAvailable: shouldRequireCategoryForSubmission(categories),
    });
    if (!validation.valid) {
      toast.error(Object.values(validation.fieldErrors)[0]);
      return false;
    }
    return true;
  };

  const handleSave = () => {
    if (isSaving || issue || (!editingApplication && !canCreate)) return;
    if (
      editingApplication &&
      !canEditApplication({
        application: editingApplication,
        currentSystemUserId: systemUserId,
      })
    ) {
      toast.error("提出済みの申請は、下書きに戻すまで編集できません");
      return;
    }

    if (!validateForm(formStage)) return;
    const payload = buildFormPayload(formStage);

    if (formStage === ApplicationStage.Submitted) {
      // 2026-12-16: no AI on submission. AI decisions are for the approval group only
      // (docs/AI_DECISION_GROUP_ONLY.md); the assigned decider runs them after submission.
      saveDraft.mutate(
        { id: editingApplication?.ds_applicationid, ...payload },
        {
          onSuccess: (savedApplication) => {
            setEditingApplication(savedApplication);
            confirmFinalSubmit.mutate(savedApplication.ds_applicationid, {
              onSuccess: () => {
                toast.success("申請を提出しました");
                setIsFormOpen(false);
                resetForm();
              },
              onError: (error) =>
                toast.error(
                  getOperationErrorMessage(
                    error,
                    "提出に失敗しました。申請は下書きとして保存されています。",
                  ),
                ),
            });
          },
          onError: (error) =>
            toast.error(
              getOperationErrorMessage(error, "下書き保存に失敗しました。"),
            ),
        },
      );
      return;
    }

    if (editingApplication) {
      updateApplication.mutate(
        { id: editingApplication.ds_applicationid, ...payload },
        {
          onSuccess: () => {
            toast.success("申請を更新しました");
            setIsFormOpen(false);
            resetForm();
          },
          onError: (error) =>
            toast.error(
              getOperationErrorMessage(error, "申請の更新に失敗しました。"),
            ),
        },
      );
      return;
    }

    createApplication.mutate(payload, {
      onSuccess: () => {
        toast.success("申請を作成しました");
        setIsFormOpen(false);
        resetForm();
      },
      onError: (error) =>
        toast.error(
          getOperationErrorMessage(error, "申請の作成に失敗しました。"),
        ),
    });
  };

  const regulationText = selectedCategoryRegulationInfo?.regulationText;
  const regulation = regulationText && regulationText !== EMPTY_CATEGORY_REGULATION_MESSAGE ? regulationText : "";
  const regulationCheckKey = JSON.stringify([formName.trim(), formBody.trim(), formDueDate, formCategoryId, regulation]);
  const regulationBlockedReason = !formCategoryId
    ? "申請パターンを選ぶと、規程に沿っているかをAIが確認できます。"
    : !regulation
      ? "このパターンには規程が未設定のため、AIの規程確認は使えません。"
      : !formBody.trim()
        ? "本文を入力すると、規程に沿っているかをAIが確認できます。"
        : null;

  const handleCheckRegulation = () => {
    if (regulationBlockedReason) return;
    const key = regulationCheckKey;
    checkRegulation.mutate(
      { title: formName, body: formBody, dueDate: formDueDate, regulation },
      {
        onSuccess: (view) => setRegulationCheck({ key, view }),
        onError: (error) =>
          toast.error(getOperationErrorMessage(error, "規程の確認に失敗しました。入力はそのまま残っています。")),
      },
    );
  };

  const handleReturnToDraft = (application: Application) => {
    if (
      !canReturnApplicationToDraft({
        application,
        currentSystemUserId: systemUserId,
      })
    ) {
      toast.error("この申請は下書きに戻せません");
      return;
    }
    updateApplication.mutate(
      {
        id: application.ds_applicationid,
        ds_stage: ApplicationStage.Draft,
        ds_submittedat: null,
      },
      {
        onSuccess: () => toast.success("申請を下書きに戻しました"),
        onError: (error) =>
          toast.error(
            getOperationErrorMessage(error, "下書きへの戻しに失敗しました。"),
          ),
      },
    );
  };

  const handleDelete = () => {
    if (!applicationToDelete) return;
    deleteApplication.mutate(applicationToDelete.ds_applicationid, {
      onSuccess: () => {
        toast.success("申請を削除しました");
        setApplicationToDelete(null);
      },
      onError: (error) =>
        toast.error(
          getOperationErrorMessage(error, "申請の削除に失敗しました。"),
        ),
    });
  };

  const isSaving =
    createApplication.isPending ||
    updateApplication.isPending ||
    saveDraft.isPending ||
    confirmFinalSubmit.isPending ||
    checkRegulation.isPending;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">申請リスト</h2>
          <p className="text-sm text-muted-foreground">
            {listScope === "mine"
              ? "自分が起票した申請を確認できます。"
              : "自分が閲覧できる申請をまとめて確認します。編集や削除は自分が起票した申請だけで行えます。"}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div
            className="inline-flex w-fit rounded-md border p-1"
            role="group"
            aria-label="申請の表示範囲"
          >
            <Button
              type="button"
              size="sm"
              variant={listScope === "mine" ? "default" : "ghost"}
              aria-pressed={listScope === "mine"}
              onClick={() => setListScope("mine")}
            >
              自分
            </Button>
            <Button
              type="button"
              size="sm"
              variant={listScope === "all" ? "default" : "ghost"}
              aria-pressed={listScope === "all"}
              onClick={() => setListScope("all")}
            >
              全体
            </Button>
          </div>
          <Button onClick={openCreate} disabled={!canCreate || creation.isFetching}>
            <Plus className="mr-2 h-4 w-4" />
            申請を作成
          </Button>
        </div>
      </div>

      {!canCreate && (
        <p role="status" className="text-sm text-muted-foreground">
          {creation.isFetching ? "申請の作成権限を確認しています。"
            : creation.isError || !systemUserId
              ? "作成権限を確認できません。ページを再読み込みしてください。"
              : "申請の作成権限がありません。起票が必要な場合は管理者に申請者ロールを依頼してください。"}
        </p>
      )}
      <ListTable
        data={applicationRows as ApplicationRow[]}
        columns={columns}
        title="申請一覧"
        searchable
        searchPlaceholder="タイトル・本文・申請者・判断者で検索..."
        searchKeys={["ds_name", "ds_body", "applicantName", "deciderName"]}
        filters={[
          {
            key: "ds_stage",
            label: "ステージ",
            options: filterStageOptions,
          },
        ]}
        emptyMessage={
          listScope === "mine"
            ? "起票した申請はまだありません"
            : "閲覧できる申請はまだありません"
        }
        onRowClick={(row) => navigate(`/applications/${row.ds_applicationid}`)}
      />

      <FormModal
        open={isFormOpen}
        onOpenChange={(open) => {
          if (open || discardOpen) return;
          const action = closeAction(isSaving, initial, current);
          if (action === "wait") return;
          if (action === "confirm") return setDiscardOpen(true);
          setIsFormOpen(false);
          resetForm();
        }}
        title={editingApplication ? "申請を編集" : "申請を作成"}
        description="* 必須"
        maxWidth="3xl"
        waitState={{
          visible: checkRegulation.isPending,
          title: "規程との照合をしています ✨",
          description: "入力した内容を、選んだパターンの規程と照らし合わせています。このままお待ちください。",
        }}
        onSave={handleSave}
        saveLabel={formStage === ApplicationStage.Submitted ? "提出" : "下書き保存"}
        isSaving={isSaving}
        saveDisabled={!!issue || (!editingApplication && !canCreate)}
      >
        <div className="space-y-6 [&_.astryx-selector]:min-h-12 [&_.astryx-selector_button]:text-[16px]! [&_.astryx-selector_span]:text-[16px]!">
          <div className={groupForm ? "grid gap-4 sm:grid-cols-2" : ""}>
          {groupForm && <GroupPicker groups={approvalGroups} categories={categories} value={groupId}
            onChange={id => {
              if (groupId === id) return;
              setGroupId(id);
              const options = eligiblePatterns(categories,id);
              setFormCategoryId(options.length === 1 ? options[0].ds_categoryid : "");
              const defaultDecider = approvalGroups.find(g => g.ds_approvalgroupid === id)?._ds_deciderid_value ?? "";
              // The group's default decider cannot judge their own application.
              setFormDeciderId(defaultDecider === formAuthorId ? "" : defaultDecider);
              setIsRegulationDialogOpen(false);
            }} />}

            <div className="min-w-0 space-y-2">
              <Label>
                {groupForm ? "申請パターン" : "カテゴリ"}
                {shouldRequireCategoryForSubmission(categories) && (
                  <span className="ml-1 text-xs font-normal text-muted-foreground">
                    *
                  </span>
                )}
              </Label>
              <Combobox
                options={categoryOptions}
                accessibleLabel={shouldRequireCategoryForSubmission(categories) ? (groupForm ? "申請パターン（必須）" : "カテゴリ（必須）") : undefined}
                value={formCategoryId}
                onValueChange={(value) => {
                  setFormCategoryId(value);
                  setIsRegulationDialogOpen(false);
                }}
                placeholder={groupForm ? "申請パターンを選択" : "カテゴリを選択"}
                searchPlaceholder="カテゴリを検索"
              />
              {groupForm && formCategoryId && !selectedCategoryRegulationInfo && (
                <p className="text-xs text-muted-foreground">規程未設定</p>
              )}
              {selectedCategoryRegulationInfo && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 justify-start gap-2 text-muted-foreground"
                  onClick={() => setIsRegulationDialogOpen(true)}
                >
                  <Info className="h-4 w-4" aria-hidden="true" />
                  レギュレーションを確認
                </Button>
              )}
            </div>
          </div>

          <FormSection title="基本情報">
            <div className="space-y-2">
              <Label htmlFor="application-title">
                タイトル
                <span className="ml-1 text-xs font-normal text-muted-foreground">
                  *
                </span>
              </Label>
              <Input
                id="application-title"
                aria-required="true"
                value={formName}
                onChange={(event) => setFormName(event.target.value)}
                placeholder="例: 顧客向け提案条件の承認依頼"
              />
            </div>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="application-body">
                  申請本文
                  <span className="ml-1 text-xs font-normal text-muted-foreground">
                    *
                  </span>
                </Label>
                {canInsertTemplate(formBody, applicationTemplate) && (
                  <Button
                    type="button"
                    variant="link"
                    className="h-auto p-0 text-xs"
                    onClick={() =>
                      setFormBody(
                        appendTemplateToBody(formBody, applicationTemplate),
                      )
                    }
                  >
                    このカテゴリのテンプレートを挿入
                  </Button>
                )}
              </div>
              <Textarea
                id="application-body"
                aria-required="true"
                value={formBody}
                onChange={(event) => setFormBody(event.target.value)}
                rows={7}
                placeholder={bodyPlaceholder}
              />
            </div>
          </FormSection>

          <RegulationCheckPanel
            blockedReason={regulationBlockedReason}
            isPending={checkRegulation.isPending}
            result={regulationCheck?.view ?? null}
            isStale={Boolean(regulationCheck) && regulationCheck?.key !== regulationCheckKey}
            onCheck={handleCheckRegulation}
          />

          {!editingApplication && !canCreate && <p role="alert">作成権限を確認できないため保存できません。入力内容を控え、管理者にご相談ください。</p>}
          <FormSection title="担当と期限">
            <FormColumns columns={2}>
              <div className="space-y-2">
                <Label>判断者{(groupForm || formStage === ApplicationStage.Submitted) && " *"}</Label>
                <Combobox
                  accessibleLabel={groupForm || formStage === ApplicationStage.Submitted ? "判断者（必須）" : "判断者"}
                  disabled={groupForm && (!groupId || !userOptions.length)}
                  options={userOptions}
                  value={formDeciderId}
                  onValueChange={setFormDeciderId}
                  placeholder="判断者を選択"
                  searchPlaceholder="ユーザーを検索"
                />
                {issue && <p role="status" className="text-sm text-destructive">{issue}</p>}
              </div>
              <div className="space-y-2">
                <Label htmlFor="application-due-date">希望期限</Label>
                <Input
                  id="application-due-date"
                  type="date"
                  value={formDueDate}
                  onChange={(event) => setFormDueDate(event.target.value)}
                />
              </div>
            </FormColumns>
            <div className="space-y-2">
              <Label>保存方法</Label>
              <div className="grid grid-cols-2 gap-2 sm:max-w-sm">
                {applicantStageOptions.map((stage) => (
                  <label
                    key={stage.value}
                    className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm hover:bg-muted/50"
                  >
                    <input
                      type="radio"
                      name="application-stage"
                      value={stage.value}
                      checked={formStage === Number(stage.value)}
                      onChange={() =>
                        setFormStage(
                          Number(stage.value) as ApplicationStageValue,
                        )
                      }
                      className="h-4 w-4 accent-primary"
                    />
                    <span>{Number(stage.value) === ApplicationStage.Submitted ? "提出する" : stage.label}</span>
                  </label>
                ))}
              </div>
            </div>
          </FormSection>

        </div>
      </FormModal>

      <Dialog
        open={isRegulationDialogOpen && Boolean(selectedCategoryRegulationInfo)}
        onOpenChange={setIsRegulationDialogOpen}
      >
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>カテゴリ別レギュレーション</DialogTitle>
            <DialogDescription>
              {selectedCategoryRegulationInfo?.categoryName}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[55vh] overflow-y-auto rounded-md border bg-muted/20 p-4 text-sm leading-7 whitespace-pre-wrap">
            {selectedCategoryRegulationInfo?.regulationText}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsRegulationDialogOpen(false)}
            >
              閉じる
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={discardOpen}
        onOpenChange={setDiscardOpen}
        title="入力内容を破棄しますか？"
        description="保存していない変更は失われます。"
        cancelLabel="入力に戻る"
        confirmLabel="破棄する"
        variant="destructive"
        onConfirm={() => {
          setIsFormOpen(false);
          resetForm();
        }}
      />
      <ConfirmDialog
        open={Boolean(applicationToDelete)}
        onOpenChange={(open) => {
          if (!open) setApplicationToDelete(null);
        }}
        title="申請を削除しますか？"
        description={
          applicationToDelete
            ? `「${applicationToDelete.ds_name}」を削除します。この操作は取り消せません。`
            : "申請を削除します。"
        }
        confirmLabel="削除"
        variant="destructive"
        onConfirm={handleDelete}
      />

    </div>
  );
}
