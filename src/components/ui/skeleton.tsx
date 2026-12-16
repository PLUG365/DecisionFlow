import type { ComponentProps } from "react"
import { Skeleton as AstryxSkeleton } from "@astryxdesign/core/Skeleton"

export function Skeleton(props: ComponentProps<"div">) {
  return <div data-slot="skeleton" {...props}><AstryxSkeleton /></div>
}
