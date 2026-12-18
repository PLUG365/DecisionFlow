"""Approval-group metadata and role definitions. No network access at import time.

2026-12-18: the approval-group mode is the only mode (the DECISIONFLOW_APPROVAL_GROUPS flag is gone).
"""


def extend_schema(tables, lookups, prefix):
    def name(part):
        return f"{prefix}_{part}"

    lock = dict(logical=name("accesslock"), type="String", display="更新制御", maxLength=32)
    application = next(t for t in tables if t["logical"] == name("application"))
    application["columns"].extend([
        lock.copy(),
        dict(logical=name("regulationsnapshot"), type="Memo", display="提出時の規程", maxLength=50000),
    ])
    for entity, label, columns in [
        ("approvalgroup", "承認グループ", [lock, dict(logical=name("description"), type="Memo", display="受付説明", maxLength=2000)]),
        ("approvalmember", "承認メンバー", []),
        ("commentdelivery", "コメント通知記録", []),
        # 2026-12-16: AI results for the approval group only (docs/AI_DECISION_GROUP_ONLY.md).
        ("aidecision", "AI判断", [
            dict(logical=name("applicationsummary"), type="Memo", display="申請の要約", maxLength=50000),
            dict(logical=name("conversationsummary"), type="Memo", display="会話の要約", maxLength=50000),
            dict(logical=name("decisionoptiontext"), type="String", display="推奨する選択肢", maxLength=200),
            dict(logical=name("comment"), type="Memo", display="コメント", maxLength=50000),
            dict(logical=name("basis"), type="Memo", display="根拠", maxLength=50000),
            dict(logical=name("inputfingerprint"), type="String", display="材料の指紋", maxLength=100),
        ]),
    ]:
        tables.append(dict(logical=name(entity), display=label, plural=label, description=label, columns=columns))

    for source, target, attr, label in [
        ("application", name("approvalgroup"), "approvalgroupid", "申請先"),
        ("category", name("approvalgroup"), "approvalgroupid", "対象グループ"),
        ("approvalmember", name("approvalgroup"), "approvalgroupid", "所属グループ"),
        ("approvalmember", "systemuser", "userid", "承認者"),
        ("approvalgroup", "systemuser", "deciderid", "既定の判断者"),
        ("approvalgroup", "team", "accessteamid", "アクセスチーム"),
    ]:
        lookup = dict(schema=name(source)+"_"+name(attr), referencing=name(source),
                      referenced=target, lookup_attr=name(attr), lookup_display=label)
        if source == "category":
            # 2026-12-18: every category belongs to one group. The plugin enforces it; this
            # only applies to a newly created column (an existing column keeps its level).
            lookup["required_level"] = "ApplicationRequired"
        lookups.append(lookup)
    # Deleting a draft takes its AI decisions along, but nothing else may flow from the
    # application: the applicant owns it and participants share it, and neither reads these.
    lookups.append(dict(schema=name("aidecision")+"_"+name("application"), referencing=name("aidecision"),
                        referenced=name("application"), lookup_attr=name("applicationid"),
                        lookup_display="申請", cascade=AI_DECISION_CASCADE))


AI_DECISION_CASCADE = {
    "Assign": "NoCascade", "Delete": "Cascade", "Merge": "NoCascade", "Reparent": "NoCascade",
    "Share": "NoCascade", "Unshare": "NoCascade", "RollupView": "NoCascade",
}


def group_privileges(role, table, original, prefix):
    # Admins are trusted and keep full privileges (2026-12-15 decision: they read
    # everything). Writes on grouped applications are still checked by the plugin.
    if role == "ds_Admin":
        return original
    entity = table.removeprefix(prefix + "_")
    if entity == "aidecision":
        # Readable only through the approval team's share; the plugin decides who creates.
        rights = dict.fromkeys(original)
        if role == "ds_Decider":
            rights.update(Create="Basic", Read="Basic", Append="Basic")
        return rights
    if entity == "category" and role == "ds_Decider":
        # 2026-12-18: the plugin limits writes to the categories of the decider's own groups.
        return original
    if entity in ("category", "decisionoption", "approvalgroup", "approvalmember", "commentdelivery"):
        rights = dict.fromkeys(original)
        if entity != "commentdelivery":
            rights["Read"] = "Global"
        if entity in ("category", "decisionoption", "approvalgroup"):
            rights["AppendTo"] = "Global"
        return rights
    rights = {k: "Basic" if v == "Global" else v for k, v in original.items()}
    rights.update(Assign=None, Share=None)
    if entity in ("application", "mention"):
        rights["Write"] = "Basic"
    if entity == "participant":
        rights["Delete"] = "Basic"
    if entity == "applicationresource":
        rights.update(Create="Basic", Delete="Basic", Append="Basic")
    return rights
