using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;

namespace DecisionFlow
{
    internal sealed class Policy
    {
        internal const int Draft = 100000000, Submitted = 100000001, Decided = 100000004;
        internal readonly bool Read, Manage, Decide;
        private readonly int stage;
        private readonly bool author;

        public Policy(int stage, bool author, bool participant, bool member, bool assigned)
        {
            Require(stage == Draft || stage == Submitted || stage == Decided);
            this.stage = stage;
            this.author = author;
            Manage = author || (member && assigned && stage != Draft);
            Decide = member && assigned && stage == Submitted;
            Read = author || participant || (member && stage != Draft);
        }

        internal bool DeleteResource(bool own) { return Read && own; }

        internal const string Denied = "The action is not allowed for this application.";
        // The caller's line is added so a denial reported from another environment names the
        // check that failed (the trace log keeps no frames of this assembly). Logic is unchanged.
        internal static void Require(bool ok, [CallerMemberName] string member = "", [CallerLineNumber] int line = 0)
        {
            if (!ok) throw new InvalidPluginExecutionException(Denied + " [" + member + ":" + line + "]");
        }

        internal static readonly string[] Fields = {
            "ds_name", "ds_body", "ds_duedate", "ds_categoryid", "ds_deciderid",
            "ds_stage", "ds_submittedat", "ds_approvalgroupid"
        };
        internal static readonly string[] AI = {
            "ds_aiapplicationsummary", "ds_aiconversationsummary", "ds_aidecisionoptiontext",
            "ds_aidecisioncomment", "ds_aidecisionbasis", "ds_aidecisionupdatedat"
        };

        internal void Edit(int next, IEnumerable<string> keys)
        {
            // AI results of grouped applications go to ds_aidecision, which only the approval
            // group reads; these columns are readable by the applicant (2026-12-16 decision).
            Require(!keys.Any(AI.Contains));
            if (!keys.Any()) { Require(Manage && stage != Decided); return; }
            if (stage == Draft && next == Draft) { Require(author && keys.All(Fields.Contains)); return; }
            if (stage == Submitted && next == Submitted) {
                // The applicant may also reassign, so a departed assignee cannot strand it.
                Require((Decide || author) && keys.All(k => k == "ds_deciderid"));
                return;
            }
            Require(author && ((stage == Draft && next == Submitted) ||
                               (stage == Submitted && next == Draft)) &&
                keys.All(k => k == "ds_stage" || k == "ds_submittedat"));
        }
    }

    // Synchronous steps only. Each invocation owns its own service and context.
    public sealed class Approval : IPlugin
    {
        public void Execute(IServiceProvider provider)
        {
            var context = (IPluginExecutionContext)provider.GetService(typeof(IPluginExecutionContext));
            var factory = (IOrganizationServiceFactory)provider.GetService(typeof(IOrganizationServiceFactory));
            Policy.Require(context.IsInTransaction && context.Mode == 0 &&
                           (context.Stage == 20 || context.Stage == 40));
            try {
                new Operation(context, factory.CreateOrganizationService(null)).Execute();
            } catch (InvalidPluginExecutionException e) {
                if (!e.Message.StartsWith(Policy.Denied, StringComparison.Ordinal)) throw;
                // Same denial, plus where it happened. Column names only; no values or ids.
                object target;
                var keys = context.InputParameters.TryGetValue("Target", out target) && target is Entity
                    ? string.Join(",", ((Entity)target).Attributes.Keys.OrderBy(k => k, StringComparer.Ordinal))
                    : "";
                throw new InvalidPluginExecutionException(e.Message + " " + context.MessageName + " " +
                    context.PrimaryEntityName + " stage=" + context.Stage + " depth=" + context.Depth +
                    " caller=" + (context.UserId == context.InitiatingUserId ? "initiator" : "other") +
                    " keys=" + keys);
            }
        }
    }

    internal sealed class Operation
    {
        const string App = "ds_application", Group = "ds_approvalgroup", Member = "ds_approvalmember",
            Participant = "ds_participant", Message = "ds_message", Mention = "ds_mention",
            Resource = "ds_applicationresource", Decision = "ds_decision", Category = "ds_category",
            AiDecision = "ds_aidecision", History = "ds_delegationhistory",
            TeamId = "ds_accessteamid", Decider = "ds_deciderid", User = "ds_userid",
            LockColumn = "ds_accesslock", Snapshot = "ds_regulationsnapshot",
            Internal = "DecisionFlow.Internal", Saved = "DecisionFlow.Previous", Ran = "DecisionFlow.PreRan";
        readonly IPluginExecutionContext c;
        readonly IOrganizationService db;
        readonly Entity change;
        readonly string table;
        readonly Guid actor;
        readonly bool create, delete, before;

        public Operation(IPluginExecutionContext context, IOrganizationService service)
        {
            c = context;
            db = service;
            table = c.PrimaryEntityName;
            actor = c.InitiatingUserId;
            create = c.MessageName == "Create";
            delete = c.MessageName == "Delete";
            before = c.Stage == 20;
            Policy.Require(create || delete || c.MessageName == "Update");
            change = delete ? new Entity(table, c.PrimaryEntityId) : (Entity)c.InputParameters["Target"];
        }

        static Guid Id(Entity e, string key)
        {
            var reference = e.GetAttributeValue<EntityReference>(key);
            return reference == null ? Guid.Empty : reference.Id;
        }
        static int Choice(Entity e, string key)
        {
            var item = e.GetAttributeValue<OptionSetValue>(key);
            return item == null ? -1 : item.Value;
        }
        // The platform stamps these into Target before PreOperation, so their presence says
        // nothing about the client (observed in DevTest, 2026-12-15). A client cannot set them.
        // createdonbehalfby appeared on Create in a customer environment (2026-12-21), including
        // SYSTEM-seeded categories; like modifiedonbehalfby it is platform-only.
        static readonly string[] Stamped = {
            "createdby", "createdon", "createdonbehalfby", "modifiedby", "modifiedon", "modifiedonbehalfby"
        };
        // Setting a user-local date column also stamps the time zone rule version into Target
        // (observed in DevTest 2026-12-16), so that key passes only together with such a date.
        // It only affects how that record's dates are converted, never access.
        const string Zone = "timezoneruleversionnumber";
        static readonly string[] Dates = {
            "ds_duedate", "ds_submittedat", "ds_aidecisionupdatedat", "ds_addedat", "ds_decidedat"
        };

        // Columns the client chose. Ownership and state stamped on Create are accepted only
        // with the platform defaults, because a client could also have sent them.
        string[] ClientKeys()
        {
            var keys = new List<string>();
            bool dated = change.Attributes.Keys.Any(Dates.Contains);
            foreach (var key in change.Attributes.Keys) {
                if (key == table + "id" || Stamped.Contains(key) || (dated && key == Zone)) continue;
                if (create && (key == "ownerid" || key == "owninguser")) {
                    var owner = change.GetAttributeValue<EntityReference>(key);
                    Policy.Require(owner != null && owner.LogicalName == "systemuser" && owner.Id == actor);
                } else if (create && key == "owningbusinessunit") {
                    Policy.Require(Id(change, key) == c.BusinessUnitId);
                } else if (create && key == "statecode") {
                    Policy.Require(Choice(change, key) == 0);
                } else if (create && key == "statuscode") {
                    Policy.Require(Choice(change, key) == 1);
                } else if (!ClientWritable(key)) {
                    continue;
                } else {
                    keys.Add(key);
                }
            }
            return keys.ToArray();
        }

        // 2026-12-21 decision: the stage after a decision follows the option's name, so only the
        // three standard names (src/lib/decision-options.ts) may be decided with. Any other name
        // is refused instead of silently becoming final. Surrounding spaces are ignored.
        const string SendBack = "差し戻し";
        static readonly string[] Outcomes = { "承認", "却下", SendBack };
        static string Outcome(Entity option)
        {
            var name = (option.GetAttributeValue<string>("ds_name") ?? "").Trim();
            return Outcomes.Contains(name) ? name : null;
        }

        // 2026-12-21: environments stamp columns into Target that DevTest never showed (first
        // createdonbehalfby). A column the client cannot write for this message cannot carry a
        // client's choice, so it is ignored. Only unfamiliar platform columns are looked up:
        // ds_ columns and the ownership, state and time zone columns keep their explicit rules.
        // Metadata that cannot be read denies (the lookup throws, or the answer is missing).
        static readonly string[] Governed = {
            "ownerid", "owneridtype", "owninguser", "owningteam", "owningbusinessunit",
            "statecode", "statuscode", Zone
        };
        static readonly System.Collections.Concurrent.ConcurrentDictionary<string, bool> Writable =
            new System.Collections.Concurrent.ConcurrentDictionary<string, bool>();
        bool ClientWritable(string key)
        {
            if (key.StartsWith("ds_", StringComparison.Ordinal) || Governed.Contains(key)) return true;
            string cacheKey = c.OrganizationId.ToString("N") + "|" + table + "|" + key + "|" + (create ? "create" : "update");
            bool writable;
            if (Writable.TryGetValue(cacheKey, out writable)) return writable;
            Microsoft.Xrm.Sdk.Metadata.AttributeMetadata attribute = null;
            try {
                attribute = ((RetrieveAttributeResponse)db.Execute(new RetrieveAttributeRequest {
                    EntityLogicalName = table, LogicalName = key, RetrieveAsIfPublished = false
                })).AttributeMetadata;
            } catch (Exception) {
                // Not found, or the lookup itself failed (including throttling): deny either way.
                // The denial lists the request's columns, so the unread one is visible there.
            }
            Policy.Require(attribute != null);
            bool? valid = create ? attribute.IsValidForCreate : attribute.IsValidForUpdate;
            Policy.Require(valid.HasValue);
            writable = valid.Value;
            Writable[cacheKey] = writable;
            return writable;
        }
        void Only(params string[] fields)
        {
            Policy.Require(ClientKeys().All(fields.Contains));
        }
        Entity Get(string name, Guid id)
        {
            Policy.Require(id != Guid.Empty);
            return db.Retrieve(name, id, new ColumnSet(true));
        }
        // Returns null for a missing parent instead of failing; callers then deny (2026-12-18).
        Entity Find(string name, Guid id)
        {
            if (id == Guid.Empty) return null;
            var q = new QueryExpression(name) { ColumnSet = new ColumnSet(true) };
            q.Criteria.AddCondition(name + "id", ConditionOperator.Equal, id);
            return db.RetrieveMultiple(q).Entities.FirstOrDefault();
        }
        bool Grouped(Entity app)
        {
            return app != null && Id(app, Group + "id") != Guid.Empty;
        }
        Entity ParentOf(Entity row)
        {
            if (table != Mention) return Find(App, Id(row, App + "id"));
            var message = Find(Message, Id(row, Message + "id"));
            return message == null ? null : Find(App, Id(message, App + "id"));
        }
        Entity Merge(Entity previous)
        {
            var result = new Entity(table, previous.Id);
            foreach (var pair in previous.Attributes) result[pair.Key] = pair.Value;
            foreach (var pair in change.Attributes) result[pair.Key] = pair.Value;
            return result;
        }

        // A nested write is internal only when all hold, never a blanket Depth bypass:
        // - its request tag names exactly this row (scope; a client can send any tag),
        // - it runs as SYSTEM below depth 1 (origin; a client cannot be SYSTEM), and
        // - it touches only the columns this plugin itself writes.
        // The parent's SharedVariables are not visible to the child, so they cannot carry this.
        static readonly string[] InternalColumns = {
            LockColumn, TeamId, "ownerid", "ds_stage", "ds_submittedat", Snapshot
        };
        internal static string InternalTag(string name, Guid id)
        {
            return Internal + ":" + name + ":" + id.ToString("N");
        }
        bool IsInternal()
        {
            object tag;
            // An owner change also carries the new owner's business unit in Target (observed in
            // DevTest 2026-12-16), so that column passes only together with ownerid.
            bool owner = change.Contains("ownerid");
            if (c.MessageName != "Update" || c.Depth <= 1 ||
                !c.SharedVariables.TryGetValue("tag", out tag) || !(tag is string) ||
                (string)tag != InternalTag(table, change.Id) || c.UserId != c.InitiatingUserId ||
                !ClientKeys().All(k => InternalColumns.Contains(k) || (owner && k == "owningbusinessunit")))
                return false;
            return c.UserId == SystemUser();
        }
        Guid system;
        Guid SystemUser()
        {
            // db is CreateOrganizationService(null), i.e. SYSTEM.
            if (system == Guid.Empty) system = ((WhoAmIResponse)db.Execute(new WhoAmIRequest())).UserId;
            return system;
        }

        // Deleting an application makes the platform delete its children (and unlink replies)
        // as SYSTEM before the application's own PreOperation; observed in DevTest 2026-12-15,
        // with that Delete's stage-30 context, carrying the application id, in the ParentContext
        // chain. Only that cascade passes here: the author's grouped draft, a delete of a row or
        // the unlink of a reply. The application's PreOperation then re-checks author and Draft
        // under its lock, and a denial there rolls the whole cascade back. A direct delete of a
        // single row has only its own Delete in the chain, so it is still evaluated normally.
        bool Cascade(Entity app)
        {
            bool unlink = table == Message && !create && !delete &&
                ClientKeys().SequenceEqual(new[] { "ds_parentmessageid" }) &&
                change.GetAttributeValue<EntityReference>("ds_parentmessageid") == null;
            if ((!delete && !unlink) || Choice(app, "ds_stage") != Policy.Draft || Id(app, "createdby") != actor) return false;
            bool deleting = false;
            var parent = c.ParentContext;
            for (int level = 0; parent != null && level < 8; level++, parent = parent.ParentContext)
                deleting |= parent.MessageName == "Delete" && parent.PrimaryEntityName == App &&
                            parent.PrimaryEntityId == app.Id;
            return deleting && c.UserId == SystemUser();
        }
        // Deletes run as SYSTEM even for a client (observed 2026-12-15), so the caller is not
        // proof. A client request is always at depth 1, and a draft holds AI decisions only
        // while ToggleTeam removes them (it runs for a withdrawal and for a send-back decision).
        // This relies on that invariant: rows are created only on a Submitted application
        // (ValidateCreate requires Decide), so any nested delete that reaches a Draft one can
        // only remove what is being cleared anyway.
        bool ReturningToDraft(Entity app)
        {
            return c.Depth > 1 && Choice(app, "ds_stage") == Policy.Draft;
        }
        void SystemUpdate(Entity patch)
        {
            // A request that already carries a tag cannot send ours (the platform fails with a
            // duplicate key, observed 2026-12-16); deny it plainly instead.
            Policy.Require(!c.SharedVariables.Contains("tag"));
            var request = new UpdateRequest { Target = patch };
            request.Parameters["tag"] = InternalTag(patch.LogicalName, patch.Id);
            db.Execute(request);
        }

        Entity Lock(string name, Guid id)
        {
            Policy.Require(id != Guid.Empty);
            var patch = new Entity(name, id);
            patch[LockColumn] = Guid.NewGuid().ToString("N");
            SystemUpdate(patch);
            return Get(name, id);
        }

        IEnumerable<Entity> Related(string name, string link, Guid id)
        {
            var q = new QueryExpression(name) { ColumnSet = new ColumnSet(true) };
            q.Criteria.AddCondition(link, ConditionOperator.Equal, id);
            q.AddOrder(name == "teammembership" ? "systemuserid" : name + "id", OrderType.Ascending);
            var page = db.RetrieveMultiple(q);
            // An incomplete ACL change must roll back, never silently truncate a page.
            Policy.Require(!page.MoreRecords);
            return page.Entities;
        }

        HashSet<Guid> Members(Entity group)
        {
            var users = new HashSet<Guid>(Related(Member, Group + "id", group.Id)
                .Where(m => Choice(m, "statecode") == 0).Select(m => Id(m, User)));
            users.Add(Id(group, Decider));
            Policy.Require(!users.Contains(Guid.Empty));
            return users;
        }
        HashSet<Guid> Participants(Entity app)
        {
            return new HashSet<Guid>(Related(Participant, App + "id", app.Id)
                .Where(p => Choice(p, "statecode") == 0 && Choice(p, "ds_role") == 100000003)
                .Select(p => Id(p, User)));
        }
        Policy Permissions(Entity app, Entity group, Guid user)
        {
            Policy.Require(user != Guid.Empty);
            return new Policy(Choice(app, "ds_stage"), Id(app, "createdby") == user,
                Participants(app).Contains(user), Members(group).Contains(user), Id(app, Decider) == user);
        }

        public void Execute()
        {
            // PostOperation trusts state left by PreOperation (shares to revoke, owners to move).
            // If that ever stops reaching it, fail closed instead of silently keeping access.
            // Post reuses Pre's internal verdict; the key is per depth so nested calls cannot mix.
            string ran = Ran + ":" + c.Depth + ":" + c.MessageName + ":" + table;
            if (before) {
                bool skip = IsInternal();
                c.SharedVariables[ran] = skip ? "internal" : "checked";
                if (skip) return;
            } else {
                Policy.Require(c.SharedVariables.Contains(ran));
                if ((string)c.SharedVariables[ran] == "internal") return;
            }
            if (table == Group || table == Member) { Directory(); return; }
            if (table == Category) { CategoryRow(); return; }
            if (table == App) { Application(); return; }
            Child();
        }

        void Directory()
        {
            // Administrative privileges on both tables are an installation prerequisite.
            if (table == Group) {
                Policy.Require(!delete);
                if (before) {
                    Policy.Require(!change.Contains(TeamId) && !change.Contains(LockColumn));
                    if (!create) Lock(Group, change.Id);
                    return;
                }
                var group = Get(Group, c.PrimaryEntityId);
                if (create) {
                    var team = new Entity("team");
                    team["name"] = "DecisionFlow-" + group.Id.ToString("N");
                    team["teamtype"] = new OptionSetValue(1);
                    team["businessunitid"] = group["owningbusinessunit"];
                    team["administratorid"] = new EntityReference("systemuser", actor);
                    var link = new EntityReference("team", db.Create(team));
                    var patch = new Entity(Group, group.Id);
                    patch[TeamId] = link;
                    SystemUpdate(patch);
                    group[TeamId] = link;
                    SeedCategories(group);
                }
                Reconcile(group);
                return;
            }
            if (before) {
                if (!create && !delete)
                    Policy.Require(!change.Contains(Group + "id") && !change.Contains(User));
                var row = create ? change : Get(Member, change.Id);
                var id = Id(row, Group + "id");
                Lock(Group, id);
                bool activating = create || (change.Contains("statecode") && Choice(change, "statecode") == 0);
                if (activating) {
                    // Serialized by the group lock: one active row per person and group.
                    var user = Id(row, User);
                    Policy.Require(user != Guid.Empty && !Related(Member, Group + "id", id).Any(m =>
                        m.Id != row.Id && Choice(m, "statecode") == 0 && Id(m, User) == user));
                }
                c.SharedVariables[Saved] = id;
            } else {
                Reconcile(Get(Group, (Guid)c.SharedVariables[Saved]));
            }
        }

        // 2026-12-18 decision: every approver of a group, and admins, edit its categories.
        static readonly string[] CategoryFields = {
            "ds_name", "ds_description", "ds_template", "ds_regulationtext", "ds_sortorder", Group + "id"
        };
        // Admins are whoever may write the group row through their roles (ds_Admin, System
        // Administrator). Deciders only read groups, so they never pass this.
        bool Manages(Entity group)
        {
            var access = (RetrievePrincipalAccessResponse)db.Execute(new RetrievePrincipalAccessRequest {
                Target = group.ToEntityReference(), Principal = new EntityReference("systemuser", actor)
            });
            return (access.AccessRights & AccessRights.WriteAccess) != 0;
        }
        // The plugin's own seeding while creating the group: tagged with this table and group,
        // nested, and SYSTEM throughout (a client can send the tag but cannot be SYSTEM).
        bool Seeding(Guid group)
        {
            object tag;
            return c.Depth > 1 && c.SharedVariables.TryGetValue("tag", out tag) && tag is string &&
                (string)tag == InternalTag(Category, group) && c.UserId == c.InitiatingUserId &&
                c.UserId == SystemUser();
        }
        void CategoryRow()
        {
            // Deleting is for admins only and decided by the roles (ds_Decider has no Delete).
            if (!before || delete) return;
            var keys = ClientKeys();
            Guid id;
            if (create) {
                id = Id(change, Group + "id");
                Policy.Require(id != Guid.Empty && keys.All(CategoryFields.Contains));
                if (Seeding(id)) return;
            } else {
                id = Id(Get(Category, change.Id), Group + "id");
                // Never moved to another group, not even by an admin; the value may be resent as is.
                Policy.Require(id != Guid.Empty && (!change.Contains(Group + "id") || Id(change, Group + "id") == id) &&
                    keys.All(k => CategoryFields.Contains(k) || k == "statecode" || k == "statuscode"));
            }
            // Serialized with membership changes, which lock the same group row.
            Policy.Require(Find(Group, id) != null);
            var group = Lock(Group, id);
            Policy.Require(Members(group).Contains(actor) || Manages(group));
        }
        void SeedCategories(Entity group)
        {
            Policy.Require(!c.SharedVariables.Contains("tag"));
            int order = 0;
            foreach (var seed in StandardCategories) {
                var row = new Entity(Category);
                row["ds_name"] = seed[0];
                row["ds_description"] = seed[1];
                row["ds_template"] = seed[2];
                row["ds_regulationtext"] = seed[3];
                row["ds_sortorder"] = ++order;
                row[Group + "id"] = group.ToEntityReference();
                var request = new CreateRequest { Target = row };
                request.Parameters["tag"] = InternalTag(Category, group.Id);
                db.Execute(request);
            }
        }
        // Same as src/lib/initial-data.ts DEFAULT_CATEGORIES (tests/test_standard_categories.py).
        static readonly string[][] StandardCategories = {
            new[] { "顧客案件", "顧客に関わる見積、契約、提案、例外対応など",
                "背景 / 顧客影響 / 判断してほしいこと / 期限 / 関連資料",
                "顧客影響、契約条件、収益影響、例外条件の妥当性を確認する。重要顧客対応の場合は、短期的な採算だけでなく継続取引への影響とリスク低減策も確認する。" },
            new[] { "部内案件", "部内で判断が必要な施策や運用変更",
                "目的 / 対象範囲 / 選択肢 / 推奨案 / 懸念点",
                "目的、対象範囲、必要工数、既存業務への影響、代替案を確認する。部内メンバーの負荷や運用定着の見込みが説明されているか確認する。" },
            new[] { "課内案件", "課内の業務改善や進め方の判断",
                "現状 / 課題 / 提案 / 必要な判断 / 希望期限",
                "現状課題、期待効果、実施範囲、担当、期限を確認する。課内で完結できる判断か、上位者や他部署の合意が必要かも確認する。" },
            new[] { "他部署案件", "他部署との調整や合意が必要な案件",
                "関係部署 / 依頼事項 / 影響範囲 / 期限 / 未解決事項",
                "関係部署、依頼事項、影響範囲、合意状況、未解決事項を確認する。相手部署の責任範囲、期限、コミュニケーション計画が明確か確認する。" },
            new[] { "事務処理", "定型的な承認・確認が必要な事務処理",
                "処理内容 / 根拠 / 期限 / 添付資料",
                "処理内容、根拠資料、期限、必要な添付資料、承認条件を確認する。定型処理から外れる例外や不備がある場合は、差し戻しまたは追加確認の必要性を確認する。" },
        };

        void Reconcile(Entity group)
        {
            Guid team = Id(group, TeamId);
            var desired = Members(group);
            var current = Related("teammembership", "teamid", team)
                .Select(m => m.GetAttributeValue<Guid>("systemuserid")).ToArray();
            var remove = current.Except(desired).ToArray();
            var add = desired.Except(current).ToArray();
            if (remove.Length > 0) db.Execute(new RemoveMembersTeamRequest { TeamId = team, MemberIds = remove });
            if (add.Length > 0) db.Execute(new AddMembersTeamRequest { TeamId = team, MemberIds = add });
        }

        void Application()
        {
            if (!before) {
                if (!create && !delete && c.SharedVariables.Contains(Saved)) {
                    var previous = (Entity)c.SharedVariables[Saved];
                    var app = Get(App, c.PrimaryEntityId);
                    var group = Get(Group, Id(app, Group + "id"));
                    ToggleTeam(previous, app, group);
                    if (Choice(previous, "ds_stage") == Policy.Submitted && Id(previous, Decider) != Id(app, Decider))
                        RecordDelegation(previous, app, group);
                }
                return;
            }
            if (create) {
                Only(Policy.Fields);
                if (!change.Contains("ds_stage")) change["ds_stage"] = new OptionSetValue(Policy.Draft);
                Policy.Require(Choice(change, "ds_stage") == Policy.Draft);
                CheckTarget(change, true, false);
                return;
            }
            // Applications without a group are legacy data, removed on 2026-12-18; never touched.
            Policy.Require(Grouped(Get(App, change.Id)));
            var appBefore = Lock(App, change.Id);
            var oldGroup = Lock(Group, Id(appBefore, Group + "id"));
            var policy = Permissions(appBefore, oldGroup, actor);
            if (delete) {
                Policy.Require(actor == Id(appBefore, "createdby") && Choice(appBefore, "ds_stage") == Policy.Draft);
                return;
            }
            var next = Merge(appBefore);
            int stage = Choice(next, "ds_stage");
            var keys = ClientKeys();
            policy.Edit(stage, keys);
            if (!keys.Any()) return;
            bool transition = Choice(appBefore, "ds_stage") != stage;
            if (stage == Policy.Draft && transition) {
                change["ds_submittedat"] = null;
            } else {
                bool submit = transition && stage == Policy.Submitted;
                CheckTarget(next, submit, submit);
            }
            if (stage == Policy.Draft) {
                change[Snapshot] = null;
                if (change.Contains("ds_body") || change.Contains("ds_name") ||
                    change.Contains("ds_categoryid") || change.Contains(Group + "id"))
                    foreach (var field in Policy.AI) change[field] = null;
            }
            if (transition || change.Contains(Decider)) c.SharedVariables[Saved] = appBefore;
        }

        void RecordDelegation(Entity previous, Entity app, Entity group)
        {
            var history = new Entity(History);
            history["ds_name"] = "担当変更";
            history["ds_result"] = new OptionSetValue(100000000);
            history["ds_detail"] = "承認グループ内で担当判断者を変更しました。";
            history["ds_processedat"] = DateTime.UtcNow;
            history["ds_applicationid"] = app.ToEntityReference();
            history["ds_actorid"] = new EntityReference("systemuser", actor);
            history["ds_previousdeciderid"] = previous[Decider];
            history["ds_newdeciderid"] = app[Decider];
            history.Id = db.Create(history);
            Share(history, group.GetAttributeValue<EntityReference>(TeamId), true);
        }

        // Deactivation stops intake only: creating and submitting need active settings,
        // while reassignment of an existing application only needs a current approver.
        void CheckTarget(Entity app, bool intake, bool submit)
        {
            var group = Lock(Group, Id(app, Group + "id"));
            Policy.Require(Members(group).Contains(Id(app, Decider)));
            // No self-approval: the applicant can never be the decider (2026-12-15 decision).
            Policy.Require(Id(app, Decider) != (create ? actor : Id(app, "createdby")));
            bool retarget = change.Contains(Category + "id") || change.Contains(Group + "id");
            // A plain reassignment must not depend on the pattern, which an admin may
            // since have deleted or re-scoped; otherwise the application is stranded.
            if (!intake && !retarget) return;
            var category = Get(Category, Id(app, Category + "id"));
            var scope = Id(category, Group + "id");
            // A category belongs to exactly one group (2026-12-18 decision).
            Policy.Require(scope == group.Id);
            Policy.Require(Choice(group, "statecode") == 0 && Choice(category, "statecode") == 0);
            if (submit) {
                change[Snapshot] = category.GetAttributeValue<string>("ds_regulationtext");
                change["ds_submittedat"] = DateTime.UtcNow;
            }
        }

        static AccessRights Rights(string name)
        {
            const AccessRights read = AccessRights.ReadAccess | AccessRights.AppendToAccess;
            if (name == Participant || name == Resource) return read | AccessRights.DeleteAccess;
            if (name == App || name == Mention) return read | AccessRights.WriteAccess;
            if (name == History || name == AiDecision) return AccessRights.ReadAccess;
            return read;
        }

        void Share(Entity row, EntityReference principal, bool grant)
        {
            if (principal.Id == Id(row, "ownerid")) return;
            var target = row.ToEntityReference();
            var current = (RetrieveSharedPrincipalsAndAccessResponse)db.Execute(
                new RetrieveSharedPrincipalsAndAccessRequest { Target = target });
            var access = current.PrincipalAccesses.FirstOrDefault(a =>
                a.Principal.Id == principal.Id && a.Principal.LogicalName == principal.LogicalName);
            if (!grant) {
                if (access != null) db.Execute(new RevokeAccessRequest { Target = target, Revokee = principal });
                return;
            }
            var desired = new PrincipalAccess { Principal = principal, AccessMask = Rights(row.LogicalName) };
            if (access == null) db.Execute(new GrantAccessRequest { Target = target, PrincipalAccess = desired });
            else if (access.AccessMask != desired.AccessMask)
                db.Execute(new ModifyAccessRequest { Target = target, PrincipalAccess = desired });
        }

        // AI decisions follow the application for the group's team only, never for participants.
        void ShareTree(Entity app, EntityReference principal, bool grant, bool team = false)
        {
            Share(app, principal, grant);
            // The delegation history follows the application for the team only (2026-12-18).
            var names = team ? new[] { Participant, Message, Resource, Decision, AiDecision, History }
                             : new[] { Participant, Message, Resource, Decision };
            foreach (var name in names) {
                foreach (var child in Related(name, App + "id", app.Id)) {
                    // A decider's share on their own decision outlives their participation.
                    if (!grant && name == Decision && Id(child, Decider) == principal.Id) continue;
                    Share(child, principal, grant);
                    if (name == Message)
                        foreach (var mention in Related(Mention, Message + "id", child.Id))
                            Share(mention, principal, grant);
                }
            }
        }

        void ToggleTeam(Entity previous, Entity app, Entity group)
        {
            bool wasDraft = Choice(previous, "ds_stage") == Policy.Draft;
            bool isDraft = Choice(app, "ds_stage") == Policy.Draft;
            if (wasDraft != isDraft) {
                // A draft may move to another group, whose team must never read this group's
                // past cases; the next submission gets a fresh AI decision (2026-12-16, audit).
                if (isDraft)
                    foreach (var insight in Related(AiDecision, App + "id", app.Id))
                        db.Delete(AiDecision, insight.Id);
                ShareTree(app, group.GetAttributeValue<EntityReference>(TeamId), !isDraft, true);
            }
        }

        void Child()
        {
            var row = create ? change : (before ? Get(table, change.Id) : null);
            if (!before) {
                if (!c.SharedVariables.Contains(Saved)) return;
                row = delete ? (Entity)c.SharedVariables[Saved] : Get(table, c.PrimaryEntityId);
            }
            var current = ParentOf(row);
            // New rows need an existing parent, so nothing can be created unchecked and
            // attached to a grouped application later.
            if (create && before) Policy.Require(current != null);
            // AI decisions exist for grouped applications only (2026-12-16 decision).
            if (table == AiDecision && before && !delete) Policy.Require(Grouped(current));
            // Rows are never re-parented, and rows without a grouped application (legacy data,
            // removed on 2026-12-18, or orphans) are never touched.
            Policy.Require(!(before && !create && !delete &&
                (change.Contains(App + "id") || (table == Mention && change.Contains(Message + "id")))));
            Policy.Require(Grouped(current));
            if (before && Cascade(current)) return;
            // Only this plugin removes AI decisions, inside the update that returns their
            // application to Draft (2026-12-16 decision, see ToggleTeam).
            if (table == AiDecision && delete) {
                if (before) Policy.Require(ReturningToDraft(current));
                return;
            }
            Policy.Require(table != "ds_delegationrequest");
            Entity message = table == Mention ? Get(Message, Id(row, Message + "id")) : null;
            var parentId = current.Id;
            var app = before ? Lock(App, parentId) : Get(App, parentId);
            var group = before ? Lock(Group, Id(app, Group + "id")) : Get(Group, Id(app, Group + "id"));
            var policy = Permissions(app, group, actor);
            if (before) {
                Policy.Require(policy.Read);
                if (delete) {
                    Policy.Require((table == Resource && policy.DeleteResource(Id(row, "createdby") == actor)) ||
                                   (table == Participant && policy.Manage));
                } else if (!create) {
                    Only("ds_isread");
                    Policy.Require(table == Mention && Id(row, "ds_targetuserid") == actor);
                    return;
                } else {
                    ValidateCreate(row, app, group, policy, message);
                }
                c.SharedVariables[Saved] = row;
                return;
            }
            if (!delete && table == AiDecision) {
                // Group only: held by the group's owner and read through the team share, so
                // neither the applicant nor a creator who later leaves the group keeps it.
                var holder = group.GetAttributeValue<EntityReference>("ownerid");
                Policy.Require(holder != null && holder.Id != Guid.Empty);
                if (Id(row, "ownerid") != holder.Id) {
                    var patch = new Entity(table, row.Id);
                    patch["ownerid"] = holder;
                    SystemUpdate(patch);
                    row["ownerid"] = holder;
                }
                Share(row, group.GetAttributeValue<EntityReference>(TeamId), true);
                return;
            }
            if (!delete) {
                // The applicant remains the only owner after a contributor leaves.
                var owner = app.GetAttributeValue<EntityReference>("createdby");
                if (Id(row, "ownerid") != owner.Id) {
                    var patch = new Entity(table, row.Id);
                    patch["ownerid"] = owner;
                    SystemUpdate(patch);
                    row["ownerid"] = owner;
                }
                if (Choice(app, "ds_stage") != Policy.Draft)
                    Share(row, group.GetAttributeValue<EntityReference>(TeamId), true);
                foreach (Guid id in Participants(app))
                    Share(row, new EntityReference("systemuser", id), true);
            }
            if (table == Participant) {
                var user = row.GetAttributeValue<EntityReference>(User);
                ShareTree(app, user, Participants(app).Contains(user.Id));
            }
            if (table == Decision) {
                // The decider keeps reading their own decision even after a send-back hides the
                // application from the group, so the app can read back what it created (2026-12-16).
                Share(row, new EntityReference("systemuser", Id(row, Decider)), true);
                var option = Get("ds_decisionoption", Id(row, "ds_decisionoptionid"));
                // Re-checked here: the option may have been renamed after PreOperation read it.
                var outcome = Outcome(option);
                Policy.Require(outcome != null);
                bool returned = outcome == SendBack;
                var patch = new Entity(App, parentId);
                patch["ds_stage"] = new OptionSetValue(returned ? Policy.Draft : Policy.Decided);
                if (returned) {
                    patch["ds_submittedat"] = null;
                    patch[Snapshot] = null;
                }
                SystemUpdate(patch);
                ToggleTeam(app, Get(App, parentId), group);
            }
        }

        void ValidateCreate(Entity row, Entity app, Entity group, Policy policy, Entity message)
        {
            switch (table) {
                case Message:
                    Only("ds_name", "ds_body", "ds_kind", "ds_applicationid", "ds_parentmessageid");
                    Policy.Require(!String.IsNullOrWhiteSpace(row.GetAttributeValue<string>("ds_body")));
                    int kind = Choice(row, "ds_kind");
                    // System notices (e.g. "added as a participant") only from people who manage participants.
                    Policy.Require((kind >= 100000000 && kind <= 100000002) || (kind == 100000003 && policy.Manage));
                    var parent = Id(row, "ds_parentmessageid");
                    if (parent != Guid.Empty) Policy.Require(Id(Get(Message, parent), App + "id") == app.Id);
                    break;
                case Mention:
                    Only("ds_name", "ds_isread", "ds_messageid", "ds_targetuserid");
                    Policy.Require(Id(message, "createdby") == actor &&
                        Permissions(app, group, Id(row, "ds_targetuserid")).Read);
                    break;
                case Resource:
                    Only("ds_name", "ds_url", "ds_description", "ds_applicationid");
                    break;
                case Participant:
                    Only("ds_name", "ds_role", "ds_addedat", "ds_applicationid", User, "ds_addedbyid");
                    Policy.Require(policy.Manage && Id(row, User) != Guid.Empty &&
                                   !Participants(app).Contains(Id(row, User)));
                    row["ds_addedbyid"] = new EntityReference("systemuser", actor);
                    row["ds_role"] = new OptionSetValue(100000003);
                    break;
                case AiDecision:
                    Only("ds_name", "ds_applicationsummary", "ds_conversationsummary", "ds_decisionoptiontext",
                         "ds_comment", "ds_basis", "ds_inputfingerprint", "ds_applicationid");
                    Policy.Require(policy.Decide);
                    break;
                case Decision:
                    // No AI suggestion here: the applicant reads decisions (2026-12-16 decision).
                    Only("ds_name", "ds_rationale", "ds_decidedat",
                         "ds_decisionoptionid", "ds_applicationid", Decider);
                    Policy.Require(policy.Decide && Id(row, Decider) == actor && Id(app, "createdby") != actor &&
                        !String.IsNullOrWhiteSpace(row.GetAttributeValue<string>("ds_rationale")));
                    var chosen = Get("ds_decisionoption", Id(row, "ds_decisionoptionid"));
                    Policy.Require(Choice(chosen, "statecode") == 0 && Outcome(chosen) != null);
                    row["ds_decidedat"] = DateTime.UtcNow;
                    break;
                default:
                    Policy.Require(false);
                    break;
            }
        }
    }
}
