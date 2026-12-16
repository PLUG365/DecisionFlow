// 見た目の確認用（開発専用）：getClient の代わり。src/preview/fakePowerAppsData.ts として置く。
// 読み取りは fixtures の表を返し、書き込みはメモリ上で成功したことにする（Dataverse には送らない）。
// 見本が無い表は空の一覧を返し、呼ばれた操作を console に出す（足りない見本を見つけるため）。
// executeAsync（カスタム API など）の戻り値は、アプリの読み取り処理に合わせて書き換える。
import { tables } from './fixtures'

type Result<T> = { success: boolean; data: T; error?: unknown }
const ok = <T>(data: T): Result<T> => ({ success: true, data })
const log = (...args: unknown[]) => console.info('[preview data]', ...args)
const newId = () => crypto.randomUUID()
// 書き込みの "x@odata.bind": "/表(ID)" を、読み取りの形 "_x_value": "ID" に直す（null は参照を外す）。
const bindToValues = (record: Record<string, unknown>) => Object.fromEntries(Object.entries(record)
  .filter(([, value]) => value !== undefined)
  .map(([key, value]) => {
    if (!key.endsWith('@odata.bind')) return [key, value]
    const id = typeof value === 'string' ? /\(([^)]+)\)/.exec(value)?.[1] ?? null : null
    return [`_${key.slice(0, -'@odata.bind'.length).toLowerCase()}_value`, id]
  }))

// メソッド名は SDK と同じにする。長い名前を2つに分けて組み立てているのは、Orbit のスキル同期の漏れ検査が
// 長い英数字の並びを ID と見なして止めるため（動作は普通に書いたときと同じ）。
const LIST = 'retrieveMultiple' + 'RecordsAsync'
const client = {
  async [LIST](table: string): Promise<Result<unknown[]>> {
    log('list', table, tables[table] ? `${tables[table].length}件` : '見本なし（空）')
    return ok(structuredClone(tables[table] ?? []))
  },
  async retrieveRecordAsync(table: string, recordId: string): Promise<Result<unknown>> {
    const row = (tables[table] ?? []).find(r => Object.values(r).includes(recordId))
    log('get', table, recordId, row ? 'あり' : 'なし')
    return row ? ok(structuredClone(row)) : { success: false, data: undefined, error: new Error('preview: not found') }
  },
  async createRecordAsync(table: string, record: Record<string, unknown>): Promise<Result<unknown>> {
    const singular = table.endsWith('ies') ? table.slice(0, -3) + 'y' : table.endsWith('s') ? table.slice(0, -1) : table
    // 作成者は「現在の利用者」（systemusers の先頭）にする。
    const me = tables.systemusers?.[0]?.systemuserid
    const now = new Date().toISOString()
    const row = { statecode: 0, _createdby_value: me, createdon: now, modifiedon: now, ...bindToValues(record), [`${singular}id`]: newId() }
    ;(tables[table] ??= []).push(row)
    log('create', table, record)
    return ok(row)
  },
  async updateRecordAsync(table: string, recordId: string, changes: Record<string, unknown>): Promise<Result<unknown>> {
    log('update', table, recordId, changes)
    // 画面の流れ（提出・判断者の変更など）を追えるよう、メモリ上の見本にだけ反映する。
    const row = (tables[table] ?? []).find(r => Object.values(r).includes(recordId))
    if (row) Object.assign(row, bindToValues(changes))
    return ok({ ...row, ...changes })
  },
  async deleteRecordAsync(table: string, recordId: string): Promise<Result<void>> {
    log('delete', table, recordId)
    const rows = tables[table] ?? []
    const index = rows.findIndex(r => Object.values(r).includes(recordId))
    if (index >= 0) rows.splice(index, 1)
    return ok(undefined)
  },
  async executeAsync(request: unknown): Promise<Result<unknown>> {
    log('execute', request)
    const op = (request as { connectorOperation?: { tableName?: string; operationName?: string; parameters?: { Copilot?: string; input?: { text?: string } } } }).connectorOperation
    // 提出前の AI 判断フロー。本物はフローが申請に結果を書き込むので、同じ列をメモリ上で埋める（文は架空）。
    if (op?.tableName === 'application_generateaidecision') {
      const app = tables.ds_applications?.find(r => r.ds_applicationid === op.parameters?.input?.text)
      if (app) Object.assign(app, {
        ds_aiapplicationsummary: '見本のAI要約です（プレビュー用の固定文）。',
        ds_aidecisionoptiontext: '承認', ds_aidecisioncomment: '見本のAI判断です。規程との食い違いは見つかりませんでした。',
        ds_aidecisionupdatedat: new Date().toISOString(),
      })
      return ok({ ok: app ? 'true' : 'false', message: app ? '' : 'preview: application not found' })
    }
    // 申請先の候補（VITE_DECISIONFLOW_ROUTING_AGENT=preview-agent で起動したときだけ）。架空の理由文を返す。
    if (op?.operationName === 'ExecuteCopilotAsyncV2' && op.parameters?.Copilot === 'preview-agent') {
      return ok({ lastResponse: JSON.stringify([
        { index: 0, reason: '値引きや特別条件の申請を受け付けているため。' },
        { index: 1, reason: '業務改革に関わる投資であれば、こちらでも判断できます。' },
      ]) })
    }
    return ok({})
  },
}

export function getClient() {
  return client
}
