import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useDecisionFlowData, queryKeys } from "@/hooks/use-decisionflow"
import { useNotification } from "@/hooks/use-notification"
import { createGroup, setMembership } from "@/services/approval-groups-service"
import { DataverseService } from "@/services/dataverse-service"
import { Button } from "./ui/button"
import { Input } from "./ui/input"
import { Textarea } from "./ui/textarea"
import { Combobox } from "./ui/combobox"

export function GroupAdmin() {
  const {data} = useDecisionFlowData()
  const groups = data?.approvalGroups ?? []
  const people = (data?.deciders ?? []).map(u=>({value:u.systemuserid,label:u.fullname || "名前なし"}))
  const [name,setName] = useState("")
  const [description,setDescription] = useState("")
  const [owner,setOwner] = useState("")
  const [selected,setSelected] = useState("")
  const [member,setMember] = useState("")
  const [pattern,setPattern] = useState("")
  const [remove,setRemove] = useState("")
  const group = groups.find(g=>g.ds_approvalgroupid===selected)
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
  return <div className="space-y-5 rounded-xl border bg-card p-5">
    <h3 className="text-lg font-semibold">承認グループ</h3>
    <details open={!groups.length}>
      <summary className="cursor-pointer font-semibold text-primary">グループを追加</summary>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <label>グループ名（必須）<Input value={name} onChange={e=>setName(e.target.value)} placeholder="例：営業部"/></label>
        <div>既定の判断者（必須）<Combobox options={people} value={owner} onValueChange={setOwner} placeholder="既定の判断者を選択"/></div>
        <label className="md:col-span-2">受付内容（任意・全員に公開）<Textarea value={description} onChange={e=>setDescription(e.target.value)} placeholder="このグループが受け付ける申請の種類"/></label>
      </div>
      <p className="my-3 text-sm text-muted-foreground">作成すると全員が申請でき、既定の判断者が提出後の申請を閲覧できます。共通の申請パターンを利用します。</p>
      <Button disabled={!name.trim() || !owner || save.isPending || groups.some(g=>g.ds_name===name.trim())}
        onClick={()=>save.mutate(async()=>{await createGroup(name,owner,description);setName("");setDescription("");setOwner("")})}>作成して受付開始</Button>
    </details>
    {groups.length>0 && <div>設定するグループ
      <Combobox options={groups.map(g=>({label:g.active ? g.ds_name : g.ds_name+"（受付停止中）",value:g.ds_approvalgroupid}))}
        value={selected} onValueChange={id=>{setSelected(id);setMember("");setRemove("");setPattern("")}} placeholder="グループを選択"/>
    </div>}
    {group && <>
      {!group.active && <p role="status">このグループは受付を停止しています。提出済みの申請は、今の承認メンバーで判断・閲覧を続けます。</p>}
      <p>承認メンバーは、このグループに提出された過去の申請も閲覧できます。</p>
      {group.approverIds.map(id=><div key={id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2">
        {data?.users.find(u=>u.systemuserid===id)?.fullname || "登録済みユーザー"}
        {id===group._ds_deciderid_value ? "既定の判断者" : remove===id ?
          <div className="flex gap-2"><Button variant="outline" onClick={()=>setRemove("")}>戻る</Button>
            <Button variant="destructive" disabled={save.isPending} onClick={()=>save.mutate(()=>setMembership(selected,id,false))}>所属を解除する</Button></div> :
          <Button variant="outline" onClick={()=>setRemove(id)}>解除</Button>}
      </div>)}
      <Combobox placeholder="承認メンバーを選択" options={people.filter(p=>!group.approverIds.includes(p.value))} value={member} onValueChange={setMember}/>
      <Button disabled={!member || save.isPending} onClick={()=>save.mutate(()=>setMembership(selected,member,true))}>メンバーを追加</Button>
      <div className="space-y-2 border-t pt-4">
        <label>専用の申請パターン名<Input value={pattern} onChange={e=>setPattern(e.target.value)} placeholder="例：特別値引き申請"/></label>
        <p className="text-sm">作成後、カテゴリ一覧で本文テンプレートと規程を編集できます。</p>
        <Button variant="outline" disabled={!pattern.trim() || save.isPending || data?.categories.some(c=>c.ds_name===pattern.trim())}
          onClick={()=>save.mutate(()=>DataverseService.createCategory({ds_name:pattern.trim(),_ds_approvalgroupid_value:selected}))}>専用パターンを追加</Button>
      </div>
    </>}
  </div>
}
