import type { ApprovalGroup, Category } from "@/types/decisionflow"

export type GroupRow = Omit<ApprovalGroup, "approverIds" | "active"> & { statecode?: number }
export type MemberRow = { _ds_approvalgroupid_value: string; _ds_userid_value: string; ds_approvalmemberid?: string }

// Inactive groups stay in the list: deactivation stops intake only, and existing
// applications still need their approvers for read/decide checks.
export function buildGroups(groups: GroupRow[], members: MemberRow[]): ApprovalGroup[] {
  return groups.filter(g => g._ds_deciderid_value && g.ds_approvalgroupid).map(({ statecode, ...g }) => ({
    ...g, active: statecode === undefined || statecode === 0,
    approverIds: [...new Set([g._ds_deciderid_value, ...members
      .filter(m => m._ds_approvalgroupid_value === g.ds_approvalgroupid && m._ds_userid_value)
      .map(m => m._ds_userid_value)])],
  }))
}

/** Groups that accept new applications. */
export function activeGroups(groups: ApprovalGroup[]) {
  return groups.filter(g => g.active)
}

export function eligiblePatterns(categories: Category[], groupId: string) {
  // カテゴリは承認グループごと（2026-12-18）。グループのないカテゴリはプラグインも受け付けない。
  return categories.filter(c => c._ds_approvalgroupid_value === groupId)
}

export function validateRoute(groups: ApprovalGroup[], categories: Category[], groupId: string, deciderId: string, categoryId: string, authorId?: string | null) {
  const group = activeGroups(groups).find(g => g.ds_approvalgroupid === groupId)
  if (!group) return "受付中の申請先を選んでください。"
  if (!group.approverIds.includes(deciderId)) return "申請先の判断者を選んでください。"
  if (authorId && authorId === deciderId) return "自分以外の判断者を選んでください。"
  if (!eligiblePatterns(categories,groupId).some(c => c.ds_categoryid === categoryId)) return "申請先に合う申請パターンを選んでください。"
  return ""
}
