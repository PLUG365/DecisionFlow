import { cloneElement, type ReactElement, type ReactNode } from "react"
import { DropdownMenu as Menu, DropdownMenuItem as Item } from "@astryxdesign/core/DropdownMenu"

type TriggerProps = { asChild: true; children: ReactElement }
type ContentProps = { align?: "start" | "center" | "end"; className?: string; children: ReactNode }

export function DropdownMenuTrigger({ children }: TriggerProps) {
  return children
}

export function DropdownMenuContent({ children }: ContentProps) {
  return children
}

export function DropdownMenu({ children: [trigger, content] }: {
  children: [ReactElement<TriggerProps>, ReactElement<ContentProps>]
}) {
  return (
    <Menu alignment={content.props.align} menuWidth="10rem"
      renderTrigger={props => cloneElement(trigger.props.children, { ...props })}>
      {content.props.children}
    </Menu>
  )
}

export function DropdownMenuItem({ children, onClick, className }: {
  children: ReactNode; onClick: () => void; className?: string
}) {
  return <Item label={<span className="flex items-center">{children}</span>} onClick={onClick} className={className} />
}
