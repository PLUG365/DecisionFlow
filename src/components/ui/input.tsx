import type { ComponentProps } from "react"
import { TextInput } from "@astryxdesign/core/TextInput"
import { cn } from "@/lib/utils"

type InputProps = Pick<ComponentProps<"input">, "autoFocus" | "id" | "placeholder" | "aria-label" |
  "value" | "onChange" | "disabled" | "className" | "ref" | "name" | "required" | "readOnly"> & {
  type?: "number" | "date" | "text" | "search" | "url" | "email" | "password" | "tel"
}

export function Input({ type = "text", className, ...props }: InputProps) {
  // Keep native date and numeric controls and their locale-specific validation.
  if (type === "date" || type === "number") {
    return <input {...props} type={type} data-slot="input"
      className={cn("w-full min-w-0 rounded-lg border border-input bg-background px-3 focus-visible:ring-2", className, "min-h-12 text-[16px]!")} />
  }

  const { value, onChange, autoFocus, name, disabled, required, readOnly, ...rest } = props
  return <TextInput {...rest} type={type} data-slot="input" width="100%"
    label={props["aria-label"] || props.placeholder || "入力"} isLabelHidden
    value={String(value ?? "")} onChange={(_, event) => onChange?.(event)}
    hasAutoFocus={autoFocus} htmlName={name} isDisabled={disabled} isRequired={required} isReadOnly={readOnly}
    controlClassName={cn(className, "[&_input]:text-[16px]! min-h-12")} />
}
