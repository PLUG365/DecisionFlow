import { activeGroups } from "@/lib/approval-groups"
import type { ApprovalGroup } from "@/types/decisionflow"
import { AlertTriangle } from "lucide-react"
import { Label } from "./ui/label"
import { Combobox } from "./ui/combobox"

export function GroupPicker({groups,value,onChange}:{
  groups:ApprovalGroup[],value:string,onChange:(id:string)=>void
}) {
  // Only groups accepting applications are offered.
  const open = activeGroups(groups)
  const group = groups.find(g=>g.ds_approvalgroupid===value)
  return <div className="min-w-0 space-y-2">
    <Label>申請先 <span aria-hidden="true">*</span></Label>
    <Combobox options={open.map(g=>({label:g.ds_name,value:g.ds_approvalgroupid}))}
      accessibleLabel="申請先（必須）" placeholder="申請先を選択" value={value} onValueChange={onChange}/>
    {!open.length && <p role="status" className="text-sm text-muted-foreground">受付中のグループがありません。管理者にご確認ください。</p>}
    {group && !group.active && <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true"/>
      「{group.ds_name}」は受付を停止しています。別の申請先を選んでください。
    </p>}
    {group?.active && <p className="text-sm text-muted-foreground">
      {group.ds_description && <>{group.ds_description}<br/></>}
      提出後は「{group.ds_name}」の承認メンバー全員が閲覧・投稿できます。
    </p>}
  </div>
}
