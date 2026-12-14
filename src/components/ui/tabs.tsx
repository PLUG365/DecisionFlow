import { createContext, useContext, useId, useState, type ReactNode } from "react";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { cn } from "@/lib/utils";

interface TabsProps {
  children: ReactNode;
  className?: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
}

const TabsContext = createContext<{
  id: string;
  selected: string;
  select: (value: string) => void;
} | null>(null);

function useTabs() {
  const context = useContext(TabsContext);
  if (!context) throw new Error("Tabs provider is required");
  return context;
}

export function Tabs({ children, className, value, defaultValue, onValueChange }: TabsProps) {
  const id = useId();
  const [localValue, setLocalValue] = useState(defaultValue ?? "");
  function select(next: string) {
    if (value === undefined) setLocalValue(next);
    onValueChange?.(next);
  }
  return (
    <TabsContext.Provider value={{ id, selected: value ?? localValue, select }}>
      <div className={cn("flex flex-col gap-2", className)}>{children}</div>
    </TabsContext.Provider>
  );
}

export function TabsList({ children, className }: Pick<TabsProps, "children" | "className">) {
  const { selected, select } = useTabs();
  return (
    <TabList role="tablist" value={selected} onChange={select}
      layout={className?.includes("w-full") ? "fill" : "hug"} overflow="scroll">
      {children}
    </TabList>
  );
}

export function TabsTrigger({ value, children }: { value: string; children: string }) {
  const { id } = useTabs();
  return <Tab value={value} label={children} id={id + value} panelId={id + "-panel-" + value} />;
}

export function TabsContent({ value, children, className }: TabsProps & { value: string }) {
  const { id, selected } = useTabs();
  return (
    <div role="tabpanel" id={id + "-panel-" + value} aria-labelledby={id + value}
      hidden={selected !== value} tabIndex={0} className={cn("min-w-0", className)}>
      {selected === value && children}
    </div>
  );
}
