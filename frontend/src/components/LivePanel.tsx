import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import type { AppConfig, LiveResponse } from '@/lib/api'
import { channelColor } from '@/lib/channels'
import { formatWatts, kwhText, wattsText } from '@/lib/format'
import { cn } from '@/lib/utils'

type Props = { live: LiveResponse | null; config: AppConfig | null }

/** Placeholder shown instead of a reading when the device is offline. */
const NO_READING = '–'

/**
 * Colour of the total reading, in bands of the supply limit: green up to 50 %,
 * amber from 60 % to 80 %, red from 90 %, with short blends in between.
 * Bands rather than one continuous ramp: a green-to-red mix spends a long
 * stretch in muddy olive and brown tones.
 */
function loadColor(watts: number, limitW: number): string {
  const share = watts / limitW
  const blend = (from: string, to: string, t: number) =>
    `color-mix(in oklch, ${to} ${Math.round(Math.min(1, Math.max(0, t)) * 100)}%, ${from})`
  if (share < 0.5) return 'var(--success)'
  if (share < 0.6) return blend('var(--success)', 'var(--warning)', (share - 0.5) / 0.1)
  if (share < 0.8) return 'var(--warning)'
  if (share < 0.9) return blend('var(--warning)', 'var(--destructive)', (share - 0.8) / 0.1)
  return 'var(--destructive)'
}

export function LivePanel({ live, config }: Props) {
  const online = live?.online ?? false
  const total = formatWatts(online && live ? live.total_power_w : null)
  const color = online && live && config ? loadColor(live.total_power_w, config.supply_limit_w) : undefined

  return (
    <section aria-label="Live consumption" className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <Card className="gap-6 max-lg:col-span-full">
        <CardHeader>
          <CardTitle
            className={cn(
              'text-6xl font-semibold tracking-tight tabular-nums transition-colors duration-700 sm:text-7xl',
              !online && 'text-muted-foreground',
            )}
            style={{ color }}
            aria-live="polite"
          >
            {online ? total.value : NO_READING}
            {online && <span className="ml-1.5 text-2xl font-medium text-muted-foreground sm:text-3xl">{total.unit}</span>}
          </CardTitle>
        </CardHeader>
        <CardContent>{config && live && online && <CapacityBar live={live} config={config} />}</CardContent>
      </Card>

      <div className="grid grid-cols-2 gap-4 max-lg:col-span-full lg:contents">
        {live?.channels.map((channel) => (
          <Card key={channel.id} className="justify-between gap-4">
            <CardHeader>
              <CardDescription className="flex items-center gap-2">
                <span aria-hidden className="size-2 rounded-full" style={{ background: channelColor(channel.id, config) }} />
                {channel.name}
              </CardDescription>
              <CardTitle
                className={cn('text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl', !online && 'text-muted-foreground')}
              >
                {online ? wattsText(channel.reading?.act_power) : NO_READING}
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
