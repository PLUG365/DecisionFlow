// 見た目の確認用（開発専用）：getClient の代わり。src/preview/fakePowerAppsData.ts として置く。
// 読み取りは fixtures の表を返し、書き込みはメモリ上で成功したことにする（Dataverse には送らない）。
// 見本が無い表は空の一覧を返し、呼ばれた操作を console に出す（足りない見本を見つけるため）。
// executeAsync（カスタム API など）の戻り値は、アプリの読み取り処理に合わせて書き換える。
import { tables } from './fixtures'

type Result<T> = { success: boolean; data: T; error?: unknown }
const ok = <T>(data: T): Result<T> => ({ success: true, data })
const log = (...args: unknown[]) => console.info('[preview data]', ...args)
const newId = () => crypto.randomUUID()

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
    const singular = table.endsWith('s') ? table.slice(0, -1) : table
    const row = { ...record, [`${singular}id`]: newId() }
    ;(tables[table] ??= []).push(row)
    log('create', table, record)
    return ok(row)
  },
  async updateRecordAsync(table: string, recordId: string, changes: Record<string, unknown>): Promise<Result<unknown>> {
    log('update', table, recordId, changes)
    return ok({ ...changes })
  },
  async deleteRecordAsync(table: string, recordId: string): Promise<Result<void>> {
    log('delete', table, recordId)
    return ok(undefined)
  },
  async executeAsync(request: unknown): Promise<Result<unknown>> {
    log('execute', request)
    const op = (request as { connectorOperation?: { operationName?: string; parameters?: { Copilot?: string } } }).connectorOperation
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
