"""
承認プラグイン（DecisionFlow.Approval）のステップを、表ごとに Pre / Post × Create / Update / Delete の
6件そろえる。足りないものだけ作り、ソリューションに含める。既存のステップは変えない。

何もしない確認（既定）:
    py scripts/register_approval_steps.py

実行:
    py scripts/register_approval_steps.py --execute

既存の66件（2026-12-18 に DevTest で確認）と同じ形で作る：同期（mode 0）、順位 1、サーバーのみ、
属性フィルターなし、呼び出しユーザーで実行（偽装なし）、名前は
「DecisionFlow.Approval: <メッセージ> of <表> (Pre|Post)」。
"""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

PREFIX = os.environ.get("PUBLISHER_PREFIX", "ds")
SOLUTION_NAME = os.environ.get("SOLUTION_NAME", "DecisionSupport")
PLUGIN_TYPE = "DecisionFlow.Approval"
MESSAGES = ("Create", "Update", "Delete")
STAGES = {20: "Pre", 40: "Post"}

# server/approval/README.md の登録設計と同じ表。判断カードは 2026-12-18 に撤去した。
TABLES = [f"{PREFIX}_{name}" for name in (
    "approvalgroup", "approvalmember", "application", "message", "mention", "participant",
    "applicationresource", "decision", "delegationrequest", "aidecision", "category",
)]


def step_name(message: str, table: str, stage: int) -> str:
    return f"{PLUGIN_TYPE}: {message} of {table} ({STAGES[stage]})"


def wanted() -> list[tuple[str, str, int]]:
    return [(message, table, stage) for table in TABLES for message in MESSAGES for stage in STAGES]


def plan(existing_names: set[str]) -> list[tuple[str, str, int]]:
    return [item for item in wanted() if step_name(*item) not in existing_names]


def step_body(type_id: str, message_id: str, filter_id: str, message: str, table: str, stage: int) -> dict:
    return {
        "name": step_name(message, table, stage),
        "plugintypeid@odata.bind": f"/plugintypes({type_id})",
        "sdkmessageid@odata.bind": f"/sdkmessages({message_id})",
        "sdkmessagefilterid@odata.bind": f"/sdkmessagefilters({filter_id})",
        "stage": stage,
        "mode": 0,
        "rank": 1,
        "supporteddeployment": 0,
        "asyncautodelete": False,
    }


def main(argv: list[str] | None = None, api=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--execute", action="store_true")
    args = parser.parse_args(argv)
    if api is None:
        import auth_helper as api  # noqa: PLC0415
    types = api.api_get(f"plugintypes?$select=plugintypeid&$filter=typename eq '{PLUGIN_TYPE}'").get("value", [])
    if len(types) != 1:
        print(f"{PLUGIN_TYPE} のプラグイン型が {len(types)} 件（1件のはず）。先にアセンブリを更新してください。")
        return 1
    type_id = types[0]["plugintypeid"]
    steps = api.api_get(
        f"sdkmessageprocessingsteps?$select=name,statecode&$filter=_plugintypeid_value eq {type_id}"
    ).get("value", [])
    missing = plan({step["name"] for step in steps})
    print(f"既存のステップ: {len(steps)} 件 / 作るステップ: {len(missing)} 件")
    for item in missing:
        print(f"  - {step_name(*item)}")
    # 止まったままのステップは、その表の検査が効いていない（片付けの失敗などで起きうる）。
    stopped = [step["name"] for step in steps if step.get("statecode") != 0]
    for name in stopped:
        print(f"  ! 停止中: {name}")
    if stopped:
        print("停止中のステップがあります。有効に戻してから実行してください。")
        return 1
    if not args.execute or not missing:
        return 0
    message_ids = {
        name: api.api_get(f"sdkmessages?$select=sdkmessageid&$filter=name eq '{name}'")["value"][0]["sdkmessageid"]
        for name in MESSAGES
    }
    for message, table, stage in missing:
        filters = api.api_get(
            "sdkmessagefilters?$select=sdkmessagefilterid"
            f"&$filter=primaryobjecttypecode eq '{table}' and _sdkmessageid_value eq {message_ids[message]}"
        ).get("value", [])
        if len(filters) != 1:
            raise RuntimeError(f"{message} of {table} のメッセージフィルターが {len(filters)} 件（1件のはず）")
        body = step_body(type_id, message_ids[message], filters[0]["sdkmessagefilterid"], message, table, stage)
        api.api_post("sdkmessageprocessingsteps", body, solution=SOLUTION_NAME)
        print(f"  作成: {body['name']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
