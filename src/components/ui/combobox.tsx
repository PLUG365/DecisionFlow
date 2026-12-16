import { Selector } from "@astryxdesign/core/Selector";
import { cn } from "@/lib/utils";

export interface ComboboxOption {
  value: string;
  label: string;
}

interface ComboboxProps {
  options: ComboboxOption[];
  value?: string;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  className?: string;
  disabled?: boolean;
}

export function Combobox({
  options,
  value,
  onValueChange,
  placeholder = "選択してください...",
  searchPlaceholder = "検索...",
  emptyMessage = "見つかりませんでした",
  className,
  disabled = false,
}: ComboboxProps) {
  return (
    <div className={cn("min-w-0 w-full", className)}>
      <Selector
        label={placeholder}
        isLabelHidden
        options={options}
        value={value || null}
        hasSearch
        hasClear
        placeholder={placeholder}
        searchPlaceholder={searchPlaceholder}
        emptyText={emptyMessage}
        emptySearchText={emptyMessage}
        onChange={(next) => onValueChange?.(next === value ? "" : next ?? "")}
        isDisabled={disabled}
        width="100%"
        size="lg"
      />
    </div>
  );
}
