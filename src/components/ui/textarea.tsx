import type { ComponentProps } from "react"
import { TextArea } from "@astryxdesign/core/TextArea"
import { cn } from "@/lib/utils"

type TextareaProps = Pick<ComponentProps<"textarea">, "autoFocus" | "id" | "placeholder" | "aria-label" |
  "value" | "onChange" | "disabled" | "className" | "ref" | "name" | "required" | "readOnly" | "rows" | "onKeyDown">

export function Textarea({ value, onChange, autoFocus, name, disabled, required, readOnly, className, ...rest }: TextareaProps) {
  return <TextArea {...rest} data-slot="textarea" width="100%"
    label={rest["aria-label"] || rest.placeholder || "入力"} isLabelHidden
    value={String(value ?? "")} onChange={(_, event) => onChange?.(event)}
    hasAutoFocus={autoFocus} htmlName={name} isDisabled={disabled} isRequired={required} isReadOnly={readOnly}
    controlClassName={cn(className, "[&_textarea]:text-[16px]!")} />
}
