import { Sparkles } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { RegulationCheckView } from "@/lib/ai-decision-input";

type Props = {
  /** Why the check cannot run yet, or null when it can. */
  blockedReason: string | null;
  isPending: boolean;
  result: RegulationCheckView | null;
  /** The form changed after the last check. */
  isStale: boolean;
  onCheck: () => void;
};

const verdictVariant = (verdict: string) =>
  verdict === "規程に沿っている" ? "default" : verdict === "修正・追記が必要" ? "destructive" : "secondary";

/**
 * Applicant's regulation check before submitting. Advice only: it is not saved, not shown to
 * the decider, and never decides anything (docs/plans/2026-12-16_AI機能の整理.md).
 */
export function RegulationCheckPanel({ blockedReason, isPending, result, isStale, onCheck }: Props) {
  return (
    <section className="space-y-3 rounded-md border bg-muted/20 p-3" aria-label="AIによる規程の確認">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          {blockedReason ??
            "提出の前に、選んだパターンの規程に沿っているかをAIが確認し、助言します。結果は保存されず、判断者にも見えません。"}
        </p>
        <Button type="button" variant="outline" onClick={onCheck} disabled={Boolean(blockedReason) || isPending}>
          <Sparkles className="mr-1.5 h-4 w-4" aria-hidden="true" />
          {result ? "もう一度確認" : "AIで規程を確認"}
        </Button>
      </div>
      {result && (
        <div className="space-y-2 border-t pt-3" aria-live="polite">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">AIの見立て</span>
            <Badge variant={verdictVariant(result.verdict)}>{result.verdict}</Badge>
            {isStale && (
              <span className="text-xs text-muted-foreground">入力が変わりました。もう一度確認してください。</span>
            )}
          </div>
          {result.comment && <p className="text-sm leading-7 whitespace-pre-wrap">{result.comment}</p>}
          {result.findings.length > 0 && (
            <ul className="space-y-1.5 text-sm leading-6">
              {result.findings.map((finding, index) => (
                <li key={index} className="rounded border bg-background p-2">
                  {finding.category && <span className="mr-1 font-medium">{finding.category}:</span>}
                  {finding.detail}
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">AIの助言です。判断は判断者が行います。</p>
        </div>
      )}
    </section>
  );
}
