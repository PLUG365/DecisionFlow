import { ScrollableArea, type ScrollableAreaProps } from "@astryxdesign/core/ScrollableArea"

export function ScrollArea({ label = "スクロール領域", ...props }:
  Omit<ScrollableAreaProps, "label"> & { label?: string }) {
  return <ScrollableArea data-slot="scroll-area" label={label} {...props} />
}
