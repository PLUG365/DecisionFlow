import { getClient } from "@microsoft/power-apps/data"
import { dataSourcesInfo } from "../../.power/schemas/appschemas/dataSourcesInfo"
import { buildGroups, type GroupRow, type MemberRow } from "@/lib/approval-groups"
import { readAllPages } from "./paging"

const client = getClient(dataSourcesInfo)
const groups = "ds_approvalgroups"
const members = "ds_approvalmembers"

// A partial page would silently drop approvers, so anything but a complete read fails.
// (Until 2026-12-21 this checked a `nextLink` the SDK never returns; it returns skipToken.)
async function read<T>(table: string, filter?: string) {
  const result = await readAllPages<T>((options) => client.retrieveMultipleRecordsAsync<T>(table, options), filter ? { filter } : {})
  if (!result.success || !result.data) throw new Error("承認グループを全件取得できませんでした。")
  return result.data
}

export async function listGroups() {
  // Inactive groups are included for read/decide checks on existing applications.
  const [rows, assignments] = await Promise.all([read<GroupRow>(groups), read<MemberRow>(members, "statecode eq 0")])
  return buildGroups(rows,assignments)
}

export async function createGroup(name: string, decider: string, description: string) {
  const record = {
    ds_name: name.trim(),
    ds_description: description.trim(),
    "ds_deciderid@odata.bind": "/systemusers(" + decider + ")",
  }
  const result = await client.createRecordAsync<typeof record, GroupRow>(groups, record)
  if (!result.success) throw new Error("グループを作成できませんでした。")
}

export async function setMembership(groupId: string, userId: string, add: boolean) {
  const rows = await read<MemberRow>(members, "statecode eq 0")
  const current = rows.filter(m=>m._ds_approvalgroupid_value===groupId && m._ds_userid_value===userId)
  if (add) {
    if (current.length) return
    const record = {
      ds_name: "承認メンバー",
      "ds_approvalgroupid@odata.bind": "/ds_approvalgroups("+groupId+")",
      "ds_userid@odata.bind": "/systemusers("+userId+")",
    }
    const result = await client.createRecordAsync<typeof record, MemberRow>(members,record)
    if (!result.success) throw new Error("メンバーを追加できませんでした。")
    return
  }
  // Remove every matching row so an old duplicate cannot keep the membership alive.
  for (const row of current) {
    if (!row.ds_approvalmemberid) continue
    const result = await client.deleteRecordAsync(members,row.ds_approvalmemberid)
    if (!result.success) throw new Error("メンバーを解除できませんでした。")
  }
}
