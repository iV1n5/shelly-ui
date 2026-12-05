import { Area, AreaChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from 'recharts'

import { ChartContainer, ChartTooltip } from '@/components/ui/chart'
import { useTouchTooltip } from '@/hooks/useTouchTooltip'
import type { AppConfig, PowerResponse } from '@/lib/api'
import { channelChartConfig } from '@/lib/channels'
import { dateTimeText, timeText, wattsText } from '@/lib/format'

import { axisProps, TooltipBox } from './ChartTooltip'
import { EmptyState } from './Section'

type Row = { ts: number; [key: string]: number | null }

const HEIGHT = 'h-64 sm:h-80'

export function PowerChart({ data, config }: { data: PowerResponse | null; config: AppConfig | null }) {
  const touch = useTouchTooltip()
  if (!data || !config) return <div className={HEIGHT} />
  const rows = mergeSeries(data)
  if (!rows.length) return <EmptyState>No data in this range.</EmptyState>

  const channels = config.channels
  const chartConfig = channelChartConfig(config)
  const span = data.to - data.from

  return (
    <ChartContainer config={chartConfig} className={`aspect-auto w-full ${HEIGHT}`} {...touch.containerProps}>
      <AreaChart data={rows} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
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
        />
        <YAxis
          width={64}
          tickFormatter={(w: number) => (w >= 1000 ? `${(w / 1000).toLocaleString('en-GB')} kW` : `${w} W`)}
          {...axisProps}
        />
        <ReferenceLine y={config.supply_limit_w} stroke="var(--destructive)" strokeOpacity={0.7} strokeDasharray="2 4" ifOverflow="hidden" />
        <ChartTooltip
          active={touch.active}
          content={({ active, payload, label }) => {
            if (!active || !payload?.length) return null
            const row = payload[0].payload as Row
            const total = channels.reduce((sum, c) => sum + (row[`ch${c.id}`] ?? 0), 0)
            return (
              <TooltipBox
                title={dateTimeText(Number(label))}
                rows={[
                  ...channels.map((c) => ({
                    label: c.name,
                    value: wattsText(row[`ch${c.id}`]),
                    color: `var(--color-ch${c.id})`,
                  })),
                  { label: 'Total', value: wattsText(total), strong: true },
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
              // Only the base layer draws an outline, so a peak keeps its own colour.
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
      </AreaChart>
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
