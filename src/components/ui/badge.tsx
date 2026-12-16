import type { ComponentProps } from "react"
import { Badge as AstryxBadge } from "@astryxdesign/core/Badge"
import { cn } from "@/lib/utils"

const variants = { default: "info", secondary: "neutral", destructive: "error", outline: "neutral" } as const

export function Badge({ variant = "default", children, className, ...props }:
  ComponentProps<"span"> & { variant?: keyof typeof variants }) {
  return (
    <AstryxBadge
      {...props}
      data-slot="badge"
      variant={variants[variant]}
      className={cn("shrink-0", variant === "outline" && "border bg-transparent", className)}
      label={children}
    />
  )
}
