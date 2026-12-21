using System;
using System.Collections.Generic;
using System.Linq;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;
using DecisionFlow;

internal static class Test
{
    private static int assertions;
    private static void Check(bool result, [System.Runtime.CompilerServices.CallerLineNumber] int line = 0)
    {
        if (!result) throw new Exception("Failed assertion at Test.cs line " + line);
        assertions++;
    }
    private static void Reject(Action action, [System.Runtime.CompilerServices.CallerLineNumber] int line = 0)
    {
        try { action(); }
        catch (InvalidPluginExecutionException) { assertions++; return; }
        throw new Exception("Denied operation succeeded at Test.cs line " + line);
    }
    public static int Main()
    {
        try {
            PolicyChecks();
            new Scenario().Run();
        } catch (Exception error) {
            // ToString() can fail on this console; report type, message and the frame only.
            Console.WriteLine("FAILED after " + assertions + " assertions: " + error.GetType().Name + ": " + error.Message);
            Console.WriteLine(error.StackTrace);
            return 1;
        }
        Console.WriteLine("Approval policy assertions passed: " + assertions);
        return 0;
    }

    private static void PolicyChecks()
    {
        foreach (int stage in new[] { Policy.Draft, Policy.Submitted, Policy.Decided })
        for (int mask = 0; mask < 16; mask++) {
            bool author = (mask & 1) != 0, participant = (mask & 2) != 0;
            bool member = (mask & 4) != 0, assigned = (mask & 8) != 0;
            var policy = new Policy(stage, author, participant, member, assigned);
            bool read = author || participant || (member && stage != Policy.Draft);
            Check(policy.Read == read);
            Check(policy.Decide == (assigned && member && stage == Policy.Submitted));
            Check(policy.Manage == (author || (assigned && member && stage != Policy.Draft)));
            Check(policy.DeleteResource(true) == read);
            Check(!policy.DeleteResource(false));
        }
        Reject(() => new Policy(-1, true, true, true, true));
        var app = new Policy(Policy.Draft, true, false, false, false);
        app.Edit(Policy.Submitted, new[] { "ds_stage", "ds_submittedat" });
        app.Edit(Policy.Draft, new[] { "ds_body" });
        Reject(() => app.Edit(Policy.Submitted, new[] { "ds_stage", "ds_body" }));
        Reject(() => app.Edit(Policy.Draft, new[] { "ownerid" }));
        Reject(() => app.Edit(Policy.Draft, new[] { "ds_regulationsnapshot" }));
        Reject(() => app.Edit(Policy.Decided, new[] { "ds_stage" }));
        var contributor = new Policy(Policy.Submitted, false, true, false, false);
        Reject(() => contributor.Edit(Policy.Submitted, new[] { "ds_aiapplicationsummary" }));
        var assignedUser = new Policy(Policy.Submitted, false, false, true, true);
        // 2026-12-16 decision: AI results of grouped applications live only in ds_aidecision.
        Reject(() => assignedUser.Edit(Policy.Submitted, new[] { "ds_aiapplicationsummary" }));
        Reject(() => app.Edit(Policy.Draft, new[] { "ds_aidecisioncomment" }));
        Reject(() => app.Edit(Policy.Draft, new[] { "ds_body", "ds_aidecisionbasis" }));
        assignedUser.Edit(Policy.Submitted, new[] { "ds_deciderid" });
        // 2026-12-14 decision: the applicant may also reassign after submission.
        var submittedOwner = new Policy(Policy.Submitted, true, false, false, false);
        submittedOwner.Edit(Policy.Submitted, new[] { "ds_deciderid" });
        Reject(() => submittedOwner.Edit(Policy.Submitted, new[] { "ds_deciderid", "ds_body" }));
        Reject(() => contributor.Edit(Policy.Submitted, new[] { "ds_deciderid" }));
        var formerAssignee = new Policy(Policy.Submitted, false, false, false, true);
        Reject(() => formerAssignee.Edit(Policy.Submitted, new[] { "ds_deciderid" }));
        var otherApprover = new Policy(Policy.Submitted, false, false, true, false);
        Reject(() => otherApprover.Edit(Policy.Submitted, new[] { "ds_deciderid" }));
        Reject(() => assignedUser.Edit(Policy.Submitted, new[] { "ds_deciderid", "ds_body" }));
        Reject(() => assignedUser.Edit(Policy.Draft, new[] { "ds_stage" }));
        var done = new Policy(Policy.Decided, true, false, true, true);
        Reject(() => done.Edit(Policy.Decided, new[] { "ds_body" }));
        Reject(() => done.Edit(Policy.Submitted, new[] { "ds_stage" }));
        Reject(() => done.Edit(Policy.Decided, new[] { "ds_deciderid" }));
        DenialMessage();
    }

    // 2026-12-21: a denial names the failing check and the request shape, keeping the old prefix.
    private static void DenialMessage()
    {
        try { Policy.Require(false); Check(false); }
        catch (InvalidPluginExecutionException e) {
            Check(e.Message.StartsWith(Policy.Denied, StringComparison.Ordinal));
            Check(e.Message.Contains("[DenialMessage:"));
        }
        var target = new Entity("ds_approvalgroup");
        target["ds_name"] = "x";
        target["ds_accesslock"] = "y";
        var context = new FakeContext {
            MessageName = "Associate", PrimaryEntityName = "ds_approvalgroup", Stage = 20, Depth = 2,
            IsInTransaction = true, Mode = 0, SharedVariables = new ParameterCollection(),
        };
        context.InputParameters["Target"] = target;
        try { new Approval().Execute(new Provider(context)); Check(false); }
        catch (InvalidPluginExecutionException e) {
            Check(e.Message.StartsWith(Policy.Denied + " [.ctor:", StringComparison.Ordinal));
            Check(e.Message.EndsWith("] Associate ds_approvalgroup stage=20 depth=2 caller=initiator keys=ds_accesslock,ds_name", StringComparison.Ordinal));
        }
    }
    private sealed class Provider : IServiceProvider, IOrganizationServiceFactory
    {
        readonly IPluginExecutionContext context;
        internal Provider(IPluginExecutionContext context) { this.context = context; }
        public object GetService(Type type)
        {
            if (type == typeof(IPluginExecutionContext)) return context;
            if (type == typeof(IOrganizationServiceFactory)) return this;
            return null;
        }
        public IOrganizationService CreateOrganizationService(Guid? userId) { return null; }
    }

    // Exercises Operation against an in-memory service. It models rows, sharing and
    // team membership only; real pipeline behaviour stays on the human checklist.
    private sealed class Scenario
    {
        readonly FakeDb db = new FakeDb();
        readonly Guid author = Guid.NewGuid(), contributor = Guid.NewGuid(), lead = Guid.NewGuid(),
            second = Guid.NewGuid(), outsider = Guid.NewGuid(), admin = Guid.NewGuid();
        Guid group, category, approve, sendBack;

        // A client request at depth 1. A client may send any tag it likes.
        Guid Run(string message, Entity target, Guid actor, string tag = null)
        {
            return db.Send(message, target, actor, 1, null, tag);
        }
        static EntityReference Ref(string name, Guid id) { return new EntityReference(name, id); }
        Entity Row(string name, Guid id) { return db.Retrieve(name, id, new ColumnSet(true)); }
        static Entity Patch(string name, Guid id) { return new Entity(name, id); }

        Entity Draft(Guid decider, string extra = null, object value = null)
        {
            var app = new Entity("ds_application");
            app["ds_name"] = "申請";
            app["ds_body"] = "本文";
            app["ds_categoryid"] = Ref("ds_category", category);
            app["ds_deciderid"] = Ref("systemuser", decider);
            app["ds_approvalgroupid"] = Ref("ds_approvalgroup", group);
            if (extra != null) app[extra] = value;
            return app;
        }
        Guid NewApplication(Guid decider)
        {
            return Run("Create", Draft(decider), author);
        }
        void Submit(Guid app)
        {
            var patch = Patch("ds_application", app);
            patch["ds_stage"] = new OptionSetValue(Policy.Submitted);
            patch["ds_submittedat"] = DateTime.UtcNow;
            Run("Update", patch, author);
        }
        void Reassign(Guid app, Guid to, Guid actor)
        {
            var patch = Patch("ds_application", app);
            patch["ds_deciderid"] = Ref("systemuser", to);
            Run("Update", patch, actor);
        }
        Guid Member(Guid user)
        {
            var row = new Entity("ds_approvalmember");
            row["ds_name"] = "承認メンバー";
            row["ds_approvalgroupid"] = Ref("ds_approvalgroup", group);
            row["ds_userid"] = Ref("systemuser", user);
            return Run("Create", row, admin);
        }
        Guid Message(Guid app, Guid actor, int kind)
        {
            var row = new Entity("ds_message");
            row["ds_name"] = "投稿";
            row["ds_body"] = "本文";
            row["ds_kind"] = new OptionSetValue(kind);
            row["ds_applicationid"] = Ref("ds_application", app);
            return Run("Create", row, actor);
        }
        Guid Decide(Guid app, Guid actor, Guid option)
        {
            var row = new Entity("ds_decision");
            row["ds_name"] = "判断";
            row["ds_rationale"] = "理由";
            row["ds_decisionoptionid"] = Ref("ds_decisionoption", option);
            row["ds_applicationid"] = Ref("ds_application", app);
            row["ds_deciderid"] = Ref("systemuser", actor);
            return Run("Create", row, actor);
        }
        Guid AiDecision(Guid app, Guid actor, string extra = null, object value = null)
        {
            var row = new Entity("ds_aidecision");
            row["ds_name"] = "AI判断";
            row["ds_applicationsummary"] = "要約";
            row["ds_conversationsummary"] = "会話";
            row["ds_decisionoptiontext"] = "承認";
            row["ds_comment"] = "コメント";
            row["ds_basis"] = "{}";
            row["ds_inputfingerprint"] = "fingerprint";
            row["ds_applicationid"] = Ref("ds_application", app);
            if (extra != null) row[extra] = value;
            return Run("Create", row, actor);
        }
        Guid Participate(Guid app, Guid user, Guid actor)
        {
            var row = new Entity("ds_participant");
            row["ds_name"] = "関係者";
            row["ds_applicationid"] = Ref("ds_application", app);
            row["ds_userid"] = Ref("systemuser", user);
            return Run("Create", row, actor);
        }
        // A platform operation inside the cascade of deleting application appId.
        Guid InCascade(string message, Entity row, Guid appId, Guid initiating, Guid? user = null)
        {
            var core = new FakeContext {
                MessageName = "Delete", PrimaryEntityName = "ds_application", PrimaryEntityId = appId, Stage = 30,
                Depth = 1, UserId = FakeDb.System, InitiatingUserId = initiating, SharedVariables = new ParameterCollection(),
            };
            // The fake runs every Delete as SYSTEM, as observed; an Update keeps the given user.
            return db.Send(message, row, user ?? FakeDb.System, 1, core, null, initiating);
        }
        void SetState(string name, Guid id, int state)
        {
            var patch = Patch(name, id);
            patch["statecode"] = new OptionSetValue(state);
            if (name == "ds_approvalgroup") Run("Update", patch, admin); else db.Update(patch);
        }

        Entity NewCategory(Guid inGroup, string extra = null, object value = null)
        {
            var row = new Entity("ds_category");
            row["ds_name"] = "追加カテゴリ";
            row["ds_regulationtext"] = "規程";
            row["ds_sortorder"] = 10;
            if (inGroup != Guid.Empty) row["ds_approvalgroupid"] = Ref("ds_approvalgroup", inGroup);
            if (extra != null) row[extra] = value;
            return row;
        }
        Entity Rule(Guid id, string text)
        {
            var patch = Patch("ds_category", id);
            patch["ds_regulationtext"] = text;
            return patch;
        }

        // 2026-12-18 decision: every approver of a group edits that group's categories; nobody
        // else does, and a category never moves to another group.
        void Categories()
        {
            Guid rival = Guid.NewGuid(), temp = Guid.NewGuid();
            var other = new Entity("ds_approvalgroup");
            other["ds_name"] = "総務部";
            other["ds_deciderid"] = Ref("systemuser", rival);
            var rivalGroup = Run("Create", other, admin);
            Check(db.Children("ds_category", "ds_approvalgroupid", rivalGroup) == 5);
            var mine = db.Children("ds_category", "ds_approvalgroupid", group);

            // Creating a group and its categories is one unit: if seeding fails, nothing remains.
            int groups = db.Count("ds_approvalgroup"), categories = db.Count("ds_category"), teams = db.Count("team");
            db.FailCreate = "ds_category";
            var failing = new Entity("ds_approvalgroup");
            failing["ds_name"] = "失敗するグループ";
            failing["ds_deciderid"] = Ref("systemuser", rival);
            Reject(() => Run("Create", failing, admin));
            db.FailCreate = null;
            Check(db.Count("ds_approvalgroup") == groups && db.Count("ds_category") == categories && db.Count("team") == teams);
            // A client-tagged group creation is refused before anything is written.
            var tagged = new Entity("ds_approvalgroup");
            tagged["ds_name"] = "タグ付き";
            tagged["ds_deciderid"] = Ref("systemuser", rival);
            Reject(() => Run("Create", tagged, admin, "client"));
            Check(db.Count("ds_approvalgroup") == groups && db.Count("ds_category") == categories);

            // Creating: the group's approvers and admins, always inside a group.
            Run("Create", NewCategory(group), lead);
            Run("Create", NewCategory(group), second);
            Run("Create", NewCategory(group), admin);
            Check(db.Children("ds_category", "ds_approvalgroupid", group) == mine + 3);
            Reject(() => Run("Create", NewCategory(group), rival));
            Reject(() => Run("Create", NewCategory(group), author));
            Reject(() => Run("Create", NewCategory(group), outsider));
            Reject(() => Run("Create", NewCategory(Guid.Empty), lead));
            Reject(() => Run("Create", NewCategory(Guid.Empty), admin));
            Reject(() => Run("Create", NewCategory(Guid.NewGuid()), admin));
            Reject(() => Run("Create", NewCategory(group, "ownerid", Ref("systemuser", rival)), lead));
            Reject(() => Run("Create", NewCategory(group, "ds_accesslock", "x"), lead));
            // 2026-12-21: only columns a client cannot write are ignored. Writable extras, columns
            // whose metadata cannot be read, and non-default state are still denied.
            Reject(() => Run("Create", NewCategory(group, "overriddencreatedon", DateTime.UtcNow), lead));
            Reject(() => Run("Create", NewCategory(group, "importsequencenumber", 1), lead));
            Reject(() => Run("Create", NewCategory(group, "unknowncolumn", "x"), lead));
            Reject(() => Run("Create", NewCategory(group, "statecode", new OptionSetValue(1)), lead));
            Check(db.Children("ds_category", "ds_approvalgroupid", group) == mine + 3);

            // The internal seeding path cannot be claimed by a client or by SYSTEM with another tag.
            var seedTag = Operation.InternalTag("ds_category", group);
            Reject(() => Run("Create", NewCategory(group), outsider, seedTag));
            Reject(() => db.Send("Create", NewCategory(group), FakeDb.System, 2, null, Operation.InternalTag("ds_category", rivalGroup)));
            Reject(() => db.Send("Create", NewCategory(group), FakeDb.System, 2, null, seedTag, outsider));
            Reject(() => db.Send("Create", NewCategory(group, "ds_accesslock", "x"), FakeDb.System, 2, null, seedTag));
            Check(db.Children("ds_category", "ds_approvalgroupid", group) == mine + 3);

            // Updating, including deactivation: same people, same group.
            var editable = db.First("ds_category", "ds_approvalgroupid", rivalGroup);
            Run("Update", Rule(editable, "総務の規程v2"), rival);
            Run("Update", Rule(editable, "総務の規程v3"), admin);
            // Metadata is per message: overriddencreatedon is writable on Create (denied above)
            // but not on Update, where it is ignored. A column writable on Update is still denied.
            var stampedRule = Rule(editable, "総務の規程v4");
            stampedRule["overriddencreatedon"] = DateTime.UtcNow;
            Run("Update", stampedRule, admin);
            var zoneRule = Rule(editable, "総務の規程v5");
            zoneRule["utcconversiontimezonecode"] = 1;
            Reject(() => Run("Update", zoneRule, admin));
            // Looked-up answers are cached: repeating the same requests reads no more metadata.
            int reads = db.MetadataReads;
            var again = Rule(editable, "総務の規程v6");
            again["overriddencreatedon"] = DateTime.UtcNow;
            Run("Update", again, admin);
            Reject(() => Run("Create", NewCategory(group, "overriddencreatedon", DateTime.UtcNow), lead));
            Check(db.MetadataReads == reads);
            Reject(() => Run("Update", Rule(editable, "改変"), lead));
            Reject(() => Run("Update", Rule(editable, "改変"), second));
            Reject(() => Run("Update", Rule(editable, "改変"), author));
            Check(Row("ds_category", editable).GetAttributeValue<string>("ds_regulationtext") == "総務の規程v6");
            var off = Patch("ds_category", editable);
            off["statecode"] = new OptionSetValue(1);
            off["statuscode"] = new OptionSetValue(2);
            Run("Update", off, rival);
            var on = Patch("ds_category", editable);
            on["statecode"] = new OptionSetValue(0);
            on["statuscode"] = new OptionSetValue(1);
            Run("Update", on, rival);
            var same = Rule(editable, "総務の規程v4");
            same["ds_approvalgroupid"] = Ref("ds_approvalgroup", rivalGroup);
            Run("Update", same, rival);
            foreach (var actor in new[] { rival, admin }) {
                var move = Patch("ds_category", editable);
                move["ds_approvalgroupid"] = Ref("ds_approvalgroup", group);
                Reject(() => Run("Update", move, actor));
                var drop = Patch("ds_category", editable);
                drop["ds_approvalgroupid"] = null;
                Reject(() => Run("Update", drop, actor));
            }
            var owner = Patch("ds_category", editable);
            owner["ownerid"] = Ref("systemuser", rival);
            Reject(() => Run("Update", owner, rival));
            Check(Id(Row("ds_category", editable), "ds_approvalgroupid") == rivalGroup);

            // A removed approver loses it at once.
            var membership = new Entity("ds_approvalmember");
            membership["ds_name"] = "承認メンバー";
            membership["ds_approvalgroupid"] = Ref("ds_approvalgroup", rivalGroup);
            membership["ds_userid"] = Ref("systemuser", temp);
            var tempRow = Run("Create", membership, admin);
            Run("Update", Rule(editable, "一時メンバーの修正"), temp);
            var leave = Patch("ds_approvalmember", tempRow);
            leave["statecode"] = new OptionSetValue(1);
            Run("Update", leave, admin);
            Reject(() => Run("Update", Rule(editable, "外された後の修正"), temp));
            Reject(() => Run("Create", NewCategory(rivalGroup), temp));

            // Legacy categories without a group are not edited by anyone (they are deleted).
            var legacy = db.Seed("ds_category", "ds_name", "一般申請");
            Reject(() => Run("Update", Rule(legacy, "改変"), admin));
            Reject(() => Run("Update", Rule(legacy, "改変"), lead));
        }
        static Guid Id(Entity e, string key)
        {
            var reference = e.GetAttributeValue<EntityReference>(key);
            return reference == null ? Guid.Empty : reference.Id;
        }

        public void Run()
        {
            db.Managers.Add(admin);
            approve = db.Seed("ds_decisionoption", "ds_name", "承認");
            sendBack = db.Seed("ds_decisionoption", "ds_name", "差し戻し");
            var g = new Entity("ds_approvalgroup");
            g["ds_name"] = "営業部";
            g["ds_deciderid"] = Ref("systemuser", lead);
            group = Run("Create", g, admin);
            Member(second);
            Check(db.TeamMembers(group).SetEquals(new[] { lead, second }));

            // 2026-12-18 decision: every group starts with the five standard categories.
            Check(db.Children("ds_category", "ds_approvalgroupid", group) == 5);
            category = db.First("ds_category", "ds_approvalgroupid", group);
            var regulation = Row("ds_category", category).GetAttributeValue<string>("ds_regulationtext");
            Check(!String.IsNullOrWhiteSpace(regulation));
            Categories();

            // Duplicate active memberships are refused so a removal cannot leave one behind.
            Reject(() => Member(second));

            var app = NewApplication(lead);
            Submit(app);
            Check(Row("ds_application", app).GetAttributeValue<string>("ds_regulationsnapshot") == regulation);
            Check(db.HasShare("ds_application", app, db.Team(group)));

            // Internal writes: a tag alone is forgeable, SYSTEM alone is not row-scoped.
            var forgedLock = Patch("ds_approvalgroup", group);
            forgedLock["ds_accesslock"] = "client";
            Reject(() => Run("Update", forgedLock, admin, Operation.InternalTag("ds_approvalgroup", group)));
            var forgedStage = Patch("ds_application", app);
            forgedStage["ds_stage"] = new OptionSetValue(Policy.Decided);
            Reject(() => Run("Update", forgedStage, author, Operation.InternalTag("ds_application", app)));
            var nestedUser = Patch("ds_application", app);
            nestedUser["ds_stage"] = new OptionSetValue(Policy.Decided);
            Reject(() => db.Send("Update", nestedUser, author, 2, null, Operation.InternalTag("ds_application", app)));
            var untagged = Patch("ds_application", app);
            untagged["ds_stage"] = new OptionSetValue(Policy.Decided);
            Reject(() => db.Send("Update", untagged, FakeDb.System, 2, null, null));
            var otherRow = Patch("ds_application", app);
            otherRow["ds_stage"] = new OptionSetValue(Policy.Decided);
            Reject(() => db.Send("Update", otherRow, FakeDb.System, 2, null, Operation.InternalTag("ds_application", Guid.NewGuid())));
            var appTag = Operation.InternalTag("ds_application", app);
            var topLevel = Patch("ds_application", app);
            topLevel["ds_stage"] = new OptionSetValue(Policy.Decided);
            Reject(() => db.Send("Update", topLevel, FakeDb.System, 1, null, appTag));
            var onBehalf = Patch("ds_application", app);
            onBehalf["ds_stage"] = new OptionSetValue(Policy.Decided);
            Reject(() => db.Send("Update", onBehalf, FakeDb.System, 2, null, appTag, author));
            var otherColumn = Patch("ds_application", app);
            otherColumn["ds_body"] = "書き換え";
            Reject(() => db.Send("Update", otherColumn, FakeDb.System, 2, null, appTag));
            // A client-writable platform column is not internal, even on a tagged SYSTEM write.
            var writableExtra = Patch("ds_application", app);
            writableExtra["ds_stage"] = new OptionSetValue(Policy.Decided);
            writableExtra["utcconversiontimezonecode"] = 1;
            Reject(() => db.Send("Update", writableExtra, FakeDb.System, 2, null, appTag));
            // The unit stamped with an owner change still passes only together with ownerid.
            var unitWithStamp = Patch("ds_application", app);
            unitWithStamp["owningbusinessunit"] = Ref("businessunit", FakeDb.Unit);
            Reject(() => db.Send("Update", unitWithStamp, FakeDb.System, 2, null, appTag));
            var firstPost = Message(app, author, 100000000);
            Reject(() => db.Send("Delete", Patch("ds_message", firstPost), FakeDb.System, 2, null,
                Operation.InternalTag("ds_message", firstPost)));
            Check(db.Count("ds_message") == 1);
            // The business unit stamped on an owner change passes only with that owner change,
            // only alone, and only on the plugin's own row-scoped SYSTEM write.
            var postTag = Operation.InternalTag("ds_message", firstPost);
            var unitOnly = Patch("ds_message", firstPost);
            unitOnly["owningbusinessunit"] = Ref("businessunit", FakeDb.Unit);
            Reject(() => db.Send("Update", unitOnly, FakeDb.System, 2, null, postTag));
            var ownerAndBody = Patch("ds_message", firstPost);
            ownerAndBody["ownerid"] = Ref("systemuser", author);
            ownerAndBody["ds_body"] = "書き換え";
            Reject(() => db.Send("Update", ownerAndBody, FakeDb.System, 2, null, postTag));
            var clientOwner = Patch("ds_message", firstPost);
            clientOwner["ownerid"] = Ref("systemuser", lead);
            Reject(() => db.Send("Update", clientOwner, lead, 1, null, postTag));
            var nestedOwner = Patch("ds_message", firstPost);
            nestedOwner["ownerid"] = Ref("systemuser", lead);
            Reject(() => db.Send("Update", nestedOwner, lead, 2, null, postTag));
            var foreignOwner = Patch("ds_message", firstPost);
            foreignOwner["ownerid"] = Ref("systemuser", lead);
            Reject(() => db.Send("Update", foreignOwner, FakeDb.System, 2, null,
                Operation.InternalTag("ds_message", Guid.NewGuid())));
            Check(Row("ds_message", firstPost).GetAttributeValue<EntityReference>("ownerid").Id == author);
            Check(Row("ds_message", firstPost).GetAttributeValue<string>("ds_body") != "書き換え");
            // A client-sent tag blocks the owner move, so the whole post is denied and rolled back.
            var taggedPost = new Entity("ds_message");
            taggedPost["ds_name"] = "投稿";
            taggedPost["ds_body"] = "本文";
            taggedPost["ds_kind"] = new OptionSetValue(100000000);
            taggedPost["ds_applicationid"] = Ref("ds_application", app);
            Reject(() => Run("Create", taggedPost, lead, "client"));
            Check(db.Count("ds_message") == 1);
            Check(Row("ds_application", app).GetAttributeValue<OptionSetValue>("ds_stage").Value == Policy.Submitted);
            // PostOperation without its PreOperation (state lost between stages) fails closed.
            var orphanPost = Patch("ds_application", app);
            orphanPost["ds_deciderid"] = Ref("systemuser", second);
            Reject(() => db.Hook("Update", orphanPost, author, author, 1, null, new ParameterCollection(), 40, app));

            // 2026-12-16 decision: grouped applications never carry AI results in their own
            // columns, which the applicant reads; those go to ds_aidecision for the group only.
            var ai = Patch("ds_application", app);
            ai["ds_aiapplicationsummary"] = "要約";
            Reject(() => Run("Update", ai, lead));
            var ownAi = Patch("ds_application", app);
            ownAi["ds_aidecisioncomment"] = "コメント";
            Reject(() => Run("Update", ownAi, author));
            Check(Row("ds_application", app).GetAttributeValue<string>("ds_aiapplicationsummary") == null);
            Reject(() => Run("Create", Draft(lead, "ds_aidecisioncomment", "コメント"), author));

            // Platform-stamped columns are ignored, client-chosen system values are not.
            var deactivate = Patch("ds_application", app);
            deactivate["statecode"] = new OptionSetValue(1);
            Reject(() => Run("Update", deactivate, author));
            Reject(() => Run("Create", Draft(lead, "ownerid", Ref("systemuser", second)), author));
            Reject(() => Run("Create", Draft(lead, "owningbusinessunit", Ref("businessunit", Guid.NewGuid())), author));
            Reject(() => Run("Create", Draft(lead, "statecode", new OptionSetValue(1)), author));
            Reject(() => Run("Create", Draft(lead, "statuscode", new OptionSetValue(2)), author));
            Reject(() => Run("Create", Draft(lead, "overriddencreatedon", DateTime.UtcNow.AddYears(-1)), author));

            // Writing a user-local date also stamps the time zone rule version into Target
            // (observed in DevTest 2026-12-16); it passes only together with such a date.
            var aiTime = Patch("ds_application", app);
            aiTime["ds_aidecisioncomment"] = "コメント";
            aiTime["ds_aidecisionupdatedat"] = DateTime.UtcNow;
            Reject(() => Run("Update", aiTime, lead));
            var dated = Run("Create", Draft(lead, "ds_duedate", DateTime.UtcNow.AddDays(7)), author);
            Check(Row("ds_application", dated).Contains("ds_duedate"));
            var due = Patch("ds_application", dated);
            due["ds_duedate"] = DateTime.UtcNow.AddDays(8);
            Run("Update", due, author);
            var zoneOnly = Patch("ds_application", dated);
            zoneOnly["timezoneruleversionnumber"] = 4;
            Reject(() => Run("Update", zoneOnly, author));
            var zoneBody = Patch("ds_application", dated);
            zoneBody["ds_body"] = "書き換え";
            zoneBody["timezoneruleversionnumber"] = 4;
            Reject(() => Run("Update", zoneBody, author));
            Reject(() => Run("Create", Draft(lead, "utcconversiontimezonecode", 235), author));
            Run("Delete", Patch("ds_application", dated), author);

            // Mentions: only the target marks them read; posts end up owned by the applicant.
            var post = Message(app, lead, 100000000);
            Check(Row("ds_message", post).GetAttributeValue<EntityReference>("ownerid").Id == author);
            var mention = new Entity("ds_mention");
            mention["ds_name"] = "メンション";
            mention["ds_messageid"] = Ref("ds_message", post);
            mention["ds_targetuserid"] = Ref("systemuser", second);
            var mentionId = Run("Create", mention, lead);
            Check(Row("ds_mention", mentionId).GetAttributeValue<EntityReference>("ownerid").Id == author);
            var read = Patch("ds_mention", mentionId);
            read["ds_isread"] = true;
            Reject(() => Run("Update", read, lead));
            read = Patch("ds_mention", mentionId);
            read["ds_isread"] = true;
            Run("Update", read, second);
            Check(Row("ds_mention", mentionId).GetAttributeValue<bool>("ds_isread"));

            // A real contributor, so the denials below are not just the outsider case.
            var participant = new Entity("ds_participant");
            participant["ds_name"] = "関係者";
            participant["ds_applicationid"] = Ref("ds_application", app);
            participant["ds_userid"] = Ref("systemuser", contributor);
            participant["ds_addedat"] = DateTime.UtcNow;
            Run("Create", participant, author);
            Check(db.HasShare("ds_application", app, contributor));

            // Reassignment: applicant and current assignee only, target must be a current approver.
            Reject(() => Reassign(app, second, contributor));
            Reject(() => Reassign(app, second, outsider));
            Reject(() => Reassign(app, outsider, author));
            Reassign(app, second, author);
            Check(Row("ds_application", app).GetAttributeValue<EntityReference>("ds_deciderid").Id == second);
            Check(db.Count("ds_delegationhistory") == 1);
            Reject(() => Reassign(app, lead, lead));
            Reassign(app, lead, second);

            // Deactivating the group or the pattern stops intake only.
            SetState("ds_approvalgroup", group, 1);
            SetState("ds_category", category, 1);
            Reassign(app, second, author);
            Check(Row("ds_application", app).GetAttributeValue<EntityReference>("ds_deciderid").Id == second);
            // ...even when the pattern was re-scoped to another group or its link was lost.
            var scoped = Patch("ds_category", category);
            scoped["ds_approvalgroupid"] = Ref("ds_approvalgroup", Guid.NewGuid());
            db.Update(scoped);
            Reassign(app, lead, author);
            var unlinked = Patch("ds_application", app);
            unlinked["ds_categoryid"] = null;
            db.Update(unlinked);
            Reassign(app, second, author);
            var relinked = Patch("ds_application", app);
            relinked["ds_categoryid"] = Ref("ds_category", category);
            db.Update(relinked);
            // 2026-12-18 decision: an application takes a category of its own group only,
            // never one without a group (legacy) or one of another group.
            var unscoped = Patch("ds_category", category);
            unscoped["ds_approvalgroupid"] = null;
            db.Update(unscoped);
            Reject(() => NewApplication(lead));
            SetState("ds_approvalgroup", group, 0);
            Reject(() => NewApplication(lead));
            SetState("ds_category", category, 0);
            Reject(() => NewApplication(lead));
            var foreign = Patch("ds_category", category);
            foreign["ds_approvalgroupid"] = Ref("ds_approvalgroup", Guid.NewGuid());
            db.Update(foreign);
            Reject(() => NewApplication(lead));
            var rescoped = Patch("ds_category", category);
            rescoped["ds_approvalgroupid"] = Ref("ds_approvalgroup", group);
            db.Update(rescoped);
            var draft = NewApplication(lead);
            SetState("ds_approvalgroup", group, 1);
            Reject(() => Submit(draft));
            SetState("ds_approvalgroup", group, 0);
            Submit(draft);

            // System notices are limited to people who manage participants.
            Message(app, author, 100000003);
            Message(app, second, 100000003);
            Reject(() => Message(app, lead, 100000003));
            Reject(() => Message(app, contributor, 100000003));
            Message(app, contributor, 100000000);
            Message(app, lead, 100000000);
            Reject(() => Message(app, outsider, 100000000));

            // 2026-12-21 decision: an option outside the three standard names is refused rather
            // than silently treated as final; surrounding spaces do not change the meaning.
            var pending = db.Seed("ds_decisionoption", "ds_name", "保留");
            Reject(() => Decide(app, second, pending));
            Check(Row("ds_application", app).GetAttributeValue<OptionSetValue>("ds_stage").Value == Policy.Submitted);
            var spacedSendBack = db.Seed("ds_decisionoption", "ds_name", " 差し戻し ");
            // Sending back clears the submitted regulation and withdraws group access.
            var sentBack = Decide(app, second, spacedSendBack);
            var returned = Row("ds_application", app);
            Check(returned.GetAttributeValue<OptionSetValue>("ds_stage").Value == Policy.Draft);
            Check(returned.GetAttributeValue<string>("ds_regulationsnapshot") == null);
            Check(!db.HasShare("ds_application", app, db.Team(group)));
            // 2026-12-16 decision: the decider keeps reading their own decision (only that one)
            // after a send-back, so the app can read back what it just created.
            Check(db.HasShare("ds_decision", sentBack, second));
            Check(!db.HasShare("ds_application", app, second));
            Check(!db.HasShare("ds_decision", sentBack, lead));
            // Removing that decider as a participant keeps their own decision readable.
            var visitor = new Entity("ds_participant");
            visitor["ds_name"] = "関係者";
            visitor["ds_applicationid"] = Ref("ds_application", app);
            visitor["ds_userid"] = Ref("systemuser", second);
            var visitorId = Run("Create", visitor, author);
            Check(db.HasShare("ds_application", app, second));
            Run("Delete", Patch("ds_participant", visitorId), author);
            Check(!db.HasShare("ds_application", app, second));
            Check(db.HasShare("ds_decision", sentBack, second));
            // Anyone else loses the decision with their participation.
            var guest = new Entity("ds_participant");
            guest["ds_name"] = "関係者";
            guest["ds_applicationid"] = Ref("ds_application", app);
            guest["ds_userid"] = Ref("systemuser", outsider);
            var guestId = Run("Create", guest, author);
            Check(db.HasShare("ds_decision", sentBack, outsider));
            Run("Delete", Patch("ds_participant", guestId), author);
            Check(!db.HasShare("ds_decision", sentBack, outsider));
            Check(!db.HasShare("ds_application", app, outsider));

            // 2026-12-18 decision: legacy applications (no group) and orphaned rows are gone,
            // so nothing passes unchecked any more.
            var legacyA = db.Seed("ds_application", "ds_name", "旧案件A");
            var legacyB = db.Seed("ds_application", "ds_name", "旧案件B");
            var legacyPost = new Entity("ds_message");
            legacyPost["ds_name"] = "投稿";
            legacyPost["ds_body"] = "本文";
            legacyPost["ds_kind"] = new OptionSetValue(100000000);
            legacyPost["ds_applicationid"] = Ref("ds_application", legacyA);
            Reject(() => Run("Create", legacyPost, outsider));
            var legacyMessage = db.Seed("ds_message", "ds_applicationid", Ref("ds_application", legacyA));
            var move = Patch("ds_message", legacyMessage);
            move["ds_applicationid"] = Ref("ds_application", legacyB);
            Reject(() => Run("Update", move, outsider));
            var steal = Patch("ds_message", legacyMessage);
            steal["ds_applicationid"] = Ref("ds_application", app);
            Reject(() => Run("Update", steal, author));
            var legacyEdit = Patch("ds_application", legacyA);
            legacyEdit["ds_body"] = "書き換え";
            Reject(() => Run("Update", legacyEdit, outsider));
            var adopt = Patch("ds_application", legacyA);
            adopt["ds_approvalgroupid"] = Ref("ds_approvalgroup", group);
            Reject(() => Run("Update", adopt, admin));
            var dangling = new Entity("ds_message");
            dangling["ds_name"] = "親なし";
            dangling["ds_body"] = "本文";
            dangling["ds_applicationid"] = Ref("ds_application", Guid.NewGuid());
            Reject(() => Run("Create", dangling, outsider));
            var orphan = db.Seed("ds_participant", "ds_applicationid", Ref("ds_application", Guid.NewGuid()));
            Reject(() => Run("Delete", Patch("ds_participant", orphan), outsider));
            Check(db.Exists("ds_participant", orphan));

            // 2026-12-16 decision (docs/AI_DECISION_GROUP_ONLY.md): AI decisions draw on the
            // group's past cases, so only the approval group reads them.
            var reviewed = NewApplication(lead);
            Reject(() => AiDecision(reviewed, author));
            Reject(() => AiDecision(reviewed, lead));
            Submit(reviewed);
            Participate(reviewed, contributor, author);
            Reject(() => AiDecision(reviewed, author));
            Reject(() => AiDecision(reviewed, contributor));
            Reject(() => AiDecision(reviewed, second));
            Reject(() => AiDecision(reviewed, outsider));
            Reject(() => AiDecision(reviewed, admin));
            Reject(() => AiDecision(reviewed, lead, "ownerid", Ref("systemuser", author)));
            Reject(() => AiDecision(reviewed, lead, "ds_body", "本文"));
            Check(db.Children("ds_aidecision", "ds_applicationid", reviewed) == 0);
            var insight = AiDecision(reviewed, lead);
            // Owned by the group's owner, so the creator reads it only while in the team.
            Check(Row("ds_approvalgroup", group).GetAttributeValue<EntityReference>("ownerid").Id == admin);
            Check(Row("ds_aidecision", insight).GetAttributeValue<EntityReference>("ownerid").Id == admin);
            Check(db.HasShare("ds_aidecision", insight, db.Team(group)));
            Check(!db.HasShare("ds_aidecision", insight, author));
            Check(!db.HasShare("ds_aidecision", insight, contributor));
            Check(!db.HasShare("ds_aidecision", insight, lead));
            // Results are never edited, re-parented or removed one by one.
            var tamper = Patch("ds_aidecision", insight);
            tamper["ds_comment"] = "改変";
            Reject(() => Run("Update", tamper, lead));
            var tamperAdmin = Patch("ds_aidecision", insight);
            tamperAdmin["ds_comment"] = "改変";
            Reject(() => Run("Update", tamperAdmin, admin));
            var regroup = Patch("ds_aidecision", insight);
            regroup["ds_applicationid"] = Ref("ds_application", app);
            Reject(() => Run("Update", regroup, lead));
            Reject(() => Run("Delete", Patch("ds_aidecision", insight), lead));
            Reject(() => Run("Delete", Patch("ds_aidecision", insight), author));
            Check(Row("ds_aidecision", insight).GetAttributeValue<string>("ds_comment") == "コメント");
            // A participant added later reads the application, never the AI decision.
            Participate(reviewed, outsider, author);
            Check(db.HasShare("ds_application", reviewed, outsider));
            Check(!db.HasShare("ds_aidecision", insight, outsider));
            // The suggestion is not copied into the decision, which the applicant reads.
            var leaking = new Entity("ds_decision");
            leaking["ds_name"] = "判断";
            leaking["ds_rationale"] = "理由";
            leaking["ds_aisuggestionatdecision"] = "承認";
            leaking["ds_decisionoptionid"] = Ref("ds_decisionoption", approve);
            leaking["ds_applicationid"] = Ref("ds_application", reviewed);
            leaking["ds_deciderid"] = Ref("systemuser", lead);
            Reject(() => Run("Create", leaking, lead));
            // Not even SYSTEM removes one while the application is submitted.
            Reject(() => db.Send("Delete", Patch("ds_aidecision", insight), FakeDb.System, 2, null, null));
            Check(db.Exists("ds_aidecision", insight));
            // 2026-12-16 decision (audit): returning to Draft deletes the application's AI
            // decisions, because the draft may move to another group whose team must never read
            // this group's past cases, and the next submission gets a fresh one anyway.
            Decide(reviewed, lead, sendBack);
            Check(!db.Exists("ds_aidecision", insight));
            Reject(() => AiDecision(reviewed, lead));
            Submit(reviewed);
            Check(db.Children("ds_aidecision", "ds_applicationid", reviewed) == 0);
            var second2 = AiDecision(reviewed, lead);
            Check(db.HasShare("ds_aidecision", second2, db.Team(group)));
            // The applicant withdrawing it deletes it too.
            var withdraw = Patch("ds_application", reviewed);
            withdraw["ds_stage"] = new OptionSetValue(Policy.Draft);
            withdraw["ds_submittedat"] = null;
            Run("Update", withdraw, author);
            Check(!db.Exists("ds_aidecision", second2));
            // Moving the draft to another group and resubmitting shows that team nothing.
            var g2 = new Entity("ds_approvalgroup");
            g2["ds_name"] = "経理部";
            g2["ds_deciderid"] = Ref("systemuser", outsider);
            var otherGroup = Run("Create", g2, admin);
            var regroupApp = Patch("ds_application", reviewed);
            regroupApp["ds_approvalgroupid"] = Ref("ds_approvalgroup", otherGroup);
            regroupApp["ds_deciderid"] = Ref("systemuser", outsider);
            // The category must belong to the new group too (2026-12-18 decision).
            Reject(() => Run("Update", regroupApp, author));
            regroupApp["ds_categoryid"] = Ref("ds_category", db.First("ds_category", "ds_approvalgroupid", otherGroup));
            Run("Update", regroupApp, author);
            Submit(reviewed);
            Check(db.Children("ds_aidecision", "ds_applicationid", reviewed) == 0);
            var third = AiDecision(reviewed, outsider);
            Check(db.HasShare("ds_aidecision", third, db.Team(otherGroup)));
            Check(!db.HasShare("ds_aidecision", third, db.Team(group)));
            withdraw = Patch("ds_application", reviewed);
            withdraw["ds_stage"] = new OptionSetValue(Policy.Draft);
            withdraw["ds_submittedat"] = null;
            Run("Update", withdraw, author);
            Check(!db.Exists("ds_aidecision", third));
            Run("Delete", Patch("ds_application", reviewed), author);
            // Legacy applications get no AI decision rows at all.
            var legacyAi = db.Seed("ds_application", "ds_name", "旧案件C");
            Reject(() => AiDecision(legacyAi, outsider));
            Reject(() => AiDecision(Guid.NewGuid(), lead));

            // A grouped decision still finalizes normally.
            var history = db.First("ds_delegationhistory", "ds_applicationid", app);
            Check(!db.HasShare("ds_delegationhistory", history, db.Team(group)));
            Submit(app);
            // 2026-12-18 decision: resubmitting shares the delegation history with the team again.
            Check(db.HasShare("ds_delegationhistory", history, db.Team(group)));

            // 2026-12-15 decision: no self-approval, even for an applicant who is an approver.
            Member(author);
            Reject(() => Reassign(app, author, second));
            Reject(() => Reassign(app, author, author));
            Reject(() => NewApplication(author));
            Decide(app, second, approve);
            Check(Row("ds_application", app).GetAttributeValue<OptionSetValue>("ds_stage").Value == Policy.Decided);
            Reject(() => AiDecision(app, second));

            // 2026-12-15 decision: the author deletes a grouped draft together with everything
            // under it, including a send-back decision and the delegation history.
            var doomed = NewApplication(lead);
            Submit(doomed);
            Reassign(doomed, second, author);
            var question = Message(doomed, second, 100000000);
            Decide(doomed, second, sendBack);
            var helper = new Entity("ds_participant");
            helper["ds_name"] = "関係者";
            helper["ds_applicationid"] = Ref("ds_application", doomed);
            helper["ds_userid"] = Ref("systemuser", contributor);
            Run("Create", helper, author);
            var reply = new Entity("ds_message");
            reply["ds_name"] = "返信";
            reply["ds_body"] = "回答";
            reply["ds_kind"] = new OptionSetValue(100000000);
            reply["ds_applicationid"] = Ref("ds_application", doomed);
            reply["ds_parentmessageid"] = Ref("ds_message", question);
            var replyId = Run("Create", reply, contributor);
            Check(Row("ds_message", replyId).GetAttributeValue<EntityReference>("createdby").Id == contributor);
            var notice = new Entity("ds_mention");
            notice["ds_name"] = "メンション";
            notice["ds_messageid"] = Ref("ds_message", replyId);
            notice["ds_targetuserid"] = Ref("systemuser", author);
            Run("Create", notice, contributor);
            var link = new Entity("ds_applicationresource");
            link["ds_name"] = "資料";
            link["ds_url"] = "https://example.invalid/doc";
            link["ds_applicationid"] = Ref("ds_application", doomed);
            Run("Create", link, author);
            Func<int> remaining = () =>
                db.Children("ds_message", "ds_applicationid", doomed) + db.Children("ds_participant", "ds_applicationid", doomed) +
                db.Children("ds_applicationresource", "ds_applicationid", doomed) + db.Children("ds_decision", "ds_applicationid", doomed) +
                db.Children("ds_delegationhistory", "ds_applicationid", doomed) + db.Children("ds_mention", "ds_messageid", replyId);
            int before = remaining();
            Check(before == 7);

            // Nobody else deletes it, and single rows cannot be picked off; every denial rolls back.
            Reject(() => Run("Delete", Patch("ds_application", doomed), contributor));
            Reject(() => Run("Delete", Patch("ds_application", doomed), second));
            Reject(() => Run("Delete", Patch("ds_application", doomed), admin));
            Reject(() => Run("Delete", Patch("ds_message", question), author));
            Reject(() => Run("Delete", Patch("ds_decision", db.First("ds_decision", "ds_applicationid", doomed)), author));
            var detach = Patch("ds_message", replyId);
            detach["ds_parentmessageid"] = null;
            Reject(() => Run("Update", detach, author));
            Check(remaining() == before && db.Count("ds_application") > 0 && Row("ds_application", doomed) != null);
            // A submitted or decided application is never deleted, children included.
            int decidedChildren = db.Children("ds_message", "ds_applicationid", app) + db.Children("ds_decision", "ds_applicationid", app);
            Reject(() => Run("Delete", Patch("ds_application", app), author));
            Check(db.Children("ds_message", "ds_applicationid", app) + db.Children("ds_decision", "ds_applicationid", app) == decidedChildren);

            Run("Delete", Patch("ds_application", doomed), author);
            Check(remaining() == 0 && !db.Exists("ds_application", doomed) && !db.Exists("ds_message", replyId));

            // The child-side cascade check on its own (the application's PreOperation is the second line).
            var target = NewApplication(lead);
            var first = Message(target, author, 100000000);
            var spare = Message(target, author, 100000000);
            Reject(() => InCascade("Delete", Patch("ds_message", first), Guid.NewGuid(), author));
            Reject(() => InCascade("Delete", Patch("ds_message", first), target, contributor));
            var rewrite = Patch("ds_message", first);
            rewrite["ds_body"] = "改変";
            Reject(() => InCascade("Update", rewrite, target, author));
            var unlinkAsUser = Patch("ds_message", first);
            unlinkAsUser["ds_parentmessageid"] = null;
            Reject(() => InCascade("Update", unlinkAsUser, target, author, author));
            var unlinkAsSystem = Patch("ds_message", first);
            unlinkAsSystem["ds_parentmessageid"] = null;
            InCascade("Update", unlinkAsSystem, target, author);
            InCascade("Delete", Patch("ds_message", spare), target, author);
            Check(!db.Exists("ds_message", spare));
            Submit(target);
            Reject(() => InCascade("Delete", Patch("ds_message", first), target, author));
            Check(db.Exists("ds_message", first));

            // Legacy applications are never deleted through the app either; the one-off cleanup
            // (2026-12-18) runs with the steps paused.
            var legacyDraft = db.Seed("ds_application", "ds_stage", new OptionSetValue(Policy.Draft));
            db.Seed("ds_message", "ds_applicationid", Ref("ds_application", legacyDraft));
            Reject(() => Run("Delete", Patch("ds_application", legacyDraft), outsider));
            Check(db.Children("ds_message", "ds_applicationid", legacyDraft) == 1);
        }
    }

    // Models the pipeline as observed in DevTest on 2026-12-15:
    // - PreOperation Target already carries the platform-stamped system columns;
    // - plugin writes re-enter the registered steps at Depth+1, with UserId and
    //   InitiatingUserId both SYSTEM;
    // - the parent's runtime SharedVariables are not visible to the child; only a
    //   request "tag" reaches the child's SharedVariables (and a client can send one too).
    private sealed class FakeDb
    {
        internal static readonly Guid Unit = Guid.NewGuid(), System = Guid.NewGuid();
        static readonly HashSet<string> Registered = new HashSet<string> {
            "ds_approvalgroup", "ds_approvalmember", "ds_application", "ds_message", "ds_mention",
            "ds_participant", "ds_applicationresource", "ds_decision", "ds_delegationrequest",
            "ds_aidecision", "ds_category",
        };
        // Makes every Create of this table fail, to check that a whole request rolls back.
        internal string FailCreate;
        // Users who can write approval groups (ds_Admin, System Administrator) through their roles.
        internal readonly HashSet<Guid> Managers = new HashSet<Guid>();
        readonly Dictionary<string, Dictionary<Guid, Entity>> rows = new Dictionary<string, Dictionary<Guid, Entity>>();
        readonly Dictionary<string, AccessRights> shares = new Dictionary<string, AccessRights>();

        Dictionary<Guid, Entity> Table(string name)
        {
            Dictionary<Guid, Entity> table;
            if (!rows.TryGetValue(name, out table)) rows[name] = table = new Dictionary<Guid, Entity>();
            return table;
        }
        static Entity Clone(Entity source)
        {
            var copy = new Entity(source.LogicalName, source.Id);
            foreach (var pair in source.Attributes) copy[pair.Key] = pair.Value;
            return copy;
        }
        static Guid Key(object value)
        {
            var reference = value as EntityReference;
            if (reference != null) return reference.Id;
            return value is Guid ? (Guid)value : Guid.Empty;
        }
        static string ShareKey(EntityReference target, EntityReference principal)
        {
            return target.LogicalName + ":" + target.Id + ":" + principal.LogicalName + ":" + principal.Id;
        }

        internal Guid Seed(string name, string field, object value)
        {
            var row = new Entity(name);
            row[field] = value;
            row["statecode"] = new OptionSetValue(0);
            return Create(row);
        }
        internal int Count(string name) { return Table(name).Count; }
        internal Guid Team(Guid group)
        {
            return Table("ds_approvalgroup")[group].GetAttributeValue<EntityReference>("ds_accessteamid").Id;
        }
        internal HashSet<Guid> TeamMembers(Guid group)
        {
            var team = Team(group);
            return new HashSet<Guid>(Table("teammembership").Values
                .Where(m => Key(m["teamid"]) == team).Select(m => Key(m["systemuserid"])));
        }
        internal bool HasShare(string name, Guid id, Guid principal)
        {
            var prefix = name + ":" + id + ":";
            return shares.Keys.Any(k => k.StartsWith(prefix) && k.EndsWith(":" + principal));
        }

        // Relationship delete behaviour after migrate_cascade_delete.py (2026-12-15 decision).
        static readonly string[][] Relations = {
            new[] { "ds_application", "ds_message", "ds_applicationid", "Cascade" },
            new[] { "ds_application", "ds_participant", "ds_applicationid", "Cascade" },
            new[] { "ds_application", "ds_applicationresource", "ds_applicationid", "Cascade" },
            new[] { "ds_application", "ds_decision", "ds_applicationid", "Cascade" },
            new[] { "ds_application", "ds_delegationrequest", "ds_applicationid", "Cascade" },
            new[] { "ds_application", "ds_delegationhistory", "ds_applicationid", "Cascade" },
            new[] { "ds_application", "ds_aidecision", "ds_applicationid", "Cascade" },
            new[] { "ds_message", "ds_mention", "ds_messageid", "Cascade" },
            new[] { "ds_message", "ds_message", "ds_parentmessageid", "RemoveLink" },
            new[] { "ds_delegationrequest", "ds_delegationhistory", "ds_delegationrequestid", "RemoveLink" },
        };
        int open;

        // One client request is one transaction: a denial anywhere rolls every write back.
        internal Guid Send(string message, Entity target, Guid user, int depth, IPluginExecutionContext parent,
                           string tag, Guid? initiating = null)
        {
            if (open++ > 0) {
                try { return Pipeline(message, target, user, depth, parent, tag, initiating ?? user); }
                finally { open--; }
            }
            var savedRows = rows.ToDictionary(t => t.Key, t => t.Value.ToDictionary(r => r.Key, r => Clone(r.Value)));
            var savedShares = new Dictionary<string, AccessRights>(shares);
            try {
                return Pipeline(message, target, user, depth, parent, tag, initiating ?? user);
            } catch {
                rows.Clear();
                foreach (var t in savedRows) rows[t.Key] = t.Value;
                shares.Clear();
                foreach (var s in savedShares) shares[s.Key] = s.Value;
                throw;
            } finally {
                open--;
            }
        }

        // Stamping, PreOperation, the write, PostOperation. Observed for Delete (2026-12-15):
        // the platform runs it as SYSTEM, performs the relationship cascade before PreOperation,
        // and its stage-30 context is the ParentContext of both its own steps and the cascade.
        Guid Pipeline(string message, Entity target, Guid user, int depth, IPluginExecutionContext parent,
                      string tag, Guid initiating)
        {
            var shared = new ParameterCollection();
            if (tag != null) shared["tag"] = tag;
            Stamp(message, target, user);
            Guid id = target.Id;
            bool hooked = Registered.Contains(target.LogicalName);
            if (message == "Delete") {
                var core = new FakeContext {
                    MessageName = "Delete", PrimaryEntityName = target.LogicalName, PrimaryEntityId = id, Stage = 30,
                    Depth = depth, UserId = System, InitiatingUserId = initiating,
                    SharedVariables = new ParameterCollection(), ParentContext = parent,
                };
                foreach (var rel in Relations.Where(r => r[0] == target.LogicalName)) {
                    var children = Table(rel[1]).Values.Where(r => r.Contains(rel[2]) && Key(r[rel[2]]) == id)
                        .Select(r => r.Id).ToList();
                    foreach (var child in children) {
                        if (!Table(rel[1]).ContainsKey(child)) continue;
                        var row = new Entity(rel[1], child);
                        if (rel[3] == "RemoveLink") row[rel[2]] = null;
                        Pipeline(rel[3] == "Cascade" ? "Delete" : "Update", row, System, depth, core, null, initiating);
                    }
                }
                if (hooked) Hook(message, target, System, initiating, depth, core, shared, 20, id);
                Delete(target.LogicalName, id);
                if (hooked) Hook(message, target, System, initiating, depth, core, shared, 40, id);
                return id;
            }
            if (hooked) Hook(message, target, user, initiating, depth, parent, shared, 20, id);
            if (message == "Create" && target.LogicalName == FailCreate)
                throw new InvalidPluginExecutionException("Simulated failure");
            if (message == "Create") id = Create(target);
            else Update(target);
            if (hooked) Hook(message, target, user, initiating, depth, parent, shared, 40, id);
            return id;
        }
        internal bool Exists(string name, Guid id) { return Table(name).ContainsKey(id); }
        internal Guid First(string name, string field, Guid id)
        {
            return Table(name).Values.First(r => r.Contains(field) && Key(r[field]) == id).Id;
        }
        internal int Children(string name, string field, Guid id)
        {
            return Table(name).Values.Count(r => r.Contains(field) && Key(r[field]) == id);
        }

        static void Stamp(string message, Entity target, Guid user)
        {
            if (message == "Delete") return;
            var who = new EntityReference("systemuser", user);
            // Observed in DevTest 2026-12-16: setting a user-local date column also adds the
            // time zone rule version (utcconversiontimezonecode stays unset).
            if (target.Attributes.Any(a => a.Key.StartsWith("ds_") && a.Value is DateTime))
                target["timezoneruleversionnumber"] = 4;
            target["modifiedby"] = who;
            target["modifiedon"] = DateTime.UtcNow;
            target["modifiedonbehalfby"] = null;
            // 2026-12-21: an environment may stamp columns nobody has seen yet, on Create and
            // Update. This one is not client-writable (see Metadata), so every scenario must pass.
            target["platformstamp"] = 1;
            // Observed in DevTest 2026-12-16: an owner change also carries the new owner's
            // business unit in the PreOperation Target (owninguser/owningteam are not added).
            if (message == "Update" && target.Contains("ownerid") && !target.Contains("owningbusinessunit"))
                target["owningbusinessunit"] = new EntityReference("businessunit", Unit);
            if (message != "Create") return;
            target["createdby"] = who;
            target["createdon"] = DateTime.UtcNow;
            // Observed in a customer environment 2026-12-21 (not in DevTest): Create also stamps
            // createdonbehalfby, including the plugin's own SYSTEM-seeded categories.
            target["createdonbehalfby"] = null;
            if (!target.Contains("ownerid")) target["ownerid"] = who;
            target["owninguser"] = new EntityReference("systemuser", Key(target["ownerid"]));
            if (!target.Contains("owningbusinessunit")) target["owningbusinessunit"] = new EntityReference("businessunit", Unit);
            if (!target.Contains("statecode")) target["statecode"] = new OptionSetValue(0);
            if (!target.Contains("statuscode")) target["statuscode"] = new OptionSetValue(1);
        }

        internal void Hook(string message, Entity target, Guid user, Guid initiating, int depth, IPluginExecutionContext parent,
                  ParameterCollection shared, int stage, Guid id)
        {
            var context = new FakeContext {
                MessageName = message, PrimaryEntityName = target.LogicalName, PrimaryEntityId = id,
                InitiatingUserId = initiating, UserId = user, BusinessUnitId = Unit, Stage = stage,
                SharedVariables = shared, IsInTransaction = true, Mode = 0, Depth = depth, ParentContext = parent,
            };
            if (message == "Delete") context.InputParameters["Target"] = target.ToEntityReference();
            else context.InputParameters["Target"] = target;
            new Operation(context, new SystemService(this, context)).Execute();
        }

        // What a child sees of its parent: identity only, none of the runtime markers.
        static FakeContext Visible(FakeContext context)
        {
            return new FakeContext {
                MessageName = context.MessageName, PrimaryEntityName = context.PrimaryEntityName,
                PrimaryEntityId = context.PrimaryEntityId, UserId = context.UserId,
                InitiatingUserId = context.InitiatingUserId, Stage = context.Stage, Depth = context.Depth,
                SharedVariables = new ParameterCollection(), ParentContext = context.ParentContext,
            };
        }

        // The plugin's CreateOrganizationService(null): runs as SYSTEM, and its writes re-enter the pipeline.
        sealed class SystemService : IOrganizationService
        {
            readonly FakeDb db;
            readonly FakeContext caller;
            internal SystemService(FakeDb db, FakeContext caller) { this.db = db; this.caller = caller; }

            Guid Nested(string message, Entity target, string tag)
            {
                // Observed in DevTest 2026-12-16: a tagged request from a context that already
                // holds a "tag" fails with "An item with the same key has already been added."
                if (tag != null && caller.SharedVariables.Contains("tag"))
                    throw new InvalidOperationException("An item with the same key has already been added.");
                return db.Send(message, target, System, caller.Depth + 1, Visible(caller), tag);
            }
            public Guid Create(Entity entity) { return Nested("Create", entity, null); }
            public void Update(Entity entity) { Nested("Update", entity, null); }
            public void Delete(string entityName, Guid id) { Nested("Delete", new Entity(entityName, id), null); }
            public Entity Retrieve(string entityName, Guid id, ColumnSet columnSet) { return db.Retrieve(entityName, id, columnSet); }
            public EntityCollection RetrieveMultiple(QueryBase query) { return db.RetrieveMultiple(query); }
            public OrganizationResponse Execute(OrganizationRequest request)
            {
                if (request is WhoAmIRequest) {
                    var who = new WhoAmIResponse();
                    who.Results["UserId"] = System;
                    who.Results["BusinessUnitId"] = Unit;
                    who.Results["OrganizationId"] = Guid.Empty;
                    return who;
                }
                var update = request as Microsoft.Xrm.Sdk.Messages.UpdateRequest;
                if (update != null) {
                    Nested("Update", update.Target, update.Parameters.Contains("tag") ? (string)update.Parameters["tag"] : null);
                    return new Microsoft.Xrm.Sdk.Messages.UpdateResponse();
                }
                var create = request as Microsoft.Xrm.Sdk.Messages.CreateRequest;
                if (create != null) {
                    var created = new Microsoft.Xrm.Sdk.Messages.CreateResponse();
                    created.Results["id"] = Nested("Create", create.Target,
                        create.Parameters.Contains("tag") ? (string)create.Parameters["tag"] : null);
                    return created;
                }
                return db.Execute(request);
            }
            public void Associate(string entityName, Guid entityId, Relationship relationship, EntityReferenceCollection relatedEntities) { throw new NotSupportedException(); }
            public void Disassociate(string entityName, Guid entityId, Relationship relationship, EntityReferenceCollection relatedEntities) { throw new NotSupportedException(); }
        }

        // Raw storage below: used by the pipeline and by test setup that bypasses the plugin.
        public Guid Create(Entity entity)
        {
            var id = entity.Id == Guid.Empty ? Guid.NewGuid() : entity.Id;
            var copy = Clone(entity);
            copy.Id = id;
            copy[entity.LogicalName + "id"] = id;
            if (entity.LogicalName == "team") {
                Table("team")[id] = copy;
                return id;
            }
            if (!copy.Contains("statecode")) copy["statecode"] = new OptionSetValue(0);
            Table(entity.LogicalName)[id] = copy;
            entity.Id = id;
            return id;
        }
        public Entity Retrieve(string entityName, Guid id, ColumnSet columnSet)
        {
            Entity row;
            if (!Table(entityName).TryGetValue(id, out row)) throw new InvalidOperationException("Missing " + entityName);
            return Clone(row);
        }
        public void Update(Entity entity)
        {
            var row = Table(entity.LogicalName)[entity.Id];
            foreach (var pair in entity.Attributes) row[pair.Key] = pair.Value;
        }
        public void Delete(string entityName, Guid id) { Table(entityName).Remove(id); }
        public EntityCollection RetrieveMultiple(QueryBase query)
        {
            var expression = (QueryExpression)query;
            IEnumerable<Entity> result = Table(expression.EntityName).Values;
            foreach (var condition in expression.Criteria.Conditions) {
                var expected = Key(condition.Values[0]);
                var attribute = condition.AttributeName;
                result = result.Where(r => r.Contains(attribute) && Key(r[attribute]) == expected);
            }
            return new EntityCollection(result.Select(Clone).ToList()) { MoreRecords = false };
        }
        // Column metadata as DevTest reports it (2026-12-21), plus one platform-only column no
        // environment has shown yet. Anything else is "not found", which the plugin must deny.
        static readonly Dictionary<string, bool[]> Metadata = new Dictionary<string, bool[]> {
            { "platformstamp", new[] { false, false } },
            { "overriddencreatedon", new[] { true, false } },
            { "importsequencenumber", new[] { true, false } },
            { "utcconversiontimezonecode", new[] { true, true } },
        };
        internal int MetadataReads;

        public OrganizationResponse Execute(OrganizationRequest request)
        {
            var attribute = request as Microsoft.Xrm.Sdk.Messages.RetrieveAttributeRequest;
            if (attribute != null) {
                MetadataReads++;
                bool[] valid;
                if (!Metadata.TryGetValue(attribute.LogicalName, out valid))
                    throw new System.ServiceModel.FaultException<OrganizationServiceFault>(new OrganizationServiceFault(), "Attribute not found");
                var found = new Microsoft.Xrm.Sdk.Messages.RetrieveAttributeResponse();
                found.Results["AttributeMetadata"] = new Microsoft.Xrm.Sdk.Metadata.AttributeMetadata {
                    LogicalName = attribute.LogicalName, IsValidForCreate = valid[0], IsValidForUpdate = valid[1],
                };
                return found;
            }
            var lookup = request as RetrieveSharedPrincipalsAndAccessRequest;
            if (lookup != null) {
                var prefix = lookup.Target.LogicalName + ":" + lookup.Target.Id + ":";
                var response = new RetrieveSharedPrincipalsAndAccessResponse();
                response.Results["PrincipalAccesses"] = shares.Where(s => s.Key.StartsWith(prefix))
                    .Select(s => {
                        var parts = s.Key.Substring(prefix.Length).Split(':');
                        return new PrincipalAccess {
                            Principal = new EntityReference(parts[0], Guid.Parse(parts[1])),
                            AccessMask = s.Value,
                        };
                    }).ToArray();
                return response;
            }
            // Role-based access only: a manager may write any approval group, nobody else may.
            var principal = request as RetrievePrincipalAccessRequest;
            if (principal != null) {
                var response = new RetrievePrincipalAccessResponse();
                bool manager = principal.Target.LogicalName == "ds_approvalgroup" && Managers.Contains(principal.Principal.Id);
                response.Results["AccessRights"] = manager
                    ? AccessRights.ReadAccess | AccessRights.WriteAccess
                    : AccessRights.ReadAccess;
                return response;
            }
            var grant = request as GrantAccessRequest;
            if (grant != null) { shares[ShareKey(grant.Target, grant.PrincipalAccess.Principal)] = grant.PrincipalAccess.AccessMask; return new OrganizationResponse(); }
            var modify = request as ModifyAccessRequest;
            if (modify != null) { shares[ShareKey(modify.Target, modify.PrincipalAccess.Principal)] = modify.PrincipalAccess.AccessMask; return new OrganizationResponse(); }
            var revoke = request as RevokeAccessRequest;
            if (revoke != null) { shares.Remove(ShareKey(revoke.Target, revoke.Revokee)); return new OrganizationResponse(); }
            var add = request as AddMembersTeamRequest;
            if (add != null) {
                foreach (var user in add.MemberIds) {
                    var link = new Entity("teammembership", Guid.NewGuid());
                    link["teamid"] = add.TeamId;
                    link["systemuserid"] = user;
                    Table("teammembership")[link.Id] = link;
                }
                return new OrganizationResponse();
            }
            var remove = request as RemoveMembersTeamRequest;
            if (remove != null) {
                foreach (var link in Table("teammembership").Values
                    .Where(m => Key(m["teamid"]) == remove.TeamId && remove.MemberIds.Contains(Key(m["systemuserid"]))).ToList())
                    Table("teammembership").Remove(link.Id);
                return new OrganizationResponse();
            }
            throw new NotSupportedException(request.GetType().Name);
        }
    }

    private sealed class FakeContext : IPluginExecutionContext
    {
        public FakeContext()
        {
            InputParameters = new ParameterCollection();
            OutputParameters = new ParameterCollection();
            PreEntityImages = new EntityImageCollection();
            PostEntityImages = new EntityImageCollection();
        }
        public int Mode { get; set; }
        public int IsolationMode { get; set; }
        public int Depth { get; set; }
        public string MessageName { get; set; }
        public string PrimaryEntityName { get; set; }
        public Guid? RequestId { get; set; }
        public string SecondaryEntityName { get; set; }
        public ParameterCollection InputParameters { get; set; }
        public ParameterCollection OutputParameters { get; set; }
        public ParameterCollection SharedVariables { get; set; }
        public Guid UserId { get; set; }
        public Guid InitiatingUserId { get; set; }
        public Guid BusinessUnitId { get; set; }
        public Guid OrganizationId { get; set; }
        public string OrganizationName { get; set; }
        public Guid PrimaryEntityId { get; set; }
        public EntityImageCollection PreEntityImages { get; set; }
        public EntityImageCollection PostEntityImages { get; set; }
        public EntityReference OwningExtension { get; set; }
        public Guid CorrelationId { get; set; }
        public bool IsExecutingOffline { get; set; }
        public bool IsOfflinePlayback { get; set; }
        public bool IsInTransaction { get; set; }
        public Guid OperationId { get; set; }
        public DateTime OperationCreatedOn { get; set; }
        public int Stage { get; set; }
        public IPluginExecutionContext ParentContext { get; set; }
    }
}
