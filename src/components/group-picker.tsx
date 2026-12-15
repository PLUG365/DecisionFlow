import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { MicrosoftCopilotStudioService } from "@/generated/services/MicrosoftCopilotStudioService"
import { buildCopilotRequestBody, extractCopilotText } from "@/lib/copilot-response"
import { activeGroups, eligiblePatterns, parseSuggestions } from "@/lib/approval-groups"
import type { ApprovalGroup, Category } from "@/types/decisionflow"
import { AlertTriangle, Sparkles } from "lucide-react"
import { Button } from "./ui/button"
import { Input } from "./ui/input"
import { Label } from "./ui/label"
import { Combobox } from "./ui/combobox"

// Use only a dedicated read-only classifier with no knowledge or action tools.
const classifier = import.meta.env.VITE_DECISIONFLOW_ROUTING_AGENT

export function GroupPicker({groups,categories,value,onChange}:{
  groups:ApprovalGroup[],categories:Category[],value:string,onChange:(id:string)=>void
}) {
  const [purpose,setPurpose] = useState("")
  const [asking,setAsking] = useState(false)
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
  return <div className="min-w-0 space-y-3">
    <div className="space-y-2">
      <Label>申請先 <span className="text-xs font-normal text-muted-foreground">・必須</span></Label>
      <Combobox options={open.map(g=>({label:g.ds_name,value:g.ds_approvalgroupid}))}
        placeholder="申請先を選択" value={value} onValueChange={onChange}/>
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
    {classifier && open.length>0 && <div className="space-y-3">
      <Button type="button" variant="link" className="h-auto p-0" aria-expanded={asking} aria-controls="group-ai-suggest"
        onClick={()=>setAsking(!asking)}>
        <Sparkles className="mr-1 h-4 w-4" aria-hidden="true"/>申請先に迷ったらAIに相談
      </Button>
      {asking && <div id="group-ai-suggest" className="space-y-3 rounded-lg border p-4">
        <div className="space-y-2">
          <Label htmlFor="group-ai-purpose">申請の目的</Label>
          <Input id="group-ai-purpose" value={purpose} disabled={suggestion.isPending} aria-describedby="group-ai-note"
            onChange={e=>{setPurpose(e.target.value);suggestion.reset()}} placeholder="例：新しい業務ソフトを購入したい"/>
          <p id="group-ai-note" className="text-sm text-muted-foreground">個人情報や機密は入力しないでください。</p>
        </div>
        <Button type="button" variant="outline" disabled={!purpose.trim() || suggestion.isPending} onClick={()=>suggestion.mutate()}>
          {suggestion.isPending?"確認中…":"候補を探す"}
        </Button>
        {(suggestion.isError || suggestion.data?.length===0) && <p role="status" className="text-sm text-muted-foreground">候補が見つかりません。上の一覧から選べます。</p>}
        {suggestion.data?.map(s=>{
          const g=open.find(g=>g.ds_approvalgroupid===s.id)
          return g && <button key={s.id} type="button" aria-pressed={value===s.id}
            className="block min-h-12 w-full rounded-lg border p-3 text-left hover:bg-muted aria-pressed:border-primary aria-pressed:bg-accent"
            onClick={()=>onChange(s.id)}>
            <span className="block font-semibold">{g.ds_name}</span>
            <span className="block text-sm text-muted-foreground">{s.reason}</span>
          </button>
        })}
      </div>}
    </div>}
  </div>
}
