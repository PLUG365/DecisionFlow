/* eslint-disable react-refresh/only-export-components */
import * as React from "react"
import { Button as AstryxButton } from "@astryxdesign/core/Button"
import { cn } from "@/lib/utils"

const variants = {
  default: "primary",
  destructive: "destructive",
  outline: "secondary",
  secondary: "secondary",
  ghost: "ghost",
  link: "ghost",
} as const

type Options = {
  variant?: keyof typeof variants
  size?: "default" | "sm" | "lg" | "icon" | "icon-sm" | "icon-lg"
  className?: string
}

export function buttonVariants({ variant = "default", size, className }: Options = {}) {
  return cn(
    "inline-flex items-center justify-center gap-2 rounded-lg font-medium focus-visible:ring-2",
    size === "sm" ? "min-h-8 px-3 text-sm" : "min-h-10 px-4",
    variant === "outline" ? "border border-input hover:bg-muted" : "bg-primary text-primary-foreground",
    className,
  )
}

function buttonText(children: React.ReactNode): string {
  return React.Children.toArray(children).map(child => {
    if (typeof child === "string" || typeof child === "number") return String(child)
    if (React.isValidElement<{ children?: React.ReactNode }>(child)) return buttonText(child.props.children)
    return ""
  }).join("").trim()
}

export function Button({
  variant = "default", size = "default", disabled, className,
  asChild, children, ...props
}: React.ComponentProps<"button"> & Options & { asChild?: boolean }) {
  // The two asChild callers render external anchors. Preserve native link semantics.
  if (asChild && React.isValidElement<React.ComponentProps<"a">>(children)) {
    return React.cloneElement(children, {
      className: cn(buttonVariants({ variant, size, className }), children.props.className),
    })
  }

  const label = props["aria-label"] ?? props.title ?? buttonText(children)
  const iconOnly = size.startsWith("icon")
  return (
    <AstryxButton
      {...props}
      data-slot="button"
      label={label}
      variant={variants[variant]}
      size={size.endsWith("sm") ? "sm" : size.endsWith("lg") ? "lg" : "md"}
      isDisabled={disabled}
      isIconOnly={iconOnly}
      icon={iconOnly ? <span className="inline-flex items-center justify-center">{children}</span> : undefined}
      className={cn(
        "shrink-0 [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        size.startsWith("icon") && "aspect-square px-0",
        variant === "link" && "text-primary hover:underline",
        className,
      )}
    >
      {!iconOnly && <span className="inline-flex items-center justify-center gap-1.5">{children}</span>}
    </AstryxButton>
  )
}
