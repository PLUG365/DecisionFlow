"""
Copilot Studio 新ハーネス（cliagent-1.0.0）の DecisionFlow エージェントを
Dataverse Web API で作成・更新し、ソリューション DecisionSupport に同梱する。

既定はドライラン（何も書かない）:
    py scripts/deploy_copilot_v2_agent.py

作成・更新（ツールは UI で本人接続の Dataverse MCP を読み取り専用で追加）:
    py scripts/deploy_copilot_v2_agent.py --execute

公開（PvaPublish）まで実行:
    py scripts/deploy_copilot_v2_agent.py --execute --publish
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

AGENT_DIR = ROOT / "agent"
INSTRUCTIONS_PATH = AGENT_DIR / "instructions.md"
PROMPTS_PATH = AGENT_DIR / "prompts.json"

AGENT_NAME = os.environ.get("DECISIONFLOW_V2_AGENT_NAME", "DecisionFlow アシスタント")
AGENT_SCHEMA = os.environ.get("DECISIONFLOW_V2_AGENT_SCHEMA", "ds_decisionflow_v2")
SOLUTION_NAME = os.environ.get("SOLUTION_NAME", "DecisionSupport")
TEMPLATE = "cliagent-1.0.0"

WRITE_TOOL_KEYWORDS = (
    "create_record",
    "update_record",
    "delete_record",
    "upsert",
    "write",
    "patch",
    "remove",
    "assign",
    "set_",
    "execute",
    "confirm_decision",
    "post_application_message",
    "issue_decision_card",
)


def load_agent_assets() -> tuple[str, str, list[dict]]:
    instructions = INSTRUCTIONS_PATH.read_text(encoding="utf-8").strip()
    if not instructions:
        raise ValueError("agent/instructions.md が空です。")
    prompts_raw = json.loads(PROMPTS_PATH.read_text(encoding="utf-8"))
    greeting = str(prompts_raw.get("greetingText") or "").strip()
    starters = list(prompts_raw.get("conversationStarters") or [])
    return instructions, greeting, starters


def build_bot_configuration(
    instructions: str,
    greeting: str,
    starters: list[dict],
    existing_config: dict | None = None,
) -> dict:
    """cliagent-1.0.0 用の BotConfiguration を組み立てる（既存キーを壊さずマージ）。"""
    config = json.loads(json.dumps(existing_config)) if existing_config else {}
    config.setdefault("$kind", "BotConfiguration")
    config.setdefault(
        "channels",
        [
            {"$kind": "ChannelDefinition", "id": "MsTeams", "channelId": "MsTeams"},
            {
                "$kind": "ChannelDefinition",
                "id": "Microsoft365Copilot",
                "channelId": "Microsoft365Copilot",
            },
        ],
    )
    config["recognizer"] = {"$kind": "CLICopilotRecognizer"}

    agent_settings = dict(config.get("agentSettings") or {})
    agent_settings["$kind"] = "AgentSettings"
    agent_settings["instructions"] = {
        "$kind": "Instructions",
        "segments": [{"$kind": "StaticSegment", "value": instructions}],
    }
    # 承認グループ離脱後の記憶残存やセッション横断の汚染を防ぐためメモリは無効化する（2026-12-18 監査対応）
    agent_settings["enableMemory"] = False
    # モデルは Auto（キー省略でプラットフォーム標準に任せる）
    agent_settings.pop("model", None)
    if greeting:
        agent_settings["greetingText"] = greeting
    if starters:
        agent_settings["conversationStarters"] = starters

    config["agentSettings"] = agent_settings
    return config


def find_disallowed_write_tools(components: list[dict]) -> list[str]:
    """読み取り専用制約の検査: botcomponents に書き込み系ツール定義が含まれていないか調べる。"""
    flagged: list[str] = []
    for comp in components:
        name = str(comp.get("name") or "")
        data = str(comp.get("data") or "")
        haystack = f"{name}\n{data}".lower()
        for keyword in WRITE_TOOL_KEYWORDS:
            if keyword in haystack:
                flagged.append(f"{name or comp.get('botcomponentid', '?')} ({keyword})")
                break
    return flagged


def ensure_in_solution(api, bot_id: str) -> None:
    sols = api.api_get(
        f"solutions?$select=solutionid&$filter=uniquename eq '{SOLUTION_NAME}'"
    ).get("value", [])
    if not sols:
        raise RuntimeError(f"ソリューション {SOLUTION_NAME} が見つかりません。")
    sid = sols[0]["solutionid"]
    flt = f"_solutionid_value eq {sid} and objectid eq {bot_id}"
    if api.api_get(f"solutioncomponents?$select=objectid&$filter={flt}").get("value"):
        print(f"  ソリューション所属確認済み: {SOLUTION_NAME}")
        return
    defs = api.api_get(
        "solutioncomponentdefinitions?$select=solutioncomponenttype&$filter=primaryentityname eq 'bot'"
    ).get("value", [])
    if len(defs) != 1:
        raise RuntimeError("bot の solutioncomponenttype を特定できませんでした。")
    api.api_post(
        "AddSolutionComponent",
        {
            "ComponentId": bot_id,
            "ComponentType": defs[0]["solutioncomponenttype"],
            "SolutionUniqueName": SOLUTION_NAME,
            "AddRequiredComponents": True,
            "DoNotIncludeSubcomponents": False,
        },
    )
    if not api.api_get(f"solutioncomponents?$select=objectid&$filter={flt}").get("value"):
        raise RuntimeError(f"ソリューション {SOLUTION_NAME} への追加確認に失敗しました。")
    print(f"  ソリューションに追加しました: {SOLUTION_NAME}")


def wait_provisioned(api, bot_id: str, max_checks: int = 15, interval_sec: int = 4) -> str:
    last_status = "unknown"
    for i in range(max_checks):
        row = api.api_get(f"bots({bot_id})?$select=synchronizationstatus,statecode")
        ss = row.get("synchronizationstatus")
        if ss:
            try:
                last_status = (
                    json.loads(ss)
                    .get("currentSynchronizationState", {})
                    .get("provisioningStatus", "?")
                )
            except Exception:
                last_status = str(ss)[:60]
        print(f"  [{i + 1}/{max_checks}] provisioningStatus={last_status} statecode={row.get('statecode')}", flush=True)
        if last_status.lower() in ("provisioned", "succeeded", "ready"):
            return last_status
        time.sleep(interval_sec)
    return last_status


def main(argv: list[str] | None = None, api=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--execute", action="store_true", help="実際に作成・更新を行う")
    parser.add_argument("--publish", action="store_true", help="作成・更新後に PvaPublish を実行する")
    args = parser.parse_args(argv)

    instructions, greeting, starters = load_agent_assets()
    if api is None:
        import auth_helper as api  # noqa: PLC0415

    existing = api.api_get(
        f"bots?$select=botid,name,schemaname,configuration,template&$filter=schemaname eq '{AGENT_SCHEMA}'"
    ).get("value", [])

    if existing:
        bot = existing[0]
        existing_cfg = json.loads(bot["configuration"]) if bot.get("configuration") else {}
        merged_cfg = build_bot_configuration(instructions, greeting, starters, existing_cfg)
        print(f"既存エージェントを更新予定: {bot['name']} ({bot['schemaname']}, id={bot['botid']})")
    else:
        merged_cfg = build_bot_configuration(instructions, greeting, starters, None)
        print(f"新規エージェントを作成予定: {AGENT_NAME} ({AGENT_SCHEMA}, template={TEMPLATE}, solution={SOLUTION_NAME})")

    print(f"  指示文: {len(instructions)} 文字 / 推奨プロンプト: {len(starters)} 件 / モデル: Auto")
    if not args.execute:
        print("ドライランのため書き込みは行いませんでした。実行するには --execute を付けてください。")
        return 0

    if existing:
        bot_id = existing[0]["botid"]
        api.api_patch(
            f"bots({bot_id})",
            {
                "name": AGENT_NAME,
                "configuration": json.dumps(merged_cfg, ensure_ascii=False),
            },
        )
        print(f"更新しました: botid={bot_id}")
    else:
        sess = api.get_session()
        headers = {
            "Prefer": "return=representation",
            "MSCRM.SolutionUniqueName": SOLUTION_NAME,
        }
        resp = sess.post(
            f"{api.DATAVERSE_URL}/api/data/v9.2/bots",
            headers=headers,
            json={
                "name": AGENT_NAME,
                "schemaname": AGENT_SCHEMA,
                "language": 1033,
                "authenticationmode": 2,
                "authenticationtrigger": 1,
                "accesscontrolpolicy": 1,
                "template": TEMPLATE,
                "configuration": json.dumps(merged_cfg, ensure_ascii=False),
            },
        )
        if resp.status_code not in (200, 201):
            raise RuntimeError(f"Bot 作成失敗: {resp.status_code} {resp.text[:500]}")
        bot_id = resp.json()["botid"]
        print(f"作成しました: botid={bot_id}")

    ensure_in_solution(api, bot_id)
    status = wait_provisioned(api, bot_id)
    print(f"プロビジョニング状態: {status}")

    # 読み取り専用制約の検査
    bcs = api.api_get(
        f"botcomponents?$select=botcomponentid,name,componenttype,data&$filter=_parentbotid_value eq {bot_id}"
    ).get("value", [])
    flagged = find_disallowed_write_tools(bcs)
    if flagged:
        raise RuntimeError(f"書き込み系ツールを検出しました: {flagged}")
    print(f"読み取り専用検査: OK（botcomponents={len(bcs)}件、書き込み系なし）")

    if args.publish:
        for attempt in range(3):
            try:
                api.api_post(f"bots({bot_id})/Microsoft.Dynamics.CRM.PvaPublish", {})
                print("PvaPublish: 成功")
                break
            except Exception as exc:
                if attempt == 2:
                    raise
                print(f"PvaPublish リトライ ({attempt + 1}/3): {exc}")
                time.sleep(5)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
