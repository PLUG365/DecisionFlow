import { expect, it } from "vitest"
import { buildGroups, eligiblePatterns, parseSuggestions, validateRoute } from "./approval-groups"
const groups = buildGroups([
  { ds_approvalgroupid:"a", ds_name:"営業", _ds_deciderid_value:"x" },
  { ds_approvalgroupid:"b", ds_name:"開発", _ds_deciderid_value:"y" },
], [{_ds_approvalgroupid_value:"a",_ds_userid_value:"y"}])
const categories = [
  {ds_categoryid:"1", ds_name:"一般"},
  {ds_categoryid:"2", ds_name:"開発用", _ds_approvalgroupid_value:"b"},
]
it("全グループを受付先とし既定担当者と兼務を保持",()=>{
  expect(groups.map(g=>g.approverIds)).toEqual([["x","y"],["y"]])
  expect(eligiblePatterns(categories,"a")).toEqual([categories[0]])
})
it("グループをまたぐ担当・規程と消失した受付先を拒否",()=>{
  expect(validateRoute(groups,categories,"a","y","1")).toBe("")
  expect(validateRoute(groups,categories,"b","x","1")).toBeTruthy()
  expect(validateRoute(groups,categories,"a","y","2")).toBeTruthy()
  expect(validateRoute(groups,categories,"c","y","1")).toBeTruthy()
})
it("提案は受付先のみに限定し不正出力では手動選択",()=>{
  expect(parseSuggestions('[{"index":1,"reason":"合致"},{"index":1},{"index":9}]',groups)).toEqual([{id:"b",reason:"合致"}])
  expect(parseSuggestions('error',groups)).toEqual([])
})
