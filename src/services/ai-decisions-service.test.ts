import { beforeEach, describe, expect, it, vi } from "vitest";

const retrieveMultipleRecordsAsync = vi.fn();
const createRecordAsync = vi.fn();

vi.mock("@microsoft/power-apps/data", () => ({
  getClient: () => ({ retrieveMultipleRecordsAsync, createRecordAsync }),
}));
vi.mock("../../.power/schemas/appschemas/dataSourcesInfo", () => ({ dataSourcesInfo: {} }));

describe("ai-decisions-service", () => {
  beforeEach(() => {
    retrieveMultipleRecordsAsync.mockReset();
    createRecordAsync.mockReset();
  });

  it("reports a missing read privilege as unreadable, not as no rows", async () => {
    // null stops the auto-run: an empty list would re-run the AI on every visit.
    const { listAiDecisions } = await import("./ai-decisions-service");
    retrieveMultipleRecordsAsync.mockResolvedValueOnce({ success: false, error: new Error("prvReadds_aidecision 0x80040220") });
    await expect(listAiDecisions()).resolves.toBeNull();
    retrieveMultipleRecordsAsync.mockRejectedValueOnce(new Error("403 Forbidden"));
    await expect(listAiDecisions()).resolves.toBeNull();
  });

  it("does not hide other failures", async () => {
    const { listAiDecisions } = await import("./ai-decisions-service");
    retrieveMultipleRecordsAsync.mockResolvedValueOnce({ success: false, error: new Error("network down") });
    await expect(listAiDecisions()).rejects.toThrow("network down");
  });

  it("creates a row bound to the application with only the result columns", async () => {
    const { createAiDecision } = await import("./ai-decisions-service");
    createRecordAsync.mockResolvedValueOnce({ success: true, data: { ds_aidecisionid: "ai-1" } });
    await createAiDecision({
      applicationId: "app-1", ds_name: "AI判断", ds_applicationsummary: "要約", ds_conversationsummary: "会話",
      ds_decisionoptiontext: "承認", ds_comment: "コメント", ds_basis: "{}", ds_inputfingerprint: "f",
    });
    const [table, record] = createRecordAsync.mock.calls[0];
    expect(table).toBe("ds_aidecisions");
    expect(record["ds_applicationid@odata.bind"]).toBe("/ds_applications(app-1)");
    expect(Object.keys(record).sort()).toEqual([
      "ds_applicationid@odata.bind", "ds_applicationsummary", "ds_basis", "ds_comment", "ds_conversationsummary",
      "ds_decisionoptiontext", "ds_inputfingerprint", "ds_name",
    ]);
  });

  it("fails when the plugin refuses the row", async () => {
    const { createAiDecision } = await import("./ai-decisions-service");
    createRecordAsync.mockResolvedValueOnce({ success: false, error: new Error("The action is not allowed for this application.") });
    await expect(createAiDecision({
      applicationId: "app-1", ds_name: "", ds_applicationsummary: "", ds_conversationsummary: "",
      ds_decisionoptiontext: "", ds_comment: "", ds_basis: "", ds_inputfingerprint: "",
    })).rejects.toThrow("not allowed");
  });
});
