"""
旧データの一回限りの削除と、既存グループへの標準カテゴリの追加（2026-12-18 ミノ了承）。

何もしない確認（既定）:
    py scripts/cleanup_legacy_data.py

実行（確認で表示された申請の件数を --expect-applications に渡す。件数が違えば止まる）:
    py scripts/cleanup_legacy_data.py --execute --expect-applications 8

判断カードの表も消す（取り消せない。新しいロール定義を配信した後に行う）:
    py scripts/cleanup_legacy_data.py --execute --expect-applications 0 --drop-decision-card

やること（--execute のとき、この順）:
1. 承認プラグイン（DecisionFlow.Approval）のステップを一時停止する。提出済み・判断済みの申請は、
   プラグインが削除を拒否するため。
2. すべての申請を削除する（会話・関係者・資料・判断・AI判断・担当変更履歴は連鎖で消える）。
3. 承認グループのないカテゴリを削除する。
4. 止めたステップを、必ず元に戻す（途中で失敗しても戻す）。
   （親のない子の行も、申請の後に消す）
5. 各承認グループに、標準の5カテゴリのうち足りないものを作る（今後はグループ作成時にプラグインが入れる）。
6. （--drop-decision-card のとき）判断カードの表のステップと表そのものを削除する。

ステップを止めている間は、誰が書いても検査されない。利用者がいない時間に行うこと。
"""
from __future__ import annotations

import argparse
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

PREFIX = os.environ.get("PUBLISHER_PREFIX", "ds")
PLUGIN_TYPE = "DecisionFlow.Approval"
DECISION_CARD = f"{PREFIX}_decisioncard"


def standard_categories() -> list[dict]:
    """src/lib/initial-data.ts の DEFAULT_CATEGORIES（プラグインと同じ5件）。"""
    source = (ROOT / "src/lib/initial-data.ts").read_text(encoding="utf-8")
    block = source[source.index("export const DEFAULT_CATEGORIES"):source.index("export const DEFAULT_DECISION_OPTIONS")]
    rows = []
    for item in re.findall(r"\{(.*?)\n  \}", block, re.S):
        row = {}
        for key in ("ds_name", "ds_description", "ds_template", "ds_regulationtext"):
            match = re.search(key + r':\s*\n?\s*"([^"]*)"', item)
            row[key] = match.group(1) if match else None
        order = re.search(r"ds_sortorder:\s*(\d+)", item)
        row["ds_sortorder"] = int(order.group(1)) if order else None
        rows.append(row)
    if len(rows) != 5 or not all(all(v is not None for v in row.values()) for row in rows):
        raise RuntimeError("initial-data.ts から標準カテゴリを読めなかった")
    return rows


def missing_categories(existing_names: set[str]) -> list[dict]:
    return [row for row in standard_categories() if row["ds_name"] not in existing_names]


ORPHAN_LINKS = [
    ("message", "applicationid"), ("participant", "applicationid"), ("applicationresource", "applicationid"),
    ("decision", "applicationid"), ("delegationrequest", "applicationid"), ("delegationhistory", "applicationid"),
    ("aidecision", "applicationid"), ("mention", "messageid"),
]


def plural(table: str) -> str:
    return table[:-1] + "ies" if table.endswith("y") else table + "s"


def plugin_steps(api_get) -> list[dict]:
    types = api_get(f"plugintypes?$select=plugintypeid&$filter=typename eq '{PLUGIN_TYPE}'").get("value", [])
    if len(types) != 1:
        raise RuntimeError(f"{PLUGIN_TYPE} のプラグイン型が {len(types)} 件見つかった（1件のはず）")
    type_id = types[0]["plugintypeid"]
    return api_get(
        "sdkmessageprocessingsteps?$select=sdkmessageprocessingstepid,name,statecode"
        f"&$filter=_plugintypeid_value eq {type_id}"
        "&$expand=sdkmessagefilterid($select=primaryobjecttypecode)"
    ).get("value", [])


def step_table(step: dict) -> str:
    return ((step.get("sdkmessagefilterid") or {}).get("primaryobjecttypecode") or "").lower()


def survey(api_get) -> dict:
    applications = api_get(
        f"{PREFIX}_applications?$select={PREFIX}_applicationid,{PREFIX}_name,{PREFIX}_stage,_{PREFIX}_approvalgroupid_value"
    ).get("value", [])
    categories = api_get(
        f"{PREFIX}_categories?$select={PREFIX}_categoryid,{PREFIX}_name,_{PREFIX}_approvalgroupid_value"
    ).get("value", [])
    groups = api_get(f"{PREFIX}_approvalgroups?$select={PREFIX}_approvalgroupid,{PREFIX}_name").get("value", [])
    steps = plugin_steps(api_get)
    # 親のない子の行（申請やメッセージとの紐付けがない）。プラグインは今後これを誰にも触らせない。
    orphan_rows = []
    for table, link in ORPHAN_LINKS:
        key = f"{PREFIX}_{table}id"
        for row in api_get(f"{PREFIX}_{plural(table)}?$select={key}&$filter=_{PREFIX}_{link}_value eq null").get("value", []):
            orphan_rows.append({"set": f"{PREFIX}_{plural(table)}", "id": row[key]})
    return {
        "applications": applications,
        "orphan_rows": orphan_rows,
        "orphan_categories": [c for c in categories if not c.get(f"_{PREFIX}_approvalgroupid_value")],
        "groups": [
            {
                "id": g[f"{PREFIX}_approvalgroupid"],
                "name": g.get(f"{PREFIX}_name"),
                "missing": missing_categories({
                    c.get(f"{PREFIX}_name") for c in categories
                    if c.get(f"_{PREFIX}_approvalgroupid_value") == g[f"{PREFIX}_approvalgroupid"]
                }),
            }
            for g in groups
        ],
        "active_steps": [s for s in steps if s.get("statecode") == 0],
        "card_steps": [s for s in steps if step_table(s) == DECISION_CARD],
    }


def report(state: dict) -> None:
    print(f"申請（すべて削除）: {len(state['applications'])} 件")
    for app in state["applications"]:
        print(f"  - {app.get(f'{PREFIX}_name')}（段階 {app.get(f'{PREFIX}_stage')}）")
    print(f"親のない子の行（削除）: {len(state['orphan_rows'])} 件")
    print(f"グループのないカテゴリ（削除）: {len(state['orphan_categories'])} 件")
    for category in state["orphan_categories"]:
        print(f"  - {category.get(f'{PREFIX}_name')}")
    print("グループに足りない標準カテゴリ（作成）:")
    for group in state["groups"]:
        print(f"  - {group['name']}: {len(group['missing'])} 件")
    print(f"一時停止するプラグインのステップ: {len(state['active_steps'])} 件")
    print(f"判断カードのステップ: {len(state['card_steps'])} 件")


def set_step(api_patch, step: dict, enabled: bool) -> None:
    api_patch(
        f"sdkmessageprocessingsteps({step['sdkmessageprocessingstepid']})",
        {"statecode": 0 if enabled else 1, "statuscode": 1 if enabled else 2},
    )


def restore_steps(api_patch, steps: list[dict]) -> None:
    """止めたステップを全部戻す。1件失敗しても残りを試し、最後に失敗をまとめて知らせる。"""
    failed = []
    for step in steps:
        try:
            set_step(api_patch, step, enabled=True)
        except Exception as error:  # noqa: BLE001 - 残りを必ず試すため
            failed.append(f"{step.get('name')}: {error}")
    if failed:
        raise RuntimeError("プラグインのステップを戻せなかった（手で有効にすること）: " + "; ".join(failed))
    print(f"プラグインのステップを元に戻しました: {len(steps)} 件")


def execute(state: dict, api, drop_decision_card: bool) -> None:
    paused: list[dict] = []
    try:
        # 止める途中で失敗しても、それまでに止めた分は finally で戻す。
        for step in state["active_steps"]:
            set_step(api.api_patch, step, enabled=False)
            paused.append(step)
        for app in state["applications"]:
            api.api_delete(f"{PREFIX}_applications({app[f'{PREFIX}_applicationid']})")
        for row in state["orphan_rows"]:
            api.api_delete(f"{row['set']}({row['id']})")
        for category in state["orphan_categories"]:
            api.api_delete(f"{PREFIX}_categories({category[f'{PREFIX}_categoryid']})")
    finally:
        restore_steps(api.api_patch, paused)
    for group in state["groups"]:
        for row in group["missing"]:
            api.api_post(f"{PREFIX}_categories", {
                **row,
                f"{PREFIX}_approvalgroupid@odata.bind": f"/{PREFIX}_approvalgroups({group['id']})",
            })
    if drop_decision_card:
        for step in state["card_steps"]:
            api.api_delete(f"sdkmessageprocessingsteps({step['sdkmessageprocessingstepid']})")
        api.api_delete(f"EntityDefinitions(LogicalName='{DECISION_CARD}')")
        print(f"判断カードの表を削除しました: {DECISION_CARD}")


def main(argv: list[str] | None = None, api=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--execute", action="store_true")
    parser.add_argument("--expect-applications", type=int)
    parser.add_argument("--drop-decision-card", action="store_true")
    args = parser.parse_args(argv)
    if api is None:
        import auth_helper as api  # noqa: PLC0415
    state = survey(api.api_get)
    report(state)
    if not args.execute:
        print("\n確認だけ行いました。実行するには --execute --expect-applications <件数> を付けてください。")
        return 0
    if args.expect_applications != len(state["applications"]):
        print(f"\n申請の件数が想定（{args.expect_applications}）と違う（{len(state['applications'])}）ので止めました。")
        return 1
    execute(state, api, args.drop_decision_card)
    print("\n完了しました。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
