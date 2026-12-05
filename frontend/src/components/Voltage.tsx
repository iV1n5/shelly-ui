import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, XAxis, YAxis } from 'recharts'

import { ChartContainer, ChartTooltip, type ChartConfig } from '@/components/ui/chart'
import { useTouchTooltip } from '@/hooks/useTouchTooltip'
import type { AppConfig, LiveResponse, VoltageResponse } from '@/lib/api'
import { dateTimeText, numberText, timeText, voltText, wattsText } from '@/lib/format'
import { cn } from '@/lib/utils'

import { axisProps, TooltipBox } from './ChartTooltip'
import { EmptyState, Figure } from './Section'

const chartConfig = { voltage: { label: 'Voltage', color: 'var(--foreground)' } } satisfies ChartConfig

const HEIGHT = 'h-56 sm:h-64'

type Row = { ts: number; avg: number; range: [number, number] }

/** Voltage measured now, and the power the supply allows at that voltage. */
export function VoltageNow({ live, config }: { live: LiveResponse | null; config: AppConfig | null }) {
  if (!live || !config) return null
  const online = live.online && live.voltage != null

  return (
    <div className="px-4 sm:px-0">
      <p className={cn('text-5xl font-semibold tracking-tight tabular-nums', !online && 'text-muted-foreground')}>
        {online ? voltText(live.voltage) : '–'}
      </p>
      {online && (
        <p className="mt-1 text-sm text-muted-foreground">
          {wattsText(live.supply_limit_w)} at {numberText(config.supply_limit_a)} A
        </p>
      )}
    </div>
  )
}

export function VoltageChart({ data, config }: { data: VoltageResponse | null; config: AppConfig | null }) {
  const touch = useTouchTooltip()
  if (!data || !config) return <div className={HEIGHT} />
  const rows: Row[] = data.points.flatMap((p) =>
    p.avg == null ? [] : [{ ts: p.ts, avg: p.avg, range: [p.min ?? p.avg, p.max ?? p.avg] }],
  )
  if (!rows.length) return <EmptyState>No data in this range.</EmptyState>

  const span = data.to - data.from
  // Live samples are single readings; minute buckets also have a min-max band.
  const bucketed = data.resolution_s > 5
  const lowest = Math.min(...rows.map((r) => r.range[0]))
  const highest = Math.max(...rows.map((r) => r.range[1]))
  const axis = voltageAxis(lowest, highest)

  return (
    <div className="flex flex-col gap-4">
      <dl className="flex flex-wrap gap-x-8 gap-y-2 px-4 sm:px-0">
        <Figure label="Min" value={voltText(lowest)} />
        <Figure label="Max" value={voltText(highest)} />
      </dl>
      <ChartContainer config={chartConfig} className={`aspect-auto w-full ${HEIGHT}`} {...touch.containerProps}>
        <ComposedChart data={rows} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} strokeDasharray="3 4" />
          <XAxis
            dataKey="ts"
            type="number"
            scale="time"
            domain={[data.from, data.to]}
            tickFormatter={(ts: number) => timeText(ts, span)}
            minTickGap={48}
            {...axisProps}
          />
          <YAxis
            width={52}
            domain={[axis[0], axis[axis.length - 1]]}
            ticks={axis}
            tickFormatter={(v: number) => `${v} V`}
            {...axisProps}
          />
          <ReferenceLine
            y={config.nominal_voltage_v}
            stroke="var(--muted-foreground)"
            strokeOpacity={0.6}
            strokeDasharray="2 4"
            ifOverflow="hidden"
          />
          <ChartTooltip
            active={touch.active}
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null
              const row = payload[0].payload as Row
              const readings = bucketed
                ? [
                    { label: 'Max', value: voltText(row.range[1]) },
                    { label: 'Average', value: voltText(row.avg) },
                    { label: 'Min', value: voltText(row.range[0]) },
                  ]
                : [{ label: 'Voltage', value: voltText(row.avg) }]
              return (
                <TooltipBox
                  title={dateTimeText(Number(label))}
                  rows={[
                    ...readings,
                    { label: 'Limit', value: wattsText(config.supply_limit_a * row.avg), strong: true, separated: true },
                  ]}
                />
              )
            }}
          />
          {bucketed && (
            <Area
              dataKey="range"
              stroke="none"
              fill="var(--color-voltage)"
              fillOpacity={0.12}
              activeDot={false}
              isAnimationActive={false}
            />
          )}
          <Line
            dataKey="avg"
            stroke="var(--color-voltage)"
            strokeWidth={1.5}
            dot={false}
            activeDot={touch.active !== false}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ChartContainer>
    </div>
  )
}

/** Round ticks around the data: 2 V or 5 V apart normally, wider after a sag. */
function voltageAxis(lowest: number, highest: number): number[] {
  const step = [1, 2, 5, 10, 20, 50, 100].find((s) => (highest - lowest + 1) / s <= 6) ?? 100
  const first = Math.floor((lowest - 0.5) / step) * step
  const last = Math.ceil((highest + 0.5) / step) * step
  return Array.from({ length: Math.round((last - first) / step) + 1 }, (_, i) => first + i * step)
}
