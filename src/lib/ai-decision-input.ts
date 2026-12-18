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

export const SIMILAR_CASE_LIMIT = 10;

export type SimilarCase = {
  title: string;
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

/**
 * Past knowledge: decided applications of the same approval group and the same pattern
 * (category), newest first. No category means no past knowledge; it never widens to the
 * whole group (2026-12-16 decision, docs/plans/2026-12-16_AI機能の整理.md).
 */
export function selectSimilarCases(input: {
  target: Application;
  applications: readonly Application[];
  decisions: readonly Decision[];
  decisionOptions: readonly DecisionOption[];
}): SimilarCase[] {
  const group = normalizeGuid(input.target._ds_approvalgroupid_value);
  const category = normalizeGuid(input.target._ds_categoryid_value);
  const self = normalizeGuid(input.target.ds_applicationid);
  if (!group || !category) return [];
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
      normalizeGuid(a._ds_categoryid_value) === category &&
      a.ds_stage === ApplicationStage.Decided)
    .map((a) => {
      const decision = latest.get(normalizeGuid(a.ds_applicationid) ?? "");
      return {
        title: a.ds_name,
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
      "出力ルール:",
      "- risks には規程の項目ごとの判定を category「規程[充足] 項目名」「規程[不足] 項目名」「規程[不明] 項目名」、detail「本文の根拠と判定理由」で出力する。",
      "- 足りない情報を申請者に確認する質問案があれば、risks に category「質問案」、detail「申請者へそのまま送れる具体的な質問文」で出力する。",
      "- 質問案と comment（判断理由の下書き）には、他の過去案件の固有名詞・金額・個別事情を引用しない（申請者への情報漏えい防止）。",
      "- similarCases には同じグループ・同じカテゴリの過去案件の結論・理由と、今回の申請との似ている点・違う点を出力する。",
      "- comment には判断者がそのまま判断理由欄へ使える簡潔な判断理由の下書きを書く。",
      `タイトル: ${application.ds_name}`,
      `本文: ${application.ds_body ?? ""}`,
      `希望期限: ${application.ds_duedate || "未設定"}`,
    ].join("\n"),
    resources: JSON.stringify(own(input.resources).map((r) => ({
      name: r.ds_name, url: r.ds_url ?? "", description: r.ds_description ?? "",
    }))),
    conversation: messages.length === 0 ? "提出時点では会話履歴はありません。" : JSON.stringify(messages),
    similarCases: input.similarCases.length === 0
      ? "同じ承認グループ・同じカテゴリの決裁済み案件: なし"
      : `同じ承認グループ・同じカテゴリの決裁済み案件（decision が判断結果、rationale が判断者の理由）: ${JSON.stringify(input.similarCases)}`,
    decisionOptions: JSON.stringify(input.decisionOptions.map((o) => ({ name: o.ds_name, description: o.ds_description ?? "" }))),
    categoryRegulation: snapshot
      ? `カテゴリ別レギュレーション: ${snapshot}`
      : "規程未設定。適合判定は行わないでください。",
  };
}

/**
 * Applicant's check before submitting (2026-12-16, docs/plans/2026-12-16_AI機能の整理.md).
 * Only what the applicant typed into the form and the regulation of the pattern they picked:
 * no other application, conversation, resource or past case ever goes in, and the result is
 * shown on their screen without being saved. The decision prompt is reused; its "options"
 * become a compliance scale so it never predicts the decider's judgement.
 */
export const REGULATION_CHECK_OPTIONS = ["規程に沿っている", "修正・追記が必要", "判断できない"] as const;

export function buildRegulationCheckInputs(form: {
  title: string;
  body: string;
  dueDate?: string;
  regulation: string;
}): PromptInputs {
  return {
    applicationId: "",
    application: [
      "利用文脈: 申請者向けの提出前の規程確認。判断者の判断を予想しない。判断選択肢は規程への適合度を表す。",
      "comment には規程に照らした全体の助言を簡潔に書く。",
      "risks には規程の項目ごとに、category を「規程[充足] 項目名」「規程[不足] 項目名」「規程[不明] 項目名」のいずれかにし、detail に根拠または足りない情報と直し方を書く。",
      "類似案件・会話・資料は渡していない。それらには触れず、similarCases は空配列で返す。",
      `タイトル: ${form.title.trim()}`,
      `本文: ${form.body.trim()}`,
      `希望期限: ${form.dueDate || "未設定"}`,
    ].join("\n"),
    resources: "[]",
    conversation: "提出前のため会話履歴はありません。",
    similarCases: "[]",
    decisionOptions: JSON.stringify(REGULATION_CHECK_OPTIONS.map((name) => ({ name, description: "規程への適合度" }))),
    categoryRegulation: `カテゴリ別レギュレーション: ${form.regulation.trim()}`,
  };
}

export type RegulationCheckStatus = "met" | "missing" | "unknown";

export type RegulationCheckFinding = {
  status: RegulationCheckStatus;
  category: string;
  detail: string;
};

export type RegulationCheckView = {
  verdict: string;
  comment: string;
  findings: RegulationCheckFinding[];
};

const REGULATION_STATUS_RE = /^規程\[(充足|不足|不明)\]\s*(.*)$/;

function parseRegulationFindingCategory(raw: string): {
  status: RegulationCheckStatus;
  label: string;
} {
  const match = raw.match(REGULATION_STATUS_RE);
  if (match) {
    const status: RegulationCheckStatus =
      match[1] === "充足" ? "met" : match[1] === "不足" ? "missing" : "unknown";
    return { status, label: match[2].trim() || raw };
  }
  return { status: "missing", label: raw };
}

export function toRegulationCheckView(result: AiFlowResult): RegulationCheckView {
  const verdict = REGULATION_CHECK_OPTIONS.find((o) => o === result.recommendedOption.trim()) ?? "判断できない";
  const findings = result.risks.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const record = item as Record<string, unknown>;
    const detail = typeof record.detail === "string" ? record.detail.trim() : "";
    const rawCategory = typeof record.category === "string" ? record.category.trim() : "";
    // 類似案件は渡していないので、AIがそれに触れた指摘は規程の指摘ではない（2026-12-17 DevTest で確認）。
    if (!detail || /類似(案件|事例)/.test(`${rawCategory}${detail}`)) return [];
    const parsed = parseRegulationFindingCategory(rawCategory);
    return [{ status: parsed.status, category: parsed.label, detail }];
  });
  return { verdict, comment: result.comment.trim(), findings };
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
