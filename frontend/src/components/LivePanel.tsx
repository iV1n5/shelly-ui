import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import type { AppConfig, LiveResponse } from '@/lib/api'
import { channelColor } from '@/lib/channels'
import { formatWatts, kwhText, numberText, wattsText } from '@/lib/format'
import { cn } from '@/lib/utils'

type Props = { live: LiveResponse | null; config: AppConfig | null }

/** Placeholder shown instead of a reading when the device is offline. */
const NO_READING = '–'

// Colour stops as shares of the supply limit, so they follow it as the voltage moves.
// At 25 A and 230 V (5.75 kW): green up to 3.0 kW, the car's amber at 4.4 kW, red at the limit.
const GREEN_UNTIL_SHARE = 3.0 / 5.75
const WARNING_SHARE = 4.4 / 5.75

/** Breaker ratings of the house circuits, marked on the capacity bar next to the supply limit. */
const CIRCUIT_RATINGS_A = [10, 15]

/**
 * Colour of the total reading: green up to GREEN_UNTIL_SHARE of the supply
 * limit, then a ramp to the car's amber at WARNING_SHARE and to red at the
 * limit. Mixed in OKLCH; the fixed amber stop keeps the middle bright.
 */
function loadColor(watts: number, limitW: number): string {
  const share = Math.min(1, Math.max(0, watts / limitW))
  const blend = (from: string, to: string, t: number) =>
    `color-mix(in oklch, ${to} ${Math.round(t * 100)}%, ${from})`
  if (share <= GREEN_UNTIL_SHARE) return 'var(--success)'
  if (share <= WARNING_SHARE) {
    return blend('var(--success)', 'var(--warning)', (share - GREEN_UNTIL_SHARE) / (WARNING_SHARE - GREEN_UNTIL_SHARE))
  }
  return blend('var(--warning)', 'var(--destructive)', (share - WARNING_SHARE) / (1 - WARNING_SHARE))
}

export function LivePanel({ live, config }: Props) {
  const online = live?.online ?? false
  // A reply that says the device is offline, as opposed to no reply yet.
  const offline = live !== null && !live.online
  const total = formatWatts(online && live ? live.total_power_w : null)
  const color = online && live ? loadColor(live.total_power_w, live.supply_limit_w) : undefined

  return (
    <section aria-label="Live consumption" className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <Card className="gap-6 max-lg:col-span-full">
        <CardHeader>
          <CardTitle
            className={cn(
              'text-6xl font-semibold tracking-tight tabular-nums transition-colors duration-700 sm:text-7xl',
              !online && 'text-muted-foreground',
              offline && 'text-destructive',
            )}
            style={{ color }}
            aria-live="polite"
          >
            {online ? `${total.value} ${total.unit}` : offline ? 'Offline' : NO_READING}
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

/** Live load as a stacked bar against the circuit ratings and the supply limit of the meter. */
function CapacityBar({ live, config }: { live: LiveResponse; config: AppConfig }) {
  const limit = live.supply_limit_w
  const scaleMax = Math.max(limit * 1.12, live.total_power_w * 1.05)
  const share = live.total_power_w / limit
  const percent = (watts: number) => `${Math.min(100, (watts / scaleMax) * 100)}%`
  const warning = share >= 0.9

  // All at the voltage measured now, like the limit itself.
  const marks = [...CIRCUIT_RATINGS_A.filter((amps) => amps < config.supply_limit_a), config.supply_limit_a].map((amps) => ({
    amps,
    watts: (limit * amps) / config.supply_limit_a,
    isLimit: amps === config.supply_limit_a,
  }))

  return (
    <div className="flex flex-col gap-2">
      <MarkLabels marks={marks.map(({ amps, watts }) => ({ left: percent(watts), text: `${numberText(amps)} A` }))} />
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
        {marks.map(({ amps, watts, isLimit }) => (
          <div
            key={amps}
            aria-hidden
            className={cn(
              'absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 rounded-full',
              isLimit ? 'bg-destructive' : 'bg-muted-foreground',
            )}
            style={{ left: percent(watts) }}
          />
        ))}
      </div>
      <div className="relative">
        <MarkLabels marks={marks.map(({ watts }) => ({ left: percent(watts), text: `${numberText(watts / 1000, 1)} kW` }))} />
        <span className={cn('absolute top-0 left-0 text-xs', warning ? 'text-destructive' : 'text-muted-foreground')}>
          {Math.round(share * 100)}%
        </span>
      </div>
      {warning && (
        <div className="text-sm font-medium text-destructive">
          {share > 1 ? 'Over the meter limit: it may trip' : `Close to the meter limit: ${wattsText(limit - live.total_power_w)} left`}
        </div>
      )}
    </div>
  )
}

/** A row of labels, each centred on its mark of the capacity bar. */
function MarkLabels({ marks }: { marks: { left: string; text: string }[] }) {
  return (
    <div className="relative h-4 text-xs text-muted-foreground tabular-nums">
      {marks.map(({ left, text }) => (
        <span key={text} className="absolute top-0 -translate-x-1/2 whitespace-nowrap" style={{ left }}>
          {text}
        </span>
      ))}
    </div>
  )
}
