import type { ComponentProps, ReactNode } from "react"
import { DialogContent } from "./dialog"
import { Button } from "./button"

export {
  Dialog as AlertDialog,
  DialogHeader as AlertDialogHeader,
  DialogTitle as AlertDialogTitle,
  DialogDescription as AlertDialogDescription,
  DialogFooter as AlertDialogFooter,
} from "./dialog"

export function AlertDialogContent({ children }: { children: ReactNode }) {
  return <DialogContent alert showCloseButton={false}>{children}</DialogContent>
}

export function AlertDialogCancel(props: ComponentProps<typeof Button>) {
  return <Button type="button" variant="outline" {...props} />
}

export function AlertDialogAction(props: ComponentProps<typeof Button>) {
  return <Button type="button" {...props} />
}
