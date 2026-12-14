import type { ReactNode } from 'react'
import { Text, type XAxisTickContentProps } from 'recharts'

/** `separated` puts a blank line above the row, for a value of another kind. */
type Row = { label: string; value: string; color?: string; strong?: boolean; separated?: boolean }

/** Tooltip body shared by all charts, rendered inside shadcn's <ChartTooltip content={...}>. */
export function TooltipBox({ title, rows }: { title: ReactNode; rows: Row[] }) {
  return (
    <div className="min-w-40 rounded-xl border bg-popover/95 px-3 py-2 backdrop-blur text-sm text-popover-foreground shadow-lg">
      <p className="mb-1 text-muted-foreground">{title}</p>
      {rows.map((row) => (
        <p
          key={row.label}
          className={`flex items-center justify-between gap-4 ${row.strong ? 'font-semibold' : ''} ${row.separated ? 'mt-[1lh]' : ''}`}
        >
          <span className="flex items-center gap-1.5">
            {row.color && <span aria-hidden className="size-2 rounded-full" style={{ background: row.color }} />}
            {row.label}
          </span>
          <span className="font-mono font-medium tabular-nums">{row.value}</span>
        </p>
      ))}
    </div>
  )
}

export const axisProps = {
  tickLine: false,
  axisLine: false,
  tick: { fontSize: 12 },
} as const

/** X-axis labels as the axis formats them, in red where `isWeekend` says a label names a Saturday or Sunday. */
export function weekendTick<T>(isWeekend: (value: T) => boolean) {
  return ({ payload, tickFormatter, index, ...props }: XAxisTickContentProps) => (
    <Text {...props} {...axisProps.tick} style={isWeekend(payload.value) ? { fill: 'var(--destructive)' } : undefined}>
      {tickFormatter ? tickFormatter(payload.value, index) : payload.value}
    </Text>
  )
}
