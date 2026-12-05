import type { ReactNode } from 'react'

import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'

type Props = {
  title: string
  description?: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}

/** A titled card: the standard shadcn Card with header, optional action and content. */
export function SectionCard({ title, description, action, children, className }: Props) {
  return (
    <Card className={cn('gap-4', className)}>
      <CardHeader className="max-sm:has-data-[slot=card-action]:grid-cols-1">
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
        {action && <CardAction className="max-sm:col-start-1 max-sm:row-start-3 max-sm:justify-self-start">{action}</CardAction>}
      </CardHeader>
      <CardContent className="px-2 sm:px-6">{children}</CardContent>
    </Card>
  )
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="py-10 text-center text-sm text-muted-foreground">{children}</p>
}

/** A labelled figure above a chart, inside a <dl>. */
export function Figure({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div>
      <dt className="flex items-center gap-1.5 text-sm text-muted-foreground">
        {color && <span aria-hidden className="size-2 rounded-full" style={{ background: color }} />}
        {label}
      </dt>
      <dd className="text-xl font-semibold tracking-tight tabular-nums">{value}</dd>
    </div>
  )
}
