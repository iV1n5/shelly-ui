import { Bar, BarChart } from 'recharts'

import { ChartContainer, ChartTooltip, type ChartConfig } from '@/components/ui/chart'
import { useTouchTooltip } from '@/hooks/useTouchTooltip'
import type { MinimumResponse } from '@/lib/api'
import { dateTimeText, dayLabel, kwhText, wattsText } from '@/lib/format'

import { TooltipBox } from './ChartTooltip'
import { EmptyState } from './Section'

const chartConfig = { watts: { label: 'Minimum', color: 'var(--chart-1)' } } satisfies ChartConfig

export function MinimumPower({ data }: { data: MinimumResponse | null }) {
  const touch = useTouchTooltip()
  if (!data) return null
  if (data.watts == null || data.ts == null) return <EmptyState>No history yet.</EmptyState>

  return (
    <div className="flex flex-col gap-3 px-4 sm:px-0">
      <div>
        <p className="text-5xl font-semibold tracking-tight tabular-nums">{wattsText(data.watts)}</p>
        <p className="mt-1 flex flex-wrap gap-x-4 text-sm text-muted-foreground">
          <span>{dateTimeText(data.ts)}</span>
          <span>≈ {kwhText(data.yearly_kwh, 0)} / year</span>
        </p>
      </div>
      <ChartContainer config={chartConfig} className="aspect-auto h-20 w-full" {...touch.containerProps}>
        <BarChart data={data.daily} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
          <ChartTooltip
            active={touch.active}
            cursor={{ fill: 'var(--muted)', opacity: 0.6 }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null
              const day = payload[0].payload as MinimumResponse['daily'][number]
              return <TooltipBox title={dayLabel(day.day)} rows={[{ label: 'Minimum', value: wattsText(day.watts) }]} />
            }}
          />
          <Bar dataKey="watts" fill="var(--color-watts)" fillOpacity={0.6} radius={[3, 3, 3, 3]} isAnimationActive={false} />
        </BarChart>
      </ChartContainer>
    </div>
  )
}
