import { createContext, useContext, useId, type ComponentProps, type ReactNode } from "react"
import { Dialog as Surface } from "@astryxdesign/core/Dialog"
import { X } from "lucide-react"
import { cn } from "@/lib/utils"

type State = { open: boolean; onOpenChange: (open: boolean) => void; titleId: string }
const Context = createContext<State | null>(null)

export function Dialog({ open, onOpenChange, children }: Omit<State, "titleId"> & { children: ReactNode }) {
  const titleId = useId()
  return <Context.Provider value={{ open, onOpenChange, titleId }}>{children}</Context.Provider>
}

const widths: Record<string, string> = {
  "max-w-sm": "24rem", "max-w-md": "28rem", "max-w-lg": "32rem",
  "max-w-xl": "36rem", "max-w-2xl": "42rem", "max-w-3xl": "48rem", "max-w-[90vw]": "90vw",
}

export function DialogContent({ children, className, showCloseButton = true, alert = false }:
  ComponentProps<"div"> & { showCloseButton?: boolean; alert?: boolean }) {
  const state = useContext(Context)
  if (!state) throw new Error("DialogContent requires Dialog")
  const width = className?.split(/\s+/).find(token => Object.hasOwn(widths, token))
  return (
    <Surface isOpen={state.open} onOpenChange={state.onOpenChange}
      aria-labelledby={state.titleId} purpose={alert ? "required" : "info"}
      padding={0} width={width ? widths[width] : "32rem"} maxHeight="90vh">
      <div className={cn("relative flex w-full flex-col gap-4 p-6", className)}>
        {children}
        {showCloseButton && (
          <button type="button" aria-label="閉じる" onClick={() => state.onOpenChange(false)}
            className="absolute right-1 top-1 grid size-11 place-items-center rounded-md hover:bg-muted">
            <X size={18} />
          </button>
        )}
      </div>
    </Surface>
  )
}

export function DialogHeader({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex flex-col gap-2 text-left", className)} {...props} />
}

export function DialogFooter({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)} {...props} />
}

export function DialogTitle({ className, ...props }: ComponentProps<"h2">) {
  const state = useContext(Context)
  return <h2 id={state?.titleId} className={cn("pr-8 text-xl font-semibold", className)} {...props} />
}

export function DialogDescription({ className, ...props }: ComponentProps<"p">) {
  return <p className={cn("text-muted-foreground text-sm", className)} {...props} />
}
