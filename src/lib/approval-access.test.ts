import { describe, expect, it } from "vitest";
import { ApplicationStage as Stage, ParticipantRole } from "@/types/decisionflow";
import {
  canDeleteOwnResource,
  getApprovalAccess,
  getCommentRecipients,
  type ApprovalAccessInput,
} from "./approval-access";

function context(currentSystemUserId: string | null, stage: ApprovalAccessInput["application"]["ds_stage"] = Stage.Submitted): ApprovalAccessInput {
  return {
    currentSystemUserId,
    application: {
      ds_applicationid: "a", ds_name: "A", ds_stage: stage,
      _createdby_value: "owner", _ds_deciderid_value: "lead",
    },
    participants: [
      { ds_name: "C", ds_participantid: "1", _ds_applicationid_value: "A", _ds_userid_value: "guest", ds_role: ParticipantRole.Contributor },
      { ds_name: "B", ds_participantid: "2", _ds_applicationid_value: "b", _ds_userid_value: "other", ds_role: ParticipantRole.Contributor },
      { ds_name: "D", ds_participantid: "3", _ds_applicationid_value: "a", _ds_userid_value: "lead", ds_role: ParticipantRole.Decider },
    ],
    approverIds: ["LEAD", "peer", "observer"],
  };
}

describe("approval group access", () => {
  // 2026-12-14 decision: the applicant may reassign after submission as well.
  // 2026-12-16 decision: AI decisions are read by the approval group (and admins) only,
  // and run by the assigned decider only (docs/AI_DECISION_GROUP_ONLY.md).
  it.each([
    ["owner", true, false, false],
    ["guest", false, false, false],
    ["peer", false, false, true],
    ["lead", true, true, true],
  ] as const)("G3/G7/G9 submitted application for %s", (actor, manager, assigned, group) => {
    expect(getApprovalAccess(context(actor))).toEqual({
      canRead: true, canAskAi: true, canDraftComment: true,
      canPost: true, canMention: true, canAddResource: true,
      canEdit: false, canSubmit: false, canManageParticipants: manager,
      canChangeDecider: manager, canReadAi: group, canRunAi: assigned, canDecide: assigned,
    });
  });

  it("keeps AI decisions from applicants and participants outside the group", () => {
    for (const stage of [Stage.Draft, Stage.Submitted, Stage.Decided]) {
      for (const actor of ["owner", "guest"]) {
        expect(getApprovalAccess(context(actor, stage))).toMatchObject({ canReadAi: false, canRunAi: false });
      }
      // A draft (including a sent-back one) is hidden from the group as well.
      expect(getApprovalAccess(context("lead", stage)).canReadAi).toBe(stage !== Stage.Draft);
    }
    // An applicant who is also in the group reads them once submitted, but never runs them.
    const memberApplicant = { ...context("owner"), approverIds: ["owner", "lead"] };
    expect(getApprovalAccess(memberApplicant)).toMatchObject({ canReadAi: true, canRunAi: false });
    // Leaving the group ends it.
    expect(getApprovalAccess({ ...context("lead"), approverIds: [] })).toMatchObject({ canReadAi: false, canRunAi: false });
    // Admins read them (trusted, 2026-12-15) but do not run them.
    expect(getApprovalAccess({ ...context("admin", Stage.Draft), isAdmin: true })).toMatchObject({ canReadAi: true, canRunAi: false });
  });

  it("lets admins read every application without joining the discussion", () => {
    const admin = { ...context("admin"), isAdmin: true };
    expect(getApprovalAccess(admin)).toMatchObject({
      canRead: true, canAskAi: true, canPost: false, canMention: false,
      canAddResource: false, canManageParticipants: false, canDecide: false,
    });
    expect(getApprovalAccess({ ...admin, application: { ...admin.application, ds_stage: Stage.Draft } }).canRead).toBe(true);
    // An admin is not notified or mentionable just for being an admin.
    expect(getCommentRecipients({ ...context("owner"), isAdmin: true }, ["admin"])).not.toContain("admin");
  });

  it("never lets the applicant decide their own application", () => {
    const self = context("owner");
    self.application = { ...self.application, _ds_deciderid_value: "owner" };
    self.approverIds = ["owner", "peer"];
    expect(getApprovalAccess(self).canDecide).toBe(false);
  });

  it("lets the applicant unblock an application whose assignee left the group", () => {
    const input = { ...context("owner"), approverIds: ["peer"] };
    expect(getApprovalAccess(input).canChangeDecider).toBe(true);
    expect(getApprovalAccess({ ...input, currentSystemUserId: "lead" }).canChangeDecider).toBe(false);
  });

  it.each(["other", "", " ", null])("G3/G4 denies unrelated or missing identity %s", actor => {
    expect(Object.values(getApprovalAccess(context(actor))).some(Boolean)).toBe(false);
  });

  it("G2 keeps draft private even if the assignee has an auto-created participant row", () => {
    for (const actor of ["lead", "peer"]) {
      expect(getApprovalAccess(context(actor, Stage.Draft)).canRead).toBe(false);
    }
    expect(getApprovalAccess(context("guest", Stage.Draft)).canRead).toBe(true);
    expect(getApprovalAccess(context("owner", Stage.Draft))).toMatchObject({
      canEdit: true, canSubmit: true, canChangeDecider: true,
    });
  });

  it("G5 distinguishes loss of membership from explicit sharing", () => {
    const input = { ...context("lead"), approverIds: [] };
    expect(getApprovalAccess(input).canRead).toBe(false);
    const shared = { ...input, participants: input.participants.map(p => ({ ...p, ds_role: ParticipantRole.Contributor })) };
    expect(getApprovalAccess(shared)).toMatchObject({ canAskAi: true, canPost: true, canDecide: false });
    expect(getApprovalAccess({ ...shared, participants: [] }).canAskAi).toBe(false);
  });

  it("G7/G9 retains discussion after decision without reopening the decision", () => {
    for (const actor of ["owner", "lead", "peer", "guest"]) {
      expect(getApprovalAccess(context(actor, Stage.Decided))).toMatchObject({
        canPost: true, canAddResource: true, canAskAi: true, canEdit: false,
        canDecide: false, canChangeDecider: false, canRunAi: false,
      });
    }
  });

  it("G8 excludes author and inaccessible targets, deduplicates mentions and skips silent peers", () => {
    expect(getCommentRecipients(context("OWNER"), ["PEER", "peer", "guest", "other", "owner"]).sort())
      .toEqual(["guest", "lead", "peer"]);
    expect(getCommentRecipients(context("other"), ["guest"])).toEqual([]);
    expect(getCommentRecipients(context("owner", Stage.Draft), ["peer"])).toEqual(["guest"]);
    expect(getCommentRecipients({ ...context("owner"), approverIds: [] }, ["lead"])).toEqual(["guest"]);
  });

  it("G9 checks resource ownership and parent application together", () => {
    const resource = { _ds_applicationid_value: "a", _createdby_value: "peer" };
    expect(canDeleteOwnResource(context("PEER"), resource)).toBe(true);
    expect(canDeleteOwnResource(context("owner"), resource)).toBe(false);
    expect(canDeleteOwnResource(context("peer"), { ...resource, _ds_applicationid_value: "b" })).toBe(false);
    expect(canDeleteOwnResource({ ...context("peer"), approverIds: [] }, resource)).toBe(false);
  });
});
