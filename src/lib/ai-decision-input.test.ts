import { describe, expect, it } from "vitest";

import {
  buildAiDecisionBasis,
  buildPromptInputs,
  buildRegulationCheckInputs,
  computeInputFingerprint,
  latestAiDecision,
  parseAiFlowResult,
  REGULATION_CHECK_OPTIONS,
  selectSimilarCases,
  toAiDecisionView,
  toRegulationCheckView,
} from "./ai-decision-input";
import { ApplicationStage, type Application, type Decision } from "@/types/decisionflow";

const group = "11111111-1111-1111-1111-111111111111";
const otherGroup = "22222222-2222-2222-2222-222222222222";
const category = "33333333-3333-3333-3333-333333333333";
const otherCategory = "44444444-4444-4444-4444-444444444444";

function app(id: string, extra: Partial<Application> = {}): Application {
  return {
    ds_applicationid: id,
    ds_name: `申請${id}`,
    ds_body: `本文${id}`,
    ds_stage: ApplicationStage.Decided,
    _ds_approvalgroupid_value: group,
    _ds_categoryid_value: category,
    ...extra,
  };
}

function decision(applicationId: string, decidedAt: string, rationale: string): Decision {
  return {
    ds_decisionid: `d-${applicationId}-${decidedAt}`,
    ds_name: "判断",
    ds_rationale: rationale,
    ds_decidedat: decidedAt,
    _ds_applicationid_value: applicationId,
    _ds_decisionoptionid_value: "opt-approve",
  };
}

const options = [{ ds_decisionoptionid: "opt-approve", ds_name: "承認" }];

describe("selectSimilarCases", () => {
  const target = app("t", { ds_stage: ApplicationStage.Submitted });

  it("keeps only decided applications of the same group, never the target itself", () => {
    const cases = selectSimilarCases({
      target,
      applications: [
        target,
        app("same"),
        app("other-group", { _ds_approvalgroupid_value: otherGroup }),
        app("legacy", { _ds_approvalgroupid_value: undefined }),
        app("still-open", { ds_stage: ApplicationStage.Submitted }),
        app("t", { ds_name: "重複した対象" }),
      ],
      decisions: [decision("same", "2026-12-01T00:00:00Z", "理由")],
      decisionOptions: options,
    });
    expect(cases.map((c) => c.title)).toEqual(["申請same"]);
    expect(cases[0]).toMatchObject({ decision: "承認", rationale: "理由" });
    expect("body" in cases[0]).toBe(false);
  });

  it("compares group ids case-insensitively", () => {
    const cases = selectSimilarCases({
      target,
      applications: [app("upper", { _ds_approvalgroupid_value: group.toUpperCase() })],
      decisions: [],
      decisionOptions: options,
    });
    expect(cases).toHaveLength(1);
  });

  it("uses the latest decision and returns the newest 10", () => {
    const applications = Array.from({ length: 15 }, (_, i) => app(`a${i}`));
    const decisions = applications.flatMap((a, i) => [
      decision(a.ds_applicationid, `2026-01-${String(i % 28 + 1).padStart(2, "0")}T00:00:00Z`, "古い"),
      decision(a.ds_applicationid, `2026-11-${String(i % 28 + 1).padStart(2, "0")}T0${i % 10}:00:00Z`, `新しい${i}`),
    ]);
    const cases = selectSimilarCases({ target, applications, decisions, decisionOptions: options });
    expect(cases).toHaveLength(10);
    expect(cases.every((c) => c.rationale?.startsWith("新しい"))).toBe(true);
    const times = cases.map((c) => c.decidedAt ?? "");
    expect([...times].sort().reverse()).toEqual(times);
  });

  it("keeps only the same pattern (category), compared case-insensitively", () => {
    const cases = selectSimilarCases({
      target,
      applications: [
        app("same-pattern", { _ds_categoryid_value: category.toUpperCase() }),
        app("other-pattern", { _ds_categoryid_value: otherCategory }),
        app("no-pattern", { _ds_categoryid_value: undefined }),
      ],
      decisions: [],
      decisionOptions: options,
    });
    expect(cases.map((c) => c.title)).toEqual(["申請same-pattern"]);
  });

  it("returns nothing for a target without a pattern, never widening to the whole group", () => {
    expect(selectSimilarCases({
      target: app("no-pattern-target", { ds_stage: ApplicationStage.Submitted, _ds_categoryid_value: undefined }),
      applications: [app("x"), app("y", { _ds_categoryid_value: undefined })],
      decisions: [],
      decisionOptions: options,
    })).toEqual([]);
  });

  it("returns nothing for a target without a group", () => {
    expect(selectSimilarCases({
      target: app("legacy-target", { _ds_approvalgroupid_value: undefined }),
      applications: [app("x", { _ds_approvalgroupid_value: undefined })],
      decisions: [],
      decisionOptions: options,
    })).toEqual([]);
  });
});

describe("buildPromptInputs", () => {
  const target = app("t", {
    ds_stage: ApplicationStage.Submitted,
    ds_duedate: "2026-12-31",
    ds_regulationsnapshot: "提出時の規程",
  });

  it("builds every prompt input from data the caller read", () => {
    const inputs = buildPromptInputs({
      application: target,
      messages: [
        { ds_messageid: "m2", ds_name: "後", ds_body: "二件目", createdon: "2026-12-02T00:00:00Z", _ds_applicationid_value: "t" },
        { ds_messageid: "m1", ds_name: "先", ds_body: "一件目", createdon: "2026-12-01T00:00:00Z", _ds_applicationid_value: "t" },
        { ds_messageid: "mx", ds_name: "別", ds_body: "別の申請", createdon: "2026-12-01T00:00:00Z", _ds_applicationid_value: "x" },
      ],
      resources: [{ ds_applicationresourceid: "r", ds_name: "資料", ds_url: "https://example.invalid/a", _ds_applicationid_value: "t" }],
      decisionOptions: options,
      similarCases: [{ title: "過去", decision: "承認", rationale: "理由", decidedAt: "2026-11-01" }],
    });
    expect(Object.keys(inputs).sort()).toEqual([
      "application", "applicationId", "categoryRegulation", "conversation", "decisionOptions", "resources", "similarCases",
    ]);
    expect(inputs.applicationId).toBe("t");
    expect(inputs.application).toContain("判断者向け判断支援");
    expect(inputs.application).toContain("本文t");
    expect(inputs.application).toContain("2026-12-31");
    expect(inputs.conversation.indexOf("一件目")).toBeLessThan(inputs.conversation.indexOf("二件目"));
    expect(inputs.conversation).not.toContain("別の申請");
    expect(inputs.resources).toContain("https://example.invalid/a");
    expect(inputs.similarCases).toContain("過去");
    expect(inputs.similarCases).toContain("理由");
    expect(inputs.similarCases).toContain("同じ承認グループ");
    expect(inputs.categoryRegulation).toBe("カテゴリ別レギュレーション: 提出時の規程");
    expect(inputs.decisionOptions).toContain("承認");
  });

  it("states the absence of conversation, past cases and regulation", () => {
    const inputs = buildPromptInputs({
      application: { ...target, ds_regulationsnapshot: undefined },
      messages: [],
      resources: [],
      decisionOptions: options,
      similarCases: [],
    });
    expect(inputs.conversation).toBe("提出時点では会話履歴はありません。");
    expect(inputs.similarCases).toContain("なし");
    expect(inputs.categoryRegulation).toContain("規程未設定");
  });
});

describe("computeInputFingerprint", () => {
  const base = app("t", { ds_stage: ApplicationStage.Submitted, _ds_deciderid_value: "u1", modifiedon: "a" });

  it("ignores changes that do not reach the prompt", async () => {
    const first = await computeInputFingerprint(base);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(await computeInputFingerprint({ ...base, modifiedon: "b" })).toBe(first);
  });

  it("changes with any input the AI read or the assignment", async () => {
    const first = await computeInputFingerprint(base);
    for (const change of [
      { ds_body: "変更" }, { ds_name: "変更" }, { ds_duedate: "2027-01-01" },
      { ds_stage: ApplicationStage.Draft }, { ds_regulationsnapshot: "改定" },
      { _ds_categoryid_value: "c2" }, { _ds_approvalgroupid_value: otherGroup }, { _ds_deciderid_value: "u2" },
    ] as Partial<Application>[]) {
      expect(await computeInputFingerprint({ ...base, ...change })).not.toBe(first);
    }
  });
});

describe("parseAiFlowResult", () => {
  it("reads the result the flow returns in message", () => {
    const result = parseAiFlowResult(JSON.stringify({
      applicationSummary: "要約", conversationSummary: "会話", recommendedOption: "承認",
      comment: "コメント", risks: [{ category: "期限", detail: "短い" }], similarCases: [{ title: "過去" }],
    }));
    expect(result).toMatchObject({ applicationSummary: "要約", recommendedOption: "承認" });
    expect(result.risks).toHaveLength(1);
  });

  it("rejects anything that is not a result object", () => {
    for (const bad of [undefined, "", "not json", "[]", "null", "\"text\""]) {
      expect(() => parseAiFlowResult(bad)).toThrow();
    }
  });

  it("treats missing parts as empty", () => {
    const result = parseAiFlowResult("{}");
    expect(result).toEqual({
      applicationSummary: "", conversationSummary: "", recommendedOption: "", comment: "", risks: [], similarCases: [],
    });
  });
});

describe("buildAiDecisionBasis", () => {
  it("records risks, cases and whether the regulation was considered", () => {
    const basis = JSON.parse(buildAiDecisionBasis(
      { applicationSummary: "", conversationSummary: "", recommendedOption: "", comment: "", risks: ["r"], similarCases: [{ title: "過去" }] },
      true,
      ["過去"],
    ));
    expect(basis).toEqual({
      risks: ["r"],
      similarCases: [{ title: "過去" }],
      regulationContext: { considered: true, audience: "deciderReview", message: "提出時の規程を考慮しました。" },
    });
  });

  it("keeps only cases the app actually gave the AI", () => {
    // DevTest 2026-12-16: with no past cases the AI still returned one "該当なし" entry.
    const result = {
      applicationSummary: "", conversationSummary: "", recommendedOption: "", comment: "", risks: [],
      similarCases: [
        { title: "同じ承認グループの決裁済み案件", decision: "該当なし" },
        { title: " 備品購入 ", decision: "承認" },
        { title: "作り話の案件", decision: "却下" },
        "文字列だけ",
      ],
    };
    expect(JSON.parse(buildAiDecisionBasis(result, false, [])).similarCases).toEqual([]);
    expect(JSON.parse(buildAiDecisionBasis(result, false, ["備品購入"])).similarCases).toEqual([
      { title: " 備品購入 ", decision: "承認" },
    ]);
  });
});

describe("latestAiDecision and toAiDecisionView", () => {
  const rows = [
    { ds_aidecisionid: "1", _ds_applicationid_value: "t", createdon: "2026-12-01T00:00:00Z", ds_comment: "古い" },
    { ds_aidecisionid: "2", _ds_applicationid_value: "T", createdon: "2026-12-02T00:00:00Z", ds_comment: "新しい" },
    { ds_aidecisionid: "3", _ds_applicationid_value: "x", createdon: "2026-12-03T00:00:00Z", ds_comment: "別" },
  ];

  it("picks the newest row of this application", () => {
    expect(latestAiDecision(rows, "t")?.ds_comment).toBe("新しい");
    expect(latestAiDecision(rows, "none")).toBeUndefined();
  });

  it("maps rows and legacy columns to one view", () => {
    expect(toAiDecisionView(rows[1])).toMatchObject({ comment: "新しい", updatedAt: "2026-12-02T00:00:00Z" });
    expect(toAiDecisionView(undefined, app("legacy", {
      _ds_approvalgroupid_value: undefined, ds_aidecisioncomment: "旧", ds_aidecisionupdatedat: "2026-01-01T00:00:00Z",
    }))).toMatchObject({ comment: "旧", updatedAt: "2026-01-01T00:00:00Z" });
    expect(toAiDecisionView(undefined, app("empty", { _ds_approvalgroupid_value: undefined }))).toBeUndefined();
    // Grouped applications never fall back to their own columns.
    expect(toAiDecisionView(undefined, app("grouped", { ds_aidecisioncomment: "古い列" }))).toBeUndefined();
  });
});

describe("regulation check (applicant, before submitting)", () => {
  const form = { title: " 出張申請 ", body: " 大阪へ出張したい ", dueDate: "2026-12-31", regulation: "宿泊は1泊1万円まで" };

  it("sends only the form and the regulation, with a compliance scale instead of decision options", () => {
    const inputs = buildRegulationCheckInputs(form);
    expect(inputs.application).toContain("申請者向けの提出前の規程確認");
    expect(inputs.application).toContain("タイトル: 出張申請");
    expect(inputs.application).toContain("本文: 大阪へ出張したい");
    expect(inputs.categoryRegulation).toContain("宿泊は1泊1万円まで");
    expect(inputs.resources).toBe("[]");
    expect(inputs.similarCases).toBe("[]");
    expect(inputs.conversation).not.toContain("{");
    const options = JSON.parse(inputs.decisionOptions).map((o: { name: string }) => o.name);
    expect(options).toEqual([...REGULATION_CHECK_OPTIONS]);
    expect(options).not.toContain("承認");
  });

  it("maps the AI result to a verdict and findings, never to a decision", () => {
    const base = { applicationSummary: "", conversationSummary: "", comment: " 助言 ", similarCases: [] };
    expect(toRegulationCheckView({ ...base, recommendedOption: "修正・追記が必要", risks: [
      { category: "規程[充足] 目的", detail: "出張目的が記載されています" },
      { category: "宿泊", detail: "金額の記載がありません" }, { category: "空" }, "文字列", null,
    ] })).toEqual({
      verdict: "修正・追記が必要",
      comment: "助言",
      findings: [
        { status: "met", category: "目的", detail: "出張目的が記載されています" },
        { status: "missing", category: "宿泊", detail: "金額の記載がありません" },
      ],
    });
    expect(toRegulationCheckView({ ...base, recommendedOption: "承認", risks: [] }).verdict).toBe("判断できない");
  });

  it("drops findings about similar cases, which the applicant check never sends", () => {
    const base = { applicationSummary: "", conversationSummary: "", comment: "", similarCases: [], recommendedOption: "規程に沿っている" };
    expect(toRegulationCheckView({ ...base, risks: [
      { category: "その他", detail: "申請者向けの規程確認では類似案件を使用しないため、比較していません" },
      { category: "類似事例", detail: "参照なし" },
      { category: "宿泊", detail: "金額の記載がありません" },
    ] }).findings).toEqual([{ status: "missing", category: "宿泊", detail: "金額の記載がありません" }]);
  });
});
