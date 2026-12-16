// AI decisions for the approval group only (2026-12-16, docs/AI_DECISION_GROUP_ONLY.md).
// The app reads every prompt input with the signed-in user's own permissions, so nothing
// the user cannot read reaches the prompt; the flow only calls the AI and returns the result.
import {
  ApplicationStage,
  type AiDecisionRecord,
  type Application,
  type ApplicationResource,
  type Decision,
  type DecisionOption,
  type Message,
} from "@/types/decisionflow";
import { normalizeGuid } from "./decisionflow-utils";

export const SIMILAR_CASE_LIMIT = 30;

export type SimilarCase = {
  title: string;
  body?: string;
  decision?: string;
  rationale?: string;
  decidedAt?: string;
};

export type PromptInputs = {
  applicationId: string;
  application: string;
  resources: string;
  conversation: string;
  similarCases: string;
  decisionOptions: string;
  categoryRegulation: string;
};

export type AiFlowResult = {
  applicationSummary: string;
  conversationSummary: string;
  recommendedOption: string;
  comment: string;
  risks: unknown[];
  similarCases: unknown[];
};

export type AiDecisionView = {
  applicationSummary?: string;
  conversationSummary?: string;
  optionText?: string;
  comment?: string;
  basis?: string;
  updatedAt?: string;
};

const time = (value: string | null | undefined) => {
  const parsed = value ? Date.parse(value) : NaN;
  return Number.isNaN(parsed) ? 0 : parsed;
};

/** Past knowledge: decided applications of the same approval group, newest first. */
export function selectSimilarCases(input: {
  target: Application;
  applications: readonly Application[];
  decisions: readonly Decision[];
  decisionOptions: readonly DecisionOption[];
}): SimilarCase[] {
  const group = normalizeGuid(input.target._ds_approvalgroupid_value);
  const self = normalizeGuid(input.target.ds_applicationid);
  if (!group) return [];
  const optionName = new Map(input.decisionOptions.map((o) => [normalizeGuid(o.ds_decisionoptionid) ?? "", o.ds_name]));
  const latest = new Map<string, Decision>();
  for (const decision of input.decisions) {
    const key = normalizeGuid(decision._ds_applicationid_value) ?? "";
    const current = latest.get(key);
    if (!current || time(decision.ds_decidedat) > time(current.ds_decidedat)) latest.set(key, decision);
  }
  return input.applications
    .filter((a) => normalizeGuid(a.ds_applicationid) !== self &&
      normalizeGuid(a._ds_approvalgroupid_value) === group &&
      a.ds_stage === ApplicationStage.Decided)
    .map((a) => {
      const decision = latest.get(normalizeGuid(a.ds_applicationid) ?? "");
      return {
        title: a.ds_name,
        body: a.ds_body,
        decision: decision ? optionName.get(normalizeGuid(decision._ds_decisionoptionid_value) ?? "") : undefined,
        rationale: decision?.ds_rationale,
        decidedAt: decision?.ds_decidedat ?? a.modifiedon,
      };
    })
    .sort((a, b) => time(b.decidedAt) - time(a.decidedAt))
    .slice(0, SIMILAR_CASE_LIMIT);
}

export function buildPromptInputs(input: {
  application: Application;
  messages: readonly Message[];
  resources: readonly ApplicationResource[];
  decisionOptions: readonly DecisionOption[];
  similarCases: readonly SimilarCase[];
}): PromptInputs {
  const { application } = input;
  const id = normalizeGuid(application.ds_applicationid);
  const own = <T extends { _ds_applicationid_value?: string }>(rows: readonly T[]) =>
    rows.filter((row) => normalizeGuid(row._ds_applicationid_value) === id);
  const messages = own(input.messages)
    .slice()
    .sort((a, b) => time(a.createdon) - time(b.createdon))
    .map((m) => ({ body: m.ds_body ?? "", createdon: m.createdon }));
  const snapshot = application.ds_regulationsnapshot?.trim();
  return {
    applicationId: application.ds_applicationid,
    application: [
      "利用文脈: 判断者向け判断支援",
      `タイトル: ${application.ds_name}`,
      `本文: ${application.ds_body ?? ""}`,
      `希望期限: ${application.ds_duedate || "未設定"}`,
    ].join("\n"),
    resources: JSON.stringify(own(input.resources).map((r) => ({
      name: r.ds_name, url: r.ds_url ?? "", description: r.ds_description ?? "",
    }))),
    conversation: messages.length === 0 ? "提出時点では会話履歴はありません。" : JSON.stringify(messages),
    similarCases: input.similarCases.length === 0
      ? "同じ承認グループの決裁済み案件: なし"
      : `同じ承認グループの決裁済み案件（decision が判断結果、rationale が判断者の理由）: ${JSON.stringify(input.similarCases)}`,
    decisionOptions: JSON.stringify(input.decisionOptions.map((o) => ({ name: o.ds_name, description: o.ds_description ?? "" }))),
    categoryRegulation: snapshot
      ? `カテゴリ別レギュレーション: ${snapshot}`
      : "規程未設定。適合判定は行わないでください。",
  };
}

/**
 * What the AI read from the application, plus its assignment. Comments and resources also
 * bump the application's modifiedon (through the plugin's lock column), so that is not used.
 */
export async function computeInputFingerprint(application: Application): Promise<string> {
  const source = JSON.stringify([
    application.ds_name, application.ds_body ?? "", application.ds_duedate ?? "", application.ds_stage ?? "",
    application.ds_regulationsnapshot ?? "", normalizeGuid(application._ds_categoryid_value),
    normalizeGuid(application._ds_approvalgroupid_value), normalizeGuid(application._ds_deciderid_value),
  ]);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function parseAiFlowResult(message: string | undefined): AiFlowResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(message ?? "");
  } catch {
    throw new Error("AI判断の結果を読み取れませんでした。");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("AI判断の結果を読み取れませんでした。");
  }
  const record = parsed as Record<string, unknown>;
  const text = (key: string) => (typeof record[key] === "string" ? (record[key] as string) : "");
  const list = (key: string) => (Array.isArray(record[key]) ? (record[key] as unknown[]) : []);
  return {
    applicationSummary: text("applicationSummary"),
    conversationSummary: text("conversationSummary"),
    recommendedOption: text("recommendedOption"),
    comment: text("comment"),
    risks: list("risks"),
    similarCases: list("similarCases"),
  };
}

/**
 * 類似案件は、アプリが渡した過去案件と件名が一致するものだけ残す。AIは0件でも
 * 「該当なし」を1件の形で返すことがあり、存在しない案件を書くこともあるため（2026-12-16 DevTest で確認）。
 */
export function buildAiDecisionBasis(
  result: AiFlowResult,
  regulationConsidered: boolean,
  givenCaseTitles: readonly string[],
): string {
  const titles = new Set(givenCaseTitles.map((title) => title.trim()).filter(Boolean));
  const similarCases = result.similarCases.filter(
    (item) =>
      Boolean(item) &&
      typeof item === "object" &&
      titles.has(String((item as Record<string, unknown>).title ?? "").trim()),
  );
  return JSON.stringify({
    risks: result.risks,
    similarCases,
    regulationContext: {
      considered: regulationConsidered,
      audience: "deciderReview",
      message: regulationConsidered ? "提出時の規程を考慮しました。" : "提出時の規程はありません。",
    },
  });
}

export function latestAiDecision(
  records: readonly AiDecisionRecord[],
  applicationId: string | null | undefined,
): AiDecisionRecord | undefined {
  const id = normalizeGuid(applicationId);
  if (!id) return undefined;
  return records
    .filter((r) => normalizeGuid(r._ds_applicationid_value) === id)
    .reduce<AiDecisionRecord | undefined>((best, r) => (!best || time(r.createdon) > time(best.createdon) ? r : best), undefined);
}

/**
 * One view for both sources. Grouped applications use ds_aidecision rows only; their own
 * AI columns are never shown, so older values there cannot reach the applicant's screen.
 */
export function toAiDecisionView(record: AiDecisionRecord | undefined, legacy?: Application): AiDecisionView | undefined {
  if (record) {
    return {
      applicationSummary: record.ds_applicationsummary,
      conversationSummary: record.ds_conversationsummary,
      optionText: record.ds_decisionoptiontext,
      comment: record.ds_comment,
      basis: record.ds_basis,
      updatedAt: record.createdon,
    };
  }
  if (!legacy || legacy._ds_approvalgroupid_value) return undefined;
  const view = {
    applicationSummary: legacy.ds_aiapplicationsummary,
    conversationSummary: legacy.ds_aiconversationsummary,
    optionText: legacy.ds_aidecisionoptiontext,
    comment: legacy.ds_aidecisioncomment,
    basis: legacy.ds_aidecisionbasis,
    updatedAt: legacy.ds_aidecisionupdatedat,
  };
  return Object.values(view).some((v) => v?.trim()) ? view : undefined;
}
