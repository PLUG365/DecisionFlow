import { useMemo } from "react"
import { useToast } from "@astryxdesign/core/Toast"

export function useNotification() {
  const show = useToast()
  return useMemo(() => ({
    info: (body: string) => show({ body }),
    success: (body: string) => show({ body: '完了　' + body, autoHideDuration: 3000 }),
    warning: (body: string) => show({ body: '注意　' + body }),
    error: (body: string) => show({ body, type: 'error' }),
  }), [show])
}
