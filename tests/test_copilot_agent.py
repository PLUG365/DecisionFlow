import re
import sys
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import deploy_copilot_agent as agent  # noqa: E402


class AgentYamlInstructionsTests(unittest.TestCase):
    """Instructions の正本は copilot/DecisionFlowAssistant/agent.mcs.yml。

    以前はここで scripts/deploy_copilot_agent.py の文字列定数を検査していたが、
    デプロイされるのは YAML のほうなので、テストが「デプロイされないもの」を
    守っている状態になっていた。実際に push される成果物を読む。
    """

    @classmethod
    def setUpClass(cls) -> None:
        cls.instructions = agent.read_agent_instructions()

    def test_read_agent_instructions_extracts_the_literal_block(self):
        extracted = agent.read_agent_instructions(
            "kind: GptComponentMetadata\n"
            "instructions: |-\n"
            "  1行目\n"
            "  \n"
            "  2行目\n"
            "\n"
            "conversationStarters:\n"
            "  - title: これは本文ではない\n"
        )

        self.assertEqual(extracted, "1行目\n\n2行目")

    def test_instructions_do_not_embed_environment_specific_app_url(self):
        self.assertNotIn("apps.powerapps.com/play", self.instructions)
        self.assertNotIn("?deepLink=%2Fapplications%2F", self.instructions)

    def test_instructions_have_no_curly_brace_placeholders(self):
        """Copilot Studio は `{name}` を式ノードとして解釈し ContentValidationError になる。"""
        placeholders = re.findall(r"\{[A-Za-z_][A-Za-z0-9_.]*\}", self.instructions)

        self.assertEqual(
            placeholders,
            [],
            f"Curly-brace placeholders {placeholders} would be parsed as Power Fx expressions by Copilot Studio.",
        )

    def test_instructions_use_fixed_decision_options(self):
        self.assertIn("承認」「却下」「差し戻し", self.instructions)
        self.assertNotIn("条件付き承認", self.instructions)
        self.assertNotIn("否認", self.instructions)

    def test_instructions_delegate_application_detail_url_to_tool(self):
        self.assertIn("Get_ApplicationDetailUrl", self.instructions)
        self.assertIn("applicationId", self.instructions)
        self.assertIn("applicationUrl", self.instructions)

    def test_instructions_forbid_fabricating_the_actor(self):
        # agent flow は接続参照の identity で動くため、実行者はトリガー引数が決める。
        # モデルが actorUpn を作文できると他人として書き込めてしまう。
        self.assertIn("actorUpn", self.instructions)
        self.assertIn("自分で組み立ててはならない", self.instructions)
        self.assertIn("認証済みユーザー", self.instructions)

    def test_instructions_skip_the_decision_topic_where_cards_cannot_render(self):
        """Code Apps パネルは Adaptive Card を描画できない。

        コネクタ（ExecuteCopilotAsyncV2）の応答契約がテキストだけで、添付を運ばない。
        トピックに入ると issue_decision_card が ds_decisioncard を発行し、Teams で
        出したカードを Superseded にしたうえで行き止まる。アプリが送る文脈の
        「Adaptive Card を表示できません」を見て避ける。

        **モデルの従い方に依存する暫定策**。確実に塞ぐならトピック側で
        System.Activity.ChannelId を見る（docs/AGENT_WRITE_BOUNDARY.md）。
        """
        self.assertIn("Adaptive Card を表示できません", self.instructions)
        self.assertIn("専用トピックを使わない", self.instructions)
        self.assertIn("判断タブ", self.instructions)

    def test_instructions_state_what_the_agent_cannot_do(self):
        # docs/AGENT_WRITE_BOUNDARY.md の禁止対象を、エージェント自身にも伝える。
        self.assertIn("できないこと", self.instructions)
        for forbidden in ("関係者の追加", "マスタ", "セキュリティロール"):
            self.assertIn(forbidden, self.instructions)
        self.assertIn("できるふりをしない", self.instructions)


class AgentPostsThroughTheTopicOnlyTests(unittest.TestCase):
    """会話への投稿は、専用トピックからだけ、認証済みユーザーの値で呼ぶ。

    経緯: 2026-08-10 にツール登録を消して実行者の束縛をトピックへ寄せ、2026-08-15 に
    トピックごと削除した（当時の MinoDev2 で、直書きの flowId のフローが見つからず
    公開が落ちたため）。2026-12-16 に戻した（docs/plans/2026-12-16_AI機能の整理.md）。
    いまの投稿フローは呼び出した本人の接続（invoker）で書き、サインイン中の本人と
    トピックの実行者が一致しないと止まる。可否は承認プラグインが本人で判定する。
    flowId はソリューションに入ったフローの ID なので、移送先でも同じになる。
    """

    @classmethod
    def setUpClass(cls) -> None:
        agent_dir = ROOT / "copilot" / "DecisionFlowAssistant"
        cls.topic_yaml = agent_dir / "topics" / "postApplicationMessage.mcs.yml"
        cls.action_yaml = agent_dir / "actions" / "post_application_message.mcs.yml"
        cls.instructions = (agent_dir / "agent.mcs.yml").read_text(encoding="utf-8")
        cls.flow_dirs = [d.name for d in (agent_dir / "workflows").iterdir()
                         if d.name.startswith("post_application_message-")]

    def test_the_topic_calls_the_solution_flow_with_the_signed_in_user(self):
        topic = self.topic_yaml.read_text(encoding="utf-8")
        self.assertIn("value: =System.User.PrincipalName", topic)
        self.assertIn("value: =System.User.Id", topic)
        self.assertIn("actorUpn: =Topic.actorUpn", topic)
        self.assertIn("actorAadObjectId: =Topic.actorAadObjectId", topic)
        self.assertEqual(len(self.flow_dirs), 1)
        flow_id = self.flow_dirs[0].removeprefix("post_application_message-")
        self.assertIn(f"flowId: {flow_id}", topic)

    def test_post_failure_never_promises_that_an_uncertain_write_was_not_saved(self):
        topic = self.topic_yaml.read_text(encoding="utf-8")
        failure = topic.split("id: sendPostFailed", 1)[1].split("- kind: EndConversation", 1)[0]
        self.assertIn("Topic.postMessage", failure)
        self.assertIn("再送する前に", failure)
        self.assertNotIn("投稿できませんでした", failure)

    def test_the_topic_asks_before_posting(self):
        topic = self.topic_yaml.read_text(encoding="utf-8")
        self.assertLess(topic.index("kind: Question"), topic.index("kind: InvokeFlowAction"))

    def test_the_flow_is_not_registered_as_an_agent_tool(self):
        """ツール登録があると、生成オーケストレーションがトピックを迂回して直接呼ぶ。

        2026-08-08 に実測で確認済み: ツール登録があった状態では、トピックの
        SetVariable を通らず actorUpn をモデルが埋めていた。
        """
        self.assertFalse(
            self.action_yaml.exists(),
            "post_application_message をツール登録すると、実行者の束縛が迂回される。",
        )

    def test_instructions_route_posting_to_the_topic(self):
        self.assertIn("## 会話へのコメント投稿", self.instructions)
        self.assertIn("専用トピック（会話へ投稿）", self.instructions)
        self.assertNotIn("会話へのコメント投稿はできない", self.instructions)


class AgentYamlDecisionTopicTests(unittest.TestCase):
    """判断確定トピック（zdI）の YAML の形を守る。

    守るのは YAML の形だけで、**ルーティングが直ったことは守らない**。
    生成オーケストレーションがこのトピックを選ぶかどうかは、テストパネルで
    実際に発話して確かめるしかない（開発メモ（非公開））。
    """

    @classmethod
    def setUpClass(cls) -> None:
        cls.topic = (
            ROOT / "copilot" / "DecisionFlowAssistant" / "topics" / "zdI.mcs.yml"
        ).read_text(encoding="utf-8")

    def test_actor_is_bound_from_authenticated_user_variables(self):
        # ここがモデルの出力から埋まると、他人として判断を確定できてしまう。
        self.assertIn("variable: Topic.actorUpn", self.topic)
        self.assertIn("value: =System.User.PrincipalName", self.topic)
        self.assertIn("variable: Topic.actorAadObjectId", self.topic)
        self.assertIn("value: =System.User.Id", self.topic)

    def test_actor_is_not_declared_as_a_topic_input(self):
        inputs = self.topic.split("inputType:", 1)[1]
        self.assertNotIn("actorUpn", inputs)
        self.assertNotIn("actorAadObjectId", inputs)

    def test_topic_invokes_both_decision_flows_directly(self):
        # ツール登録ではなく flowId 直書きで呼ぶ。docs/AGENT_WRITE_BOUNDARY.md。
        self.assertIn("flowId: c37ed747-9153-f111-a824-3833c5de99c8", self.topic)  # issue_decision_card
        self.assertIn("flowId: f8502159-9153-f111-a824-3833c5de99c8", self.topic)  # confirm_decision

    def test_the_decision_flows_are_not_registered_as_agent_tools(self):
        """2本ともツール登録されると、実行者を作文した発行→確定の連鎖が成立する。"""
        actions_dir = ROOT / "copilot" / "DecisionFlowAssistant" / "actions"

        for flow in ("issue_decision_card", "confirm_decision"):
            self.assertFalse(
                (actions_dir / f"{flow}.mcs.yml").exists(),
                f"{flow} をツール登録すると、専用トピックの実行者束縛が迂回される。",
            )

    def test_card_issue_failure_stops_before_showing_the_card(self):
        # issue_decision_card が拒否したのにカードを出すと、確定できない
        # カードを判断者に見せることになる。
        self.assertIn("id: validateIssueResult", self.topic)
        self.assertIn('=Topic.issueStatus <> "issued"', self.topic)

    def test_model_description_states_purpose_not_just_phrases(self):
        """生成オーケストレーションはトピックを modelDescription で選ぶ。

        trigger phrases で選ぶのは classic orchestration。この環境は
        settings.mcs.yml が GenerativeAIRecognizer なので、入口は説明文になる。
        語句を並べただけの説明に戻すと、ナレッジ検索に負ける状態へ逆戻りする。
        """
        description = self.topic.split("modelDescription:", 1)[1].split("beginDialog:", 1)[0]

        self.assertIn("使いません", description, "「使わない場面」が無いとナレッジ検索と競合する")
        self.assertIn("ナレッジ検索", description)
        self.assertIn("タイトル", description, "タイトルで指された場合を説明していないと入口を外す")

    def test_application_id_input_allows_resolving_from_a_title(self):
        # 「GUID を渡せ」だけだと、タイトルしか無い発話でプランを組めない。
        application_id = self.topic.split("applicationId:", 1)[1]

        self.assertIn("検索して GUID を解決", application_id)
        self.assertIn("GUID の入力を求めません", application_id)


class CopilotAgentScriptTests(unittest.TestCase):
    def test_extract_bot_id_accepts_guid_or_copilot_url(self):
        guid = "11111111-2222-3333-4444-555555555555"
        self.assertEqual(agent.extract_bot_id(guid), guid)
        self.assertEqual(agent.extract_bot_id(f"https://copilotstudio.microsoft.com/foo/bots/{guid}/overview"), guid)
        self.assertIsNone(agent.extract_bot_id("not-a-bot-id"))

    def test_script_no_longer_deletes_topics_or_overwrites_yaml_owned_content(self):
        """YAML 正本を壊す経路をスクリプトに残さない。

        以前の delete_custom_topics はシステムトピック以外を全消しする実装で、
        判断確定トピックを巻き込んで消していた。
        """
        for removed in (
            "delete_custom_topics",
            "set_gpt_instructions",
            "set_conversation_start",
            "enable_generative_orchestration",
        ):
            self.assertFalse(hasattr(agent, removed), f"{removed} は YAML 正本と競合するため削除済みのはず")

    def test_manual_followups_mention_application_link_flow_deployment(self):
        import io
        from contextlib import redirect_stdout

        buffer = io.StringIO()
        with redirect_stdout(buffer):
            agent.print_manual_followups()
        output = buffer.getvalue()
        self.assertIn("Get_ApplicationDetailUrl", output)
        self.assertIn("deploy_application_link_flow", output)
        self.assertIn("post_application_message", output)
        self.assertIn("deploy_agent_message_flow", output)

    def test_decision_confirmation_topic_setup_steps_are_documented(self):
        steps = agent.decision_confirmation_topic_setup_steps()
        joined = "\n".join(steps)

        self.assertIn("Generative Orchestration", joined)
        self.assertIn("dedicated Adaptive Card Topic", joined)
        self.assertIn("schema 1.5", joined)
        self.assertIn("Action.Submit", joined)
        self.assertIn("issue_decision_card", joined)
        self.assertIn("confirm_decision", joined)
        self.assertIn("pac copilot push", joined)
        self.assertIn("manual", joined.lower())
        # 手順書がツール登録を指示していると、塞いだ穴が次のセットアップで開き直る。
        self.assertIn("Do NOT register", joined)
        self.assertIn("bypassing the Topic", joined)


if __name__ == "__main__":
    unittest.main()
