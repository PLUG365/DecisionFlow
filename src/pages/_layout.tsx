import { useEffect, useState } from "react";
import { Outlet } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { CopilotPanel } from "@/components/copilot-panel";
import { DataLoadError } from "@/components/data-load-error";
import { ModeToggle } from "@/components/mode-toggle";
import { Sidebar } from "@/components/sidebar";
import {
  SidebarProvider,
  useSidebarContext,
} from "@/components/sidebar-layout";
import {
  queryKeys,
  useDecisionFlowData,
} from "@/hooks/use-decisionflow";
import { Bot, Menu } from "lucide-react";

type LayoutProps = { showHeader?: boolean };

function LayoutContent({ showHeader = true }: LayoutProps) {
  const [isMobileView, setIsMobileView] = useState(false);
  const [isAssistantOpen, setIsAssistantOpen] = useState(false);
  const queryClient = useQueryClient();
  const {
    isError: isDataError,
    isFetching: isDataRetrying,
    refetch: retryDataLoad,
  } = useDecisionFlowData();
  const { isCollapsed, toggleSidebar, toggleMobile, isMobileOpen } =
    useSidebarContext();

  // エージェントは自前のツールで Dataverse を更新するため、パネルを閉じたら
  // キャッシュを捨てて取り直す。アプリ側は画面操作を実装しない。
  const closeAssistant = () => {
    setIsAssistantOpen(false);
    void queryClient.invalidateQueries({ queryKey: queryKeys.all });
  };

  useEffect(() => {
    const updateIsMobile = () => setIsMobileView(window.innerWidth < 768);
    updateIsMobile();
    window.addEventListener("resize", updateIsMobile);
    return () => window.removeEventListener("resize", updateIsMobile);
  }, []);

  const handleMenuToggle = () => {
    if (isMobileView) {
      toggleMobile();
    } else {
      toggleSidebar();
    }
  };

  return (
    <div className="min-h-dvh flex flex-col bg-background">
      {/* ヘッダー */}
      {showHeader && (
        <header className="sticky top-0 z-30 w-full border-b border-border bg-[var(--header-bg)] backdrop-blur supports-[backdrop-filter]:bg-[var(--header-bg)]/85">
          <div className="px-4 flex items-center justify-between h-16">
            {/* 左側: メニューボタンとアプリ名 */}
            <div className="flex items-center gap-3">
              <Button
                variant="ghost"
                size="icon"
                onClick={handleMenuToggle}
                className="flex h-10 w-10 items-center justify-center"
                aria-label={
                  isMobileView
                    ? isMobileOpen
                      ? "メニューを閉じる"
                      : "メニューを開く"
                    : isCollapsed
                      ? "サイドバーを展開"
                      : "サイドバーを折りたたむ"
                }
              >
                <Menu className="h-5 w-5" />
              </Button>
              <div>
                <div className="flex items-center gap-2.5"><span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground" aria-hidden="true"><svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><circle cx="6" cy="6" r="2.2" /><circle cx="6" cy="18" r="2.2" /><path d="M6 8.2v7.6" /><path d="M8.2 6h3.3a3.5 3.5 0 0 1 3.5 3.5v.5" /><path d="M12.5 14.5l2.5 2.5 4.5-4.5" /></svg></span><h1 className="text-lg font-bold tracking-tight text-foreground">DecisionFlow</h1></div>



              </div>
            </div>

            {/* 右側: アシスタントとテーマ切替 */}
            <div className="flex items-center gap-3">
              <Button
                variant={isAssistantOpen ? "secondary" : "ghost"}
                size="icon"
                onClick={() =>
                  isAssistantOpen ? closeAssistant() : setIsAssistantOpen(true)
                }
                className="flex h-10 w-10 items-center justify-center"
                aria-label={
                  isAssistantOpen
                    ? "アシスタントを閉じる"
                    : "アシスタントを開く"
                }
              >
                <Bot className="h-5 w-5" />
              </Button>
              <ModeToggle />
            </div>
          </div>
        </header>
      )}

      <div className="flex flex-1">
        {/* サイドバー */}
        <Sidebar />

        {/* メインコンテンツエリア */}
        <div
          className={`flex-1 flex flex-col transition-all duration-300 relative z-0 min-w-0 ${isCollapsed ? "md:ml-16" : "md:ml-64"}`}
        >
          <main className="flex-1 flex flex-col overflow-visible min-w-0">
            <div
              className={`flex-1 p-6 max-w-full min-w-0 transition-all duration-300 ${isAssistantOpen ? "lg:mr-[400px]" : ""}`}
            >
              {isDataError ? (
                <DataLoadError
                  isRetrying={isDataRetrying}
                  onRetry={retryDataLoad}
                />
              ) : (
                <Outlet />
              )}
            </div>
          </main>
        </div>
      </div>

      <CopilotPanel open={isAssistantOpen} onClose={closeAssistant} />
    </div>
  );
}

export default function Layout(props: LayoutProps) {
  return (
    <SidebarProvider>
      <LayoutContent {...props} />
    </SidebarProvider>
  );
}
