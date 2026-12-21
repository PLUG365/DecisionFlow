import { beforeEach, describe, expect, it, vi } from "vitest";

const createDecisionRecord = vi.fn();
const createApplicationRecord = vi.fn();
const updateApplicationRecord = vi.fn();
const deleteApplicationRecord = vi.fn();
const getApplicationRecord = vi.fn();
const updateCategory = vi.fn();
const getApplications = vi.fn();
const getCategories = vi.fn();
const createCategory = vi.fn();
const deleteCategory = vi.fn();
const getDecisionOptions = vi.fn();
const createDecisionOption = vi.fn();
const getMessages = vi.fn();
const getMentions = vi.fn();
const createMentionRecord = vi.fn();
const updateMentionRecord = vi.fn();
const getParticipants = vi.fn();
const getDecisions = vi.fn();
const getResources = vi.fn();
const getSystemUsers = vi.fn();
const runAiDecision = vi.fn();
const createAiDecisionRecord = vi.fn();
const listAiDecisionRecords = vi.fn();
const getDelegationHistories = vi.fn();
const getEnvVarDefinitions = vi.fn();
const getEnvVarValues = vi.fn();
const createEnvVarValue = vi.fn();
const updateEnvVarValue = vi.fn();
const getAppContext = vi.fn();

vi.mock("@microsoft/power-apps/app", () => ({
  getContext: getAppContext,
}));

vi.mock("@microsoft/power-apps/data", () => ({}));
vi.mock("./approval-groups-service", () => ({
  listGroups: vi.fn().mockResolvedValue([]),
}));
vi.mock("./ai-decisions-service", () => ({
  createAiDecision: createAiDecisionRecord,
  listAiDecisions: listAiDecisionRecords,
}));

vi.mock("@/generated/services/Ds_decisionsService", () => ({
  Ds_decisionsService: {
    create: createDecisionRecord,
    getAll: getDecisions,
  },
}));

vi.mock("@/generated/services/Ds_applicationsService", () => ({
  Ds_applicationsService: {
    create: createApplicationRecord,
    delete: deleteApplicationRecord,
    get: getApplicationRecord,
    getAll: getApplications,
    update: updateApplicationRecord,
  },
}));

vi.mock("@/generated/services/Ds_delegationhistoriesService", () => ({
  Ds_delegationhistoriesService: {
    getAll: getDelegationHistories,
  },
}));

vi.mock("@/generated/services/Ds_applicationresourcesService", () => ({
  Ds_applicationresourcesService: {
    getAll: getResources,
  },
}));

vi.mock("@/generated/services/Ds_categoriesService", () => ({
  Ds_categoriesService: {
    getAll: getCategories,
    create: createCategory,
    update: updateCategory,
    delete: deleteCategory,
  },
}));

vi.mock("@/generated/services/Ds_decisionoptionsService", () => ({
  Ds_decisionoptionsService: {
    getAll: getDecisionOptions,
    create: createDecisionOption,
  },
}));

vi.mock("@/generated/services/Ds_mentionsService", () => ({
  Ds_mentionsService: {
    getAll: getMentions,
    create: createMentionRecord,
    update: updateMentionRecord,
  },
}));

vi.mock("@/generated/services/Ds_messagesService", () => ({
  Ds_messagesService: {
    getAll: getMessages,
    create: vi.fn().mockResolvedValue({ success: true, data: { ds_messageid: "post" } }),
  },
}));

vi.mock("@/generated/services/Ds_participantsService", () => ({
  Ds_participantsService: {
    getAll: getParticipants,
    create: vi.fn().mockResolvedValue({ success: true, data: { ds_participantid: "member" } }),
  },
}));

vi.mock("@/generated/services/SystemusersService", () => ({
  SystemusersService: {
    getAll: getSystemUsers,
  },
}));

vi.mock("@/generated/services/EnvironmentvariabledefinitionsService", () => ({
  EnvironmentvariabledefinitionsService: {
    getAll: getEnvVarDefinitions,
  },
}));

vi.mock("@/generated/services/EnvironmentvariablevaluesService", () => ({
  EnvironmentvariablevaluesService: {
    getAll: getEnvVarValues,
    create: createEnvVarValue,
    update: updateEnvVarValue,
  },
}));

vi.mock("@/services/application-generate-ai-decision-service", () => ({
  Application_GenerateAiDecisionService: {
    Run: runAiDecision,
  },
}));

describe("mention ownership", () => {
  beforeEach(() => {
    createMentionRecord.mockReset().mockResolvedValue({ success: true, data: { ds_mentionid: "mention" } });
    updateMentionRecord.mockReset().mockResolvedValue({ success: true, data: {} });
  });

  it.each(["group", undefined])("uses the application group for both paths (%s)", async (groupId) => {
    const { DataverseService } = await import("./dataverse-service");
    await DataverseService.createMention({ ds_name: "note", _ds_targetuserid_value: "target", _ds_messageid_value: "post", groupId });
    await DataverseService.addParticipantWithMention({
      application: { ds_applicationid: "app", ds_name: "draft", _ds_approvalgroupid_value: groupId },
      userId: "target", userName: "target", addedByUserId: "author", addedByUserName: "author",
    });
    expect(createMentionRecord).toHaveBeenCalledTimes(2);
    for (const [payload] of createMentionRecord.mock.calls) expect(payload).not.toHaveProperty("groupId");
    expect(updateMentionRecord).toHaveBeenCalledTimes(groupId ? 0 : 2);
    if (!groupId) expect(updateMentionRecord).toHaveBeenCalledWith("mention", { ownerid: "target", owneridtype: "systemuser" });
    await DataverseService.markMentionRead("mention");
    expect(updateMentionRecord).toHaveBeenLastCalledWith("mention", { ds_isread: true });
  });

  it("does not transfer after a failed create", async () => {
    const { DataverseService } = await import("./dataverse-service");
    createMentionRecord.mockRejectedValueOnce(new Error("create failed"));
    await expect(DataverseService.createMention({ ds_name: "note", _ds_targetuserid_value: "target", groupId: undefined })).rejects.toThrow("create failed");
    expect(updateMentionRecord).not.toHaveBeenCalled();
  });
});

describe("DataverseService category regulation payloads", () => {
  beforeEach(() => {
    vi.resetModules();
    createCategory.mockReset();
    updateCategory.mockReset();
    createCategory.mockResolvedValue({
      success: true,
      data: { ds_categoryid: "category-1" },
    });
    updateCategory.mockResolvedValue({
      success: true,
      data: { ds_categoryid: "category-1" },
    });
  });

  it("sends regulation text when creating a category", async () => {
    const { DataverseService } = await import("./dataverse-service");

    await DataverseService.createCategory({
      ds_name: "顧客案件",
      ds_regulationtext: "契約条件を確認する。",
    });

    expect(createCategory).toHaveBeenCalledWith(
      expect.objectContaining({ ds_regulationtext: "契約条件を確認する。" }),
    );
  });

  it("sends regulation text when updating a category", async () => {
    const { DataverseService } = await import("./dataverse-service");

    await DataverseService.updateCategory({
      id: "category-1",
      ds_regulationtext: "最新の確認観点。",
    });

    expect(updateCategory).toHaveBeenCalledWith(
      "category-1",
      expect.objectContaining({ ds_regulationtext: "最新の確認観点。" }),
    );
  });
});

describe("DataverseService.requestApplicationDelegation", () => {
  beforeEach(() => {
    updateApplicationRecord.mockReset().mockResolvedValue({
      success: true,
      data: { ds_applicationid: "application-1", _ds_deciderid_value: "user-2" },
    });
  });

  it("updates the application decider directly", async () => {
    const { DataverseService } = await import("./dataverse-service");

    await expect(
      DataverseService.requestApplicationDelegation({
        applicationId: "application-1",
        applicationName: "申請",
        requestedDeciderId: "user-2",
      }),
    ).resolves.toEqual({
      status: "processed",
      message: "判断者を変更しました。",
    });

    expect(updateApplicationRecord).toHaveBeenCalledWith("application-1", {
      "ds_deciderid@odata.bind": "/systemusers(user-2)",
    });
  });
});

describe("DataverseService submit operations", () => {
  beforeEach(() => {
    vi.resetModules();
    createApplicationRecord.mockReset();
    updateApplicationRecord.mockReset();
    runAiDecision.mockReset();
    createApplicationRecord.mockResolvedValue({
      success: true,
      data: { ds_applicationid: "application-1", ds_name: "申請" },
    });
    updateApplicationRecord.mockResolvedValue({
      success: true,
      data: { ds_applicationid: "application-1", ds_stage: 100000000 },
    });
  });

  it("saves a submitted attempt as Draft first, without any AI", async () => {
    const { DataverseService } = await import("./dataverse-service");

    await DataverseService.saveDraft({
      id: "application-1",
      ds_name: "申請",
      ds_body: "本文",
      ds_stage: 100000001,
      ds_submittedat: "2026-05-22T00:00:00Z",
    });

    expect(updateApplicationRecord).toHaveBeenCalledWith(
      "application-1",
      expect.objectContaining({ ds_stage: 100000000, ds_submittedat: null }),
    );
    expect(runAiDecision).not.toHaveBeenCalled();
  });

  it("sets Submitted and submittedAt on final submit, without any AI", async () => {
    const { DataverseService } = await import("./dataverse-service");

    await DataverseService.confirmFinalSubmit("application-1");

    expect(updateApplicationRecord).toHaveBeenCalledWith(
      "application-1",
      expect.objectContaining({ ds_stage: 100000001 }),
    );
    expect(updateApplicationRecord.mock.calls[0][1].ds_submittedat).toEqual(
      expect.any(String),
    );
    expect(runAiDecision).not.toHaveBeenCalled();
  });

  it("never writes the application's own AI columns", async () => {
    const { DataverseService } = await import("./dataverse-service");

    await DataverseService.updateApplication({
      id: "application-1",
      ds_body: "本文",
      ds_aidecisioncomment: "古い列",
      ds_aidecisionoptiontext: "承認",
    });

    const payload = updateApplicationRecord.mock.calls[0][1];
    expect(Object.keys(payload).filter((key) => key.startsWith("ds_ai"))).toEqual([]);
  });
});

describe("DataverseService.generateAiDecision (group only)", () => {
  const appId = "aaaaaaaa-0000-0000-0000-000000000001";
  const group = "bbbbbbbb-0000-0000-0000-000000000001";
  const category = "cccccccc-0000-0000-0000-000000000001";
  const submitted = {
    ds_applicationid: appId,
    ds_name: "対象",
    ds_body: "本文",
    ds_stage: 100000001,
    ds_regulationsnapshot: "規程",
    _ds_approvalgroupid_value: group,
    _ds_categoryid_value: category,
    _ds_deciderid_value: "decider",
  };
  const result = {
    applicationSummary: "要約", conversationSummary: "会話", recommendedOption: "承認",
    comment: "コメント", risks: [], similarCases: [{ title: "過去" }],
  };

  beforeEach(() => {
    vi.resetModules();
    getApplicationRecord.mockReset().mockResolvedValue({ success: true, data: submitted });
    getMessages.mockReset().mockResolvedValue({ success: true, data: [] });
    getResources.mockReset().mockResolvedValue({ success: true, data: [] });
    getDecisionOptions.mockReset().mockResolvedValue({ success: true, data: [{ ds_decisionoptionid: "opt", ds_name: "承認" }] });
    getApplications.mockReset().mockResolvedValue({
      success: true,
      data: [
        { ds_applicationid: "past-1", ds_name: "過去", ds_body: "過去本文", ds_stage: 100000004, _ds_approvalgroupid_value: group, _ds_categoryid_value: category },
        { ds_applicationid: "foreign", ds_name: "他グループ", ds_body: "見せない", ds_stage: 100000004, _ds_approvalgroupid_value: "other", _ds_categoryid_value: category },
        { ds_applicationid: "other-pattern", ds_name: "別パターン", ds_body: "別カテゴリ本文", ds_stage: 100000004, _ds_approvalgroupid_value: group, _ds_categoryid_value: "other" },
      ],
    });
    getDecisions.mockReset().mockResolvedValue({
      success: true,
      data: [{ ds_decisionid: "d", ds_name: "判断", ds_rationale: "理由", ds_decidedat: "2026-11-01T00:00:00Z", _ds_applicationid_value: "past-1", _ds_decisionoptionid_value: "opt" }],
    });
    runAiDecision.mockReset().mockResolvedValue({ success: true, data: { ok: "true", message: JSON.stringify(result) } });
    createAiDecisionRecord.mockReset().mockResolvedValue({ ds_aidecisionid: "ai-1" });
  });

  it("refuses legacy, draft and decided applications before calling the AI", async () => {
    const { DataverseService } = await import("./dataverse-service");
    for (const data of [
      { ...submitted, _ds_approvalgroupid_value: undefined },
      { ...submitted, ds_stage: 100000000 },
      { ...submitted, ds_stage: 100000004 },
    ]) {
      getApplicationRecord.mockResolvedValueOnce({ success: true, data });
      await expect(DataverseService.generateAiDecision(appId)).rejects.toThrow();
    }
    expect(runAiDecision).not.toHaveBeenCalled();
    expect(createAiDecisionRecord).not.toHaveBeenCalled();
  });

  it("refuses an id that is not a GUID", async () => {
    const { DataverseService } = await import("./dataverse-service");
    await expect(DataverseService.generateAiDecision("x or 1 eq 1")).rejects.toThrow();
    expect(getApplicationRecord).not.toHaveBeenCalled();
  });

  it("sends only this group's past cases of the same pattern, read as the caller, and stores the result", async () => {
    const { DataverseService } = await import("./dataverse-service");

    await DataverseService.generateAiDecision(appId);

    const pastQuery = getApplications.mock.calls[0][0];
    expect(pastQuery.filter).toContain(`_ds_approvalgroupid_value eq ${group}`);
    expect(pastQuery.filter).toContain(`_ds_categoryid_value eq ${category}`);
    expect(pastQuery.filter).toContain("ds_stage eq 100000004");
    expect(pastQuery.filter).toContain(`ds_applicationid ne ${appId}`);
    expect(pastQuery.top).toBe(10);
    const sent = JSON.parse(runAiDecision.mock.calls[0][0].text);
    expect(sent.applicationId).toBe(appId);
    expect(sent.similarCases).toContain("同じ");
    expect(sent.similarCases).not.toContain("過去本文");
    expect(sent.similarCases).toContain("理由");
    expect(sent.similarCases).not.toContain("見せない");
    expect(sent.similarCases).not.toContain("別カテゴリ本文");
    expect(sent.categoryRegulation).toContain("規程");
    expect(createAiDecisionRecord).toHaveBeenCalledWith(expect.objectContaining({
      applicationId: appId,
      ds_decisionoptiontext: "承認",
      ds_comment: "コメント",
      ds_inputfingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
    }));
  });

  it("reads no past cases for an application without a pattern", async () => {
    const { DataverseService } = await import("./dataverse-service");
    getApplicationRecord.mockResolvedValue({ success: true, data: { ...submitted, _ds_categoryid_value: undefined } });

    await DataverseService.generateAiDecision(appId);

    expect(getApplications).not.toHaveBeenCalled();
    expect(JSON.parse(runAiDecision.mock.calls[0][0].text).similarCases).toContain("なし");
  });

  it("stores nothing when the application changed while the AI ran", async () => {
    const { DataverseService } = await import("./dataverse-service");
    getApplicationRecord
      .mockResolvedValueOnce({ success: true, data: submitted })
      .mockResolvedValueOnce({ success: true, data: { ...submitted, ds_body: "書き換え" } });

    await expect(DataverseService.generateAiDecision(appId)).rejects.toThrow("申請が変わった");
    expect(createAiDecisionRecord).not.toHaveBeenCalled();
  });

  it("stores nothing when the application was sent back while the AI ran", async () => {
    const { DataverseService } = await import("./dataverse-service");
    getApplicationRecord
      .mockResolvedValueOnce({ success: true, data: submitted })
      .mockResolvedValueOnce({ success: true, data: { ...submitted, ds_stage: 100000000 } });

    await expect(DataverseService.generateAiDecision(appId)).rejects.toThrow();
    expect(createAiDecisionRecord).not.toHaveBeenCalled();
  });

  it("checks the applicant's form against the regulation without reading or writing Dataverse", async () => {
    const { DataverseService } = await import("./dataverse-service");
    runAiDecision.mockResolvedValueOnce({ success: true, data: { ok: "true", message: JSON.stringify({
      ...result, recommendedOption: "規程に沿っている", risks: [{ category: "期限", detail: "期限を書くとよい" }],
    }) } });

    const view = await DataverseService.checkRegulation({ title: "題", body: "本文", regulation: "規程" });

    expect(view).toEqual({
      verdict: "規程に沿っている",
      comment: "コメント",
      findings: [{ status: "missing", category: "期限", detail: "期限を書くとよい" }],
    });
    const sent = JSON.parse(runAiDecision.mock.calls[0][0].text);
    expect(sent.similarCases).not.toContain("過去");
    for (const read of [getApplicationRecord, getMessages, getResources, getApplications, getDecisions]) {
      expect(read).not.toHaveBeenCalled();
    }
    expect(createAiDecisionRecord).not.toHaveBeenCalled();
  });

  it("refuses the regulation check without a body or a regulation", async () => {
    const { DataverseService } = await import("./dataverse-service");
    await expect(DataverseService.checkRegulation({ title: "題", body: " ", regulation: "規程" })).rejects.toThrow();
    await expect(DataverseService.checkRegulation({ title: "題", body: "本文", regulation: "" })).rejects.toThrow();
    expect(runAiDecision).not.toHaveBeenCalled();
  });

  it("stores nothing when the AI fails", async () => {
    const { DataverseService } = await import("./dataverse-service");
    runAiDecision.mockResolvedValueOnce({ success: true, data: { ok: "false", message: "失敗" } });

    await expect(DataverseService.generateAiDecision(appId)).rejects.toThrow();
    expect(createAiDecisionRecord).not.toHaveBeenCalled();
  });
});

describe("DataverseService.createDecision", () => {
  beforeEach(() => {
    createDecisionRecord.mockReset();
    updateApplicationRecord.mockReset();
    createDecisionRecord.mockResolvedValue({
      success: true,
      data: { ds_decisionid: "decision-1", ds_name: "判断" },
    });
    updateApplicationRecord.mockResolvedValue({
      success: true,
      data: { ds_applicationid: "application-1" },
    });
  });

  /**
   * 2026-08-15 に反転したアサーション。以前は「クライアントもステージを更新する」
   * ことを固定していたが、**判断者は `ds_application` を更新できない**（`ds_Decider` は
   * Read のみ）ため、その書き込みは実利用者では必ず 403 になり、成功ハンドラごと
   * 落としていた。ステージ更新は `Decision_OnCreated` の仕事である。
   */
  it("writes only ds_decision and leaves the stage to Decision_OnCreated", async () => {
    const { DataverseService } = await import("./dataverse-service");

    await DataverseService.createDecision({
      ds_name: "申請 - 判断",
      ds_rationale: "承認します",
      _ds_applicationid_value: "application-1",
      _ds_deciderid_value: "user-1",
      _ds_decisionoptionid_value: "option-1",
      nextApplicationStage: 100000004,
    });

    expect(createDecisionRecord).toHaveBeenCalledTimes(1);
    expect(updateApplicationRecord).not.toHaveBeenCalled();
  });

  it("does not touch the application when returning it to draft either", async () => {
    const { DataverseService } = await import("./dataverse-service");

    await DataverseService.createDecision({
      ds_name: "申請 - 判断",
      ds_rationale: "差し戻します",
      _ds_applicationid_value: "application-1",
      _ds_deciderid_value: "user-1",
      _ds_decisionoptionid_value: "option-1",
      nextApplicationStage: 100000000,
    });

    // 差し戻し時の submittedat クリアも Clear_submitted_at_if_returned_to_draft が持つ。
    expect(createDecisionRecord).toHaveBeenCalledTimes(1);
    expect(updateApplicationRecord).not.toHaveBeenCalled();
  });
});

describe("DataverseService.getData", () => {
  beforeEach(() => {
    vi.resetModules();
    for (const mock of [
      getApplications,
      getCategories,
      createCategory,
      updateCategory,
      getDecisionOptions,
      createDecisionOption,
      getMessages,
      getMentions,
      getParticipants,
      getDecisions,
      getResources,
      getSystemUsers,
      getDelegationHistories,
    ]) {
      mock.mockReset();
    }

    getDelegationHistories.mockResolvedValue({ success: true, data: [] });
    getApplications.mockResolvedValue({ success: true, data: [] });
    getMessages.mockResolvedValue({ success: true, data: [] });
    getMentions.mockResolvedValue({ success: true, data: [] });
    getParticipants.mockResolvedValue({ success: true, data: [] });
    getDecisions.mockResolvedValue({ success: true, data: [] });
    getResources.mockResolvedValue({ success: true, data: [] });
    getSystemUsers.mockResolvedValue({ success: true, data: [] });
    createCategory.mockResolvedValue({ success: true, data: {} });
    updateCategory.mockResolvedValue({ success: true, data: {} });
    createDecisionOption.mockResolvedValue({ success: true, data: {} });
  });

  it.each([true, false])("checks direct and team application create privileges (%s)", async allowed => {
    const { DataverseService } = await import("./dataverse-service");
    const id = "00000000-0000-0000-0000-000000000001";
    getSystemUsers.mockResolvedValueOnce({ success: true, data: allowed ? [{ systemuserid: id }] : [] });
    expect(await DataverseService.canCreateApplication(id)).toBe(allowed);
    const { filter } = getSystemUsers.mock.calls[0][0];
    expect(filter).toContain(`systemuserid eq ${id} and (systemuserroles_association/any`);
    expect(filter).toContain(" or teammembership_association/any");
    expect(filter.match(/prvCreateds_application/g)).toHaveLength(2);
  });

  it("does not grant creation on lookup failure", async () => {
    const { DataverseService } = await import("./dataverse-service");
    getSystemUsers.mockRejectedValueOnce(new Error("offline"));
    await expect(DataverseService.canCreateApplication("user")).rejects.toThrow("offline");
  });

  // 2026-12-18: カテゴリは承認グループごと。グループを作るとプラグインが5件を入れるので、
  // アプリはグループのないカテゴリを作らず、既存カテゴリの規程も書き換えない。
  it("creates only missing decision options and never creates or backfills categories", async () => {
    getCategories.mockResolvedValue({
      success: true,
      data: [
        { ds_categoryid: "category-1", ds_name: "顧客案件", ds_regulationtext: "" },
      ],
    });
    getDecisionOptions
      .mockResolvedValueOnce({
        success: true,
        data: [{ ds_decisionoptionid: "option-1", ds_name: "承認" }],
      })
      .mockResolvedValueOnce({
        success: true,
        data: [
          { ds_decisionoptionid: "option-1", ds_name: "承認" },
          { ds_decisionoptionid: "option-2", ds_name: "却下" },
          { ds_decisionoptionid: "option-3", ds_name: "差し戻し" },
        ],
      });

    const { DataverseService } = await import("./dataverse-service");
    vi.spyOn(DataverseService, "isCurrentUserAdmin").mockResolvedValue(true);

    const data = await DataverseService.getData();

    expect(createCategory).not.toHaveBeenCalled();
    expect(updateCategory).not.toHaveBeenCalled();
    expect(createDecisionOption).toHaveBeenCalledTimes(2);
    expect(createDecisionOption).toHaveBeenCalledWith(
      expect.objectContaining({ ds_name: "却下" }),
    );
    expect(data.categories.map((category) => category.ds_name)).toEqual(["顧客案件"]);
    expect(data.decisionOptions.map((option) => option.ds_name)).toEqual([
      "承認",
      "却下",
      "差し戻し",
    ]);
  });

  it("does not create categories even when there are none", async () => {
    getCategories.mockResolvedValue({ success: true, data: [] });
    getDecisionOptions.mockResolvedValue({
      success: true,
      data: [
        { ds_decisionoptionid: "option-1", ds_name: "承認" },
        { ds_decisionoptionid: "option-2", ds_name: "却下" },
        { ds_decisionoptionid: "option-3", ds_name: "差し戻し" },
      ],
    });

    const { DataverseService } = await import("./dataverse-service");
    const isAdmin = vi
      .spyOn(DataverseService, "isCurrentUserAdmin")
      .mockResolvedValue(true);

    const data = await DataverseService.getData();

    expect(isAdmin).not.toHaveBeenCalled();
    expect(createCategory).not.toHaveBeenCalled();
    expect(data.categories).toEqual([]);
  });

  it("leaves missing initial data alone when the user is not an administrator", async () => {
    getCategories.mockResolvedValue({ success: true, data: [] });
    getDecisionOptions.mockResolvedValue({ success: true, data: [] });

    const { DataverseService } = await import("./dataverse-service");
    const isAdmin = vi
      .spyOn(DataverseService, "isCurrentUserAdmin")
      .mockResolvedValue(false);

    const data = await DataverseService.getData();

    expect(isAdmin).toHaveBeenCalledTimes(1);
    expect(createCategory).not.toHaveBeenCalled();
    expect(createDecisionOption).not.toHaveBeenCalled();
    expect(data.categories).toEqual([]);
    expect(data.decisionOptions).toEqual([]);
  });

  it("does not check the role when no initial data is missing", async () => {
    getCategories.mockResolvedValue({
      success: true,
      data: [{ ds_categoryid: "category-1", ds_name: "独自カテゴリ" }],
    });
    getDecisionOptions.mockResolvedValue({
      success: true,
      data: [
        { ds_decisionoptionid: "option-1", ds_name: "承認" },
        { ds_decisionoptionid: "option-2", ds_name: "却下" },
        { ds_decisionoptionid: "option-3", ds_name: "差し戻し" },
      ],
    });

    const { DataverseService } = await import("./dataverse-service");
    const isAdmin = vi.spyOn(DataverseService, "isCurrentUserAdmin");

    await DataverseService.getData();

    expect(isAdmin).not.toHaveBeenCalled();
  });

  it("does not recreate default categories after administrators customize them", async () => {
    getCategories.mockResolvedValue({
      success: true,
      data: [{ ds_categoryid: "category-1", ds_name: "独自カテゴリ" }],
    });
    getDecisionOptions.mockResolvedValue({
      success: true,
      data: [
        { ds_decisionoptionid: "option-1", ds_name: "承認" },
        { ds_decisionoptionid: "option-2", ds_name: "却下" },
        { ds_decisionoptionid: "option-3", ds_name: "差し戻し" },
      ],
    });

    const { DataverseService } = await import("./dataverse-service");

    await DataverseService.getData();

    expect(createCategory).not.toHaveBeenCalled();
  });

  describe("delegation history is fetched without breaking the whole load", () => {
    beforeEach(() => {
      getCategories.mockResolvedValue({
        success: true,
        data: [{ ds_categoryid: "category-1", ds_name: "独自カテゴリ" }],
      });
      getDecisionOptions.mockResolvedValue({
        success: true,
        data: [
          { ds_decisionoptionid: "option-1", ds_name: "承認" },
          { ds_decisionoptionid: "option-2", ds_name: "却下" },
          { ds_decisionoptionid: "option-3", ds_name: "差し戻し" },
        ],
      });
    });

    it("returns the rows when the user may read them", async () => {
      getDelegationHistories.mockResolvedValue({
        success: true,
        data: [{ ds_delegationhistoryid: "hist-1" }],
      });
      const { DataverseService } = await import("./dataverse-service");

      expect((await DataverseService.getData()).delegationHistories).toEqual({
        status: "ok",
        histories: [{ ds_delegationhistoryid: "hist-1" }],
      });
    });

    it.each([
      [
        "a failed result",
        () =>
          getDelegationHistories.mockResolvedValue({
            success: false,
            error: {
              status: 403,
              message: "missing prvReadds_delegationhistory privilege",
            },
          }),
      ],
      [
        "a thrown error",
        () =>
          getDelegationHistories.mockRejectedValue(
            new Error("403 Forbidden"),
          ),
      ],
    ])(
      "reports denied without failing the load when the SDK signals %s",
      async (_label, arrange) => {
        // ds_Applicant は NO_ACCESS。ここで throw すると読込失敗画面になり
        // 申請者がアプリを一切使えなくなる。
        arrange();
        const { DataverseService } = await import("./dataverse-service");

        const data = await DataverseService.getData();

        expect(data.delegationHistories).toEqual({ status: "denied" });
        expect(data.applications).toEqual([]);
      },
    );

    it("separates a real failure from a permission denial", async () => {
      getDelegationHistories.mockRejectedValue(new Error("Failed to fetch"));
      const { DataverseService } = await import("./dataverse-service");

      expect((await DataverseService.getData()).delegationHistories).toEqual({
        status: "failed",
      });
    });
  });

  describe("ds_DecisionFlowAppBaseUrl management", () => {
    beforeEach(() => {
      getAppContext.mockReset();
      getEnvVarDefinitions.mockReset();
      getEnvVarValues.mockReset();
      createEnvVarValue.mockReset();
      updateEnvVarValue.mockReset();
      getCategories.mockResolvedValue({
        success: true,
        data: [{ ds_categoryid: "category-1", ds_name: "独自カテゴリ" }],
      });
      getDecisionOptions.mockResolvedValue({
        success: true,
        data: [
          { ds_decisionoptionid: "option-1", ds_name: "承認" },
          { ds_decisionoptionid: "option-2", ds_name: "却下" },
          { ds_decisionoptionid: "option-3", ds_name: "差し戻し" },
        ],
      });
    });

    it("auto-registers ds_DecisionFlowAppBaseUrl on initial admin load when missing", async () => {
      getAppContext.mockResolvedValue({
        app: {
          environmentId: "env-guid-1",
          appId: "app-guid-1",
        },
      });
      getEnvVarDefinitions.mockResolvedValue({
        success: true,
        data: [
          {
            environmentvariabledefinitionid: "def-1",
            schemaname: "ds_DecisionFlowAppBaseUrl",
            defaultvalue: "",
          },
        ],
      });
      getEnvVarValues.mockResolvedValue({ success: true, data: [] });
      createEnvVarValue.mockResolvedValue({
        success: true,
        data: { environmentvariablevalueid: "val-1" },
      });

      const { DataverseService } = await import("./dataverse-service");
      vi.spyOn(DataverseService, "isCurrentUserAdmin").mockResolvedValue(true);

      await DataverseService.getData();

      expect(createEnvVarValue).toHaveBeenCalledWith({
        "EnvironmentVariableDefinitionId@odata.bind":
          "/environmentvariabledefinitions(def-1)",
        schemaname: "ds_DecisionFlowAppBaseUrl",
        value: "https://apps.powerapps.com/play/e/env-guid-1/app/app-guid-1",
      });
    });

    it("does not fail getData when auto-registration returns 403", async () => {
      getAppContext.mockResolvedValue({
        app: {
          environmentId: "env-guid-1",
          appId: "app-guid-1",
        },
      });
      getEnvVarDefinitions.mockResolvedValue({
        success: true,
        data: [
          {
            environmentvariabledefinitionid: "def-1",
            schemaname: "ds_DecisionFlowAppBaseUrl",
            defaultvalue: "",
          },
        ],
      });
      getEnvVarValues.mockResolvedValue({ success: true, data: [] });
      createEnvVarValue.mockResolvedValue({
        success: false,
        error: { status: 403, message: "prvCreateEnvironmentVariableValue denied" },
      });

      const { DataverseService } = await import("./dataverse-service");
      vi.spyOn(DataverseService, "isCurrentUserAdmin").mockResolvedValue(true);
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      await expect(DataverseService.getData()).resolves.toBeDefined();
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it("updates existing environmentvariablevalue row when mismatch is fixed", async () => {
      getAppContext.mockResolvedValue({
        app: {
          environmentId: "new-env",
          appId: "new-app",
        },
      });
      getEnvVarDefinitions.mockResolvedValue({
        success: true,
        data: [
          {
            environmentvariabledefinitionid: "def-1",
            schemaname: "ds_DecisionFlowAppBaseUrl",
            defaultvalue: "",
          },
        ],
      });
      getEnvVarValues
        .mockResolvedValueOnce({
          success: true,
          data: [
            {
              environmentvariablevalueid: "val-existing",
              value: "https://apps.powerapps.com/play/e/old-env/app/old-app",
            },
          ],
        })
        .mockResolvedValueOnce({
          success: true,
          data: [
            {
              environmentvariablevalueid: "val-existing",
              value: "https://apps.powerapps.com/play/e/new-env/app/new-app",
            },
          ],
        });
      updateEnvVarValue.mockResolvedValue({
        success: true,
        data: { environmentvariablevalueid: "val-existing" },
      });

      const { DataverseService } = await import("./dataverse-service");
      const updated = await DataverseService.upsertAppBaseUrl();

      expect(updateEnvVarValue).toHaveBeenCalledWith("val-existing", {
        value: "https://apps.powerapps.com/play/e/new-env/app/new-app",
      });
      expect(updated.state).toBe("ok");
    });
  });
});

describe("decider lookup", () => {
  beforeEach(() => {
    getSystemUsers.mockReset().mockResolvedValue({ success: true, data: [] });
  });

  it("finds deciders by the ds_Decider role, direct or through any team, not by a team name", async () => {
    const { DataverseService, HAS_DECIDER_ROLE } = await import("./dataverse-service");
    await DataverseService.getDeciders();
    const [{ filter }] = getSystemUsers.mock.calls[0];
    expect(filter).toBe(`isdisabled eq false and ${HAS_DECIDER_ROLE}`);
    expect(HAS_DECIDER_ROLE).toContain("systemuserroles_association/any(r: r/name eq 'ds_Decider')");
    expect(HAS_DECIDER_ROLE).toContain("teamroles_association/any(r: r/name eq 'ds_Decider')");
    expect(HAS_DECIDER_ROLE).not.toContain("DecisionFlow-Deciders");
  });
});
