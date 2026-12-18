import os
import sys
import time
import traceback
import json
import argparse
from datetime import UTC, datetime, timedelta
from pathlib import Path

import requests
from dotenv import load_dotenv

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from auth_helper import (  # noqa: E402
    DATAVERSE_URL,
    api_get,
    api_patch,
    api_post,
    get_session,
    retry_metadata,
)

load_dotenv()

SOLUTION_NAME = os.getenv("SOLUTION_NAME", "").strip()
PREFIX = os.getenv("PUBLISHER_PREFIX", "").strip()
SOLUTION_DISPLAY_NAME = os.getenv("SOLUTION_DISPLAY_NAME", "意思決定支援 (Decision Support)").strip()
PUBLISHER_UNIQUE_NAME = os.getenv("PUBLISHER_UNIQUE_NAME", f"{PREFIX}_publisher").strip()
PUBLISHER_DISPLAY_NAME = os.getenv("PUBLISHER_DISPLAY_NAME", "DecisionFlow Publisher").strip()
LANGUAGE_CODE = int(os.getenv("DATAVERSE_LANGUAGE_CODE", "1033"))

if not DATAVERSE_URL or not SOLUTION_NAME or not PREFIX:
    raise SystemExit("DATAVERSE_URL, SOLUTION_NAME, PUBLISHER_PREFIX must be set in .env")


def label(text: str) -> dict:
    return {"LocalizedLabels": [{"Label": text, "LanguageCode": LANGUAGE_CODE}]}


def save_env_value(key: str, value: str) -> None:
    env_path = Path(__file__).resolve().parents[1] / ".env"
    lines = env_path.read_text(encoding="utf-8").splitlines() if env_path.exists() else []
    updated = False
    for index, line in enumerate(lines):
        if line.startswith(f"{key}="):
            lines[index] = f"{key}={value}"
            updated = True
            break
    if not updated:
        lines.append(f"{key}={value}")
    env_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def entity_set(logical_name: str) -> str:
    meta = api_get(f"EntityDefinitions(LogicalName='{logical_name}')?$select=EntitySetName")
    return meta["EntitySetName"]


def navprop_by_lookup_attr(from_logical: str, lookup_attr: str) -> str | None:
    rels = api_get(
        f"EntityDefinitions(LogicalName='{from_logical}')/ManyToOneRelationships"
        f"?$filter=ReferencingAttribute eq '{lookup_attr}'"
        "&$select=ReferencingEntityNavigationPropertyName"
    )
    values = rels.get("value", [])
    if not values:
        return None
    return values[0]["ReferencingEntityNavigationPropertyName"]


STAGE_OPTIONS = [
    (100000000, "Draft"),
    (100000001, "Submitted"),
    (100000004, "Decided"),
]

MESSAGE_KIND_OPTIONS = [
    (100000000, "Comment"),
    (100000001, "Question"),
    (100000002, "Answer"),
    (100000003, "System"),
]

PARTICIPANT_ROLE_OPTIONS = [
    (100000000, "Applicant"),
    (100000001, "Decider"),
    (100000003, "Contributor"),
]

DELEGATION_REQUEST_STATUS_OPTIONS = [
    (100000000, "Pending"),
    (100000001, "Processed"),
    (100000002, "Rejected"),
]

DELEGATION_HISTORY_RESULT_OPTIONS = [
    (100000000, "Succeeded"),
    (100000001, "Rejected"),
]

TABLES = [
    {
        "logical": f"{PREFIX}_category",
        "display": "カテゴリ",
        "plural": "カテゴリ",
        "description": "申請カテゴリのマスタ",
        "columns": [
            {"logical": f"{PREFIX}_description", "type": "Memo", "display": "説明", "maxLength": 2000},
            {"logical": f"{PREFIX}_template", "type": "Memo", "display": "推奨フォーマット", "maxLength": 4000},
            {"logical": f"{PREFIX}_regulationtext", "type": "Memo", "display": "レギュレーション", "maxLength": 50000},
            {"logical": f"{PREFIX}_sortorder", "type": "Integer", "display": "並び順", "minValue": 0, "maxValue": 1000},
        ],
    },
    {
        "logical": f"{PREFIX}_decisionoption",
        "display": "判断選択肢",
        "plural": "判断選択肢",
        "description": "判断結果の選択肢マスタ",
        "columns": [
            {"logical": f"{PREFIX}_description", "type": "Memo", "display": "説明", "maxLength": 2000},
            {"logical": f"{PREFIX}_sortorder", "type": "Integer", "display": "並び順", "minValue": 0, "maxValue": 1000},
        ],
    },
    {
        "logical": f"{PREFIX}_application",
        "display": "申請",
        "plural": "申請",
        "description": "意思決定を依頼する申請",
        "columns": [
            {"logical": f"{PREFIX}_body", "type": "Memo", "display": "申請本文", "maxLength": 20000},
            {"logical": f"{PREFIX}_stage", "type": "Picklist", "display": "ステージ", "options": STAGE_OPTIONS},
            {"logical": f"{PREFIX}_duedate", "type": "DateTime", "display": "希望期限", "format": "DateOnly"},
            {"logical": f"{PREFIX}_submittedat", "type": "DateTime", "display": "提出日時", "format": "DateAndTime"},
            {"logical": f"{PREFIX}_aiapplicationsummary", "type": "Memo", "display": "AI申請概要", "maxLength": 50000},
            {"logical": f"{PREFIX}_aiconversationsummary", "type": "Memo", "display": "AI会話概要", "maxLength": 50000},
            {"logical": f"{PREFIX}_aidecisionoptiontext", "type": "String", "display": "AI推奨判断", "maxLength": 200},
            {"logical": f"{PREFIX}_aidecisioncomment", "type": "Memo", "display": "AI判断コメント", "maxLength": 50000},
            {"logical": f"{PREFIX}_aidecisionbasis", "type": "Memo", "display": "AI判断根拠", "maxLength": 50000},
            {"logical": f"{PREFIX}_aidecisionupdatedat", "type": "DateTime", "display": "AI判断更新日時", "format": "DateAndTime"},
        ],
    },
    {
        "logical": f"{PREFIX}_message",
        "display": "メッセージ",
        "plural": "メッセージ",
        "description": "申請に紐づく会話スレッド",
        "columns": [
            {"logical": f"{PREFIX}_body", "type": "Memo", "display": "本文", "maxLength": 20000},
            {"logical": f"{PREFIX}_kind", "type": "Picklist", "display": "種別", "options": MESSAGE_KIND_OPTIONS},
        ],
    },
    {
        "logical": f"{PREFIX}_mention",
        "display": "メンション",
        "plural": "メンション",
        "description": "メッセージ内のメンション",
        "columns": [
            {"logical": f"{PREFIX}_isread", "type": "Boolean", "display": "既読", "true_label": "既読", "false_label": "未読"},
        ],
    },
    {
        "logical": f"{PREFIX}_participant",
        "display": "関係者",
        "plural": "関係者",
        "description": "申請ごとの関係者と役割",
        "columns": [
            {"logical": f"{PREFIX}_role", "type": "Picklist", "display": "役割", "options": PARTICIPANT_ROLE_OPTIONS},
            {"logical": f"{PREFIX}_addedat", "type": "DateTime", "display": "追加日時", "format": "DateAndTime"},
        ],
    },
    {
        "logical": f"{PREFIX}_decision",
        "display": "判断",
        "plural": "判断",
        "description": "申請に対する判断結果",
        "columns": [
            {"logical": f"{PREFIX}_rationale", "type": "Memo", "display": "判断理由", "maxLength": 20000},
            {"logical": f"{PREFIX}_decidedat", "type": "DateTime", "display": "判断日時", "format": "DateAndTime"},
            # 判断確定時点の AI 推奨のスナップショット。ds_application.ds_aidecisionoptiontext は
            # AI 判断を再生成するたび上書きされるため、後から「AI 推奨と実判断が一致したか」を
            # 遡って測ることができない。判断のたびにここへ控える。空 = その時点で AI 推奨なし。
            {"logical": f"{PREFIX}_aisuggestionatdecision", "type": "String", "display": "判断時のAI推奨", "maxLength": 200},
        ],
    },
    {
        "logical": f"{PREFIX}_applicationresource",
        "display": "関連資料",
        "plural": "関連資料",
        "description": "申請に紐づく関連リンク",
        "columns": [
            {"logical": f"{PREFIX}_url", "type": "String", "display": "URL", "maxLength": 1000},
            {"logical": f"{PREFIX}_description", "type": "Memo", "display": "説明", "maxLength": 4000},
        ],
    },
    {
        "logical": f"{PREFIX}_delegationrequest",
        "display": "担当変更要求",
        "plural": "担当変更要求",
        "description": "判断担当者の変更要求。作成者はDataverseのcreatedbyから確定し、利用者による更新・削除を許可しない。",
        "columns": [
            {"logical": f"{PREFIX}_status", "type": "Picklist", "display": "処理状態", "options": DELEGATION_REQUEST_STATUS_OPTIONS, "defaultValue": 100000000},
            {"logical": f"{PREFIX}_processedat", "type": "DateTime", "display": "処理日時", "format": "DateAndTime"},
            {"logical": f"{PREFIX}_resultmessage", "type": "String", "display": "処理結果", "maxLength": 1000},
        ],
    },
    {
        "logical": f"{PREFIX}_delegationhistory",
        "display": "担当変更履歴",
        "plural": "担当変更履歴",
        "description": "担当変更の成功・拒否をフローだけが追記する監査履歴。一般利用者による更新・削除を許可しない。",
        "columns": [
            {"logical": f"{PREFIX}_result", "type": "Picklist", "display": "処理結果", "options": DELEGATION_HISTORY_RESULT_OPTIONS},
            {"logical": f"{PREFIX}_detail", "type": "String", "display": "結果詳細", "maxLength": 1000},
            {"logical": f"{PREFIX}_processedat", "type": "DateTime", "display": "処理日時", "format": "DateAndTime"},
        ],
    },
]

# cascade_share=True を指定したリレーションは、関係者に申請が共有されたとき
# 子レコードも自動的に共有される（Cascade Share）。これにより関係者が他の関係者・
# 資料・コメント・判断・メンションを閲覧できる。
LOOKUPS = [
    {"schema": f"{PREFIX}_application_{PREFIX}_category", "referencing": f"{PREFIX}_application", "referenced": f"{PREFIX}_category", "lookup_attr": f"{PREFIX}_categoryid", "lookup_display": "カテゴリ"},
    {"schema": f"{PREFIX}_application_systemuser_decider", "referencing": f"{PREFIX}_application", "referenced": "systemuser", "lookup_attr": f"{PREFIX}_deciderid", "lookup_display": "判断者"},
    {"schema": f"{PREFIX}_message_{PREFIX}_application", "referencing": f"{PREFIX}_message", "referenced": f"{PREFIX}_application", "lookup_attr": f"{PREFIX}_applicationid", "lookup_display": "申請", "cascade_share": True},
    {"schema": f"{PREFIX}_message_{PREFIX}_message_parent", "referencing": f"{PREFIX}_message", "referenced": f"{PREFIX}_message", "lookup_attr": f"{PREFIX}_parentmessageid", "lookup_display": "親メッセージ"},
    {"schema": f"{PREFIX}_mention_{PREFIX}_message", "referencing": f"{PREFIX}_mention", "referenced": f"{PREFIX}_message", "lookup_attr": f"{PREFIX}_messageid", "lookup_display": "メッセージ", "cascade_share": True},
    {"schema": f"{PREFIX}_mention_systemuser_target", "referencing": f"{PREFIX}_mention", "referenced": "systemuser", "lookup_attr": f"{PREFIX}_targetuserid", "lookup_display": "対象ユーザー"},
    {"schema": f"{PREFIX}_participant_{PREFIX}_application", "referencing": f"{PREFIX}_participant", "referenced": f"{PREFIX}_application", "lookup_attr": f"{PREFIX}_applicationid", "lookup_display": "申請", "cascade_share": True},
    {"schema": f"{PREFIX}_participant_systemuser_user", "referencing": f"{PREFIX}_participant", "referenced": "systemuser", "lookup_attr": f"{PREFIX}_userid", "lookup_display": "ユーザー"},
    {"schema": f"{PREFIX}_participant_systemuser_addedby", "referencing": f"{PREFIX}_participant", "referenced": "systemuser", "lookup_attr": f"{PREFIX}_addedbyid", "lookup_display": "追加者"},
    {"schema": f"{PREFIX}_decision_{PREFIX}_application", "referencing": f"{PREFIX}_decision", "referenced": f"{PREFIX}_application", "lookup_attr": f"{PREFIX}_applicationid", "lookup_display": "申請", "cascade_share": True},
    {"schema": f"{PREFIX}_decision_systemuser_decider", "referencing": f"{PREFIX}_decision", "referenced": "systemuser", "lookup_attr": f"{PREFIX}_deciderid", "lookup_display": "判断者"},
    {"schema": f"{PREFIX}_decision_{PREFIX}_decisionoption", "referencing": f"{PREFIX}_decision", "referenced": f"{PREFIX}_decisionoption", "lookup_attr": f"{PREFIX}_decisionoptionid", "lookup_display": "判断結果"},
    {"schema": f"{PREFIX}_applicationresource_{PREFIX}_application", "referencing": f"{PREFIX}_applicationresource", "referenced": f"{PREFIX}_application", "lookup_attr": f"{PREFIX}_applicationid", "lookup_display": "申請", "cascade_share": True},
    {"schema": f"{PREFIX}_delegationrequest_{PREFIX}_application", "referencing": f"{PREFIX}_delegationrequest", "referenced": f"{PREFIX}_application", "lookup_attr": f"{PREFIX}_applicationid", "lookup_display": "申請", "required_level": "ApplicationRequired"},
    {"schema": f"{PREFIX}_delegationrequest_systemuser_requesteddecider", "referencing": f"{PREFIX}_delegationrequest", "referenced": "systemuser", "lookup_attr": f"{PREFIX}_requesteddeciderid", "lookup_display": "変更先判断者", "required_level": "ApplicationRequired"},
    {"schema": f"{PREFIX}_delegationrequest_systemuser_previousdecider", "referencing": f"{PREFIX}_delegationrequest", "referenced": "systemuser", "lookup_attr": f"{PREFIX}_previousdeciderid", "lookup_display": "変更前判断者"},
    {"schema": f"{PREFIX}_delegationhistory_{PREFIX}_delegationrequest", "referencing": f"{PREFIX}_delegationhistory", "referenced": f"{PREFIX}_delegationrequest", "lookup_attr": f"{PREFIX}_delegationrequestid", "lookup_display": "担当変更要求"},
    {"schema": f"{PREFIX}_delegationhistory_{PREFIX}_application", "referencing": f"{PREFIX}_delegationhistory", "referenced": f"{PREFIX}_application", "lookup_attr": f"{PREFIX}_applicationid", "lookup_display": "申請"},
    {"schema": f"{PREFIX}_delegationhistory_systemuser_actor", "referencing": f"{PREFIX}_delegationhistory", "referenced": "systemuser", "lookup_attr": f"{PREFIX}_actorid", "lookup_display": "実行者"},
    {"schema": f"{PREFIX}_delegationhistory_systemuser_previousdecider", "referencing": f"{PREFIX}_delegationhistory", "referenced": "systemuser", "lookup_attr": f"{PREFIX}_previousdeciderid", "lookup_display": "変更前判断者"},
    {"schema": f"{PREFIX}_delegationhistory_systemuser_newdecider", "referencing": f"{PREFIX}_delegationhistory", "referenced": "systemuser", "lookup_attr": f"{PREFIX}_newdeciderid", "lookup_display": "変更後判断者"},
]


# 2026-12-18: 承認グループ方式だけにした（フラグ DECISIONFLOW_APPROVAL_GROUPS は廃止）。
try:
    from approval_schema import extend_schema
except ImportError:  # imported as scripts.setup_dataverse (tests)
    from scripts.approval_schema import extend_schema
extend_schema(TABLES, LOOKUPS, PREFIX)


def ensure_publisher() -> str:
    print("\n=== Step 1: Publisher ===")
    pubs = api_get(f"publishers?$filter=customizationprefix eq '{PREFIX}'&$select=publisherid,friendlyname,uniquename")
    if pubs.get("value"):
        pub = pubs["value"][0]
        print(f"  Publisher exists: {pub.get('friendlyname')} ({pub.get('uniquename')})")
        return pub["publisherid"]

    print(f"  Creating publisher prefix '{PREFIX}'...")
    publisher_id = api_post("publishers", {
        "friendlyname": PUBLISHER_DISPLAY_NAME,
        "uniquename": PUBLISHER_UNIQUE_NAME,
        "customizationprefix": PREFIX,
        "customizationoptionvalueprefix": 10000,
    })
    save_env_value("PUBLISHER_UNIQUE_NAME", PUBLISHER_UNIQUE_NAME)
    save_env_value("PUBLISHER_DISPLAY_NAME", PUBLISHER_DISPLAY_NAME)
    print(f"  Publisher created: {PUBLISHER_DISPLAY_NAME}")
    return publisher_id or api_get(f"publishers?$filter=customizationprefix eq '{PREFIX}'&$select=publisherid")["value"][0]["publisherid"]


def ensure_solution() -> None:
    print("\n=== Step 2: Solution ===")
    existing = api_get(f"solutions?$filter=uniquename eq '{SOLUTION_NAME}'&$select=solutionid,friendlyname")
    if existing.get("value"):
        print(f"  Solution exists: {SOLUTION_NAME}")
        save_env_value("SOLUTION_DISPLAY_NAME", existing["value"][0].get("friendlyname", SOLUTION_DISPLAY_NAME))
        return

    publisher_id = ensure_publisher()
    print(f"  Creating solution '{SOLUTION_NAME}'...")
    api_post("solutions", {
        "uniquename": SOLUTION_NAME,
        "friendlyname": SOLUTION_DISPLAY_NAME,
        "version": "1.0.0.0",
        "publisherid@odata.bind": f"/publishers({publisher_id})",
    })
    save_env_value("SOLUTION_DISPLAY_NAME", SOLUTION_DISPLAY_NAME)
    print("  Solution created")


def table_exists(logical_name: str) -> bool:
    try:
        api_get(f"EntityDefinitions(LogicalName='{logical_name}')?$select=LogicalName")
        return True
    except Exception:
        return False


def column_exists(table: str, column: str) -> bool:
    try:
        api_get(f"EntityDefinitions(LogicalName='{table}')/Attributes(LogicalName='{column}')?$select=LogicalName")
        return True
    except Exception:
        return False


def column_body(column: dict) -> dict:
    body = {
        "SchemaName": column["logical"],
        "DisplayName": label(column["display"]),
        "RequiredLevel": {"Value": "None"},
    }
    col_type = column["type"]
    if col_type == "String":
        body.update({
            "@odata.type": "#Microsoft.Dynamics.CRM.StringAttributeMetadata",
            "FormatName": {"Value": "Text"},
            "MaxLength": column.get("maxLength", 200),
        })
    elif col_type == "Memo":
        body.update({
            "@odata.type": "#Microsoft.Dynamics.CRM.MemoAttributeMetadata",
            "Format": "Text",
            "MaxLength": column.get("maxLength", 2000),
        })
    elif col_type == "Integer":
        body.update({
            "@odata.type": "#Microsoft.Dynamics.CRM.IntegerAttributeMetadata",
            "MinValue": column.get("minValue", 0),
            "MaxValue": column.get("maxValue", 100000),
        })
    elif col_type == "DateTime":
        body.update({
            "@odata.type": "#Microsoft.Dynamics.CRM.DateTimeAttributeMetadata",
            "Format": column.get("format", "DateAndTime"),
        })
    elif col_type == "Picklist":
        body.update({
            "@odata.type": "#Microsoft.Dynamics.CRM.PicklistAttributeMetadata",
            "OptionSet": {
                "@odata.type": "#Microsoft.Dynamics.CRM.OptionSetMetadata",
                "IsGlobal": False,
                "OptionSetType": "Picklist",
                "Options": [{"Value": value, "Label": label(text)} for value, text in column["options"]],
            },
        })
        if "defaultValue" in column:
            body["DefaultFormValue"] = column["defaultValue"]
    elif col_type == "Boolean":
        body.update({
            "@odata.type": "#Microsoft.Dynamics.CRM.BooleanAttributeMetadata",
            "OptionSet": {
                "@odata.type": "#Microsoft.Dynamics.CRM.BooleanOptionSetMetadata",
                "TrueOption": {"Value": 1, "Label": label(column.get("true_label", "はい"))},
                "FalseOption": {"Value": 0, "Label": label(column.get("false_label", "いいえ"))},
            },
        })
    elif col_type == "File":
        body.update({
            "@odata.type": "#Microsoft.Dynamics.CRM.FileAttributeMetadata",
            "MaxSizeInKB": column.get("maxSizeInKB", 32768),
        })
    else:
        raise ValueError(f"Unsupported column type: {col_type}")
    return body


def create_tables() -> None:
    print("\n=== Step 3: Tables and columns ===")
    for table in TABLES:
        logical = table["logical"]
        if not table_exists(logical):
            def create_table(t=table):
                body = {
                    "@odata.type": "#Microsoft.Dynamics.CRM.EntityMetadata",
                    "SchemaName": t["logical"],
                    "DisplayName": label(t["display"]),
                    "DisplayCollectionName": label(t["plural"]),
                    "Description": label(t["description"]),
                    "OwnershipType": "UserOwned",
                    "IsActivity": False,
                    "HasActivities": False,
                    "HasNotes": False,
                    "HasFeedback": False,
                    "PrimaryNameAttribute": f"{PREFIX}_name",
                    "Attributes": [
                        {
                            "@odata.type": "#Microsoft.Dynamics.CRM.StringAttributeMetadata",
                            "SchemaName": f"{PREFIX}_name",
                            "DisplayName": label("名前"),
                            "IsPrimaryName": True,
                            "RequiredLevel": {"Value": "ApplicationRequired"},
                            "FormatName": {"Value": "Text"},
                            "MaxLength": 200,
                        }
                    ],
                }
                api_post("EntityDefinitions", body, solution=SOLUTION_NAME)
                print(f"  Created table: {logical}")

            retry_metadata(create_table, f"table {logical}")
            time.sleep(8)
        else:
            print(f"  Table exists: {logical}")

        for column in table.get("columns", []):
            if column_exists(logical, column["logical"]):
                continue

            def add_column(t=logical, c=column):
                api_post(
                    f"EntityDefinitions(LogicalName='{t}')/Attributes",
                    column_body(c),
                    solution=SOLUTION_NAME,
                )
                print(f"    Added column: {c['logical']}")

            retry_metadata(add_column, f"column {logical}.{column['logical']}")
            time.sleep(3)


def lookup_exists(referencing: str, lookup_attr: str) -> bool:
    return navprop_by_lookup_attr(referencing, lookup_attr) is not None


def create_lookups() -> None:
    print("\n=== Step 4: Lookup relationships ===")
    for lookup in LOOKUPS:
        if lookup_exists(lookup["referencing"], lookup["lookup_attr"]):
            print(f"  Lookup exists: {lookup['lookup_attr']}")
            continue

        def create_lookup(l=lookup):
            body = {
                "@odata.type": "#Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata",
                "SchemaName": l["schema"],
                "ReferencedEntity": l["referenced"],
                "ReferencingEntity": l["referencing"],
                "Lookup": {
                    "SchemaName": l["lookup_attr"],
                    "DisplayName": label(l["lookup_display"]),
                    "RequiredLevel": {"Value": l.get("required_level", "None")},
                },
            }
            if l.get("cascade"):
                body["CascadeConfiguration"] = dict(l["cascade"])
            elif l.get("cascade_share"):
                body["CascadeConfiguration"] = {
                    "Assign": "NoCascade",
                    "Delete": "RemoveLink",
                    "Merge": "NoCascade",
                    "Reparent": "NoCascade",
                    "Share": "Cascade",
                    "Unshare": "Cascade",
                    "RollupView": "NoCascade",
                }
            api_post("RelationshipDefinitions", body, solution=SOLUTION_NAME)
            print(f"  Created lookup: {l['lookup_attr']}")

        retry_metadata(create_lookup, f"lookup {lookup['schema']}")
        time.sleep(5)


def publish_all() -> None:
    print("\n=== Step 5: Publish ===")
    url = f"{DATAVERSE_URL}/api/data/v9.2/PublishAllXml"
    try:
        response = get_session().post(url, json={}, timeout=180)
        if not response.ok:
            print(response.text, file=sys.stderr)
        response.raise_for_status()
        print("  Published")
    except requests.exceptions.Timeout:
        print("  PublishAllXml timed out after 180 seconds; continuing with verification. Rerun the script later if metadata is not visible in Maker Portal.")


def ensure_solution_membership() -> None:
    print("\n=== Step 6: Solution membership ===")
    solution = api_get(f"solutions?$filter=uniquename eq '{SOLUTION_NAME}'&$select=solutionid")
    solution_id = solution["value"][0]["solutionid"]
    components = api_get(
        f"solutioncomponents?$filter=_solutionid_value eq {solution_id} and componenttype eq 1&$select=objectid"
    )
    existing_ids = {component["objectid"] for component in components.get("value", [])}
    for table in TABLES:
        logical = table["logical"]
        metadata_id = api_get(f"EntityDefinitions(LogicalName='{logical}')?$select=MetadataId")["MetadataId"]
        if metadata_id in existing_ids:
            print(f"  In solution: {logical}")
            continue
        api_post("AddSolutionComponent", {
            "ComponentId": metadata_id,
            "ComponentType": 1,
            "SolutionUniqueName": SOLUTION_NAME,
            "AddRequiredComponents": False,
            "DoNotIncludeSubcomponents": False,
        })
        print(f"  Added to solution: {logical}")


def verify_tables() -> None:
    print("\n=== Step 8: Verification ===")
    for table in TABLES:
        logical = table["logical"]
        set_name = entity_set(logical)
        rows = api_get(f"{set_name}?$top=1&$select={PREFIX}_name").get("value", [])
        print(f"  OK: {logical} ({set_name}) rows_sample={len(rows)}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Set up DecisionFlow Dataverse metadata.")
    parser.add_argument(
        "--schema-only",
        action="store_true",
        help="Kept for compatibility. Demo data was removed on 2026-12-18 (it had no approval group).",
    )
    args = parser.parse_args(argv)
    print("=" * 72)
    print("DecisionFlow Dataverse setup")
    print("=" * 72)
    print(f"Environment: {DATAVERSE_URL}")
    print(f"Solution: {SOLUTION_NAME}")
    print(f"Prefix: {PREFIX}")

    ensure_publisher()
    ensure_solution()
    create_tables()
    create_lookups()
    publish_all()
    ensure_solution_membership()
    verify_tables()
    print("\nDone.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"\nERROR: {exc}")
        traceback.print_exc()
        raise SystemExit(1)
