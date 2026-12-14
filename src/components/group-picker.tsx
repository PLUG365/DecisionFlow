import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { MicrosoftCopilotStudioService } from "@/generated/services/MicrosoftCopilotStudioService"
import { buildCopilotRequestBody, extractCopilotText } from "@/lib/copilot-response"
import { activeGroups, eligiblePatterns, parseSuggestions } from "@/lib/approval-groups"
import type { ApprovalGroup, Category } from "@/types/decisionflow"
import { Button } from "./ui/button"
import { Input } from "./ui/input"
import { Combobox } from "./ui/combobox"

// Use only a dedicated read-only classifier with no knowledge or action tools.
const classifier = import.meta.env.VITE_DECISIONFLOW_ROUTING_AGENT

export function GroupPicker({groups,categories,value,onChange}:{
  groups:ApprovalGroup[],categories:Category[],value:string,onChange:(id:string)=>void
}) {
  const [purpose,setPurpose] = useState("")
  // Only groups accepting applications are offered, to people and to the AI alike.
  const open = activeGroups(groups)
  const suggestion = useMutation({
    mutationFn: async () => {
      const catalog = open.map((g,index)=>({
        index, name:g.ds_name, description:g.ds_description,
        patterns:eligiblePatterns(categories,g.ds_approvalgroupid).map(c=>c.ds_name),
      }))
      const message = "目的に合う申請先を最大3件、JSON配列 [{\"index\":0,\"reason\":\"理由\"}] のみで回答してください。候補にない場合は []。"+
        JSON.stringify({purpose,catalog})
      const result = await MicrosoftCopilotStudioService.ExecuteCopilotAsyncV2(classifier,buildCopilotRequestBody({message}))
      return parseSuggestions(extractCopilotText(result),open)
    },
  })
  const group = groups.find(g=>g.ds_approvalgroupid===value)
  return <div className="space-y-2">
    <div className="font-semibold">申請先（必須）</div>
    <Combobox options={open.map(g=>({label:g.ds_name,value:g.ds_approvalgroupid}))}
      placeholder="申請先を選択" value={value} onValueChange={onChange}/>
    {!open.length && <p role="status">受付中のグループがありません。管理者にご確認ください。</p>}
    {group && !group.active && <p role="alert">「{group.ds_name}」は受付を停止しています。別の申請先を選んでください。</p>}
    {group?.active && <p className="text-sm text-muted-foreground">{group.ds_description} 提出後は「{group.ds_name}」の承認者全員が閲覧・投稿できます。</p>}
    {classifier && open.length>0 && <details>
      <summary className="cursor-pointer text-primary">申請先に迷ったらAIに相談</summary>
      <label className="block py-2">申請の目的（個人情報や機密は入力しないでください）
        <Input value={purpose} disabled={suggestion.isPending} onChange={e=>{setPurpose(e.target.value);suggestion.reset()}} placeholder="例：新しい業務ソフトを購入したい"/>
      </label>
      <Button type="button" disabled={!purpose.trim() || suggestion.isPending} onClick={()=>suggestion.mutate()}>{suggestion.isPending?"確認中…":"候補を探す"}</Button>
      {(suggestion.isError || suggestion.data?.length===0) && <p role="status">候補が見つかりません。上の一覧から選べます。</p>}
      {suggestion.data?.map(s=>{
        const g=open.find(g=>g.ds_approvalgroupid===s.id)
        return g && <button key={s.id} type="button" className="mt-2 block w-full rounded-lg border p-3 text-left" onClick={()=>onChange(s.id)}><strong>{g.ds_name}</strong>{"　"}{s.reason}</button>
      })}
    </details>}
  </div>
}
