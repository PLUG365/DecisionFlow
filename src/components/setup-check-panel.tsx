import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Info,
  Sparkles,
  XCircle,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DataverseService } from "@/services/dataverse-service";
import {
  evaluateSetupChecks,
  type AiProbeState,
  type SetupCheckStatus,
} from "@/lib/setup-check";
import { getOperationErrorMessage } from "@/lib/operation-error";
import type {
  ApprovalGroup,
  Category,
  DecisionOption,
} from "@/types/decisionflow";

type Props = {
  isAdmin: boolean;
  decisionOptions: readonly DecisionOption[];
  approvalGroups: readonly ApprovalGroup[];
  categories: readonly Category[];
};

const statusMeta: Record<
  SetupCheckStatus,
  {
    label: string;
    variant: "default" | "destructive" | "secondary" | "outline";
    icon: typeof CheckCircle2;
    iconClass: string;
  }
> = {
  ok: {
    label: "OK",
    variant: "default",
    icon: CheckCircle2,
    iconClass: "text-emerald-600",
  },
  warning: {
    label: "注意",
    variant: "secondary",
    icon: AlertTriangle,
    iconClass: "text-amber-600",
  },
  error: {
    label: "要対応",
    variant: "destructive",
    icon: XCircle,
    iconClass: "text-destructive",
  },
  manual: {
    label: "確認項目",
    variant: "outline",
    icon: Info,
    iconClass: "text-muted-foreground",
  },
};

export function SetupCheckPanel({
  isAdmin,
  decisionOptions,
  approvalGroups,
  categories,
}: Props) {
  const [aiProbe, setAiProbe] = useState<AiProbeState>({ state: "idle" });

  const items = evaluateSetupChecks({
    isAdmin,
    decisionOptions,
    approvalGroups,
    categories,
    aiProbe,
  });

  const handleProbeAi = async () => {
    setAiProbe({ state: "running" });
    const started = performance.now();
    try {
      await DataverseService.checkRegulation({
        title: "導入チェック疎通確認",
        body: "目的: 導入チェックの疎通確認。金額: 1万円。納期: 今月末。",
        regulation: "目的・金額・納期を記載すること。",
      });
      setAiProbe({ state: "ok", elapsedMs: performance.now() - started });
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error ?? "");
      const isForbidden = /\b403\b|forbidden|権限|access denied/i.test(raw);
      setAiProbe({
        state: "error",
        message: getOperationErrorMessage(error, "AI の呼び出しに失敗しました。"),
        isForbidden,
      });
    }
  };

  return (
    <Card>
      <CardHeader className="pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ClipboardCheck
                className="h-5 w-5 text-primary shrink-0"
                aria-hidden="true"
              />
              <CardTitle>導入チェック（管理者向け）</CardTitle>
            </div>
            <CardDescription>
              別テナントや新環境へ移送した直後に、利用開始に必要な設定が揃っているかをまとめて確認できます。
            </CardDescription>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleProbeAi}
            disabled={aiProbe.state === "running"}
          >
            <Sparkles className="mr-1.5 h-4 w-4" aria-hidden="true" />
            {aiProbe.state === "running" ? "AI接続を確認中..." : "AI接続を確認"}
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <ul className="divide-y divide-border border-t">
          {items.map((item) => {
            const meta = statusMeta[item.status];
            const Icon = meta.icon;
            return (
              <li key={item.id} className="py-3.5 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${meta.iconClass}`}
                      aria-hidden="true"
                    />
                    <span className="font-medium text-sm text-foreground">
                      {item.title}
                    </span>
                  </div>
                  <Badge variant={meta.variant} className="text-[11px]">
                    {meta.label}
                  </Badge>
                </div>
                <p className="text-sm text-muted-foreground pl-6">
                  {item.summary}
                </p>
                {item.actionHint && (
                  <p className="text-xs text-muted-foreground rounded-md bg-muted/40 p-2.5 ml-6">
                    {item.actionHint}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
