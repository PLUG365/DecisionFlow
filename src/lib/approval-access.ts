import {
  ApplicationStage, ParticipantRole,
  type Application, type ApplicationResource, type Participant,
} from "@/types/decisionflow";
import { normalizeGuid } from "./decisionflow-utils";

// UI policy for grouped applications. Every server operation also needs a live check.
export interface ApprovalAccessInput {
  application: Application;
  currentSystemUserId: string | null | undefined;
  participants: readonly Participant[];
  /** Only current members of this application's approval group. */
  approverIds: readonly string[];
}

function contributors({ application, participants }: ApprovalAccessInput) {
  const id = normalizeGuid(application.ds_applicationid);
  // Applicant and Decider rows are generated automatically. Old assignments
  // must never keep access after a transfer or an approver's departure.
  return participants
    .filter(p => id && p.ds_role === ParticipantRole.Contributor &&
      normalizeGuid(p._ds_applicationid_value) === id)
    .map(p => normalizeGuid(p._ds_userid_value));
}

export function getApprovalAccess(input: ApprovalAccessInput) {
  const { application, approverIds } = input;
  const actor = normalizeGuid(input.currentSystemUserId);
  const draft = application.ds_stage === ApplicationStage.Draft;
  const submitted = application.ds_stage === ApplicationStage.Submitted;
  const decided = application.ds_stage === ApplicationStage.Decided;
  const valid = Boolean(actor && normalizeGuid(application.ds_applicationid)) && (draft || submitted || decided);
  const owner = valid && actor === normalizeGuid(application._createdby_value);
  const approver = valid && !draft && approverIds.some(id => normalizeGuid(id) === actor);
  const assigned = approver && actor === normalizeGuid(application._ds_deciderid_value);
  const canRead = owner || approver || (valid && contributors(input).includes(actor));
  return {
    canRead, canAskAi: canRead, canDraftComment: canRead,
    canPost: canRead, canMention: canRead, canAddResource: canRead,
    canEdit: owner && draft, canSubmit: owner && draft,
    canManageParticipants: owner || assigned,
    canChangeDecider: (owner && draft) || (assigned && submitted),
    canRunAiCheck: !decided && (owner || assigned),
    canDecide: assigned && submitted,
  };
}

export function canDeleteOwnResource(
  input: ApprovalAccessInput,
  resource: Pick<ApplicationResource, "_ds_applicationid_value" | "_createdby_value">,
) {
  return getApprovalAccess(input).canRead &&
    normalizeGuid(resource._ds_applicationid_value) === normalizeGuid(input.application.ds_applicationid) &&
    normalizeGuid(resource._createdby_value) === normalizeGuid(input.currentSystemUserId);
}

export function getCommentRecipients(input: ApprovalAccessInput, mentionedIds: readonly string[]) {
  if (!getApprovalAccess(input).canPost) return [];
  const author = normalizeGuid(input.currentSystemUserId);
  const candidates = [
    input.application._createdby_value, input.application._ds_deciderid_value,
    ...contributors(input), ...mentionedIds,
  ];
  const recipients = new Set<string>();
  for (const candidate of candidates) {
    const id = normalizeGuid(candidate);
    if (id && id !== author && getApprovalAccess({ ...input, currentSystemUserId: id }).canRead) {
      recipients.add(id);
    }
  }
  return [...recipients];
}
