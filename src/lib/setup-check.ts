import { activeGroups, eligiblePatterns } from "@/lib/approval-groups";
import {
  APP_BASE_URL_ENV_VAR_NAME,
  type AppBaseUrlStatus,
} from "@/lib/app-base-url";
import {
  FIXED_DECISION_OPTION_NAMES,
  isFixedDecisionOptionName,
} from "@/lib/decision-options";
import type {
  ApprovalGroup,
  Category,
  DecisionOption,
} from "@/types/decisionflow";

export type SetupCheckStatus = "ok" | "warning" | "error" | "manual";

export type AiProbeState =
  | { state: "idle" }
  | { state: "running" }
  | { state: "ok"; elapsedMs: number }
  | { state: "error"; message: string; isForbidden: boolean };

export type SetupCheckItem = {
  id: string;
  title: string;
  status: SetupCheckStatus;
  summary: string;
  actionHint?: string;
};

export function evaluateSetupChecks(input: {
  isAdmin: boolean;
  decisionOptions: readonly DecisionOption[];
  approvalGroups: readonly ApprovalGroup[];
  categories: readonly Category[];
  aiProbe: AiProbeState;
  appBaseUrl?: AppBaseUrlStatus;
}): SetupCheckItem[] {
  const items: SetupCheckItem[] = [];

  // 1. 管理者ロール
  items.push(
    input.isAdmin
      ? {
          id: "admin-role",
          title: "管理者ロール（ds_Admin）",
          status: "ok",
          summary: "管理者権限を確認しました。",
        }
      : {
          id: "admin-role",
          title: "管理者ロール（ds_Admin）",
          status: "error",
          summary: "管理者ロールがありません。",
          actionHint:
            "Power Platform 管理センターで ds_Admin またはシステム管理者ロールを割り当ててください。",
        },
  );

  // 2. 判断選択肢
  const optionNames = new Set(input.decisionOptions.map((o) => o.ds_name.trim()));
  const missingOptions = FIXED_DECISION_OPTION_NAMES.filter(
    (name) => !optionNames.has(name),
  );
  // 承認プラグインは標準の3つ以外の名前で判断させない（2026-12-21）。名前で差し戻しを
  // 見分けているため、名前を変えた選択肢を黙って「判断済み」にしないようにしている。
  const extraOptions = [...optionNames].filter(
    (name) => !isFixedDecisionOptionName(name),
  );
  items.push(
    missingOptions.length === 0 && extraOptions.length > 0
      ? {
          id: "decision-options",
          title: "判断選択肢（承認・却下・差し戻し）",
          status: "warning",
          summary: `標準外の選択肢があります: ${extraOptions.join("、")}`,
          actionHint:
            "標準外の選択肢では判断できません（保存時にエラーになります）。名前を「承認」「却下」「差し戻し」のどれかに戻してください。",
        }
      : missingOptions.length === 0
      ? {
          id: "decision-options",
          title: "判断選択肢（承認・却下・差し戻し）",
          status: "ok",
          summary: `標準の ${FIXED_DECISION_OPTION_NAMES.length} 件が揃っています。`,
        }
      : {
          id: "decision-options",
          title: "判断選択肢（承認・却下・差し戻し）",
          status: "error",
          summary:
            `不足しています: ${missingOptions.join("、")}` +
            (extraOptions.length > 0 ? `（標準外: ${extraOptions.join("、")}）` : ""),
          actionHint:
            "管理者がアプリを再読み込みすると不足分を自動作成します。解消しない場合は権限を確認してください。",
        },
  );

  // 3. 承認グループ
  const active = activeGroups([...input.approvalGroups]);
  items.push(
    active.length > 0
      ? {
          id: "approval-groups",
          title: "受付中の承認グループ",
          status: "ok",
          summary: `${active.length} 件の受付中グループがあります。`,
        }
      : {
          id: "approval-groups",
          title: "受付中の承認グループ",
          status: "error",
          summary: "受付中の承認グループが 0 件です。",
          actionHint:
            "最初の承認グループを作成するまで申請を提出できません。マスタ画面の「承認グループ」から作成してください（作成時に標準5カテゴリが自動投入されます）。",
        },
  );

  // 4. グループごとのカテゴリ
  const groupsWithoutCategories = active.filter(
    (g) => eligiblePatterns([...input.categories], g.ds_approvalgroupid).length === 0,
  );
  items.push(
    active.length === 0
      ? {
          id: "group-categories",
          title: "グループごとのカテゴリ",
          status: "warning",
          summary: "承認グループ作成後に確認されます。",
        }
      : groupsWithoutCategories.length === 0
        ? {
            id: "group-categories",
            title: "グループごとのカテゴリ",
            status: "ok",
            summary: "すべての受付中グループにカテゴリが登録されています。",
          }
        : {
            id: "group-categories",
            title: "グループごとのカテゴリ",
            status: "warning",
            summary: `カテゴリ未登録のグループがあります: ${groupsWithoutCategories.map((g) => g.ds_name).join("、")}`,
            actionHint:
              "「カテゴリ」タブで対象グループを選び、カテゴリを追加してください。",
          },
  );

  // 5. アプリ URL 環境変数（ds_DecisionFlowAppBaseUrl）
  if (!input.appBaseUrl) {
    items.push({
      id: "app-base-url",
      title: `アプリ URL（${APP_BASE_URL_ENV_VAR_NAME}）`,
      status: "manual",
      summary: "確認中です…",
    });
  } else if (input.appBaseUrl.state === "ok") {
    items.push({
      id: "app-base-url",
      title: `アプリ URL（${APP_BASE_URL_ENV_VAR_NAME}）`,
      status: "ok",
      summary: `設定済み: ${input.appBaseUrl.configuredUrl}`,
    });
  } else if (input.appBaseUrl.state === "missing") {
    items.push({
      id: "app-base-url",
      title: `アプリ URL（${APP_BASE_URL_ENV_VAR_NAME}）`,
      status: "warning",
      summary: input.appBaseUrl.expectedUrl
        ? `未設定です（この環境の URL: ${input.appBaseUrl.expectedUrl}）。`
        : "未設定です（Power Apps 上で開くと現在環境の URL を自動検出します）。",
      actionHint:
        "「この環境のURLを登録」ボタンで環境変数へ保存できます（システム管理者等の書込権限が無い場合は、Power Apps のソリューション画面から手動設定してください）。",
    });
  } else if (input.appBaseUrl.state === "mismatch") {
    items.push({
      id: "app-base-url",
      title: `アプリ URL（${APP_BASE_URL_ENV_VAR_NAME}）`,
      status: "warning",
      summary: `設定値が実行中のアプリ URL と異なります（現在値: ${input.appBaseUrl.configuredUrl} / 実行中: ${input.appBaseUrl.expectedUrl}）。`,
      actionHint:
        "別環境から値を引き継いだ場合などは、「現在のURLに更新」ボタンで上書きしてください。",
    });
  } else if (input.appBaseUrl.state === "definition-missing") {
    items.push({
      id: "app-base-url",
      title: `アプリ URL（${APP_BASE_URL_ENV_VAR_NAME}）`,
      status: "error",
      summary: `環境変数定義 ${APP_BASE_URL_ENV_VAR_NAME} が見つかりません。`,
      actionHint:
        "ソリューション構成が不足しています。DecisionSupport ソリューションを再インポートしてください。",
    });
  } else {
    items.push({
      id: "app-base-url",
      title: `アプリ URL（${APP_BASE_URL_ENV_VAR_NAME}）`,
      status: "warning",
      summary: `確認に失敗しました: ${input.appBaseUrl.message}`,
      actionHint: `Power Apps のソリューション画面から ${APP_BASE_URL_ENV_VAR_NAME} の設定を確認してください。`,
    });
  }

  // 6. AI 呼び出し確認
  if (input.aiProbe.state === "ok") {
    const sec = (input.aiProbe.elapsedMs / 1000).toFixed(1);
    items.push({
      id: "ai-probe",
      title: "AI 呼び出し（Application_GenerateAiDecision）",
      status: "ok",
      summary: `管理者権限で正常に応答しました（${sec} 秒）。`,
      actionHint:
        "管理者ロールでは実行専用ユーザー設定漏れを見逃すことがあります。一般ロール（ds_Applicant / ds_Decider）のユーザーでも実行できるか実機で確認してください。",
    });
  } else if (input.aiProbe.state === "running") {
    items.push({
      id: "ai-probe",
      title: "AI 呼び出し（Application_GenerateAiDecision）",
      status: "manual",
      summary: "テスト実行中です…",
    });
  } else if (input.aiProbe.state === "error") {
    items.push({
      id: "ai-probe",
      title: "AI 呼び出し（Application_GenerateAiDecision）",
      status: "error",
      summary: input.aiProbe.isForbidden
        ? "アクセス拒否（403）で失敗しました。"
        : `呼び出しに失敗しました: ${input.aiProbe.message}`,
      actionHint: input.aiProbe.isForbidden
        ? "Power Automate のフロー「Application_GenerateAiDecision」の実行専用ユーザー設定、および環境の AI Builder クレジット・ライセンス割当を確認してください。"
        : "フローの有効状態、AI Builder プロンプト（DecisionRecommendation）の接続、クレジット残高を確認してください。",
    });
  } else {
    items.push({
      id: "ai-probe",
      title: "AI 呼び出し（Application_GenerateAiDecision）",
      status: "manual",
      summary: "未確認です。「AI接続を確認」ボタンでテストできます（データは保存しません）。",
    });
  }

  // 7. 移送後の手動設定（フロー・新エージェント）
  items.push({
    id: "manual-post-import",
    title: "実行専用ユーザー・新エージェント（移送後の手動確認）",
    status: "manual",
    summary:
      "アプリから呼ぶフロー 2 本（Application_GenerateAiDecision / ApplicationResource_DescribeLink）の実行専用ユーザーと、新エージェント（DecisionFlow アシスタント）の公開は各管理画面で確認します。",
    actionHint:
      "ソリューション内の全 7 フローが有効であることを確認してください（Entra セキュリティグループを Dataverse グループチームに紐付けると、承認グループ追加ごとのロール再付与は不要です）。詳細はヘルプ画面の「別環境へ導入した後の設定手順」を参照してください。",
  });

  return items;
}

export function countSetupErrors(items: readonly SetupCheckItem[]): number {
  return items.filter((item) => item.status === "error").length;
}
