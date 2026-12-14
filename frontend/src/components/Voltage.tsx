import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, XAxis, YAxis } from 'recharts'

import { ChartContainer, ChartTooltip, type ChartConfig } from '@/components/ui/chart'
import { useTouchTooltip } from '@/hooks/useTouchTooltip'
import type { AppConfig, LiveResponse, VoltageResponse } from '@/lib/api'
import { dateTimeText, isWeekendTime, numberText, timeText, voltText, wattsText } from '@/lib/format'
import { cn } from '@/lib/utils'

import { axisProps, TooltipBox, weekendTick } from './ChartTooltip'
import { EmptyState } from './Section'

const chartConfig = { voltage: { label: 'Voltage', color: 'var(--foreground)' } } satisfies ChartConfig

const HEIGHT = 'h-56 sm:h-64'

type Row = { ts: number; avg: number; range: [number, number] }

type Props = { data: VoltageResponse | null; live: LiveResponse | null; config: AppConfig | null }

/** Voltage now on the left, the extremes of the chosen range on the right, then its history. */
export function VoltageChart({ data, live, config }: Props) {
  const rows: Row[] = (data?.points ?? []).flatMap((p) =>
    p.avg == null ? [] : [{ ts: p.ts, avg: p.avg, range: [p.min ?? p.avg, p.max ?? p.avg] }],
  )
  const lowest = rows.length ? Math.min(...rows.map((r) => r.range[0])) : null
  const highest = rows.length ? Math.max(...rows.map((r) => r.range[1])) : null

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end justify-between gap-6 px-4 sm:px-0">
        <VoltageNow live={live} config={config} />
        {lowest != null && highest != null && (
          <dl className="ml-auto flex gap-6 text-right text-muted-foreground">
            <Extreme label="Min" volts={lowest} />
            <Extreme label="Max" volts={highest} />
          </dl>
        )}
      </div>
      {!data || !config ? (
        <div className={HEIGHT} />
      ) : lowest != null && highest != null ? (
        <History data={data} config={config} rows={rows} axis={voltageAxis(lowest, highest)} />
      ) : (
        <EmptyState>No data in this range.</EmptyState>
      )}
    </div>
  )
}

/** Voltage measured now, and the power the supply allows at that voltage. */
function VoltageNow({ live, config }: { live: LiveResponse | null; config: AppConfig | null }) {
  if (!live || !config) return null
  const online = live.online && live.voltage != null

  return (
    <div>
      <p
        className={cn(
          'text-4xl font-semibold tracking-tight tabular-nums',
          !online && 'text-muted-foreground',
          !live.online && 'text-destructive',
        )}
      >
        {online ? voltText(live.voltage) : live.online ? '–' : 'Offline'}
      </p>
      {online && (
        <p className="mt-1 text-sm text-muted-foreground">
          {wattsText(live.supply_limit_w)} at {numberText(config.supply_limit_a)} A
        </p>
      )}
    </div>
  )
}

/** Lowest or highest voltage of the range, kept quieter than the reading now. */
function Extreme({ label, volts }: { label: string; volts: number }) {
  return (
    <div>
      <dt className="text-sm">{label}</dt>
      <dd className="text-base font-medium tabular-nums">{voltText(volts)}</dd>
    </div>
  )
}

function History({
  data,
  config,
  rows,
  axis,
}: {
  data: VoltageResponse
  config: AppConfig
  rows: Row[]
  axis: number[]
}) {
  const touch = useTouchTooltip()
  const span = data.to - data.from
  // Live samples are single readings; minute buckets also have a min-max band.
  const bucketed = data.resolution_s > 5

  return (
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
          tick={weekendTick((ts: number) => isWeekendTime(ts, span))}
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
  )
}

/** Round ticks around the data: 2 V or 5 V apart normally, wider after a sag. */
function voltageAxis(lowest: number, highest: number): number[] {
  const step = [1, 2, 5, 10, 20, 50, 100].find((s) => (highest - lowest + 1) / s <= 6) ?? 100
  const first = Math.floor((lowest - 0.5) / step) * step
  const last = Math.ceil((highest + 0.5) / step) * step
  return Array.from({ length: Math.round((last - first) / step) + 1 }, (_, i) => first + i * step)
}
