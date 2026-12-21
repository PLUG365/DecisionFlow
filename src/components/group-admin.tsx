import { useEffect, useRef, useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Info, Plus } from "lucide-react"
import { useDecisionFlowData, queryKeys } from "@/hooks/use-decisionflow"
import { useNotification } from "@/hooks/use-notification"
import { createGroup, setMembership } from "@/services/approval-groups-service"
import { DataverseService } from "@/services/dataverse-service"
import { Badge } from "./ui/badge"
import { Button } from "./ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card"
import { Input } from "./ui/input"
import { Label } from "./ui/label"
import { Textarea } from "./ui/textarea"
import { Combobox } from "./ui/combobox"
import { FormColumns, FormSection } from "./form-modal"

// The approval plugin reads a group's members in one page and denies beyond 5,000 (Dataverse's
// page limit), so warn well before that (2026-12-21, help-limits).
const MEMBER_WARNING = 4000

export function GroupAdmin() {
  const {data} = useDecisionFlowData()
  const groups = data?.approvalGroups ?? []
  const people = (data?.deciders ?? []).map(u=>({value:u.systemuserid,label:u.fullname || "名前なし"}))
  const [adding,setAdding] = useState<boolean|null>(null)
  const [name,setName] = useState("")
  const [description,setDescription] = useState("")
  const [owner,setOwner] = useState("")
  const [selected,setSelected] = useState("")
  const [member,setMember] = useState("")
  const [pattern,setPattern] = useState("")
  const [remove,setRemove] = useState("")
  const group = groups.find(g=>g.ds_approvalgroupid===selected)
  // With no groups yet, the add form is the only useful thing on the card.
  const showAdd = adding ?? !groups.length
  const client = useQueryClient()
  const toast = useNotification()
  const save = useMutation({
    mutationFn: (action:()=>Promise<unknown>)=>action(),
    onSuccess: async ()=>{
      await client.invalidateQueries({queryKey:queryKeys.all})
      setMember("");setRemove("");setPattern("")
      toast.success("承認グループの設定を保存しました。")
    },
    onError: ()=>toast.error("保存を確認できませんでした。再読み込みして設定を確認してください。"),
    retry:false,
  })
  const addButton = useRef<HTMLDivElement>(null)
  const returnFocus = useRef(false)
  useEffect(()=>{
    // The toggle unmounts while the form is open; hand focus back once it returns.
    if (!showAdd && returnFocus.current) { returnFocus.current=false; addButton.current?.querySelector("button")?.focus() }
  },[showAdd])
  const closeAdd = ()=>{returnFocus.current=true;setAdding(false);setName("");setDescription("");setOwner("")}
  const userName = (id:string)=>data?.users.find(u=>u.systemuserid===id)?.fullname || "登録済みユーザー"

  return <Card className="w-full">
    <CardHeader>
      <CardTitle>承認グループ</CardTitle>
      <CardDescription>申請の受付先と、提出後の申請を閲覧・判断できる承認メンバーを管理します。</CardDescription>
    </CardHeader>
    <CardContent className="space-y-6">
      {!showAdd && <div ref={addButton}><Button size="sm" variant="outline" onClick={()=>setAdding(true)}>
        <Plus className="mr-2 h-4 w-4"/>グループを追加
      </Button></div>}
      {showAdd && <div id="group-add-form" className="space-y-4 rounded-lg border p-4">
        <FormSection title="グループを追加">
          <FormColumns columns={2}>
            <div className="space-y-2">
              <Label htmlFor="group-name">グループ名 *</Label>
              <Input id="group-name" autoFocus={adding===true} value={name} onChange={e=>setName(e.target.value)} placeholder="例：営業部"/>
            </div>
            <div className="space-y-2">
              <Label>既定の判断者 *</Label>
              <Combobox options={people} value={owner} onValueChange={setOwner} placeholder="既定の判断者を選択"/>
            </div>
          </FormColumns>
          <div className="space-y-2">
            <Label htmlFor="group-description">受付内容</Label>
            <Textarea id="group-description" value={description} onChange={e=>setDescription(e.target.value)}
              placeholder="このグループが受け付ける申請の種類（申請者全員に表示されます）" aria-describedby="group-add-note"/>
          </div>
          <p id="group-add-note" className="text-sm text-muted-foreground">作成するとすぐに受付を始めます。既定の判断者は、提出後の申請を閲覧できます。申請パターンは共通のものを使います。</p>
        </FormSection>
        <div className="flex flex-wrap justify-end gap-2">
          {groups.length>0 && <Button variant="outline" onClick={closeAdd}>キャンセル</Button>}
          <Button disabled={!name.trim() || !owner || save.isPending || groups.some(g=>g.ds_name===name.trim())}
            onClick={()=>save.mutate(async()=>{await createGroup(name,owner,description);closeAdd()})}>作成して受付開始</Button>
        </div>
      </div>}

      {groups.length>0 && <div className="space-y-2">
        <Label>設定するグループ</Label>
        <Combobox options={groups.map(g=>({label:g.active ? g.ds_name : g.ds_name+"（受付停止中）",value:g.ds_approvalgroupid}))}
          value={selected} onValueChange={id=>{setSelected(id);setMember("");setRemove("");setPattern("")}} placeholder="グループを選択"/>
      </div>}

      {group && <div className="space-y-6">
        {!group.active && <p role="status" className="flex items-start gap-2 rounded-lg border p-3 text-sm">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true"/>
          このグループは受付を停止しています。提出済みの申請は、今の承認メンバーで判断・閲覧を続けます。
        </p>}

        <FormSection title="承認メンバー" description="承認メンバーは、このグループに提出された過去の申請も閲覧できます。">
          {group.approverIds.length > MEMBER_WARNING && <p role="status" className="flex items-start gap-2 rounded-lg border p-3 text-sm">
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true"/>
            承認メンバーが {group.approverIds.length.toLocaleString()} 人います。5,000 人を超えると、このグループの操作が拒否されます。グループを分けてください。
          </p>}
          <ul className="divide-y rounded-lg border">
            {group.approverIds.map(id=><li key={id} className="flex min-h-12 flex-wrap items-center justify-between gap-2 px-4 py-2">
              <span className="min-w-0 break-words">{userName(id)}</span>
              {id===group._ds_deciderid_value ? <Badge variant="secondary">既定の判断者</Badge> : remove===id ?
                <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={()=>setRemove("")}>戻る</Button>
                  <Button size="sm" variant="destructive" disabled={save.isPending} onClick={()=>save.mutate(()=>setMembership(selected,id,false))}>所属を解除する</Button></div> :
                <Button size="sm" variant="outline" onClick={()=>setRemove(id)}>解除</Button>}
            </li>)}
          </ul>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1 space-y-2">
              <Label>メンバーを追加</Label>
              <Combobox placeholder="承認メンバーを選択" options={people.filter(p=>!group.approverIds.includes(p.value))} value={member} onValueChange={setMember}/>
            </div>
            <Button disabled={!member || save.isPending} onClick={()=>save.mutate(()=>setMembership(selected,member,true))}>
              <Plus className="mr-2 h-4 w-4"/>追加
            </Button>
          </div>
        </FormSection>

        <FormSection title="専用の申請パターン" description="作成後、下のカテゴリ一覧で本文テンプレートと規程を編集できます。">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1 space-y-2">
              <Label htmlFor="group-pattern">パターン名</Label>
              <Input id="group-pattern" value={pattern} onChange={e=>setPattern(e.target.value)} placeholder="例：特別値引き申請"/>
            </div>
            <Button variant="outline" disabled={!pattern.trim() || save.isPending || data?.categories.some(c=>c.ds_name===pattern.trim())}
              onClick={()=>save.mutate(()=>DataverseService.createCategory({ds_name:pattern.trim(),_ds_approvalgroupid_value:selected}))}>
              <Plus className="mr-2 h-4 w-4"/>パターンを追加
            </Button>
          </div>
        </FormSection>
      </div>}
    </CardContent>
  </Card>
}
