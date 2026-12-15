import { GroupPicker } from "@/components/group-picker";
import { groupsEnabled, eligiblePatterns, validateRoute } from "@/lib/approval-groups";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Info, Pencil, Plus, RotateCcw, Sparkles, Trash2 } from "lucide-react";

import { FormColumns, FormModal, FormSection } from "@/components/form-modal";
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
  useDeciders,
  useDeleteApplication,
  useDecisionOptions,
  useDecisions,
  useConfirmFinalSubmit,
  useKeepDraftAfterAiCheck,
  useRunAiPreCheck,
  useSaveDraftForAiCheck,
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
  getAiCheckWaitState,
  getAiResultDialogConfig,
  getApplicationBodyPlaceholder,
  getApplicationDecisionDetailPath,
  getSelectedCategoryRegulationInfo,
  buildLatestDecisionOptionNameLookup,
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
import { useNotification } from "@/hooks/use-notification";

type ApplicationRow = Application & Record<string, unknown>;
type AiResultDialogState = {
  recommendation?: string;
  applicationId: string;
  description: string;
  mode: "draft" | "submit";
};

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
  const createApplication = useCreateApplication();
  const updateApplication = useUpdateApplication();
  const deleteApplication = useDeleteApplication();
  const saveDraftForAiCheck = useSaveDraftForAiCheck();
  const runAiPreCheck = useRunAiPreCheck();
  const confirmFinalSubmit = useConfirmFinalSubmit();
  const keepDraftAfterAiCheck = useKeepDraftAfterAiCheck();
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
  const groupForm = groupsEnabled && (!editingApplication || !!editingApplication._ds_approvalgroupid_value);
  const group = approvalGroups.find(g => g.ds_approvalgroupid === groupId);
  const [formCategoryId, setFormCategoryId] = useState("");
  const [formDeciderId, setFormDeciderId] = useState("");
  const [formDueDate, setFormDueDate] = useState("");
  const [formStage, setFormStage] = useState<ApplicationStageValue>(
    ApplicationStage.Draft,
  );
  const [aiResultDialog, setAiResultDialog] =
    useState<AiResultDialogState | null>(null);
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
      ...(groupsEnabled ? { render: (item: ApplicationRow) => {
        const destination = approvalGroups.find(g => g.ds_approvalgroupid === item._ds_approvalgroupid_value);
        return <>{item.ds_name}{destination && <div className="text-sm text-muted-foreground">{destination.ds_name}</div>}</>;
      } } : {}) },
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
  const aiResultDialogConfig = aiResultDialog
    ? getAiResultDialogConfig(aiResultDialog.mode)
    : null;
  const formAuthorId = editingApplication?._createdby_value ?? systemUserId;
  const userOptions = (groupForm
    ? users.filter(u => group?.approverIds.includes(u.systemuserid) && u.systemuserid !== formAuthorId)
    : deciders)
    .filter((user) => Boolean(user.azureactivedirectoryobjectid?.trim()))
    .map((user) => ({
      value: user.systemuserid,
      label: user.fullname || user.internalemailaddress || "名前なし",
    }));

  const resetForm = () => {
    setEditingApplication(null);
    setGroupId("");
    setFormName("");
    setFormBody("");
    setFormCategoryId("");
    setFormDeciderId("");
    setFormDueDate("");
    setFormStage(ApplicationStage.Draft);
    setIsRegulationDialogOpen(false);
  };

  const openCreate = () => {
    resetForm();
    setIsFormOpen(true);
  };

  const openEdit = (application: Application) => {
    setEditingApplication(application);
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

  const handleDraftAiPreCheck = () => {
    if (!validateForm(ApplicationStage.Draft)) return;
    saveDraftForAiCheck.mutate(
      {
        id: editingApplication?.ds_applicationid,
        ...buildFormPayload(ApplicationStage.Draft),
      },
      {
        onSuccess: (savedApplication) => {
          setEditingApplication(savedApplication);
          setFormStage(ApplicationStage.Draft);
          runAiPreCheck.mutate(savedApplication.ds_applicationid, {
            onSuccess: (applicationWithAi) => {
              setAiResultDialog({
                applicationId: savedApplication.ds_applicationid,
                mode: "draft",
                recommendation: applicationWithAi.ds_aidecisionoptiontext?.trim(),
                description:
                  applicationWithAi.ds_aidecisioncomment ||
                  applicationWithAi.ds_aiapplicationsummary ||
                  "AI判断結果を確認しました。",
              });
              setIsFormOpen(false);
            },
            onError: (error) =>
              toast.error(
                getOperationErrorMessage(
                  error,
                  "AI事前確認に失敗しました。下書きのまま再試行できます。",
                ),
              ),
          });
        },
        onError: (error) =>
          toast.error(
            getOperationErrorMessage(
              error,
              "AI事前確認用の下書き保存に失敗しました。",
            ),
          ),
      },
    );
  };

  const handleSave = () => {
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
      saveDraftForAiCheck.mutate(
        { id: editingApplication?.ds_applicationid, ...payload },
        {
          onSuccess: (savedApplication) => {
            setEditingApplication(savedApplication);
            runAiPreCheck.mutate(savedApplication.ds_applicationid, {
              onSuccess: (applicationWithAi) => {
                setAiResultDialog({
                  applicationId: savedApplication.ds_applicationid,
                  mode: "submit",
                  recommendation: applicationWithAi.ds_aidecisionoptiontext?.trim(),
                  description:
                    applicationWithAi.ds_aidecisioncomment ||
                    applicationWithAi.ds_aiapplicationsummary ||
                    "AI判断結果を確認しました。",
                });
                setIsFormOpen(false);
              },
              onError: (error) =>
                toast.error(
                  getOperationErrorMessage(
                    error,
                    "AI判断の取得に失敗しました。申請は下書きのままです。",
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

  const handleConfirmFinalSubmit = () => {
    if (!aiResultDialog) return;
    confirmFinalSubmit.mutate(aiResultDialog.applicationId, {
      onSuccess: () => {
        toast.success("申請を提出しました");
        setAiResultDialog(null);
        resetForm();
      },
      onError: (error) =>
        toast.error(getOperationErrorMessage(error, "本提出に失敗しました。")),
    });
  };

  const handleKeepDraftAfterAiCheck = () => {
    if (!aiResultDialog) return;
    keepDraftAfterAiCheck.mutate(aiResultDialog.applicationId, {
      onSuccess: () => {
        toast.success("申請を下書きのまま保持しました");
        setAiResultDialog(null);
        resetForm();
      },
      onError: (error) =>
        toast.error(
          getOperationErrorMessage(
            error,
            "下書き維持の保存に失敗しました。",
          ),
        ),
    });
  };

  const handleCloseDraftAiResult = () => {
    setAiResultDialog(null);
    resetForm();
  };

  const handleOpenAiResultDetail = () => {
    const detailPath = getApplicationDecisionDetailPath(
      aiResultDialog?.applicationId,
    );
    if (!detailPath) return;
    setAiResultDialog(null);
    resetForm();
    navigate(detailPath);
  };

  const isSaving =
    createApplication.isPending ||
    updateApplication.isPending ||
    saveDraftForAiCheck.isPending ||
    runAiPreCheck.isPending ||
    confirmFinalSubmit.isPending ||
    keepDraftAfterAiCheck.isPending;
  const aiCheckWaitState = getAiCheckWaitState(
    saveDraftForAiCheck.isPending || runAiPreCheck.isPending,
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">申請リスト</h2>
          <p className="text-sm text-muted-foreground">
            {listScope === "mine"
              ? "自分が起票した申請の作成、確認、関連資料の追加をここから始めます。"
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
          <Button onClick={openCreate}>
            <Plus className="mr-2 h-4 w-4" />
            申請を作成
          </Button>
        </div>
      </div>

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
          setIsFormOpen(open);
          if (!open) resetForm();
        }}
        title={editingApplication ? "申請を編集" : "申請を作成"}
        waitState={aiCheckWaitState}
        maxWidth="3xl"
        onSave={handleSave}
        saveLabel={formStage === ApplicationStage.Submitted ? "AI判断を確認" : "下書き保存"}
        isSaving={isSaving}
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
                    ・必須
                  </span>
                )}
              </Label>
              <Combobox
                options={categoryOptions}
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
                  ・必須
                </span>
              </Label>
              <Input
                id="application-title"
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
                    ・必須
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
                value={formBody}
                onChange={(event) => setFormBody(event.target.value)}
                rows={7}
                placeholder={bodyPlaceholder}
              />
            </div>
          </FormSection>

          <FormSection title="担当と期限">
            <FormColumns columns={2}>
              <div className="space-y-2">
                <Label>判断者</Label>
                <Combobox
                  options={userOptions}
                  value={formDeciderId}
                  onValueChange={setFormDeciderId}
                  placeholder="判断者を選択"
                  searchPlaceholder="ユーザーを検索"
                />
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

          <div className="flex flex-col gap-2 rounded-md border bg-muted/20 p-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted-foreground">
              {formStage === ApplicationStage.Submitted
                ? "AI判断を確認した後に、本提出するか選べます。"
                : "下書きを保存して、AIに申請内容を確認してもらえます。"}
            </p>
            {formStage !== ApplicationStage.Submitted && <Button
              type="button"
              variant="outline"
              onClick={handleDraftAiPreCheck}
              disabled={isSaving}
            >
              <Sparkles className="mr-1.5 h-4 w-4" aria-hidden="true" />
              AI事前確認
            </Button>}
          </div>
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

      <Dialog
        open={Boolean(aiResultDialog)}
        onOpenChange={(open) => {
          if (!open && aiResultDialog?.mode === "draft") {
            handleCloseDraftAiResult();
          }
        }}
      >
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto" showCloseButton={aiResultDialog?.mode !== "submit"}>
          <DialogHeader>
            <DialogTitle>{aiResultDialogConfig?.title}</DialogTitle>
            <DialogDescription>
              {aiResultDialog?.mode === "submit" ? "まだ提出されていません。内容を確認して本提出してください。" : "下書きに結果を保存しました。"}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 rounded-lg border bg-muted/20 p-4">
            <div className="flex flex-wrap items-center gap-3 font-semibold">
              <Sparkles className="size-5 text-primary" aria-hidden="true" />
              AIの推奨判断
              <span className="rounded-md bg-primary/10 px-3 py-1 text-primary">{aiResultDialog?.recommendation || "推奨なし"}</span>
            </div>
            <p className="whitespace-pre-wrap break-words leading-7">{aiResultDialog?.description}</p>
          </div>
          <DialogFooter className="gap-2 sm:justify-between [&_button]:min-h-11">
            <Button
              type="button"
              variant="outline"
              onClick={handleOpenAiResultDetail}
            >
              根拠・リスクを見る
            </Button>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              {aiResultDialogConfig?.showKeepDraft && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleKeepDraftAfterAiCheck}
                  disabled={isSaving}
                >
                  下書き維持
                </Button>
              )}
              <Button
                type="button"
                onClick={
                  aiResultDialogConfig?.showFinalSubmit
                    ? handleConfirmFinalSubmit
                    : handleCloseDraftAiResult
                }
                disabled={isSaving}
              >
                {aiResultDialogConfig?.primaryLabel}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
