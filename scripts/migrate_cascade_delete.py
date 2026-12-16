"""
申請を削除したとき、その下の行（投稿・メンション・関係者・資料・判断・判断カード・担当変更要求・
担当変更履歴）も一緒に削除されるよう、リレーションシップの Delete を Cascade に変更する
（2026-12-15 決定: グループ案件の下書きは会話ごと削除できる）。

返信（ds_message -> ds_message）は自己参照のため RemoveLink のまま。承認グループのプラグインは、
申請の削除に伴う連鎖の中でだけ、子の削除と返信の紐付け解除を通す。

既定は読み取りだけ（現在の設定を表示する）。--apply を付けたときだけ変更する。
プラグイン有効中は、旧方式（グループなし）の申請も下書きだけ削除できる（判断済みの判断を守るため）。
"""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

PREFIX = os.environ.get("PUBLISHER_PREFIX", "ds")

RELATIONSHIPS = [
    f"{PREFIX}_message_{PREFIX}_application",
    f"{PREFIX}_participant_{PREFIX}_application",
    f"{PREFIX}_applicationresource_{PREFIX}_application",
    f"{PREFIX}_decision_{PREFIX}_application",
    f"{PREFIX}_decisioncard_{PREFIX}_application",
    f"{PREFIX}_delegationrequest_{PREFIX}_application",
    f"{PREFIX}_delegationhistory_{PREFIX}_application",
    f"{PREFIX}_mention_{PREFIX}_message",
]


def needs_update(rel: dict) -> bool:
    return (rel.get("CascadeConfiguration") or {}).get("Delete") != "Cascade"


def updated_body(rel: dict) -> dict:
    """PUT 用の定義。Delete 以外の連鎖設定（Share など）はそのまま保つ。"""
    body = {k: v for k, v in rel.items() if not k.startswith("@odata.")}
    body["@odata.type"] = "#Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata"
    cascade = dict(body.get("CascadeConfiguration") or {})
    cascade["Delete"] = "Cascade"
    body["CascadeConfiguration"] = cascade
    return body


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.strip().splitlines()[0])
    parser.add_argument("--apply", action="store_true", help="実際に Delete=Cascade へ変更する")
    args = parser.parse_args(argv)

    from auth_helper import DATAVERSE_URL, api_get, get_session  # noqa: E402

    pending = []
    invalid = False
    for schema in RELATIONSHIPS:
        path = f"RelationshipDefinitions(SchemaName='{schema}')"
        rel = api_get(path)
        current = (rel.get("CascadeConfiguration") or {}).get("Delete")
        print(f"{schema}: Delete={current}")
        if rel.get("SchemaName") != schema or current not in ("RemoveLink", "Cascade"):
            invalid = True
        elif needs_update(rel):
            pending.append((path, rel))
    if invalid:
        print("関連名または削除設定が想定外です。変更せずに停止します。")
        return 1
    if not args.apply:
        print("（読み取りのみ。変更するには --apply）")
        return 0

    for path, rel in pending:
        schema = rel["SchemaName"]
        if api_get(path) != rel:
            print(f"{schema}: 事前確認後に定義が変わったため停止します。")
            return 1
        session = get_session()
        body = updated_body(rel)
        resp = session.put(f"{DATAVERSE_URL}/api/data/v9.2/{path}", json=body,
                           headers={"MSCRM.MergeLabels": "true"}, timeout=60)
        if not resp.ok:
            print(f"{schema}: 更新に失敗しました（HTTP {resp.status_code}）。停止します。")
            return 1
        actual = api_get(path)
        if actual.get("SchemaName") != schema or actual.get("CascadeConfiguration") != body["CascadeConfiguration"]:
            print(f"{schema}: 更新後の連鎖設定が一致しないため停止します。")
            return 1
        print(f"{schema}: Delete=Cascade 確認済み")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
