import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { filterRowsForCurrentUser, normalizeGuid } from "@/lib/decisionflow-utils";
import { DataverseService } from "@/services/dataverse-service";
import {
  type Application,
  type ApplicationStageValue,
  type ApplicationResource,
  type Category,
  type Decision,
  type DecisionOption,
  type Message,
  type Participant,
} from "@/types/decisionflow";

type CreateResourceInput = {
  resource: Omit<ApplicationResource, "ds_applicationresourceid">;
};

type DeleteParticipantInput = {
  participantId: string;
  applicationId: string;
  userId: string;
};

type CreateDecisionInput = Omit<Decision, "ds_decisionid"> & {
  nextApplicationStage?: ApplicationStageValue;
};

export const queryKeys = {
  all: ["decisionflow"] as const,
  data: ["decisionflow", "data"] as const,
  currentUser: ["decisionflow", "currentUser"] as const,
  isAdmin: ["decisionflow", "isAdmin"] as const,
  appBaseUrl: ["decisionflow", "appBaseUrl"] as const,
};

export function useAppBaseUrlStatus(enabled = true) {
  return useQuery({
    queryKey: queryKeys.appBaseUrl,
    queryFn: () => DataverseService.getAppBaseUrlStatus(),
    enabled,
  });
}

export function useUpsertAppBaseUrl() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (url?: string) => DataverseService.upsertAppBaseUrl(url),
    onSuccess: (nextStatus) => {
      queryClient.setQueryData(queryKeys.appBaseUrl, nextStatus);
    },
  });
}

export function useDecisionFlowData() {
  return useQuery({
    queryKey: queryKeys.data,
    queryFn: () => DataverseService.getData(),
  });
}

export function useIsAdmin() {
  return useQuery({
    queryKey: queryKeys.isAdmin,
    queryFn: () => DataverseService.isCurrentUserAdmin(),
    staleTime: Infinity,
  });
}

export function useIsDecider() {
  return useQuery({
    queryKey: ["decisionflow", "isDecider"] as const,
    queryFn: () => DataverseService.isCurrentUserDecider(),
    staleTime: Infinity,
  });
}

export function useIsApplicant() {
  return useQuery({
    queryKey: ["decisionflow", "isApplicant"] as const,
    queryFn: () => DataverseService.isCurrentUserApplicant(),
    staleTime: Infinity,
  });
}

export function useCurrentSystemUser() {
  const dataQuery = useDecisionFlowData();
  const userIdQuery = useQuery({
    queryKey: queryKeys.currentUser,
    queryFn: () => DataverseService.getCurrentSystemUserId(),
    staleTime: Infinity,
  });

  const user = dataQuery.data?.users.find(
    (u) => u.systemuserid === userIdQuery.data,
  );

  return {
    ...userIdQuery,
    data: user ?? null,
    systemUserId: userIdQuery.data ?? null,
  };
}

export function useApplicationCreation(userId: string | null) {
  return useQuery({
    queryKey: ["decisionflow", "application-create", userId],
    queryFn: () => userId ? DataverseService.canCreateApplication(userId) : false,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
}

export function useApplications() {
  const query = useDecisionFlowData();
  return { ...query, data: query.data?.applications ?? [] };
}

export function useApplication(id?: string) {
  const query = useDecisionFlowData();
  return {
    ...query,
    data: query.data?.applications.find((item) => item.ds_applicationid === id),
  };
}

export function useCategories() {
  const query = useDecisionFlowData();
  return { ...query, data: query.data?.categories ?? [] };
}

export function useDecisionOptions() {
  const query = useDecisionFlowData();
  return { ...query, data: query.data?.decisionOptions ?? [] };
}

export function useSystemUsers() {
  const query = useDecisionFlowData();
  return { ...query, data: query.data?.users ?? [] };
}

export function useDeciders() {
  const query = useDecisionFlowData();
  return { ...query, data: query.data?.deciders ?? [] };
}

export function useMessages(applicationId?: string) {
  const query = useDecisionFlowData();
  const messages = query.data?.messages ?? [];
  return {
    ...query,
    data: applicationId
      ? messages.filter(
          (item) => item._ds_applicationid_value === applicationId,
        )
      : messages,
  };
}

export function useParticipants(applicationId?: string) {
  const query = useDecisionFlowData();
  const participants = query.data?.participants ?? [];
  return {
    ...query,
    data: applicationId
      ? participants.filter(
          (item) => item._ds_applicationid_value === applicationId,
        )
      : participants,
  };
}

export function useResources(applicationId?: string) {
  const query = useDecisionFlowData();
  const resources = query.data?.resources ?? [];
  return {
    ...query,
    data: applicationId
      ? resources.filter(
          (item) => item._ds_applicationid_value === applicationId,
        )
      : resources,
  };
}

export function useDecisions(applicationId?: string) {
  const query = useDecisionFlowData();
  const decisions = query.data?.decisions ?? [];
  return {
    ...query,
    data: applicationId
      ? decisions.filter(
          (item) => item._ds_applicationid_value === applicationId,
        )
      : decisions,
  };
}

/**
 * 担当変更履歴。**権限が無いこと（`denied`）と取得失敗（`failed`）を潰さない。**
 * `ds_Applicant` は NO_ACCESS なので `denied` が正常な状態で、そこに警告は出さない。
 */
export function useDelegationHistories(applicationId?: string) {
  const query = useDecisionFlowData();
  const fetched = query.data?.delegationHistories;

  if (!fetched || fetched.status !== "ok") {
    return { ...query, data: fetched ?? { status: "denied" as const } };
  }

  // 監査証跡なので、GUID の大小差で黙って落とさないよう正規化して突き合わせる。
  const targetId = normalizeGuid(applicationId);

  return {
    ...query,
    data: {
      status: "ok" as const,
      histories: targetId
        ? fetched.histories.filter(
            (item) => normalizeGuid(item._ds_applicationid_value) === targetId,
          )
        : fetched.histories,
    },
  };
}

export function useMentionsByMessage(applicationId?: string) {
  const query = useDecisionFlowData();
  const allMentions = query.data?.mentions ?? [];
  const messageIds = new Set(
    (query.data?.messages ?? [])
      .filter((m) => m._ds_applicationid_value === applicationId)
      .map((m) => m.ds_messageid),
  );
  const map = new Map<string, typeof allMentions>();
  for (const mention of allMentions) {
    const messageId = mention._ds_messageid_value;
    if (!messageId || !messageIds.has(messageId)) continue;
    if (!map.has(messageId)) map.set(messageId, []);
    map.get(messageId)!.push(mention);
  }
  return { ...query, data: map };
}

export function useMentionsForCurrentUser() {
  const query = useDecisionFlowData();
  const { systemUserId } = useCurrentSystemUser();
  const mentions = query.data?.mentions ?? [];
  return {
    ...query,
    data: filterRowsForCurrentUser(
      mentions,
      systemUserId,
      "_ds_targetuserid_value",
    ),
  };
}

export function useUpdateApplication() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: Partial<Application> & { id: string }) =>
      DataverseService.updateApplication(payload),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

export function useRequestApplicationDelegation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (
      input: Parameters<typeof DataverseService.requestApplicationDelegation>[0],
    ) => DataverseService.requestApplicationDelegation(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

export function useDeleteApplication() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (applicationId: string) =>
      DataverseService.deleteApplication(applicationId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

export function useGenerateAiDecision() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (applicationId: string) =>
      DataverseService.generateAiDecision(applicationId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

/** Applicant's regulation check before submitting. Nothing is saved, so nothing to refetch. */
export function useCheckRegulation() {
  return useMutation({
    mutationFn: (form: Parameters<typeof DataverseService.checkRegulation>[0]) =>
      DataverseService.checkRegulation(form),
  });
}

export function useSaveDraft() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: Parameters<typeof DataverseService.saveDraft>[0]) =>
      DataverseService.saveDraft(payload),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

export function useConfirmFinalSubmit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (applicationId: string) =>
      DataverseService.confirmFinalSubmit(applicationId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

export function useCreateApplication() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (application: Omit<Application, "ds_applicationid">) =>
      DataverseService.createApplication(application),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

export function useCreateMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (message: Omit<Message, "ds_messageid">) =>
      DataverseService.createMessage(message),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

export function useMarkMentionRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (mentionId: string) =>
      DataverseService.markMentionRead(mentionId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

export function useCreateMention() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (mention: Parameters<typeof DataverseService.createMention>[0]) =>
      DataverseService.createMention(mention),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

export function useCreateResource() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateResourceInput) =>
      DataverseService.createResource(payload.resource),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

export function useDeleteResource() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (resourceId: string) =>
      DataverseService.deleteResource(resourceId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

export function useCreateCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (category: Omit<Category, "ds_categoryid">) =>
      DataverseService.createCategory(category),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

export function useUpdateCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: Partial<Category> & { id: string }) =>
      DataverseService.updateCategory(payload),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

export function useDeleteCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (categoryId: string) =>
      DataverseService.deleteCategory(categoryId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

export function useDeleteDecisionOption() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (optionId: string) =>
      DataverseService.deleteDecisionOption(optionId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

export function useCreateDecisionOption() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (option: Omit<DecisionOption, "ds_decisionoptionid">) =>
      DataverseService.createDecisionOption(option),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

export function useUpdateDecisionOption() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: Partial<DecisionOption> & { id: string }) =>
      DataverseService.updateDecisionOption(payload),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

export function useCreateDecision() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (decision: CreateDecisionInput) =>
      DataverseService.createDecision(decision),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

export function useCreateParticipant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (participant: Omit<Participant, "ds_participantid">) =>
      DataverseService.createParticipant(participant),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

export function useAddParticipantWithMention() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (
      input: Parameters<typeof DataverseService.addParticipantWithMention>[0],
    ) => DataverseService.addParticipantWithMention(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}

export function useDeleteParticipant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: DeleteParticipantInput) =>
      DataverseService.deleteParticipant(payload),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all }),
  });
}
