import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  MessageSquarePlus,
  Plus,
  Printer,
  Sparkles,
  Trash2,
  UserRoundCog,
  UserPlus,
} from "lucide-react";

import { FormModal, FormSection } from "@/components/form-modal";
import { ResourceFormModal } from "@/components/resource-form-modal";
import { OperationWaitOverlay } from "@/components/operation-wait-overlay";
import { StageBadge } from "@/components/stage-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Combobox } from "@/components/ui/combobox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  useAddParticipantWithMention,
  useApplication,
  useDecisionFlowData,
  useApplications,
  useCategories,
  queryKeys,
  useCreateDecision,
  useCreateMention,
  useCreateMessage,
  useCurrentSystemUser,
  useDeciders,
  useDelegationHistories,
  useDeleteParticipant,
  useDecisionOptions,
  useDecisions,
  useMentionsByMessage,
  useMessages,
  useIsAdmin,
  useIsApplicant,
  useIsDecider,
  useParticipants,
  useGenerateAiDecision,
  useRequestApplicationDelegation,
  useResources,
  useSystemUsers,
} from "@/hooks/use-decisionflow";
import {
  MessageKind,
  participantRoleLabels,
  type Participant,
} from "@/types/decisionflow";
import {
  canDecideApplication,
  canReassignApplication,
  DECISION_REFLECTION_POLL_MS,
  DECISION_REFLECTION_TIMEOUT_MS,
  getAiCheckWaitState,
  getDecisionNextApplicationStage,
  getDecisionReflectionWaitState,
  isDecisionHidingApplicationFromDecider,
  isDecisionReflectedOnApplication,
  resolveDecisionReflectionPhase,
  isApplicationReturnedForRevision,
  getParticipantDeleteWaitState,
  normalizeApplicationStage,
  normalizeGuid,
  validateMentionInput,
} from "@/lib/decisionflow-utils";
import {
  formatAiDecisionUpdatedAt,
  parseAiDecisionBasis,
} from "@/lib/ai-decision";
import { latestAiDecision, toAiDecisionView } from "@/lib/ai-decision-input";
import {
  buildApplicationTimeline,
  summarizeApplicationTimeline,
  TIMELINE_STALLED_THRESHOLD_DAYS,
  type TimelineEvent,
  type TimelineEventType,
} from "@/lib/application-timeline";
import {
  buildDecisionRecord,
  formatDecisionRecordPrintedAt,
  isDecisionRecordFinal,
} from "@/lib/decision-record";
import {
  buildDeciderQueueColumns,
  buildPostDecisionTarget,
  getQueueNavigation,
  parseQueueContext,
  type PostDecisionTarget,
} from "@/lib/queue-sequence";
import {
  buildApplicationDetailParams,
  buildQueueSiblingPath,
  getQueueShortcutDirection,
  isEditableElement,
  OPEN_OVERLAY_SELECTOR,
  parseApplicationDetailTab,
  toApplicationDetailTab,
} from "@/lib/application-detail-url";
import {
  buildLatestDecisionOptionNameLookup,
  canManageApplicationResources,
} from "@/lib/decisionflow-utils";
import { useDecisionDraft } from "@/hooks/use-decision-draft";
import { getOperationErrorMessage } from "@/lib/operation-error";
import { useNotification } from "@/hooks/use-notification";
import { getApprovalAccess, getCommentRecipients } from "@/lib/approval-access";
import { ApplicationStage, ParticipantRole } from "@/types/decisionflow";

const timelineDotClassName: Record<TimelineEventType, string> = {
  created: "bg-slate-400",
  submitted: "bg-sky-500",
  "ai-decision": "bg-violet-500",
  participant: "bg-amber-500",
  resource: "bg-teal-500",
  message: "bg-slate-300",
  decision: "bg-emerald-500",
  delegation: "bg-indigo-500",
};

/**
 * 担当変更の「変更前 → 変更先」。
 *
 * **変更前担当が欠けることがあるので、欠けたものは書かない。**
 * 欠落の意味は履歴がいつ書かれたかで変わり、**画面からは区別できない**。
 *
 * - 2026-08-14 の変更より前の拒否履歴: フローが `ds_previousdeciderid` を一切書いていない。
 *   担当は実在したのに**未記録**（`scripts/deploy_delegation_flow.py` の旧 `include_previous_decider=False`）
 * - それ以降の拒否履歴: 既知なら書く。欠けているのは**本当に担当が未割当**だったケース
 *   （検証条件3が偽＝`If_previous_decider_is_known` の else 側）
 *
 * どちらも「未割当 →」と書けば誤読を生む（前者は嘘、後者も矢印が変更の発生を示唆する）ため、
 * **分からないものは書かず `変更先:` だけを出す**。この方針は両方の時代に対して正しい。
 */
function renderDelegationChange(
  delegation: NonNullable<TimelineEvent["delegation"]>,
  userMap: Map<string, string>,
) {
  const previousName =
    delegation.previousUserId && userMap.get(delegation.previousUserId);
  const newName = delegation.newUserId && userMap.get(delegation.newUserId);
  if (!newName && !previousName) return null;

  return (
    <p className="mt-1 text-sm text-muted-foreground">
      {previousName && newName
        ? `${previousName} → ${newName}`
        : `変更先: ${newName || previousName}`}
    </p>
  );
}

export default function ApplicationDetailPage() {
  const toast = useNotification();
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: application, isLoading: isApplicationLoading } =
    useApplication(id);
  const { data: categories = [] } = useCategories();
  const { data: users = [] } = useSystemUsers();
  const { data: deciders = [] } = useDeciders();
  const { data: isAdmin = false } = useIsAdmin();
  const { data: messages = [] } = useMessages(id);
  const { data: mentionsByMessage } = useMentionsByMessage(id);
  const { data: resources = [] } = useResources(id);
  const { data: participants = [] } = useParticipants(id);
  const { data: decisions = [] } = useDecisions(id);
  const { data: delegationHistories } = useDelegationHistories(id);
  const { data: isDecider = false } = useIsDecider();
  const { data: isApplicant = false } = useIsApplicant();
  const { systemUserId, isLoading: isIdentityLoading } = useCurrentSystemUser();
  const { data: flowData } = useDecisionFlowData();
  const groupId = normalizeGuid(application?._ds_approvalgroupid_value);
  const group = groupId
    ? flowData?.approvalGroups?.find(item => normalizeGuid(item.ds_approvalgroupid) === groupId)
    : undefined;
  const accessInput = useMemo(() => application && groupId ? {
    application, participants, currentSystemUserId: systemUserId, approverIds: group?.approverIds ?? [], isAdmin,
  } : undefined, [application, groupId, group, participants, systemUserId, isAdmin]);
  const access = accessInput && getApprovalAccess(accessInput);
  const canManagePeople = access?.canManageParticipants ?? true;
  const canManageResources = access?.canAddResource ?? canManageApplicationResources({
    isAdmin,
    isApplicant,
  });
  /**
   * ロール表（`scripts/setup_security_roles.py`）で `ds_delegationhistory` を読めるのは
   * `ds_Decider` と `ds_Admin` だけ。読めない利用者に取得失敗を出さないのは体裁の話ではない。
   *
   * SDK は失敗を `new Error("<friendly>: <message>")` に潰し、**HTTPステータスを捨てる**
   * （`@microsoft/power-apps` の `createErrorResponse`）。つまり `denied` の判定は
   * メッセージ本文頼みで、Dataverse が privilege 名を含まない文言を返せば `failed` に倒れる。
   * そのとき申請者の全画面に恒久的な偽の警告が出てしまう。このゲートがその失敗モードを消す。
   */
  const canReadDelegationHistory = isDecider || isAdmin;
  const { data: decisionOptions = [] } = useDecisionOptions();
  const createMessage = useCreateMessage();
  const createMention = useCreateMention();
  const createDecision = useCreateDecision();
  const queryClient = useQueryClient();
  const addParticipant = useAddParticipantWithMention();
  const deleteParticipant = useDeleteParticipant();
  const generateAi = useGenerateAiDecision();
  const requestDelegation = useRequestApplicationDelegation();
  const [messageBody, setMessageBody] = useState("");
  const [mentionTargetUserId, setMentionTargetUserId] = useState("");
  const [decisionOptionId, setDecisionOptionId] = useState("");
  const decisionDraft = useDecisionDraft({ systemUserId, applicationId: id });
  const rationale = decisionDraft.text;
  const [isParticipantFormOpen, setIsParticipantFormOpen] = useState(false);
  const [isResourceFormOpen, setIsResourceFormOpen] = useState(false);
  const [participantUserId, setParticipantUserId] = useState("");
  const [participantToDelete, setParticipantToDelete] =
    useState<Participant | null>(null);
  const [isDelegationFormOpen, setIsDelegationFormOpen] = useState(false);
  const [requestedDeciderId, setRequestedDeciderId] = useState("");
  /**
   * 判断確定の直後だけ出す「次の申請へ」。確定すると申請が列から出て前後移動が
   * 消えるため、確定前に捕まえた行き先をここに置く。
   */
  const [postDecisionTarget, setPostDecisionTarget] =
    useState<PostDecisionTarget | null>(null);
  /**
   * 判断確定後、サーバ側の反映を待っている間の状態。
   *
   * ステージ更新は `Decision_OnCreated` が行うので反映は非同期になる。
   * **検知できるまで `postDecisionTarget` を立てない。** 立ててしまうと、
   * まだ列に残っている＝`queueNavigation.position` が非 null なので、
   * 「次の申請へ」の表示条件（`!queueNavigation?.position`）が偽のままになり、
   * 前後移動も導線もどちらも出ない中途半端な状態になる。
   */
  const [decisionReflection, setDecisionReflection] = useState<{
    expectedStage: number;
    target: PostDecisionTarget | null;
    startedAt: number;
  } | null>(null);
  /**
   * 反映待ちの再評価を進めるためのカウンタ。
   *
   * **これが無いと1回で止まる。** 再取得してもステージが変わらなければ
   * 依存配列の値は同じままなので effect が再実行されず、次のポーリングも
   * 打ち切り判定も永久に来ない。
   */
  const [reflectionTick, setReflectionTick] = useState(0);
  const tabValue = parseApplicationDetailTab(searchParams);

  const categoryMap = useMemo(
    () => new Map(categories.map((item) => [item.ds_categoryid, item])),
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
  const participantUserIds = useMemo(
    () => new Set(participants.map((item) => item._ds_userid_value)),
    [participants],
  );
  const mentionTargetUserIds = useMemo(() => {
    if (accessInput) {
      return new Set(getCommentRecipients(accessInput, accessInput.approverIds));
    }
    const userIds = new Set<string>();
    const creatorId = normalizeGuid(application?._createdby_value);
    const deciderId = normalizeGuid(application?._ds_deciderid_value);
    if (creatorId) userIds.add(creatorId);
    if (application?._ds_deciderid_value) {
      userIds.add(deciderId ?? application._ds_deciderid_value);
    }
    participants.forEach((participant) => {
      const participantUserId = normalizeGuid(participant._ds_userid_value);
      if (participantUserId) userIds.add(participantUserId);
    });
    return userIds;
  }, [
    accessInput,
    application?._createdby_value,
    application?._ds_deciderid_value,
    participants,
  ]);
  const availableUserOptions = users
    .filter(
      (user) =>
        !participantUserIds.has(user.systemuserid) &&
        Boolean(user.azureactivedirectoryobjectid?.trim()),
    )
    .map((user) => ({
      value: user.systemuserid,
      label: user.fullname || user.internalemailaddress || "名前なし",
    }));
  const mentionTargetOptions = users
    .filter(
      (user) =>
        normalizeGuid(user.systemuserid) !== normalizeGuid(systemUserId) &&
        Boolean(normalizeGuid(user.systemuserid)) &&
        Boolean(user.azureactivedirectoryobjectid?.trim()) &&
        mentionTargetUserIds.has(normalizeGuid(user.systemuserid) ?? ""),
    )
    .map((user) => ({
      value: user.systemuserid,
      label: user.fullname || user.internalemailaddress || "名前なし",
    }));
  const delegationDeciderOptions = (accessInput ? users : deciders)
    .filter(user => !accessInput || (accessInput.approverIds.some(
      approver => normalizeGuid(approver) === normalizeGuid(user.systemuserid),
    ) && normalizeGuid(user.systemuserid) !== normalizeGuid(application?._createdby_value)))
    .filter(
      (user) =>
        normalizeGuid(user.systemuserid) !==
        normalizeGuid(application?._ds_deciderid_value),
    )
    .map((user) => ({
      value: user.systemuserid,
      label: user.fullname || user.internalemailaddress || "名前なし",
    }));
  const decisionOptionMap = useMemo(
    () =>
      new Map(
        decisionOptions.map((option) => [
          option.ds_decisionoptionid,
          option.ds_name,
        ]),
      ),
    [decisionOptions],
  );

  const timelineEvents = useMemo(
    () =>
      application
        ? buildApplicationTimeline({
            application,
            messages,
            participants,
            resources,
            decisions,
            decisionOptions,
            delegationHistories:
              delegationHistories?.status === "ok"
                ? delegationHistories.histories
                : [],
          })
        : [],
    [
      application,
      messages,
      participants,
      resources,
      decisions,
      decisionOptions,
      delegationHistories,
    ],
  );
  /**
   * 判断キューから開いたときだけ「前/次」を出す。申請リストや横断検索から開いた申請は
   * 利用者が並びを選んでいないので出さない。
   */
  const { data: allApplications = [] } = useApplications();
  const { data: allDecisions = [] } = useDecisions();
  // 毎レンダーで新しいオブジェクトを作らない。下の useMemo が無駄に再計算される。
  const queueContext = useMemo(
    () => parseQueueContext(searchParams),
    [searchParams],
  );
  const queueNavigation = useMemo(() => {
    if (!queueContext) return null;
    const columns = buildDeciderQueueColumns({
      applications: allApplications,
      currentSystemUserId: systemUserId,
      categoryFilter: queueContext.categoryFilter,
      sortMode: queueContext.sortMode,
      getLatestDecisionOptionName: buildLatestDecisionOptionNameLookup(
        allDecisions,
        decisionOptions,
      ),
    });
    return getQueueNavigation(columns.get(queueContext.column) ?? [], id);
  }, [
    queueContext,
    allApplications,
    allDecisions,
    decisionOptions,
    systemUserId,
    id,
  ]);

  const goToQueueSibling = useCallback(
    (applicationId: string) => {
      if (!queueContext) return;
      // 今見ているタブを保つ。保たないと申請ごとに判断タブを押し直すことになる。
      navigate(
        buildQueueSiblingPath({ applicationId, tab: tabValue, queueContext }),
      );
    },
    [navigate, queueContext, tabValue],
  );

  /**
   * **申請が変わったら「次の申請へ」を消す。** この画面はルートが同じまま `id` だけ
   * 変わるので再マウントされず、放っておくと前の申請の行き先が次の画面に残る。
   * （モーダルの持ち越しと同じ罠。`getQueueShortcutDirection` のコメント参照）
   */
  useEffect(() => {
    setPostDecisionTarget(null);
  }, [id]);

  /**
   * 前後移動では**ルートが同じまま `id` だけ変わり、再マウントされない**。
   * 開いたままのモーダルが次の申請へ持ち越されると、**別の申請に資料が付く**。
   * C5 第2段で同じ形の穴を塞いだのと同じ理由（開発メモ（非公開））。
   */
  useEffect(() => {
    setIsResourceFormOpen(false);
    // Keep unsent messages, recipients, and membership changes scoped to one application.
    setMessageBody("");
    setMentionTargetUserId("");
    setIsParticipantFormOpen(false);
    setParticipantUserId("");
    setParticipantToDelete(null);
    setIsDelegationFormOpen(false);
    setRequestedDeciderId("");
  }, [id]);

  /**
   * `[` / `]` で前後の申請へ送る。まとめて読み切るときにマウスへ戻らないため。
   * 発火してよいかの判定は `getQueueShortcutDirection` が持つ（入力中・IME 変換中・
   * 修飾キー付きは全部見送る）。
   */
  useEffect(() => {
    if (!queueNavigation?.position) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const direction = getQueueShortcutDirection({
        key: event.key,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        isComposing: event.isComposing,
        isEditableTarget: isEditableElement(event.target),
        isOverlayOpen: Boolean(
          document.querySelector(OPEN_OVERLAY_SELECTOR),
        ),
      });
      if (!direction) return;

      const targetId =
        direction === "previous"
          ? queueNavigation.previousId
          : queueNavigation.nextId;
      if (!targetId) return;

      event.preventDefault();
      goToQueueSibling(targetId);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [queueNavigation, goToQueueSibling]);

  const timelineSummary = useMemo(
    () =>
      summarizeApplicationTimeline({
        events: timelineEvents,
        stage: application?.ds_stage,
        now: new Date(),
      }),
    [timelineEvents, application?.ds_stage],
  );

  /**
   * 判断確定後の反映待ち。**待っている間だけ**再取得する。
   *
   * `useDecisionFlowData` は全画面が共有する単一クエリなので、ここに恒久的な
   * `refetchInterval` を付けると全利用者が全データを取り続けることになる。
   */
  useEffect(() => {
    if (!decisionReflection) return;

    const reflected = isDecisionReflectedOnApplication({
      stage: application?.ds_stage,
      submittedAt: application?.ds_submittedat,
      expectedStage: decisionReflection.expectedStage,
    });
    const phase = resolveDecisionReflectionPhase({
      elapsedMs: Date.now() - decisionReflection.startedAt,
      reflected,
      timeoutMs: DECISION_REFLECTION_TIMEOUT_MS,
    });

    if (phase === "reflected") {
      setDecisionReflection(null);
      toast.success("判断を確定しました");
      // 列から出た後に立てる。ここで初めて「次の申請へ」の表示条件が成立する。
      setPostDecisionTarget(decisionReflection.target);
      return;
    }

    if (phase === "timeout") {
      setDecisionReflection(null);
      // **失敗とは言わない。** 判断は記録済みで、確認できていないのは反映だけ。
      // 行き先も立てない（列の情報が古いままなので、案内すると嘘になる）。
      toast.warning(
        "判断は記録されました。画面への反映が確認できていません。時間をおいて再読み込みしてください。",
      );
      return;
    }

    const timer = window.setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.data });
      setReflectionTick((n) => n + 1);
    }, DECISION_REFLECTION_POLL_MS);
    return () => window.clearTimeout(timer);
  }, [
    toast,
    decisionReflection,
    reflectionTick,
    application?.ds_stage,
    application?.ds_submittedat,
    queryClient,
  ]);

  // AI判断は開いたときに自動実行せず、判断者が「AI判断を作る」を押したときだけ実行する（2026-12-18）。

  if (isApplicationLoading || (groupId && isIdentityLoading)) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <div className="flex flex-col items-center gap-2">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
          <p className="text-sm text-muted-foreground">読み込み中...</p>
        </div>
      </div>
    );
  }

  if (!application || access?.canRead === false) {
    return (
      <div className="space-y-4">
        <Button variant="outline" onClick={() => navigate(-1)}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          戻る
        </Button>
        <Card>
          <CardContent className="p-6 text-sm text-muted-foreground">
            申請が見つかりません。
          </CardContent>
        </Card>
      </div>
    );
  }

  const stage = normalizeApplicationStage(application.ds_stage);
  const latestDecision = decisions[0];
  const latestDecisionOptionName = latestDecision?._ds_decisionoptionid_value
    ? decisionOptionMap.get(latestDecision._ds_decisionoptionid_value)
    : undefined;
  const isReturnedForRevision = isApplicationReturnedForRevision(
    application.ds_stage,
    latestDecisionOptionName,
  );
  const deciderName = application._ds_deciderid_value
    ? userMap.get(application._ds_deciderid_value)
    : "";
  const selectedCategory = application._ds_categoryid_value
    ? categoryMap.get(application._ds_categoryid_value)
    : undefined;
  const useSubmittedRegulation = Boolean(groupId) && stage !== ApplicationStage.Draft;
  const regulation = useSubmittedRegulation
    ? application.ds_regulationsnapshot
    : selectedCategory?.ds_regulationtext;
  const decisionRecord = buildDecisionRecord({
    application,
    decisions,
    decisionOptions,
  });
  const canDecide = access?.canDecide ?? canDecideApplication({
    application,
    currentSystemUserId: systemUserId,
  });
  // Grouped applications follow the group policy only (applicant or assignee, after submission).
  const canReassign = access
    ? access.canChangeDecider && stage === ApplicationStage.Submitted
    : canReassignApplication({
      application,
      currentSystemUserId: systemUserId,
      isAdmin,
    });
  const participantDeleteWaitState = getParticipantDeleteWaitState(
    deleteParticipant.isPending,
  );
  const aiCheckWaitState = getAiCheckWaitState(generateAi.isPending);
  const decisionReflectionWaitState = getDecisionReflectionWaitState(
    createDecision.isPending || !!decisionReflection,
  );
  // AI判断は承認グループ専用（2026-12-16、docs/AI_DECISION_GROUP_ONLY.md）。
  // グループの申請は ds_aidecision の行だけを使い、申請自身の旧AI列は見せない。
  // 旧方式の申請は、保存済みの結果を表示するだけで、新しく実行しない。
  const aiRecord = latestAiDecision(flowData?.aiDecisions ?? [], id);
  const aiView = toAiDecisionView(aiRecord, application);
  const aiDecisionBasis = parseAiDecisionBasis(aiView?.basis);
  const showAiCard = groupId ? Boolean(access?.canReadAi) : Boolean(aiView);
  const canRunAi = Boolean(groupId && access?.canRunAi);

  const handleGenerateAiDecision = () => {
    if (!id || !canRunAi || generateAi.isPending) return;
    generateAi.mutate(id, {
      onSuccess: () =>
        toast.success(aiView ? "AI判断を更新しました" : "AI判断を作成しました"),
      onError: (error) =>
        toast.error(
          getOperationErrorMessage(error, "AI判断の生成に失敗しました。"),
        ),
    });
  };

  const handlePostAiQuestion = (questionText: string) => {
    const body = questionText.trim();
    if (!body || !id || access?.canPost === false || createMessage.isPending) {
      return;
    }
    createMessage.mutate(
      {
        ds_name: body.slice(0, 80),
        ds_body: body,
        ds_kind: MessageKind.Question,
        _ds_applicationid_value: id,
      },
      {
        onSuccess: () => toast.success("質問案を会話に投稿しました"),
        onError: (error) =>
          toast.error(
            getOperationErrorMessage(error, "質問案の投稿に失敗しました。"),
          ),
      },
    );
  };

  const handleApplyAiDraft = () => {
    const draft = aiView?.comment?.trim();
    if (!draft) return;
    decisionDraft.update(draft);
    if (!decisionOptionId && aiView?.optionText) {
      const matched = decisionOptions.find(
        (option) => option.ds_name === aiView.optionText?.trim(),
      );
      if (matched) setDecisionOptionId(matched.ds_decisionoptionid);
    }
    toast.success("判断理由の下書きを入力欄に入れました");
  };

  const handleCreateMessage = () => {
    if (!messageBody.trim() || !id || access?.canPost === false) return;
    if (access && mentionTargetUserId && !mentionTargetOptions.some(option => option.value === mentionTargetUserId)) {
      toast.error("通知先を選び直してください。");
      return;
    }
    const mentionValidation = mentionTargetUserId
      ? validateMentionInput({ targetUserId: mentionTargetUserId })
      : { valid: true, fieldErrors: {} };
    if (!mentionValidation.valid) {
      toast.error(Object.values(mentionValidation.fieldErrors)[0]);
      return;
    }
    const body = messageBody.trim();
    const targetUserId = mentionTargetUserId;
    createMessage.mutate(
      {
        ds_name: body.slice(0, 80),
        ds_body: body,
        ds_kind: MessageKind.Comment,
        _ds_applicationid_value: id,
      },
      {
        onSuccess: (message) => {
          setMessageBody("");
          setMentionTargetUserId("");
          if (!targetUserId) {
            toast.success("コメントを投稿しました");
            return;
          }
          const targetName = userMap.get(targetUserId) ?? "ユーザー";
          createMention.mutate(
            {
              groupId: application._ds_approvalgroupid_value,
              ds_name: `${application.ds_name} - ${targetName} メンション`,
              ds_isread: false,
              _ds_messageid_value: message.ds_messageid,
              _ds_targetuserid_value: targetUserId,
            },
            {
              onSuccess: () =>
                toast.success("コメントとメンションを投稿しました"),
              onError: (error) =>
                toast.error(
                  getOperationErrorMessage(
                    error,
                    "メンションの作成に失敗しました。",
                  ),
                ),
            },
          );
        },
        onError: (error) =>
          toast.error(
            getOperationErrorMessage(error, "コメントの投稿に失敗しました。"),
          ),
      },
    );
  };

  const handleDecision = () => {
    if (!id || !canDecide || !decisionOptionId || !rationale.trim()) return;
    const selectedDecisionOptionName = decisionOptionMap.get(decisionOptionId);
    // **確定する前に**行き先を捕まえる。確定すると申請は提出済み列から出るので、
    // あとから取り直しても次が分からなくなる。
    const nextTarget = buildPostDecisionTarget({
      capturedNextId: queueNavigation?.nextId,
      applications: allApplications,
    });
    createDecision.mutate(
      {
        ds_name: `${application.ds_name} - 判断`,
        ds_rationale: rationale.trim(),
        // 判断時点の AI 推奨を控える。application 側は再生成で上書きされるため、
        // ここで残さないと「AI 推奨と実判断が一致したか」を後から測れない。
        // グループの申請では控えない（判断は申請者も読むため。2026-12-16）。
        ds_aisuggestionatdecision: groupId
          ? undefined
          : application.ds_aidecisionoptiontext?.trim() || undefined,
        _ds_applicationid_value: id,
        _ds_deciderid_value: application._ds_deciderid_value,
        _ds_decisionoptionid_value: decisionOptionId,
        nextApplicationStage: getDecisionNextApplicationStage(
          selectedDecisionOptionName,
        ),
      },
      {
        onSuccess: () => {
          decisionDraft.clear();
          setDecisionOptionId("");
          const nextStage = getDecisionNextApplicationStage(
            selectedDecisionOptionName,
          );
          // グループ案件の差し戻しは同じ処理の中で反映され、判断者からは申請が
          // 見えなくなる。反映待ちをすると「申請が見つかりません」になるので離れる。
          if (
            isDecisionHidingApplicationFromDecider({
              grouped: Boolean(groupId),
              nextStage,
            })
          ) {
            toast.success("差し戻しました");
            navigate("/queue", { replace: true });
            return;
          }
          // ここではまだ「確定しました」と言わない。判断は記録されたが、申請の
          // ステージは Decision_OnCreated が反映するまで変わらない。
          // 反映を検知してから画面を切り替える（下の useEffect）。
          setDecisionReflection({
            expectedStage: nextStage,
            target: nextTarget,
            startedAt: Date.now(),
          });
        },
        onError: (error) =>
          toast.error(
            getOperationErrorMessage(error, "判断の確定に失敗しました。"),
          ),
      },
    );
  };

  const resetParticipantForm = () => {
    setParticipantUserId("");
  };

  const handleAddParticipant = () => {
    if (!canManagePeople) return;
    if (!id || !systemUserId) return;
    if (!participantUserId.trim()) {
      toast.error("ユーザーを選択してください");
      return;
    }
    const userName = userMap.get(participantUserId) ?? "関係者";
    const addedByUserName = userMap.get(systemUserId) ?? "ユーザー";
    addParticipant.mutate(
      {
        application: {
          _ds_approvalgroupid_value: application._ds_approvalgroupid_value,
          ds_applicationid: application.ds_applicationid,
          ds_name: application.ds_name,
        },
        userId: participantUserId,
        userName,
        addedByUserId: systemUserId,
        addedByUserName,
      },
      {
        onSuccess: () => {
          toast.success("関係者を追加しました");
          setIsParticipantFormOpen(false);
          resetParticipantForm();
        },
        onError: (error) =>
          toast.error(
            getOperationErrorMessage(error, "関係者の追加に失敗しました。"),
          ),
      },
    );
  };

  const handleDeleteParticipant = () => {
    if (!participantToDelete || !canManagePeople) return;
    if (access && (participantToDelete.ds_role !== ParticipantRole.Contributor ||
        normalizeGuid(participantToDelete._ds_applicationid_value) !== normalizeGuid(id))) return;
    if (
      !participantToDelete._ds_applicationid_value ||
      !participantToDelete._ds_userid_value
    ) {
      toast.error("共有解除に必要な関係者情報が不足しています");
      return;
    }
    deleteParticipant.mutate(
      {
        participantId: participantToDelete.ds_participantid,
        applicationId: participantToDelete._ds_applicationid_value,
        userId: participantToDelete._ds_userid_value,
      },
      {
        onSuccess: () => {
          toast.success("関係者を削除しました");
          setParticipantToDelete(null);
        },
        onError: (error) =>
          toast.error(
            getOperationErrorMessage(error, "関係者の削除に失敗しました。"),
          ),
      },
    );
  };

  const handleRequestDelegation = () => {
    if (!id || !requestedDeciderId || !canReassign) return;
    if (access && !delegationDeciderOptions.some(option => option.value === requestedDeciderId)) {
      toast.error("判断者を選び直してください。");
      return;
    }
    requestDelegation.mutate(
      {
        applicationId: id,
        applicationName: application.ds_name,
        requestedDeciderId,
      },
      {
        onSuccess: (outcome) => {
          if (outcome.status === "processed") {
            toast.success(outcome.message);
            setIsDelegationFormOpen(false);
            setRequestedDeciderId("");
            return;
          }
          if (outcome.status === "rejected") {
            toast.error(outcome.message);
            return;
          }
          toast.info(outcome.message);
          setIsDelegationFormOpen(false);
          setRequestedDeciderId("");
        },
        onError: (error) =>
          toast.error(
            getOperationErrorMessage(error, "担当変更要求の送信に失敗しました。"),
          ),
      },
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-1 print:hidden">
            <Button
              variant="ghost"
              className="px-0"
              onClick={() => navigate(-1)}
            >
              <ArrowLeft className="mr-2 h-4 w-4" />
              戻る
            </Button>
            {queueNavigation?.position && (
              <>
                <span className="ml-2 text-xs text-muted-foreground">
                  判断キュー {queueNavigation.position} / {queueNavigation.total}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  title="前の申請へ（[ キー）"
                  disabled={!queueNavigation.previousId}
                  onClick={() =>
                    queueNavigation.previousId &&
                    goToQueueSibling(queueNavigation.previousId)
                  }
                >
                  <ChevronLeft className="mr-1 h-4 w-4" />
                  前の申請
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  title="次の申請へ（] キー）"
                  disabled={!queueNavigation.nextId}
                  onClick={() =>
                    queueNavigation.nextId &&
                    goToQueueSibling(queueNavigation.nextId)
                  }
                >
                  次の申請
                  <ChevronRight className="ml-1 h-4 w-4" />
                </Button>
                <span className="ml-1 hidden text-xs text-muted-foreground lg:inline">
                  [ ] キーでも移動できます
                </span>
              </>
            )}
            {/*
              判断を確定すると申請は列から出て、上の前後移動が消える。空になった場所に
              確定前に捕まえた行き先だけを置く。**自動では飛ばさない**（並びを取り直して
              いないので、押した人の意思で進ませる）。
            */}
            {!queueNavigation?.position && postDecisionTarget && (
              <Button
                variant="ghost"
                size="sm"
                className="ml-2"
                onClick={() =>
                  goToQueueSibling(postDecisionTarget.applicationId)
                }
              >
                次の申請へ: {postDecisionTarget.title}
                <ChevronRight className="ml-1 h-4 w-4" />
              </Button>
            )}
          </div>
          <h2 className="truncate text-xl font-semibold tracking-tight">
            {application.ds_name}
          </h2>
          <div className="flex flex-wrap gap-2">
            {stage && (
              <StageBadge
                stage={application.ds_stage}
                latestDecisionOptionName={latestDecisionOptionName}
              />
            )}
            {application._ds_categoryid_value && (
              <Badge variant="secondary">{selectedCategory?.ds_name}</Badge>
            )}
            {deciderName && (
              <Badge variant="outline">判断者: {deciderName}</Badge>
            )}
            {group && <Badge variant="outline">申請先: {group.ds_name}</Badge>}
          </div>
        </div>
        <div className="flex shrink-0 gap-2 print:hidden">
          <Button variant="outline" onClick={() => window.print()}>
            <Printer className="mr-2 h-4 w-4" />
            判断記録を印刷
          </Button>
          {canReassign && (
            <Button
              variant="outline"
              onClick={() => setIsDelegationFormOpen(true)}
            >
              <UserRoundCog className="mr-2 h-4 w-4" />
              担当を変更
            </Button>
          )}
        </div>
      </div>

      {/*
        画面には出さず、印刷のときだけ出す1枚。タブは Radix が非アクティブ側を
        DOM から外すので、`@media print` だけでは全タブを刷れない。
        印刷対象をここに独立して組み立てる。
      */}
      <section className="hidden print:block" aria-hidden="true">
        <header className="mb-4 border-b pb-2">
          <h1 className="text-lg font-bold">判断記録</h1>
          <p className="text-xs">
            {formatDecisionRecordPrintedAt(new Date())} 時点の内容を印刷
            {!isDecisionRecordFinal(decisionRecord) &&
              "（判断は未確定。最新の状態です）"}
          </p>
        </header>

        <h2 className="text-base font-semibold">{decisionRecord.title}</h2>
        <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 text-xs">
          <div>
            <dt className="inline font-medium">ステージ: </dt>
            <dd className="inline">{decisionRecord.stageLabel}</dd>
          </div>
          <div>
            <dt className="inline font-medium">カテゴリ: </dt>
            <dd className="inline">{selectedCategory?.ds_name ?? "未設定"}</dd>
          </div>
          <div>
            <dt className="inline font-medium">判断者: </dt>
            <dd className="inline">{deciderName || "未割当"}</dd>
          </div>
          <div>
            <dt className="inline font-medium">希望期限: </dt>
            <dd className="inline">
              {decisionRecord.dueDate
                ? new Date(decisionRecord.dueDate).toLocaleDateString("ja-JP")
                : "未設定"}
            </dd>
          </div>
          <div>
            <dt className="inline font-medium">提出日時: </dt>
            <dd className="inline">
              {decisionRecord.submittedAt
                ? new Date(decisionRecord.submittedAt).toLocaleString("ja-JP")
                : "未提出"}
            </dd>
          </div>
        </dl>

        <h3 className="mt-4 text-sm font-semibold">申請内容</h3>
        <p className="whitespace-pre-wrap text-xs leading-5">
          {decisionRecord.body ?? "（本文なし）"}
        </p>

        <h3 className="mt-4 text-sm font-semibold">判断</h3>
        {decisionRecord.decision ? (
          <div className="text-xs leading-5">
            <p>
              <span className="font-medium">判断結果: </span>
              {decisionRecord.decision.optionName ?? "（選択肢が特定できません）"}
              {decisionRecord.decision.decidedAt &&
                ` / ${new Date(
                  decisionRecord.decision.decidedAt,
                ).toLocaleString("ja-JP")}`}
            </p>
            <p className="whitespace-pre-wrap">
              {decisionRecord.decision.rationale ?? "（理由の記録なし）"}
            </p>
            {decisionRecord.decision.aiSuggestionAtDecision && (
              <p className="mt-1">
                <span className="font-medium">判断時点のAI推奨: </span>
                {decisionRecord.decision.aiSuggestionAtDecision}
              </p>
            )}
          </div>
        ) : (
          <p className="text-xs">判断はまだ確定していません。</p>
        )}

        <h3 className="mt-4 text-sm font-semibold">経緯</h3>
        {timelineEvents.length === 0 ? (
          <p className="text-xs">日時が記録された出来事はありません。</p>
        ) : (
          <ol className="text-xs leading-5">
            {timelineEvents.map((event) => (
              <li key={`print-${event.id}`} className="mb-1">
                <span className="font-medium">{event.title}</span>
                {" / "}
                {new Date(event.at).toLocaleString("ja-JP")}
                {event.actorUserId && userMap.get(event.actorUserId)
                  ? ` / ${userMap.get(event.actorUserId)}`
                  : ""}
                {event.delegation &&
                  (() => {
                    const previous =
                      event.delegation.previousUserId &&
                      userMap.get(event.delegation.previousUserId);
                    const next =
                      event.delegation.newUserId &&
                      userMap.get(event.delegation.newUserId);
                    if (!previous && !next) return null;
                    return (
                      <span>
                        {" / "}
                        {previous && next
                          ? `${previous} → ${next}`
                          : `変更先: ${next || previous}`}
                      </span>
                    );
                  })()}
                {event.detail && (
                  <span className="block whitespace-pre-wrap pl-4">
                    {event.detail}
                  </span>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>

      <Tabs
        value={tabValue}
        onValueChange={(value) =>
          setSearchParams(
            buildApplicationDetailParams({
              tab: toApplicationDetailTab(value),
              queueContext,
            }),
          )
        }
        className="min-w-0"
      >
        <TabsList className="grid w-full grid-cols-6">
          <TabsTrigger value="summary">概要</TabsTrigger>
          <TabsTrigger value="timeline">経緯</TabsTrigger>
          <TabsTrigger value="thread">会話</TabsTrigger>
          <TabsTrigger value="resources">資料</TabsTrigger>
          <TabsTrigger value="people">関係者</TabsTrigger>
          <TabsTrigger value="decision">判断</TabsTrigger>
        </TabsList>

        <TabsContent value="summary" className="space-y-4">
          {isReturnedForRevision && (
            <Card className="border-amber-500/60">
              <CardHeader>
                <CardTitle className="text-base">
                  この申請は差し戻されています
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <div>
                  <span className="text-muted-foreground">差し戻しの理由</span>
                  <p className="whitespace-pre-wrap leading-6">
                    {latestDecision?.ds_rationale?.trim() ||
                      "理由が記録されていません。"}
                  </p>
                </div>
                {latestDecision?.ds_decidedat && (
                  <p className="text-muted-foreground">
                    {new Date(latestDecision.ds_decidedat).toLocaleString(
                      "ja-JP",
                    )}
                  </p>
                )}
                <p className="text-muted-foreground">
                  内容を修正して再提出してください。
                </p>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base">申請内容</CardTitle>
                {canDecide && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() =>
                      setSearchParams(
                        buildApplicationDetailParams({
                          tab: "decision",
                          queueContext,
                        }),
                      )
                    }
                  >
                    判断タブへ進む
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="rounded-lg bg-muted/30 p-4">
                <p className="max-w-[40rem] whitespace-pre-wrap break-words text-sm leading-7">
                  {application.ds_body}
                </p>
              </div>
              <dl className="grid grid-cols-1 gap-4 border-t pt-4 text-sm sm:grid-cols-3">
                <div className="space-y-1">
                  <dt className="text-xs font-medium text-muted-foreground">カテゴリ</dt>
                  <dd className="font-medium">{selectedCategory?.ds_name ?? "未設定"}</dd>
                </div>
                <div className="space-y-1">
                  <dt className="text-xs font-medium text-muted-foreground">希望期限</dt>
                  <dd className="font-medium">
                    {application.ds_duedate
                      ? new Date(application.ds_duedate).toLocaleDateString(
                          "ja-JP",
                        )
                      : "未設定"}
                  </dd>
                </div>
                <div className="space-y-1">
                  <dt className="text-xs font-medium text-muted-foreground">提出日</dt>
                  <dd className="font-medium">
                    {application.ds_submittedat
                      ? new Date(application.ds_submittedat).toLocaleDateString(
                          "ja-JP",
                        )
                      : "未提出"}
                  </dd>
                </div>
              </dl>
              <div className="rounded-lg border bg-muted/20 p-3.5 space-y-1.5 text-sm">
                <p className="text-xs font-medium text-muted-foreground">
                  {useSubmittedRegulation ? "提出時のレギュレーション" : "レギュレーション"}
                </p>
                <p className="whitespace-pre-wrap break-words leading-6">
                  {regulation?.trim() || (useSubmittedRegulation
                    ? "提出時のレギュレーションは記録されていません。"
                    : "このカテゴリにはレギュレーションが未設定です。")}
                </p>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="timeline" className="space-y-4">
          {timelineSummary.isStalled && (
            <Card className="border-amber-500/60">
              <CardHeader>
                <CardTitle className="text-base">
                  この申請は停滞しています
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-1 text-sm">
                <p>
                  最後の動きから {timelineSummary.daysSinceLastEvent} 日が
                  経過しています（停滞とみなす目安は{" "}
                  {TIMELINE_STALLED_THRESHOLD_DAYS} 日）。
                </p>
                <p className="text-muted-foreground">
                  会話タブで確認事項を投げるか、判断タブで判断を確定してください。
                </p>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">経緯</CardTitle>
            </CardHeader>
            <CardContent>
              {timelineEvents.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  日時が記録された出来事がまだありません。
                </p>
              ) : (
                <ol className="space-y-0">
                  {timelineEvents.map((event, index) => (
                    <li key={event.id} className="flex gap-3">
                      <div className="flex flex-col items-center">
                        <span
                          className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${timelineDotClassName[event.type]}`}
                        />
                        {index < timelineEvents.length - 1 && (
                          <span className="w-px flex-1 bg-border" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1 pb-4">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-sm font-medium">
                            {event.title}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {new Date(event.at).toLocaleString("ja-JP")}
                          </span>
                          {event.actorUserId && userMap.get(event.actorUserId) && (
                            <Badge variant="outline" className="text-[10px]">
                              {userMap.get(event.actorUserId)}
                            </Badge>
                          )}
                        </div>
                        {event.delegation &&
                          renderDelegationChange(event.delegation, userMap)}
                        {event.detail && (
                          <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-muted-foreground">
                            {event.detail}
                          </p>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
              {delegationHistories?.status === "failed" && canReadDelegationHistory && (
                <p className="mt-3 rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
                  担当変更の履歴を読み込めませんでした。表示されていない出来事がある可能性があります。
                </p>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="thread" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">会話スレッド</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {messages.map((message) => {
                const messageMentions =
                  mentionsByMessage?.get(message.ds_messageid) ?? [];
                const mentionTargets = messageMentions
                  .map((m) =>
                    m._ds_targetuserid_value
                      ? userMap.get(m._ds_targetuserid_value)
                      : undefined,
                  )
                  .filter((name): name is string => Boolean(name));
                return (
                  <div
                    key={message.ds_messageid}
                    className="rounded-md border p-3"
                  >
                    <div className="mb-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span>
                        {message._createdby_value
                          ? (userMap.get(message._createdby_value) ?? "")
                          : "システム"}
                      </span>
                      <span>
                        {message.createdon
                          ? new Date(message.createdon).toLocaleString("ja-JP")
                          : ""}
                      </span>
                    </div>
                    {mentionTargets.length > 0 && (
                      <div className="mb-2 flex flex-wrap gap-1">
                        {mentionTargets.map((name, index) => (
                          <Badge
                            key={`${message.ds_messageid}-mention-${index}`}
                            variant="secondary"
                            className="text-[10px]"
                          >
                            @{name}
                          </Badge>
                        ))}
                      </div>
                    )}
                    <p className="text-sm leading-6">{message.ds_body}</p>
                  </div>
                );
              })}
              <div className="space-y-2 pt-2">
                <Textarea
                  value={messageBody}
                  onChange={(event) => setMessageBody(event.target.value)}
                  placeholder="コメントを入力"
                />
                <div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
                  <div className="space-y-2">
                    <Label>メンション先（任意）</Label>
                    {mentionTargetOptions.length === 0 ? (
                      <div className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
                        {access ? "通知できる相手がいません。" : "この申請にはまだ自分以外の関係者がいません。"}
                        {canManagePeople && <Button
                          type="button"
                          variant="link"
                          className="h-auto p-0 pl-1 text-xs"
                          onClick={() =>
                            setSearchParams(
                              buildApplicationDetailParams({
                                tab: "people",
                                queueContext,
                              }),
                            )
                          }
                        >
                          関係者タブで追加する
                        </Button>}
                      </div>
                    ) : (
                      <Combobox
                        options={mentionTargetOptions}
                        value={mentionTargetUserId}
                        onValueChange={setMentionTargetUserId}
                        placeholder="通知したいユーザーを選択"
                        searchPlaceholder="ユーザーを検索"
                      />
                    )}
                  </div>
                  <Button
                    onClick={handleCreateMessage}
                    disabled={
                      !messageBody.trim() ||
                      createMessage.isPending ||
                      createMention.isPending
                    }
                  >
                    <MessageSquarePlus className="mr-2 h-4 w-4" />
                    投稿
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="resources" className="space-y-3">
          {canManageResources && (
            <div className="flex justify-end">
              <Button onClick={() => setIsResourceFormOpen(true)}>
                <Plus className="mr-2 h-4 w-4" />
                資料を追加
              </Button>
            </div>
          )}
          {resources.map((resource) => (
            <Card key={resource.ds_applicationresourceid}>
              <CardContent className="space-y-2 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">{resource.ds_name}</p>
                  <span className="text-xs text-muted-foreground">
                    {resource._createdby_value
                      ? (userMap.get(resource._createdby_value) ?? "")
                      : ""}
                    {resource.createdon
                      ? ` ・ ${new Date(resource.createdon).toLocaleString("ja-JP")}`
                      : ""}
                  </span>
                </div>
                {resource.ds_description && (
                  <p className="text-sm text-muted-foreground">
                    {resource.ds_description}
                  </p>
                )}
                {resource.ds_url && (
                  <Button variant="outline" size="sm" asChild>
                    <a href={resource.ds_url} target="_blank" rel="noreferrer">
                      <ExternalLink className="mr-2 h-4 w-4" />
                      開く
                    </a>
                  </Button>
                )}
              </CardContent>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="people" className="space-y-3">
          {canManagePeople && <div className="flex justify-end">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsParticipantFormOpen(true)}
            >
              <UserPlus className="mr-2 h-4 w-4" />
              関係者を追加
            </Button>
          </div>}
          {participants.map((participant) => (
            <Card key={participant.ds_participantid}>
              <CardContent className="flex items-center justify-between p-4">
                <div>
                  <p className="font-medium">
                    {participant._ds_userid_value
                      ? userMap.get(participant._ds_userid_value)
                      : ""}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {participant.ds_role
                      ? participantRoleLabels[participant.ds_role]
                      : ""}
                  </p>
                </div>
                {canManagePeople && (!access || participant.ds_role === ParticipantRole.Contributor) && <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  disabled={deleteParticipant.isPending}
                  onClick={() => setParticipantToDelete(participant)}
                  aria-label="関係者を削除"
                >
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>}
              </CardContent>
            </Card>
          ))}
          {participants.length === 0 && (
            <Card>
              <CardContent className="p-4 text-sm text-muted-foreground">
                関係者はまだ登録されていません。
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="decision" className="space-y-4">
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[2fr_3fr]">
            {/* AI判断は縦に長いので、判断パネル側を追従させて常に手が届くようにする */}
            <div className="min-w-0 space-y-4 lg:sticky lg:top-4">
              {latestDecision && (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">最新判断</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2 text-sm">
                    {latestDecisionOptionName && (
                      <Badge variant="outline">
                        判断結果: {latestDecisionOptionName}
                      </Badge>
                    )}
                    <p>{latestDecision.ds_rationale}</p>
                    <p className="text-muted-foreground">
                      {latestDecision.ds_decidedat
                        ? new Date(latestDecision.ds_decidedat).toLocaleString(
                            "ja-JP",
                          )
                        : ""}
                    </p>
                  </CardContent>
                </Card>
              )}
              {canDecide && (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">
                      {latestDecision ? "再判断パネル" : "判断パネル"}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {decisionOptions.length <= 5 ? (
                      <fieldset className="space-y-2">
                        <legend className="text-sm font-medium leading-none">
                          判断
                          <span className="ml-1 text-xs font-normal text-muted-foreground">
                            ・必須
                          </span>
                        </legend>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          {decisionOptions.map((option) => {
                            const selected =
                              decisionOptionId === option.ds_decisionoptionid;
                            return (
                              <label
                                key={option.ds_decisionoptionid}
                                className={
                                  selected
                                    ? "flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-lg border-2 border-primary bg-primary/10 px-3 text-sm font-semibold text-primary transition-colors"
                                    : "flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-lg border border-border bg-background px-3 text-sm font-medium text-foreground hover:bg-muted/50 transition-colors"
                                }
                              >
                                <input
                                  type="radio"
                                  name="decision-option"
                                  value={option.ds_decisionoptionid}
                                  checked={selected}
                                  onChange={() =>
                                    setDecisionOptionId(
                                      option.ds_decisionoptionid,
                                    )
                                  }
                                  className="h-4 w-4 accent-primary"
                                />
                                <span>{option.ds_name}</span>
                              </label>
                            );
                          })}
                        </div>
                      </fieldset>
                    ) : (
                      <div className="space-y-1.5">
                        <Label>
                          判断
                          <span className="ml-1 text-xs font-normal text-muted-foreground">
                            ・必須
                          </span>
                        </Label>
                        <Select
                          value={decisionOptionId}
                          onValueChange={setDecisionOptionId}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue placeholder="判断選択肢" />
                          </SelectTrigger>
                          <SelectContent>
                            {decisionOptions.map((option) => (
                              <SelectItem
                                key={option.ds_decisionoptionid}
                                value={option.ds_decisionoptionid}
                              >
                                {option.ds_name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <Label htmlFor="decision-rationale">
                        判断理由
                        <span className="ml-1 text-xs font-normal text-muted-foreground">
                          ・必須
                        </span>
                      </Label>
                      <Textarea
                        id="decision-rationale"
                        rows={5}
                        value={rationale}
                        onChange={(event) =>
                          decisionDraft.update(event.target.value)
                        }
                        placeholder="承認の決め手、または差し戻し時に修正してほしい点を記入"
                      />
                    </div>
                    {decisionDraft.savedAt && (
                      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span>
                          下書きを保存しました（
                          {new Date(decisionDraft.savedAt).toLocaleString(
                            "ja-JP",
                          )}
                          ）。この端末にのみ残ります。
                        </span>
                        <Button
                          type="button"
                          variant="link"
                          className="h-auto shrink-0 p-0 text-xs"
                          onClick={decisionDraft.clear}
                        >
                          下書きを破棄
                        </Button>
                      </div>
                    )}
                    <Button
                      className="w-full"
                      onClick={handleDecision}
                      disabled={
                        !decisionOptionId ||
                        !rationale.trim() ||
                        createDecision.isPending ||
                        !!decisionReflection
                      }
                    >
                      判断を確定
                    </Button>
                  </CardContent>
                </Card>
              )}
              {!latestDecision && !canDecide && (
                <Card>
                  <CardContent className="p-4 text-sm text-muted-foreground">
                    判断はまだ確定されていません。
                  </CardContent>
                </Card>
              )}
            </div>

            {showAiCard && <Card className="min-w-0">
              <CardHeader className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <CardTitle className="text-base">AI判断支援</CardTitle>
                  {canRunAi && (
                    <Button
                      variant={aiView ? "outline" : "default"}
                      size="sm"
                      onClick={handleGenerateAiDecision}
                      disabled={generateAi.isPending}
                    >
                      <Sparkles className="mr-2 h-4 w-4" aria-hidden="true" />
                      {generateAi.isPending
                        ? "AI判断を生成中..."
                        : aiView
                          ? "AI判断を更新"
                          : "AI判断を作る"}
                    </Button>
                  )}
                </div>
                {groupId && (
                  <p className="text-xs text-muted-foreground">
                    同じ承認グループ・同じカテゴリの規程と過去案件だけを参照します。申請者には表示されません。
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  更新日時: {formatAiDecisionUpdatedAt(aiView?.updatedAt)}
                </p>
              </CardHeader>
              <CardContent className="space-y-5 text-sm">
                {generateAi.isPending && (
                  <div
                    className="flex items-center gap-3 rounded-lg border bg-muted/40 p-3 text-sm"
                    role="status"
                    aria-live="polite"
                  >
                    <div className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                    <p className="text-muted-foreground">
                      同じグループ・同じカテゴリの過去案件と規程を照合しています…
                    </p>
                  </div>
                )}

                {!aiView && !generateAi.isPending ? (
                  <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                    まだ生成されていません。必要なタイミングで「AI判断を作る」を押すと、規程判定・申請者への質問案・過去案件比較・判断理由の下書きを作成します。
                  </div>
                ) : aiView ? (
                  <>
                    {/* 道具1: 規程の項目ごとの判定 */}
                    <div className="space-y-2">
                      <p className="font-semibold">1. 規程の項目ごとの判定</p>
                      {aiDecisionBasis.regulationChecks.length > 0 ? (
                        <ul className="space-y-2">
                          {aiDecisionBasis.regulationChecks.map((check, idx) => (
                            <li
                              key={`${check.label}-${idx}`}
                              className="rounded-md border p-2.5 space-y-1"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge
                                  variant={
                                    check.status === "met"
                                      ? "default"
                                      : check.status === "missing"
                                        ? "destructive"
                                        : "secondary"
                                  }
                                  className="text-[11px]"
                                >
                                  {check.status === "met"
                                    ? "満たしている"
                                    : check.status === "missing"
                                      ? "足りない"
                                      : "判断できない"}
                                </Badge>
                                <span className="font-medium">{check.label}</span>
                              </div>
                              <p className="text-muted-foreground whitespace-pre-wrap">
                                {check.detail}
                              </p>
                            </li>
                          ))}
                        </ul>
                      ) : aiDecisionBasis.otherRisks.length > 0 ? (
                        <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                          {aiDecisionBasis.otherRisks.map((risk) => (
                            <li key={risk}>{risk}</li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-muted-foreground">
                          規程の項目別指摘はありません。
                        </p>
                      )}
                    </div>

                    {/* 道具2: 申請者への質問案 */}
                    <div className="space-y-2">
                      <p className="font-semibold">2. 申請者への質問案</p>
                      {aiDecisionBasis.questionDrafts.length > 0 ? (
                        <ul className="space-y-2">
                          {aiDecisionBasis.questionDrafts.map((question, idx) => (
                            <li
                              key={`${question}-${idx}`}
                              className="flex flex-col gap-2 rounded-md border bg-muted/20 p-2.5 sm:flex-row sm:items-start sm:justify-between"
                            >
                              <p className="min-w-0 flex-1 whitespace-pre-wrap text-foreground">
                                {question}
                              </p>
                              {access?.canPost !== false && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="shrink-0"
                                  disabled={createMessage.isPending}
                                  onClick={() => handlePostAiQuestion(question)}
                                >
                                  会話に投稿
                                </Button>
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-muted-foreground">
                          追加質問の提案はありません。
                        </p>
                      )}
                    </div>

                    {/* 道具3: 過去案件との比較 */}
                    <div className="space-y-2">
                      <p className="font-semibold">3. 過去案件との比較</p>
                      {aiDecisionBasis.similarCases.length > 0 ? (
                        <div className="space-y-2">
                          {aiDecisionBasis.similarCases.map((item) => (
                            <div
                              key={item.title}
                              className="rounded-md border p-2.5 space-y-1"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="font-medium">{item.title}</p>
                                {item.decision && (
                                  <Badge variant="outline">
                                    {item.decision}
                                  </Badge>
                                )}
                              </div>
                              {item.reason && (
                                <p className="text-muted-foreground whitespace-pre-wrap">
                                  {item.reason}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-muted-foreground">
                          {aiDecisionBasis.rawText ||
                            "同じグループ・同じカテゴリの比較対象案件はありません。"}
                        </p>
                      )}
                    </div>

                    {/* 道具4: 判断理由の下書き */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold">4. 判断理由の下書き</p>
                          {aiView.optionText && (
                            <Badge variant="outline">
                              推奨: {aiView.optionText}
                            </Badge>
                          )}
                        </div>
                        {canDecide && !latestDecision && aiView.comment && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={handleApplyAiDraft}
                          >
                            判断理由欄に入れる
                          </Button>
                        )}
                      </div>
                      <p className="rounded-md border bg-muted/20 p-3 whitespace-pre-wrap text-foreground">
                        {aiView.comment || "下書きは生成されていません。"}
                      </p>
                    </div>

                    {/* 補足: 申請・会話の要約とその他の注意点 */}
                    {(aiView.applicationSummary ||
                      aiDecisionBasis.otherRisks.length > 0) && (
                      <details className="rounded-md border p-2.5 text-xs text-muted-foreground">
                        <summary className="cursor-pointer font-medium text-foreground">
                          要約とその他の注意点を見る
                        </summary>
                        <div className="mt-2 space-y-2">
                          {aiView.applicationSummary && (
                            <div>
                              <p className="font-medium text-foreground">申請概要</p>
                              <p className="whitespace-pre-wrap">
                                {aiView.applicationSummary}
                              </p>
                            </div>
                          )}
                          {aiView.conversationSummary && (
                            <div>
                              <p className="font-medium text-foreground">会話概要</p>
                              <p className="whitespace-pre-wrap">
                                {aiView.conversationSummary}
                              </p>
                            </div>
                          )}
                          {aiDecisionBasis.regulationChecks.length > 0 &&
                            aiDecisionBasis.otherRisks.length > 0 && (
                              <div>
                                <p className="font-medium text-foreground">
                                  その他の注意点
                                </p>
                                <ul className="list-disc space-y-1 pl-4">
                                  {aiDecisionBasis.otherRisks.map((risk) => (
                                    <li key={risk}>{risk}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                        </div>
                      </details>
                    )}
                  </>
                ) : null}
              </CardContent>
            </Card>}
          </div>
        </TabsContent>
      </Tabs>

      <FormModal
        open={(!access || canReassign) && isDelegationFormOpen}
        onOpenChange={(open) => {
          setIsDelegationFormOpen(open);
          if (!open) setRequestedDeciderId("");
        }}
        title="判断担当者を変更"
        description="この申請の判断担当を別の判断者へ引き継ぎます。変更内容は監査履歴に記録され、関係者へ通知されます。"
        onSave={handleRequestDelegation}
        saveLabel="担当を変更"
        isSaving={requestDelegation.isPending}
      >
        <FormSection title="変更先">
          <div className="space-y-2">
            <Label>新しい判断者 *</Label>
            <Combobox
              options={delegationDeciderOptions}
              value={requestedDeciderId}
              onValueChange={setRequestedDeciderId}
              placeholder="判断者を選択"
              searchPlaceholder="判断者を検索"
            />
          </div>
        </FormSection>
      </FormModal>

      {/* 申請は選択済みで固定する。横断ページと同じモーダルを使い回している。 */}
      <ResourceFormModal
        open={(!access || canManageResources) && isResourceFormOpen}
        onOpenChange={setIsResourceFormOpen}
        fixedApplicationId={id}
      />

      <FormModal
        open={canManagePeople && isParticipantFormOpen}
        onOpenChange={(open) => {
          setIsParticipantFormOpen(open);
          if (!open) resetParticipantForm();
        }}
        title="関係者を追加"
        description="申請に参加するユーザーと役割を登録します。"
        onSave={handleAddParticipant}
        saveLabel="追加"
        isSaving={addParticipant.isPending}
      >
        <FormSection title="関係者">
          <div className="space-y-2">
            <Label>ユーザー *</Label>
            <Combobox
              options={availableUserOptions}
              value={participantUserId}
              onValueChange={setParticipantUserId}
              placeholder="ユーザーを選択"
              searchPlaceholder="ユーザーを検索"
            />
          </div>
        </FormSection>
      </FormModal>

      <ConfirmDialog
        open={canManagePeople && Boolean(participantToDelete)}
        onOpenChange={(open) => {
          if (!open) setParticipantToDelete(null);
        }}
        title="関係者を削除しますか？"
        description={
          participantToDelete
            ? `「${
                participantToDelete._ds_userid_value
                  ? (userMap.get(participantToDelete._ds_userid_value) ??
                    "関係者")
                  : "関係者"
              }」をこの申請の関係者から削除します。`
            : "関係者を削除します。"
        }
        confirmLabel="削除"
        variant="destructive"
        onConfirm={handleDeleteParticipant}
      />

      <OperationWaitOverlay
        open={
          decisionReflectionWaitState.visible ||
          participantDeleteWaitState.visible ||
          aiCheckWaitState.visible
        }
        title={
          decisionReflectionWaitState.visible
            ? decisionReflectionWaitState.title
            : participantDeleteWaitState.visible
              ? participantDeleteWaitState.title
              : aiCheckWaitState.title
        }
        description={
          decisionReflectionWaitState.visible
            ? decisionReflectionWaitState.description
            : participantDeleteWaitState.visible
              ? participantDeleteWaitState.description
              : aiCheckWaitState.description
        }
      />
    </div>
  );
}
