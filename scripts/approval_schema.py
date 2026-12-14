"""Opt-in metadata and role definitions. No network access at import time."""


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
        lookups.append(dict(schema=name(source)+"_"+name(attr), referencing=name(source),
                            referenced=target, lookup_attr=name(attr), lookup_display=label))


def group_privileges(role, table, original, prefix):
    # Admins are trusted and keep full privileges (2026-12-15 decision: they read
    # everything). Writes on grouped applications are still checked by the plugin.
    if role == "ds_Admin":
        return original
    entity = table.removeprefix(prefix + "_")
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
