import type { Application, ApprovalGroup, Category } from "@/types/decisionflow"

export type GroupRow = Omit<ApprovalGroup, "approverIds" | "active"> & { statecode?: number }
export type MemberRow = { _ds_approvalgroupid_value: string; _ds_userid_value: string; ds_approvalmemberid?: string }

function sameId(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  return a.trim().replace(/^\{|\}$/g, "").toLowerCase() === b.trim().replace(/^\{|\}$/g, "").toLowerCase()
}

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

export function formatApprovalGroupLabel(group: ApprovalGroup | undefined): string {
  if (!group) return ""
  return group.active ? group.ds_name : `${group.ds_name}（受付停止中）`
}

export function sortApprovalGroups(groups: ApprovalGroup[]): ApprovalGroup[] {
  return [...groups].sort((left, right) => {
    if (left.active !== right.active) return left.active ? -1 : 1
    return left.ds_name.localeCompare(right.ds_name, "ja")
  })
}

export function memberApprovalGroups(
  groups: ApprovalGroup[],
  userId: string | null | undefined,
): ApprovalGroup[] {
  if (!userId) return []
  return sortApprovalGroups(
    groups.filter((g) => g.approverIds.some((id) => sameId(id, userId))),
  )
}

export function canEditGroupCategories(
  group: ApprovalGroup | undefined,
  userId: string | null | undefined,
  isAdmin: boolean,
): boolean {
  if (!group) return false
  if (isAdmin) return true
  if (!userId) return false
  return group.approverIds.some((id) => sameId(id, userId))
}

export function selectableDashboardGroups(
  groups: ApprovalGroup[],
  applications: Pick<Application, "_ds_approvalgroupid_value">[],
  userId: string | null | undefined,
  isAdmin: boolean,
): ApprovalGroup[] {
  if (isAdmin) return sortApprovalGroups(groups)
  const memberIds = new Set(
    memberApprovalGroups(groups, userId).map((g) => g.ds_approvalgroupid),
  )
  const appGroupIds = new Set(
    applications
      .map((a) => a._ds_approvalgroupid_value)
      .filter((id): id is string => Boolean(id)),
  )
  return sortApprovalGroups(
    groups.filter(
      (g) =>
        memberIds.has(g.ds_approvalgroupid) ||
        [...appGroupIds].some((id) => sameId(id, g.ds_approvalgroupid)),
    ),
  )
}

export function defaultMasterGroupId(
  groups: ApprovalGroup[],
  userId: string | null | undefined,
  isAdmin: boolean,
): string {
  const sorted = sortApprovalGroups(groups)
  const editable = sorted.find((g) => canEditGroupCategories(g, userId, isAdmin))
  return editable?.ds_approvalgroupid ?? sorted[0]?.ds_approvalgroupid ?? ""
}

export function eligiblePatterns(categories: Category[], groupId: string) {
  // カテゴリは承認グループごと（2026-12-18）。グループのないカテゴリはプラグインも受け付けない。
  return categories.filter(c => sameId(c._ds_approvalgroupid_value, groupId))
}

export function validateRoute(groups: ApprovalGroup[], categories: Category[], groupId: string, deciderId: string, categoryId: string, authorId?: string | null) {
  const group = activeGroups(groups).find(g => g.ds_approvalgroupid === groupId)
  if (!group) return "受付中の申請先を選んでください。"
  if (!group.approverIds.includes(deciderId)) return "申請先の判断者を選んでください。"
  if (authorId && authorId === deciderId) return "自分以外の判断者を選んでください。"
  if (!eligiblePatterns(categories,groupId).some(c => c.ds_categoryid === categoryId)) return "申請先に合う申請パターンを選んでください。"
  return ""
}
