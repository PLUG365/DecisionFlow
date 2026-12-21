import { getClient } from "@microsoft/power-apps/data";
import { dataSourcesInfo } from "../../.power/schemas/appschemas/dataSourcesInfo";
import { isPermissionDeniedError } from "@/lib/operation-error";
import { readAllPages } from "./paging";
import type { AiDecisionRecord } from "@/types/decisionflow";

// AI decisions are readable by the approval group only (2026-12-16 decision). The approval
// plugin decides who may create them; nobody updates or deletes them from the app.
const client = getClient(dataSourcesInfo);
const table = "ds_aidecisions";

/**
 * Rows this user may read, or null without the read privilege (applicants). null is kept
 * apart from "no rows" so a misconfigured decider does not re-run the AI on every visit.
 */
export async function listAiDecisions(): Promise<AiDecisionRecord[] | null> {
  let result;
  try {
    result = await readAllPages<AiDecisionRecord>(
      (options) => client.retrieveMultipleRecordsAsync<AiDecisionRecord>(table, options),
      { orderBy: ["createdon desc"] },
    );
  } catch (error) {
    if (isPermissionDeniedError(error)) return null;
    throw error;
  }
  if (result.success && result.data) return result.data;
  if (isPermissionDeniedError(result.error)) return null;
  throw result.error ?? new Error("AI判断を読み込めませんでした。");
}

export type NewAiDecision = {
  applicationId: string;
  ds_name: string;
  ds_applicationsummary: string;
  ds_conversationsummary: string;
  ds_decisionoptiontext: string;
  ds_comment: string;
  ds_basis: string;
  ds_inputfingerprint: string;
};

export async function createAiDecision(input: NewAiDecision): Promise<AiDecisionRecord> {
  const { applicationId, ...columns } = input;
  const record = { ...columns, "ds_applicationid@odata.bind": `/ds_applications(${applicationId})` };
  const result = await client.createRecordAsync<typeof record, AiDecisionRecord>(table, record);
  if (!result.success || !result.data) throw result.error ?? new Error("AI判断を保存できませんでした。");
  return result.data;
}
