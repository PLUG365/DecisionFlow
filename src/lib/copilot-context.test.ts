import { describe, expect, it } from "vitest";

import {
  buildCopilotMessageWithContext,
  messageForAgent,
  getCopilotScreenContext,
} from "./copilot-context";

describe("copilot screen context", () => {
  it("maps known screens to Japanese labels", () => {
    expect(getCopilotScreenContext("/dashboard")).toEqual({
      screenLabel: "ダッシュボード",
    });
    expect(getCopilotScreenContext("/queue")).toEqual({
      screenLabel: "判断キュー",
    });
    expect(getCopilotScreenContext("/masters")).toEqual({
      screenLabel: "マスタ管理",
    });
  });

  it("extracts the application id on the detail screen", () => {
    expect(getCopilotScreenContext("/applications/abc-123")).toEqual({
      screenLabel: "申請詳細",
      applicationId: "abc-123",
    });
  });

  it("treats the application list as a list, not a detail", () => {
    expect(getCopilotScreenContext("/applications")).toEqual({
      screenLabel: "申請リスト",
    });
    expect(getCopilotScreenContext("/applications/")).toEqual({
      screenLabel: "申請リスト",
    });
  });

  it("falls back for unknown or empty paths", () => {
    expect(getCopilotScreenContext("/")).toEqual({
      screenLabel: "DecisionFlow",
    });
    expect(getCopilotScreenContext("")).toEqual({
      screenLabel: "DecisionFlow",
    });
    expect(getCopilotScreenContext(undefined)).toEqual({
      screenLabel: "DecisionFlow",
    });
    expect(getCopilotScreenContext("/unknown-screen")).toEqual({
      screenLabel: "DecisionFlow",
    });
  });
});

describe("copilot message with context", () => {
  it("prefixes the screen and keeps the user text last", () => {
    const built = buildCopilotMessageWithContext("判断待ちを見せて", {
      screenLabel: "判断キュー",
    });

    expect(built).toContain("画面: 判断キュー");
    expect(built.endsWith("判断待ちを見せて")).toBe(true);
    expect(built).not.toContain("申請ID");
  });

  it("tells the agent that this surface cannot render adaptive cards", () => {
    // これが落ちると、パネルから判断確定トピックへ入って ds_decisioncard を
    // 発行したまま行き止まる（Teams で出したカードも Superseded になる）。
    const built = buildCopilotMessageWithContext("この申請を判断したい", {
      screenLabel: "申請詳細",
      applicationId: "abc-123",
    });

    expect(built).toContain("Adaptive Card を表示できません");
    expect(built).toContain("判断タブ");
    expect(built.endsWith("この申請を判断したい")).toBe(true);
  });

  it("includes the application id when on a detail screen", () => {
    const built = buildCopilotMessageWithContext("この申請どう思う？", {
      screenLabel: "申請詳細",
      applicationId: "abc-123",
    });

    expect(built).toContain("画面: 申請詳細");
    expect(built).toContain("申請ID: abc-123");
    expect(built.endsWith("この申請どう思う？")).toBe(true);
  });

  it("trims the user message", () => {
    const built = buildCopilotMessageWithContext("  余白あり  ", {
      screenLabel: "ダッシュボード",
    });

    expect(built.endsWith("余白あり")).toBe(true);
  });
});

describe("messageForAgent", () => {
  const detail = { screenLabel: "申請詳細", applicationId: "app-1" };

  it("adds the context on the first message and when the screen changes", () => {
    const first = messageForAgent("投稿して", detail, undefined);
    expect(first.text).toContain("[DecisionFlow アプリの文脈]");
    const other = messageForAgent("一覧", { screenLabel: "申請リスト" }, first.contextKey);
    expect(other.text).toContain("画面: 申請リスト");
  });

  it("sends a reply on the same screen as typed, so a confirmation like はい is recognized", () => {
    const first = messageForAgent("投稿して", detail, undefined);
    expect(messageForAgent(" はい ", detail, first.contextKey)).toEqual({ text: "はい", contextKey: first.contextKey });
  });

  it("sends the message as typed without a context", () => {
    expect(messageForAgent("hello", undefined, "k").text).toBe("hello");
  });
});
