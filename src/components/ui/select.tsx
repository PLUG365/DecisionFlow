import { Children, isValidElement, type ReactNode } from "react";
import { Selector } from "@astryxdesign/core/Selector";

interface TriggerProps {
  className?: string;
  "aria-label"?: string;
  children: ReactNode;
}

interface ItemProps {
  value: string;
  children: string;
}

// Existing call sites describe the trigger and options as children.
// Selector takes the same information as a single options array.
export function SelectTrigger({ children }: TriggerProps) {
  return children;
}

export function SelectValue({ placeholder }: { placeholder?: string }) {
  return placeholder;
}

export function SelectContent({ children }: { children: ReactNode }) {
  return children;
}

export function SelectItem({ children }: ItemProps) {
  return children;
}

interface SelectProps {
  children: ReactNode;
  value: string;
  onValueChange: (value: string) => void;
}

export function Select({ children, value, onValueChange }: SelectProps) {
  let trigger: TriggerProps | undefined;
  const options: { value: string; label: string }[] = [];

  for (const child of Children.toArray(children)) {
    if (isValidElement<TriggerProps>(child) && child.type === SelectTrigger) {
      trigger = child.props;
    }
    if (isValidElement<{ children: ReactNode }>(child) && child.type === SelectContent) {
      for (const item of Children.toArray(child.props.children)) {
        if (isValidElement<ItemProps>(item) && item.type === SelectItem) {
          options.push({ value: item.props.value, label: item.props.children });
        }
      }
    }
  }

  const display = trigger?.children;
  const placeholder = isValidElement<{ placeholder?: string }>(display)
    ? display.props.placeholder
    : undefined;
  return (
    <div className={trigger?.className}>
      <Selector
        label={trigger?.["aria-label"] ?? placeholder ?? "選択"}
        isLabelHidden
        options={options}
        value={value || undefined}
        onChange={onValueChange}
        placeholder={placeholder}
        size="lg"
        width="100%"
      />
    </div>
  );
}
