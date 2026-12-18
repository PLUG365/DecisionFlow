export type AiSimilarCase = {
  title: string;
  decision?: string;
  reason?: string;
};

export type AiRegulationCheckStatus = "met" | "missing" | "unknown";

export type AiRegulationCheckItem = {
  status: AiRegulationCheckStatus;
  label: string;
  detail: string;
};

export type ParsedAiDecisionBasis = {
  risks: string[];
  regulationChecks: AiRegulationCheckItem[];
  questionDrafts: string[];
  otherRisks: string[];
  similarCases: AiSimilarCase[];
  regulationContext?: {
    considered: boolean;
    audience?: string;
    message?: string;
  };
  rawText: string | null;
};

const REGULATION_CATEGORY_RE = /^規程\[(充足|不足|不明)\]\s*(.*)$/;
const QUESTION_CATEGORY_RE = /^(質問案|追加質問|確認質問)$/;

function extractCategoryDetail(item: unknown): {
  category: string;
  detail: string;
  text: string;
} | null {
  if (typeof item === "string") {
    const trimmed = item.trim();
    if (!trimmed) return null;
    const colonIndex = trimmed.indexOf(":");
    if (colonIndex > 0) {
      const cat = trimmed.slice(0, colonIndex).trim();
      const det = trimmed.slice(colonIndex + 1).trim();
      if (det && (REGULATION_CATEGORY_RE.test(cat) || QUESTION_CATEGORY_RE.test(cat))) {
        return { category: cat, detail: det, text: trimmed };
      }
    }
    return { category: "", detail: trimmed, text: trimmed };
  }
  if (Boolean(item) && typeof item === "object") {
    const record = item as Record<string, unknown>;
    if (typeof record.item === "string" && record.item.trim()) {
      const text = record.item.trim();
      return { category: "", detail: text, text };
    }
    if (typeof record.detail === "string" && record.detail.trim()) {
      const detail = record.detail.trim();
      const category =
        typeof record.category === "string" ? record.category.trim() : "";
      const text = category ? `${category}: ${detail}` : detail;
      return { category, detail, text };
    }
  }
  return null;
}

function parseRiskEntries(value: unknown): {
  risks: string[];
  regulationChecks: AiRegulationCheckItem[];
  questionDrafts: string[];
  otherRisks: string[];
} {
  const risks: string[] = [];
  const regulationChecks: AiRegulationCheckItem[] = [];
  const questionDrafts: string[] = [];
  const otherRisks: string[] = [];
  if (!Array.isArray(value)) {
    return { risks, regulationChecks, questionDrafts, otherRisks };
  }

  for (const item of value) {
    const entry = extractCategoryDetail(item);
    if (!entry) continue;
    risks.push(entry.text);

    const regMatch = entry.category.match(REGULATION_CATEGORY_RE);
    if (regMatch) {
      const status: AiRegulationCheckStatus =
        regMatch[1] === "充足"
          ? "met"
          : regMatch[1] === "不足"
            ? "missing"
            : "unknown";
      regulationChecks.push({
        status,
        label: regMatch[2].trim() || "規程項目",
        detail: entry.detail,
      });
      continue;
    }

    if (QUESTION_CATEGORY_RE.test(entry.category)) {
      questionDrafts.push(entry.detail);
      continue;
    }

    otherRisks.push(entry.text);
  }

  return { risks, regulationChecks, questionDrafts, otherRisks };
}

function toSimilarCases(value: unknown): AiSimilarCase[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === "object",
    )
    .map((item) => ({
      title: String(item.title ?? ""),
      decision: item.decision ? String(item.decision) : undefined,
      reason: item.reason ? String(item.reason) : undefined,
    }))
    .filter((item) => item.title.trim());
}

function toRegulationContext(
  value: unknown,
): ParsedAiDecisionBasis["regulationContext"] {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  return {
    considered: record.considered === true || record.considered === "true",
    audience: typeof record.audience === "string" ? record.audience : undefined,
    message: typeof record.message === "string" ? record.message : undefined,
  };
}

export function parseAiDecisionBasis(
  basis: string | null | undefined,
): ParsedAiDecisionBasis {
  const trimmed = basis?.trim();
  if (!trimmed) {
    return {
      risks: [],
      regulationChecks: [],
      questionDrafts: [],
      otherRisks: [],
      similarCases: [],
      rawText: null,
    };
  }

  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const riskBuckets = parseRiskEntries(parsed.risks);
    return {
      ...riskBuckets,
      similarCases: toSimilarCases(parsed.similarCases),
      regulationContext: toRegulationContext(parsed.regulationContext),
      rawText: null,
    };
  } catch {
    return {
      risks: [],
      regulationChecks: [],
      questionDrafts: [],
      otherRisks: [],
      similarCases: [],
      rawText: trimmed,
    };
  }
}

export function formatAiDecisionUpdatedAt(
  value: string | null | undefined,
): string {
  if (!value) return "未更新";
  return new Date(value).toLocaleString("ja-JP");
}
