import { useMemo } from 'react'

import { ChargingSessions } from '@/components/ChargingSessions'
import { EnergyChart } from '@/components/EnergyChart'
import { LivePanel } from '@/components/LivePanel'
import { MinimumPower } from '@/components/MinimumPower'
import { PowerChart } from '@/components/PowerChart'
import { SectionCard } from '@/components/Section'
import { StatusLine } from '@/components/StatusLine'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { usePolling, useStoredState } from '@/hooks/usePolling'
import { api } from '@/lib/api'
import { isoDay } from '@/lib/format'

const POWER_RANGES = {
  '1h': { label: '1 h', seconds: 3600 },
  '6h': { label: '6 h', seconds: 6 * 3600 },
  '24h': { label: '24 h', seconds: 86400 },
  '7d': { label: '7 d', seconds: 7 * 86400 },
  '30d': { label: '30 d', seconds: 30 * 86400 },
} as const
type PowerRange = keyof typeof POWER_RANGES

const ENERGY_RANGES = {
  '7d': { label: '7 days', period: 'day', days: 7 },
  '30d': { label: '30 days', period: 'day', days: 30 },
  '90d': { label: '90 days', period: 'day', days: 90 },
  '12m': { label: '12 months', period: 'month', days: 0 },
} as const
type EnergyRange = keyof typeof ENERGY_RANGES

function energyWindow(range: EnergyRange): { period: 'day' | 'month'; from: string; to: string } {
  const today = new Date()
  const spec = ENERGY_RANGES[range]
  if (spec.period === 'month') {
    return { period: 'month', from: isoDay(new Date(today.getFullYear(), today.getMonth() - 11, 1)), to: isoDay(today) }
  }
  const from = new Date(today)
  from.setDate(today.getDate() - spec.days + 1)
  return { period: 'day', from: isoDay(from), to: isoDay(today) }
}

export default function App() {
  const [powerRange, setPowerRange] = useStoredState<PowerRange>('power-range', '24h', Object.keys(POWER_RANGES) as PowerRange[])
  const [energyRange, setEnergyRange] = useStoredState<EnergyRange>('energy-range', '30d', Object.keys(ENERGY_RANGES) as EnergyRange[])

  const config = usePolling(api.config, 10 * 60_000)
  const live = usePolling(api.live, 5_000)

  const powerSpan = POWER_RANGES[powerRange].seconds
  const shortRange = powerSpan <= 6 * 3600
  const power = usePolling(
    () => {
      const now = Math.floor(Date.now() / 1000)
      return api.power(now - powerSpan, now)
    },
    shortRange ? 15_000 : 300_000,
    [powerRange],
  )

  const window = useMemo(() => energyWindow(energyRange), [energyRange])
  const energy = usePolling(() => api.energy(window.period, window.from, window.to), 600_000, [energyRange])
  const sessions = usePolling(() => api.sessions(90), 600_000)
  const minimum = usePolling(() => api.minimum(7), 600_000)

  const hasCar = config.data?.car_channel != null

  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col gap-4 px-4 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] sm:gap-6 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-2">
        <h1 className="text-xl font-semibold tracking-tight">Home energy</h1>
        <StatusLine live={live.data} fetchError={live.error} />
      </header>

      <LivePanel live={live.data} config={config.data} />

      <SectionCard
        title="Power"
        action={
          <RangeToggle label="Power chart range" value={powerRange} options={POWER_RANGES} onChange={setPowerRange} />
        }
      >
        <PowerChart data={power.data} config={config.data} />
      </SectionCard>

      <SectionCard
        title="Energy"
        action={
          <RangeToggle label="Energy chart period" value={energyRange} options={ENERGY_RANGES} onChange={setEnergyRange} />
        }
      >
        <EnergyChart data={energy.data} config={config.data} />
      </SectionCard>

      <div className="grid gap-4 sm:gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <SectionCard title="Minimum power, 7 days">
          <MinimumPower data={minimum.data} />
        </SectionCard>
        {hasCar && (
          <SectionCard title="Car charging">
            <ChargingSessions data={sessions.data} />
          </SectionCard>
        )}
      </div>
    </div>
  )
}

function RangeToggle<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: Record<T, { label: string }>
  onChange: (value: T) => void
}) {
  return (
    <ToggleGroup
      type="single"
      aria-label={label}
      value={value}
      onValueChange={(next) => next && onChange(next as T)}
      variant="outline"
      size="sm"
      className="max-w-full overflow-x-auto"
    >
      {(Object.keys(options) as T[]).map((key) => (
        <ToggleGroupItem key={key} value={key} className="px-3">
          {options[key].label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
