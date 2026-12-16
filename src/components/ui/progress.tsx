import { ProgressBar, type ProgressBarProps } from "@astryxdesign/core/ProgressBar"

export function Progress({ label = "進捗", ...props }: Omit<ProgressBarProps, "label"> & { label?: string }) {
  return <ProgressBar data-slot="progress" label={label} isLabelHidden {...props} />
}
