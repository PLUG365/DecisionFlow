import { describe, expect, it } from "vitest";

import { searchDecisionFlow } from "./cross-search";

const data = {
  applications: [
    {
      ds_applicationid: "app-1",
      ds_name: "SaaS導入",
      ds_body: "顧客情報の保管先を確認する",
    },
  ],
  messages: [
    {
      ds_messageid: "message-1",
      ds_name: "セキュリティ確認",
      ds_body: "SSOの追加費用を確認してください",
      _ds_applicationid_value: "app-1",
    },
  ],
  decisions: [
    {
      ds_decisionid: "decision-1",
      ds_name: "SaaS導入 - 判断",
      ds_rationale: "保管リージョンが未確認のため差し戻し",
      _ds_applicationid_value: "app-1",
    },
  ],
  resources: [
    {
      ds_applicationresourceid: "resource-1",
      ds_name: "製品仕様書",
      ds_description: "セキュリティ仕様",
      _ds_applicationid_value: "app-1",
    },
  ],
};

describe("searchDecisionFlow", () => {
  it("does not search the old AI columns of approval-group applications", () => {
    const applications = [
      { ds_applicationid: "legacy", ds_name: "旧案件", ds_aidecisioncomment: "過去案件の要約" },
      {
        ds_applicationid: "grouped",
        ds_name: "新案件",
        ds_aidecisioncomment: "過去案件の要約",
        _ds_approvalgroupid_value: "group-1",
      },
    ];
    const hits = searchDecisionFlow({ ...data, applications, query: "過去案件" });
    expect(hits.map((hit) => hit.applicationId)).toEqual(["legacy"]);
  });

  it("searches applications, messages, decisions, and resources", () => {
    expect(searchDecisionFlow({ ...data, query: "顧客情報" })[0].kind).toBe(
      "application",
    );
    expect(searchDecisionFlow({ ...data, query: "追加費用" })[0].kind).toBe(
      "message",
    );
    expect(searchDecisionFlow({ ...data, query: "リージョン 未確認" })[0].kind).toBe(
      "decision",
    );
    expect(searchDecisionFlow({ ...data, query: "製品仕様書" })[0].kind).toBe(
      "resource",
    );
  });

  it("normalizes full-width characters, case, and whitespace", () => {
    expect(
      searchDecisionFlow({ ...data, query: "  ｓａａｓ   導入 " })[0].id,
    ).toBe("application:app-1");
  });

  it("returns no results for empty or unrelated queries", () => {
    expect(searchDecisionFlow({ ...data, query: " " })).toEqual([]);
    expect(searchDecisionFlow({ ...data, query: "存在しない語" })).toEqual([]);
  });

  it("propagates approvalGroupId from parent application to all result kinds", () => {
    const groupedData = {
      ...data,
      applications: [
        { ...data.applications[0], _ds_approvalgroupid_value: "group-a" },
      ],
    };
    expect(searchDecisionFlow({ ...groupedData, query: "顧客情報" })[0].approvalGroupId).toBe("group-a");
    expect(searchDecisionFlow({ ...groupedData, query: "追加費用" })[0].approvalGroupId).toBe("group-a");
    expect(searchDecisionFlow({ ...groupedData, query: "リージョン" })[0].approvalGroupId).toBe("group-a");
    expect(searchDecisionFlow({ ...groupedData, query: "製品仕様書" })[0].approvalGroupId).toBe("group-a");
  });
});
