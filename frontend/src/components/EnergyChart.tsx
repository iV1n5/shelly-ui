import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'

import { ChartContainer, ChartTooltip } from '@/components/ui/chart'
import { useTouchTooltip } from '@/hooks/useTouchTooltip'
import type { AppConfig, EnergyResponse } from '@/lib/api'
import { channelChartConfig, channelColor } from '@/lib/channels'
import { kwhText, periodLabel, periodTitle } from '@/lib/format'

import { axisProps, TooltipBox } from './ChartTooltip'
import { EmptyState } from './Section'

export function EnergyChart({ data, config }: { data: EnergyResponse | null; config: AppConfig | null }) {
  const touch = useTouchTooltip()
  if (!data || !config) return <div className="h-80" />
  if (!data.rows.length) return <EmptyState>No history for this period yet.</EmptyState>

  const channels = config.channels
  const chartConfig = channelChartConfig(config)
  const rows = data.rows.map((row) => ({
    period: row.period,
    ...Object.fromEntries(Object.entries(row.kwh).map(([id, kwh]) => [`ch${id}`, kwh])),
  }))
  const totals = channels.map((c) => data.rows.reduce((sum, row) => sum + (row.kwh[String(c.id)] ?? 0), 0))
  const grandTotal = totals.reduce((a, b) => a + b, 0)
  // Hours hold far less energy than days or months: one more decimal for both.
  const digits = data.period === 'hour' ? 1 : 0

  return (
    <div className="flex flex-col gap-4">
      <dl className="flex flex-wrap gap-x-8 gap-y-2 px-4 sm:px-0">
        <Figure label="Total" value={kwhText(grandTotal, digits)} />
        {channels.map((c, i) => (
          <Figure key={c.id} label={c.name} value={kwhText(totals[i], digits)} color={channelColor(c.id, config)} />
        ))}
      </dl>
      <ChartContainer config={chartConfig} className="aspect-auto h-64 w-full" {...touch.containerProps}>
        <BarChart data={rows} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barCategoryGap="28%">
          <CartesianGrid vertical={false} strokeDasharray="3 4" />
          <XAxis dataKey="period" tickFormatter={periodLabel} minTickGap={16} {...axisProps} />
          <YAxis width={40} tickFormatter={(v: number) => v.toLocaleString('en-GB')} {...axisProps} />
          <ChartTooltip
            active={touch.active}
            cursor={{ fill: 'var(--muted)', opacity: 0.6 }}
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null
              const row = payload[0].payload as Record<string, number>
              const total = channels.reduce((sum, c) => sum + (row[`ch${c.id}`] ?? 0), 0)
              return (
                <TooltipBox
                  title={periodTitle(String(label))}
                  rows={[
                    ...channels.map((c) => ({
                      label: c.name,
                      value: kwhText(row[`ch${c.id}`] ?? 0, digits + 1),
                      color: `var(--color-ch${c.id})`,
                    })),
                    { label: 'Total', value: kwhText(total, digits + 1), strong: true },
                  ]}
                />
              )
            }}
          />
          {channels.map((channel, index) => (
            <Bar
              key={channel.id}
              dataKey={`ch${channel.id}`}
              stackId="energy"
              fill={`var(--color-ch${channel.id})`}
              radius={index === channels.length - 1 ? [5, 5, 0, 0] : 0}
              isAnimationActive={false}
            />
          ))}
        </BarChart>
      </ChartContainer>
    </div>
  )
}

function Figure({ label, value, color }: { label: string; value: string; color?: string }) {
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
