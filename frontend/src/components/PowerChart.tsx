import { Area, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from 'recharts'

import { ChartContainer, ChartTooltip } from '@/components/ui/chart'
import { useTouchTooltip } from '@/hooks/useTouchTooltip'
import type { AppConfig, PowerResponse } from '@/lib/api'
import { channelChartConfig } from '@/lib/channels'
import { dateTimeText, isWeekendTime, timeText, wattsText } from '@/lib/format'

import { axisProps, TooltipBox, weekendTick } from './ChartTooltip'
import { EmptyState } from './Section'

type Row = { ts: number; [key: string]: number | null }

const HEIGHT = 'h-64 sm:h-80'

// The limit line joins the chart once the load reaches this share of it; below
// that it would only squash the curves.
const NEAR_LIMIT_SHARE = 0.75

// The car is outlined only above this load: an idle wallbox draws a few watts,
// and its outline would cover the one of the apartment.
const CAR_OUTLINE_MIN_W = 50

/** `limitW` (the limit now) stands in where there is no voltage history. */
type Props = { data: PowerResponse | null; config: AppConfig | null; limitW: number | undefined }

export function PowerChart({ data, config, limitW }: Props) {
  const touch = useTouchTooltip()
  if (!data || !config) return <div className={HEIGHT} />
  const rows = withCarOutline(withLimit(mergeSeries(data), data.limit ?? [], limitW), config)
  if (!rows.length) return <EmptyState>No data in this range.</EmptyState>

  const channels = config.channels
  const chartConfig = channelChartConfig(config)
  const span = data.to - data.from
  const total = (row: Row) => channels.reduce((sum, c) => sum + (row[`ch${c.id}`] ?? 0), 0)
  const peak = Math.max(...rows.map(total))
  const limits = rows.flatMap((row) => (row.limit == null ? [] : [row.limit]))
  const nearLimit = limits.length > 0 && peak >= NEAR_LIMIT_SHARE * Math.min(...limits)
  const ticks = powerTicks(nearLimit ? Math.max(peak, ...limits) : peak)

  return (
    <ChartContainer config={chartConfig} className={`aspect-auto w-full ${HEIGHT}`} {...touch.containerProps}>
      <ComposedChart data={rows} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
        <defs>
          {channels.map((c) => (
            <linearGradient key={c.id} id={`power-fill-${c.id}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={`var(--color-ch${c.id})`} stopOpacity={0.55} />
              <stop offset="100%" stopColor={`var(--color-ch${c.id})`} stopOpacity={0.05} />
            </linearGradient>
          ))}
        </defs>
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
          width={64}
          domain={[0, ticks[ticks.length - 1]]}
          ticks={ticks}
          // Fixed to the load, so the limit line stays out until the load comes near it.
          allowDataOverflow
          tickFormatter={(w: number) => (w >= 1000 ? `${(w / 1000).toLocaleString('en-GB')} kW` : `${w} W`)}
          {...axisProps}
        />
        <ChartTooltip
          active={touch.active}
          content={({ active, payload, label }) => {
            if (!active || !payload?.length) return null
            const row = payload[0].payload as Row
            return (
              <TooltipBox
                title={dateTimeText(Number(label))}
                rows={[
                  ...channels.map((c) => ({
                    label: c.name,
                    value: wattsText(row[`ch${c.id}`]),
                    color: `var(--color-ch${c.id})`,
                  })),
                  { label: 'Total', value: wattsText(total(row)), strong: true },
                  ...(row.limit == null ? [] : [{ label: 'Limit', value: wattsText(row.limit), separated: true }]),
                ]}
              />
            )
          }}
        />
        {channels.map((channel) => {
          const isCar = channel.id === config.car_channel
          return (
            <Area
              key={channel.id}
              dataKey={`ch${channel.id}`}
              stackId="power"
              type="monotone"
              // The car's outline is a line of its own, below.
              stroke={`var(--color-ch${channel.id})`}
              strokeOpacity={isCar ? 0 : 1}
              fill={`url(#power-fill-${channel.id})`}
              fillOpacity={1}
              strokeWidth={1.75}
              activeDot={touch.active !== false}
              isAnimationActive={false}
            />
          )
        })}
        {config.car_channel != null && (
          <Line
            dataKey="carOutline"
            type="monotone"
            stroke={`var(--color-ch${config.car_channel})`}
            strokeWidth={1.75}
            dot={false}
            activeDot={false}
            isAnimationActive={false}
          />
        )}
        <Line
          dataKey="limit"
          stroke="var(--destructive)"
          strokeOpacity={0.7}
          strokeDasharray="2 4"
          strokeWidth={1}
          dot={false}
          activeDot={false}
          isAnimationActive={false}
        />
      </ComposedChart>
    </ChartContainer>
  )
}

function mergeSeries(data: PowerResponse): Row[] {
  const byTs = new Map<number, Row>()
  for (const [channel, points] of Object.entries(data.series)) {
    for (const point of points) {
      const row = byTs.get(point.ts) ?? { ts: point.ts }
      row[`ch${channel}`] = point.avg
      byTs.set(point.ts, row)
    }
  }
  return [...byTs.values()].sort((a, b) => a.ts - b.ts)
}

/** Adds the supply limit to every row, interpolated from the coarser limit series. */
function withLimit(rows: Row[], limit: PowerResponse['limit'], fallbackW: number | undefined): Row[] {
  let i = 0
  for (const row of rows) {
    while (i < limit.length - 1 && limit[i + 1].ts <= row.ts) i++
    const [a, b] = [limit[i], limit[i + 1]]
    if (!a) row.limit = fallbackW ?? null
    else if (!b || row.ts <= a.ts) row.limit = a.w
    else row.limit = a.w + ((b.w - a.w) * (row.ts - a.ts)) / (b.ts - a.ts)
  }
  return rows
}

/** Adds the top edge of the car's area while it draws power, with the points just before and after for the sides. */
function withCarOutline(rows: Row[], config: AppConfig): Row[] {
  const car = config.channels.findIndex((c) => c.id === config.car_channel)
  if (car < 0) return rows
  const stack = config.channels.slice(0, car + 1).map((c) => `ch${c.id}`)
  const charging = rows.map((row) => (row[`ch${config.car_channel}`] ?? 0) > CAR_OUTLINE_MIN_W)
  rows.forEach((row, i) => {
    const outlined = charging[i - 1] || charging[i] || charging[i + 1]
    row.carOutline = outlined ? stack.reduce((sum, key) => sum + (row[key] ?? 0), 0) : null
  })
  return rows
}

/** Round ticks from zero to just above `top`: four or five steps of 1, 2, 2.5 or 5 × 10ⁿ W. */
function powerTicks(top: number): number[] {
  const max = Math.max(top, 100) * 1.05
  const magnitude = 10 ** Math.floor(Math.log10(max / 4))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= max / 4) ?? 10 * magnitude
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step)
}
