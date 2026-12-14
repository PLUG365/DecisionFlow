using System;
using Microsoft.Xrm.Sdk;
using DecisionFlow;

internal static class Test
{
    private static int assertions;
    private static void Check(bool result)
    {
        if (!result) throw new Exception("Failed assertion " + (assertions + 1));
        assertions++;
    }
    private static void Reject(Action action)
    {
        try { action(); }
        catch (InvalidPluginExecutionException) { assertions++; return; }
        throw new Exception("Denied operation succeeded at " + assertions);
    }
    public static void Main()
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
        assignedUser.Edit(Policy.Submitted, new[] { "ds_aiapplicationsummary" });
        assignedUser.Edit(Policy.Submitted, new[] { "ds_deciderid" });
        var submittedOwner = new Policy(Policy.Submitted, true, false, false, false);
        Reject(() => submittedOwner.Edit(Policy.Submitted, new[] { "ds_deciderid" }));
        Reject(() => contributor.Edit(Policy.Submitted, new[] { "ds_deciderid" }));
        Reject(() => assignedUser.Edit(Policy.Submitted, new[] { "ds_deciderid", "ds_body" }));
        Reject(() => assignedUser.Edit(Policy.Draft, new[] { "ds_stage" }));
        var done = new Policy(Policy.Decided, true, false, true, true);
        Reject(() => done.Edit(Policy.Decided, new[] { "ds_body" }));
        Reject(() => done.Edit(Policy.Submitted, new[] { "ds_stage" }));
        Console.WriteLine("Approval policy assertions passed: " + assertions);
    }
}
