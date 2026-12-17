import { type ReactNode } from "react"
import { Download, LoaderCircle, Save } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ScrollArea } from "@/components/ui/scroll-area"
import { cn } from "@/lib/utils"

interface FormModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: ReactNode
  footer?: ReactNode
  maxWidth?: "sm" | "md" | "lg" | "xl" | "2xl" | "3xl" | "full"
  showExport?: boolean
  onExport?: () => void
  onCancel?: () => void
  onSave?: () => void
  saveLabel?: string
  cancelLabel?: string
  isSaving?: boolean
  saveDisabled?: boolean
  waitState?: { visible: boolean; title: string; description?: string }
}

export function FormModal({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  maxWidth = "2xl",
  showExport = false,
  onExport,
  onCancel,
  onSave,
  saveLabel = "保存",
  cancelLabel = "キャンセル",
  isSaving = false,
  saveDisabled = false,
  waitState,
}: FormModalProps) {
  const busy = waitState?.visible
  const handleCancel = () => {
    onCancel?.()
    onOpenChange(false)
  }

  const handleSave = () => {
    onSave?.()
  }

  const maxWidthClass = {
    sm: "max-w-sm",
    md: "max-w-md",
    lg: "max-w-lg",
    xl: "max-w-xl",
    "2xl": "max-w-2xl",
    "3xl": "max-w-3xl",
    full: "max-w-[90vw]",
  }[maxWidth]

  return (
    <Dialog open={open} onOpenChange={next => { if (!busy) onOpenChange(next) }}>
      <DialogContent
        showCloseButton={!busy}
        className={cn(
          "p-0 gap-0 max-h-[90vh] flex flex-col",
          waitState && "[@media(max-height:480px)]:block [@media(max-height:480px)]:overflow-y-auto",
          maxWidthClass
        )}
      >
        {/* ヘッダー */}
        <DialogHeader className="px-6 py-4 border-b border-border bg-primary/10 flex-shrink-0">
          <div className="flex-1 space-y-1.5">
            <DialogTitle className="text-xl font-semibold text-foreground">
              {title}
            </DialogTitle>
            {description && (
              <DialogDescription className="text-sm text-muted-foreground">
                {description}
              </DialogDescription>
            )}
          </div>
        </DialogHeader>

        {/* スクロール可能なコンテンツエリア */}
        {busy && <div role="status" className="flex flex-col items-center gap-3 overflow-y-auto p-6 text-center">
          <LoaderCircle aria-hidden="true" className="size-7 shrink-0 animate-spin text-primary motion-reduce:animate-none" />
          <p className="font-semibold">{waitState.title}</p>
          <p className="text-sm text-muted-foreground">{waitState.description}</p>
        </div>}
        <ScrollArea className={cn("min-h-0 flex-1 overflow-y-auto", busy && "hidden")}>
          <div className={waitState ? "p-4 sm:p-6" : "px-6 py-6"}>
            {children}
          </div>
        </ScrollArea>

        {/* フッター */}
        <DialogFooter className={cn("px-6 py-4 border-t border-border bg-muted/30 flex-shrink-0", busy && "hidden", waitState && "px-3 sm:px-6 [&_button]:min-h-11")}>
          {footer || (
            <div className="flex items-center justify-between w-full gap-3">
              <div>
                {showExport && (
                  <Button
                    variant="outline"
                    onClick={onExport}
                    className="gap-2"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    エクスポート
                  </Button>
                )}
              </div>
              <div className="flex gap-3">
                <Button
                  variant="outline"
                  onClick={handleCancel}
                  disabled={isSaving}
                >
                  {cancelLabel}
                </Button>
                <Button
                  onClick={handleSave}
                  disabled={isSaving || saveDisabled}
                  className="gap-2"
                >
                  <Save className="h-4 w-4" aria-hidden="true" />
                  {saveLabel}
                </Button>
              </div>
            </div>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// フォーム内のカラムレイアウト用コンポーネント
interface FormColumnsProps {
  children: ReactNode
  columns?: 1 | 2 | 3
  className?: string
}

export function FormColumns({ children, columns = 2, className }: FormColumnsProps) {
  const gridClass = {
    1: "grid-cols-1",
    2: "md:grid-cols-2",
    3: "md:grid-cols-3",
  }[columns]

  return (
    <div className={cn("grid gap-6", gridClass, className)}>
      {children}
    </div>
  )
}

// フォームセクション用コンポーネント
interface FormSectionProps {
  title?: string
  description?: string
  children: ReactNode
  className?: string
}

export function FormSection({ title, description, children, className }: FormSectionProps) {
  return (
    <div className={cn("space-y-4", className)}>
      {(title || description) && (
        <div className="space-y-1">
          {title && (
            <h3 className="text-sm font-semibold text-foreground uppercase tracking-wide">
              {title}
            </h3>
          )}
          {description && (
            <p className="text-sm text-muted-foreground">
              {description}
            </p>
          )}
        </div>
      )}
      {children}
    </div>
  )
}
