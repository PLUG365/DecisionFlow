import type { IOperationResult } from "@microsoft/power-apps/data";
import type { IGetAllOptions } from "@/generated/models/CommonModels";

/** Dataverse の1ページの上限。SDK の既定（500件）のままだと往復が増える。 */
export const PAGE_SIZE = 5000;
/** 打ち切りの目安。これを超えるなら、一覧を全件読む作りそのものを見直す。 */
export const MAX_PAGES = 100;

type Fetch<T> = (options: IGetAllOptions) => Promise<IOperationResult<T[]>>;

/**
 * 続きのページ（skipToken）をたどって全件を読む。
 *
 * SDK の一覧取得は1回あたり既定で500件までしか返さず、続きは `skipToken` で返す。
 * これを無視すると、ユーザーが500人を超える環境で、名前順の後ろの人が黙って欠ける
 * （2026-12-21、会社の環境で承認メンバーが「登録済みユーザー」と表示された）。
 * 途中のページで失敗したら、その失敗をそのまま返す（一部だけの一覧を成功扱いにしない）。
 */
export async function readAllPages<T>(
  fetch: Fetch<T>,
  options: IGetAllOptions = {},
): Promise<IOperationResult<T[]>> {
  const rows: T[] = [];
  let skipToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await fetch({
      maxPageSize: PAGE_SIZE,
      ...options,
      ...(skipToken ? { skipToken } : {}),
    });
    if (!result.success) return result;
    rows.push(...(result.data ?? []));
    if (!result.skipToken) return { ...result, data: rows, skipToken: undefined };
    skipToken = result.skipToken;
  }
  return {
    success: false,
    data: rows,
    error: new Error(`一覧が ${MAX_PAGES * PAGE_SIZE} 件を超えたため、読み込みを打ち切りました。`),
  };
}
