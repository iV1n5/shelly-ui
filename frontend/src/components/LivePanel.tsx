import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import type { AppConfig, LiveResponse } from '@/lib/api'
import { channelColor } from '@/lib/channels'
import { formatWatts, kwhText, wattsText } from '@/lib/format'
import { cn } from '@/lib/utils'

type Props = { live: LiveResponse | null; config: AppConfig | null }

export function LivePanel({ live, config }: Props) {
  const total = formatWatts(live ? live.total_power_w : null)
  const stale = live ? !live.online : true

  return (
    <section aria-label="Live consumption" className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <Card className="gap-6 max-lg:col-span-full">
        <CardHeader>
          <CardTitle
            className={cn('text-6xl font-semibold tracking-tight tabular-nums sm:text-7xl', stale && 'opacity-40')}
            aria-live="polite"
          >
            {total.value}
            <span className="ml-1.5 text-2xl font-medium text-muted-foreground sm:text-3xl">{total.unit}</span>
          </CardTitle>
        </CardHeader>
        <CardContent>{config && live && <CapacityBar live={live} config={config} />}</CardContent>
      </Card>

      <div className="grid grid-cols-2 gap-4 max-lg:col-span-full lg:contents">
        {live?.channels.map((channel) => (
          <Card key={channel.id} className="justify-between gap-4">
            <CardHeader>
              <CardDescription className="flex items-center gap-2">
                <span aria-hidden className="size-2 rounded-full" style={{ background: channelColor(channel.id, config) }} />
                {channel.name}
              </CardDescription>
              <CardTitle className="text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl">
                {wattsText(channel.reading?.act_power)}
              </CardTitle>
            </CardHeader>
            <CardFooter className="text-sm text-muted-foreground">today {kwhText(channel.today_kwh)}</CardFooter>
          </Card>
        ))}
      </div>
    </section>
  )
}

/** Live load as a stacked bar against the supply limit of the meter. */
function CapacityBar({ live, config }: { live: LiveResponse; config: AppConfig }) {
  const limit = config.supply_limit_w
  const scaleMax = Math.max(limit * 1.12, live.total_power_w * 1.05)
  const share = live.total_power_w / limit
  const percent = (watts: number) => `${Math.min(100, (watts / scaleMax) * 100)}%`
  const warning = share >= 0.9

  let message = `${Math.round(share * 100)}% of available power`
  if (warning) message = `Close to the meter limit: ${wattsText(Math.max(0, limit - live.total_power_w))} left`
  if (share > 1) message = 'Over the meter limit: it may trip'

  return (
    <div className="flex flex-col gap-2.5">
      <div
        className="relative h-2 rounded-full bg-muted"
        role="meter"
        aria-label="Power compared with the meter limit"
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.round(live.total_power_w)}
      >
        <div
          className="absolute inset-y-0 left-0 flex gap-0.5 overflow-hidden rounded-full transition-[width] duration-700"
          style={{ width: percent(live.total_power_w) }}
        >
          {live.channels.map((channel) => {
            const watts = Math.max(0, channel.reading?.act_power ?? 0)
            return watts > 0 ? (
              <div
                key={channel.id}
                title={`${channel.name}: ${wattsText(watts)}`}
                className="h-full min-w-1.5 rounded-full"
                style={{ flexGrow: watts, background: channelColor(channel.id, config) }}
              />
            ) : null
          })}
        </div>
        <div
          aria-hidden
          className="absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 rounded-full bg-destructive"
          style={{ left: percent(limit) }}
        />
      </div>
      <div className="flex flex-wrap justify-between gap-2 text-sm">
        <span className={warning ? 'font-medium text-destructive' : 'text-muted-foreground'}>{message}</span>
        <span className="text-muted-foreground">limit {wattsText(limit)}</span>
      </div>
    </div>
  )
}
