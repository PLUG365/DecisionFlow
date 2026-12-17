"""DecisionFlow Assistant が申請の会話へ投稿するための agent flow をデプロイする。

`docs/AGENT_WRITE_BOUNDARY.md` の「許可する操作」のうち、会話への投稿
（`ds_message` の作成）を実装する。低リスクの書き込みから始める方針に沿う。

**重要**: agent flow は接続参照の identity で実行される。誰の操作として扱うかは
トリガー引数 `actorAadObjectId` / `actorUpn` が決めるため、Copilot Studio 側では
必ず認証済みユーザー変数（System.User.Id / System.User.PrincipalName）から渡すこと。
会話本文やモデルの推論から組み立ててはならない。

ゲート:
1. 実行者が systemuser として解決できる
2. 本文が空でない
3. 申請が存在する
4. 旧方式（グループなし）の申請では、実行者がその申請の関係者である
   （ds_participant / 判断者 / 作成者のいずれか）
5. 承認グループの申請では、投稿できるかを承認プラグインが判定する（2026-12-16）。
   接続は呼び出した本人（invoker）なので、プラグインの実行者は本人になり、
   アプリから投稿するときと同じ判定が効く。拒否されたら理由を返して終わる。
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts.agent_flow_common import (  # noqa: E402
    PREFIX,
    actor_lookup_filter,
    clientdata,
    create_record_action,
    list_records_action,
    response_action,
    return_and_stop,
    skills_trigger,
    terminate_action,
    text_input,
    workflow_definition,
)

load_dotenv()

SOLUTION_NAME = os.environ.get("SOLUTION_NAME", "DecisionSupport")
POST_MESSAGE_FLOW_NAME = "post_application_message"
POST_MESSAGE_FLOW_DESCRIPTION = (
    "DecisionFlow Assistant が申請の会話へコメントを投稿する。呼び出した本人の接続で書き、可否は関係者の判定と承認プラグインが決める。"
)

MESSAGE_KIND_COMMENT = 100000000
MESSAGE_NAME_MAX_LENGTH = 80

MESSAGE_RESPONSE_PROPERTIES = {
    "status": "status",
    "applicationId": "applicationId",
    "messageId": "messageId",
    "message": "message",
}

_ACTOR_ID = "first(outputs('List_current_user')?['body/value'])?['systemuserid']"
_APPLICATION = "first(outputs('List_application')?['body/value'])"
_TRIMMED_BODY = "trim(triggerBody()?['body'])"


def _response_body(status: str, message: str, message_id: str = "") -> dict:
    return {
        "status": status,
        "applicationId": "@triggerBody()?['applicationId']",
        "messageId": message_id,
        "message": message,
    }


def _stop(action_name: str, status: str, message: str) -> dict:
    return return_and_stop(action_name, _response_body(status, message), MESSAGE_RESPONSE_PROPERTIES)


def _failure_response(action: str, *, writing: bool) -> dict:
    # Connectors can return a number, a string, or no HTTP status on timeout.
    forbidden = f"equals(string(outputs('{action}')?['statusCode']), '403')"
    if writing:
        fallback = "unknown"
        advice = "投稿結果を確認できません。重複を避けるため、再送する前にアプリの会話を確認してください。"
        denied = "この申請には投稿できません。申請の状態と投稿権限を確認してください。"
    else:
        fallback = "read_failed"
        advice = "申請を取得できませんでした。投稿は行っていません。時間をおいてもう一度お試しください。"
        denied = "この申請を確認する権限がないため、投稿できません。管理者にご相談ください。"
    return response_action(
        _response_body(
            f"@if({forbidden}, 'forbidden', '{fallback}')",
            f"@if({forbidden}, '{denied}', '{advice}')",
        ),
        MESSAGE_RESPONSE_PROPERTIES,
        {action: ["Failed", "TimedOut"]},
    )


def build_post_application_message_clientdata() -> str:
    triggers = skills_trigger(
        {
            "applicationId": text_input("applicationId", "投稿先の申請 ID"),
            "body": text_input("body", "投稿する本文"),
            "actorAadObjectId": text_input(
                "actorAadObjectId",
                "実行者の Entra object ID。Copilot Studio の認証済みユーザー変数から渡す。取得できない場合は空でよい",
            ),
            "actorUpn": text_input(
                "actorUpn",
                "実行者の UPN。Copilot Studio の認証済みユーザー変数から渡す",
            ),
        },
        ["applicationId", "body", "actorUpn"],
    )

    actions = {
        "List_current_user": list_records_action(
            "systemusers",
            actor_lookup_filter(),
            "systemuserid,domainname,internalemailaddress,azureactivedirectoryobjectid",
        ),
        "Validate_user_found": {
            "type": "If",
            "runAfter": {"List_current_user": ["Succeeded"]},
            "expression": {"greater": ["@length(outputs('List_current_user')?['body/value'])", 0]},
            "actions": {},
            "else": {
                "actions": _stop(
                    "Return_forbidden_user_not_found",
                    "forbidden",
                    "ユーザーを確認できないため、会話に投稿できません。",
                )
            },
        },
        "Validate_body_exists": {
            "type": "If",
            "runAfter": {"Validate_user_found": ["Succeeded"]},
            "expression": {"not": {"equals": [f"@{_TRIMMED_BODY}", ""]}},
            "actions": {},
            "else": {
                "actions": _stop(
                    "Return_invalid_empty_body",
                    "invalid_target",
                    "投稿する本文が空です。",
                )
            },
        },
        "List_application": list_records_action(
            f"{PREFIX}_applications",
            f"@concat('{PREFIX}_applicationid eq ', triggerBody()?['applicationId'])",
            f"{PREFIX}_applicationid,{PREFIX}_name,_{PREFIX}_deciderid_value,_createdby_value",
            {"Validate_body_exists": ["Succeeded"]},
        ),
        "Validate_application_found": {
            "type": "If",
            "runAfter": {"List_application": ["Succeeded"]},
            "expression": {"greater": ["@length(outputs('List_application')?['body/value'])", 0]},
            "actions": {},
            "else": {
                "actions": _stop(
                    "Return_invalid_application",
                    "invalid_target",
                    "対象の申請が見つかりません。",
                )
            },
        },
        "List_actor_participation": list_records_action(
            f"{PREFIX}_participants",
            (
                f"@concat('_{PREFIX}_applicationid_value eq ', triggerBody()?['applicationId'], "
                f"' and _{PREFIX}_userid_value eq ', {_ACTOR_ID})"
            ),
            f"{PREFIX}_participantid",
            {"Validate_application_found": ["Succeeded"]},
        ),
        # 関係者テーブルに加えて判断者と作成者も許可する。申請作成時に
        # ds_participant が自動登録される設計だが、既存データには揃っていない行がある。
        "Validate_actor_is_participant": {
            "type": "If",
            "runAfter": {"List_actor_participation": ["Succeeded"]},
            "expression": {
                "or": [
                    {"greater": ["@length(outputs('List_actor_participation')?['body/value'])", 0]},
                    {
                        "equals": [
                            f"@toLower(coalesce({_APPLICATION}?['_{PREFIX}_deciderid_value'], ''))",
                            f"@toLower({_ACTOR_ID})",
                        ]
                    },
                    {
                        "equals": [
                            f"@toLower(coalesce({_APPLICATION}?['_createdby_value'], ''))",
                            f"@toLower({_ACTOR_ID})",
                        ]
                    },
                ]
            },
            "actions": {},
            "else": {
                "actions": _stop(
                    "Return_forbidden_not_participant",
                    "forbidden",
                    "この申請の関係者ではないため、会話に投稿できません。",
                )
            },
        },
        "Create_message": create_record_action(
            f"{PREFIX}_messages",
            {
                f"{PREFIX}_name": (
                    f"@if(greater(length({_TRIMMED_BODY}), {MESSAGE_NAME_MAX_LENGTH}), "
                    f"substring({_TRIMMED_BODY}, 0, {MESSAGE_NAME_MAX_LENGTH}), {_TRIMMED_BODY})"
                ),
                f"{PREFIX}_body": f"@{_TRIMMED_BODY}",
                f"{PREFIX}_kind": MESSAGE_KIND_COMMENT,
                f"{PREFIX}_applicationid@odata.bind": (
                    f"@concat('/{PREFIX}_applications(', triggerBody()?['applicationId'], ')')"
                ),
            },
            {"Validate_actor_is_participant": ["Succeeded"]},
        ),
        "Return_succeeded": response_action(
            _response_body(
                "succeeded",
                "会話に投稿しました。",
                f"@outputs('Create_message')?['body/{PREFIX}_messageid']",
            ),
            MESSAGE_RESPONSE_PROPERTIES,
            {"Create_message": ["Succeeded"]},
        ),
    }

    # Approval-group applications (2026-12-16 decision, docs/plans/2026-12-16_AI機能の整理.md):
    # the flow writes on the caller's own connection, so the approval plugin sees the real
    # caller and applies the same rules as the app. The flow's participant gate is only the
    # legacy rule; for grouped applications the plugin is the authority.
    group = f"{_APPLICATION}?['_{PREFIX}_approvalgroupid_value']"
    actions["List_application"]["inputs"]["parameters"]["$select"] += f",_{PREFIX}_approvalgroupid_value"
    actions["Validate_actor_is_participant"]["expression"]["or"].append(
        {"equals": [f"@empty({group})", False]}
    )
    for action, response in (
        ("List_current_user", "Return_user_lookup_failure"),
        ("List_application", "Return_forbidden_by_read"),
        ("List_actor_participation", "Return_participation_lookup_failure"),
        ("Create_message", "Return_forbidden_by_server"),
    ):
        actions[response] = _failure_response(action, writing=action == "Create_message")
        actions["Stop_after_" + response] = terminate_action({response: ["Succeeded"]})

    # Legacy applications keep the hardening the flow already had: resolve only the signed-in
    # Dataverse user, require the topic's actor to be that user, and bind every later query
    # to the validated application row. Actor hints alone never authorize a post.
    actions["List_current_user"]["inputs"]["parameters"]["$filter"] = (
        "isdisabled eq false and Microsoft.Dynamics.CRM.EqualUserId(PropertyName='systemuserid')"
    )
    for gate_name, lookup in (("Validate_user_found", "List_current_user"),
                              ("Validate_application_found", "List_application")):
        actions[gate_name]["expression"] = {
            "equals": [f"@length(outputs('{lookup}')?['body/value'])", 1]
        }
    caller = "first(body('List_current_user')?['value'])"
    equal_id = (
        f"@if(empty(triggerBody()?['actorAadObjectId']),"
        f"equals(toLower(coalesce({caller}?['domainname'],'')),toLower(triggerBody()?['actorUpn'])),"
        f"equals(toLower(coalesce({caller}?['azureactivedirectoryobjectid'],'')),"
        f"toLower(triggerBody()?['actorAadObjectId'])))"
    )
    actions["Validate_user_found"]["expression"] = {"and": [
        actions["Validate_user_found"]["expression"],
        {"equals": ["@empty(triggerBody()?['actorUpn'])", False]},
        {"equals": [equal_id, True]},
    ]}
    app_id = f"{_APPLICATION}?['{PREFIX}_applicationid']"
    actions["Validate_application_found"]["expression"] = {"and": [
        actions["Validate_application_found"]["expression"],
        {"equals": [
            f"@toLower(coalesce({app_id},''))",
            "@toLower(triggerBody()?['applicationId'])",
        ]},
    ]}
    for name, field in (("List_actor_participation", "$filter"), ("Create_message", "item")):
        params = actions[name]["inputs"]["parameters"]
        target = params if field == "$filter" else params["item"]
        key = field if field == "$filter" else f"{PREFIX}_applicationid@odata.bind"
        target[key] = target[key].replace("triggerBody()?['applicationId']", app_id)
    participant_params = actions["List_actor_participation"]["inputs"]["parameters"]
    participant_params["$filter"] = participant_params["$filter"].replace(
        "@concat('", "@concat('statecode eq 0 and "
    )
    actions["List_application"]["inputs"]["retryPolicy"] = {"type": "none"}
    actions["Create_message"]["inputs"]["retryPolicy"] = {"type": "none"}
    result = json.loads(clientdata(workflow_definition(actions, triggers)))
    # Match the decision card flows. runtimeSource alone produced a 401
    # before the EqualUserId check in the published agent.
    ref = result["properties"]["connectionReferences"]["shared_commondataserviceforapps"]
    ref["runtimeSource"] = "embedded"
    ref["impersonation"] = {"source": "invoker"}
    return json.dumps(result, ensure_ascii=False)


def main() -> int:
    from scripts.deploy_adaptive_card_decision_confirmation import deploy_tool_flow

    print("=== DecisionFlow エージェント会話投稿フローのデプロイ ===")
    workflow_id, active = deploy_tool_flow(
        POST_MESSAGE_FLOW_NAME,
        POST_MESSAGE_FLOW_DESCRIPTION,
        build_post_application_message_clientdata(),
    )
    print(f"Flow: {POST_MESSAGE_FLOW_NAME} ({workflow_id}) active={active}")
    print()
    print("=== Copilot Studio 側の反映 ===")
    print(f"- {POST_MESSAGE_FLOW_NAME} をツールとして追加しないでください。追加すると生成")
    print("  オーケストレーションが専用トピックを迂回して直接呼び、実行者をモデルが埋めます。")
    print("- 専用トピック（会話へ投稿）が flowId 直指定で呼びます。ツール登録は不要です。")
    print("- actorAadObjectId には System.User.Id、actorUpn には System.User.PrincipalName を渡すこと。")
    print("- 会話本文やモデルの推論から実行者を組み立ててはいけません（docs/AGENT_WRITE_BOUNDARY.md）。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
