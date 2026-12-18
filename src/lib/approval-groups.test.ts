import { expect, it } from "vitest"
import {
  activeGroups,
  buildGroups,
  canEditGroupCategories,
  defaultMasterGroupId,
  eligiblePatterns,
  formatApprovalGroupLabel,
  memberApprovalGroups,
  selectableDashboardGroups,
  validateRoute,
} from "./approval-groups"
const groups = buildGroups([
  { ds_approvalgroupid:"a", ds_name:"営業", _ds_deciderid_value:"x", statecode:0 },
  { ds_approvalgroupid:"b", ds_name:"開発", _ds_deciderid_value:"y", statecode:0 },
  { ds_approvalgroupid:"c", ds_name:"旧組織", _ds_deciderid_value:"z", statecode:1 },
], [{_ds_approvalgroupid_value:"a",_ds_userid_value:"y"}])
const categories = [
  {ds_categoryid:"1", ds_name:"営業用", _ds_approvalgroupid_value:"a"},
  {ds_categoryid:"2", ds_name:"開発用", _ds_approvalgroupid_value:"b"},
  {ds_categoryid:"3", ds_name:"一般（グループなし）"},
]
it("全グループを受付先とし既定担当者と兼務を保持",()=>{
  expect(groups.map(g=>g.approverIds)).toEqual([["x","y"],["y"],["z"]])
  expect(eligiblePatterns(categories,"a")).toEqual([categories[0]])
})
it("グループのないカテゴリはどの申請先でも選べない（2026-12-18、プラグインと同じ判定）",()=>{
  expect(eligiblePatterns(categories,"b")).toEqual([categories[1]])
  expect(validateRoute(groups,categories,"a","y","3")).toBeTruthy()
})
it("無効化したグループは閲覧判定に残し、受付先には出さない",()=>{
  expect(groups.find(g=>g.ds_approvalgroupid==="c")?.active).toBe(false)
  expect(activeGroups(groups).map(g=>g.ds_approvalgroupid)).toEqual(["a","b"])
  expect(validateRoute(groups,categories,"c","z","1")).toBeTruthy()
})
it("グループをまたぐ担当・規程と消失した受付先を拒否",()=>{
  expect(validateRoute(groups,categories,"a","y","1")).toBe("")
  expect(validateRoute(groups,categories,"b","x","1")).toBeTruthy()
  expect(validateRoute(groups,categories,"a","y","2")).toBeTruthy()
  expect(validateRoute(groups,categories,"d","y","1")).toBeTruthy()
  expect(validateRoute(groups,categories,"a","y","1","y")).toBeTruthy()
  expect(validateRoute(groups,categories,"a","y","1","x")).toBe("")
})
it("カテゴリの編集可否は所属承認者と管理者のみ許可する",()=>{
  expect(canEditGroupCategories(groups[0], "x", false)).toBe(true)
  expect(canEditGroupCategories(groups[0], "Y", false)).toBe(true)
  expect(canEditGroupCategories(groups[1], "x", false)).toBe(false)
  expect(canEditGroupCategories(groups[1], "other", true)).toBe(true)
  expect(canEditGroupCategories(undefined, "x", true)).toBe(false)
})
it("ダッシュボードの対象グループは管理者は全件、一般は所属と閲覧中申請のグループに絞る",()=>{
  expect(memberApprovalGroups(groups, "x").map(g => g.ds_approvalgroupid)).toEqual(["a"])
  expect(selectableDashboardGroups(groups, [], "x", false).map(g => g.ds_approvalgroupid)).toEqual(["a"])
  expect(selectableDashboardGroups(groups, [{ _ds_approvalgroupid_value: "b" }], "x", false).map(g => g.ds_approvalgroupid)).toEqual(["a", "b"])
  expect(selectableDashboardGroups(groups, [], "other", true).map(g => g.ds_approvalgroupid)).toEqual(["a", "b", "c"])
})
it("マスタ画面の初期グループは編集可能なグループを優先し、ラベルは受付停止中を併記する",()=>{
  expect(defaultMasterGroupId(groups, "y", false)).toBe("a")
  expect(defaultMasterGroupId(groups, "z", false)).toBe("c")
  expect(formatApprovalGroupLabel(groups[0])).toBe("営業")
  expect(formatApprovalGroupLabel(groups[2])).toBe("旧組織（受付停止中）")
})
