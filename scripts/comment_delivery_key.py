"""Explicit setup helper. Importing this module does not connect to Dataverse."""


def delivery_key_active(read, prefix="ds"):
    return ensure_comment_delivery_key(read, None, prefix)


def ensure_comment_delivery_key(read, create, prefix="ds", solution="DecisionSupport"):
    """Return True only after the unique index has been built. Never auto-retry writes."""
    table = f"{prefix}_commentdelivery"
    path = f"EntityDefinitions(LogicalName='{table}')/Keys"
    schema = f"{prefix}_commentdelivery_once"
    columns = [f"{prefix}_name"]
    keys = read(path + "?$select=SchemaName,KeyAttributes,EntityKeyIndexStatus")["value"]
    for key in keys:
        if key["SchemaName"].lower() != schema.lower():
            continue
        if key["KeyAttributes"] != columns or key["EntityKeyIndexStatus"] == "Failed":
            raise RuntimeError("通知の重複防止キーが無効です。")
        return key["EntityKeyIndexStatus"] == "Active"
    if create is None:
        return False
    create(path, {
        "@odata.type": "Microsoft.Dynamics.CRM.EntityKeyMetadata",
        "SchemaName": schema,
        "KeyAttributes": columns,
        "DisplayName": {"LocalizedLabels": [{"Label": "投稿と通知先", "LanguageCode": 1041}]},
    }, solution=solution)
    return False
