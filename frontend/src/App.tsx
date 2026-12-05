import { ChargingSessions } from '@/components/ChargingSessions'
import { EnergyChart } from '@/components/EnergyChart'
import { LivePanel } from '@/components/LivePanel'
import { MinimumPower } from '@/components/MinimumPower'
import { PowerChart } from '@/components/PowerChart'
import { SectionCard } from '@/components/Section'
import { StatusLine } from '@/components/StatusLine'
import { VoltageChart, VoltageNow } from '@/components/Voltage'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { usePolling, useStoredState } from '@/hooks/usePolling'
import { api } from '@/lib/api'
import { isoDay } from '@/lib/format'

/** Time ranges of the power and voltage charts. */
const POWER_RANGES = {
  '1h': { label: '1 h', seconds: 3600 },
  '6h': { label: '6 h', seconds: 6 * 3600 },
  '24h': { label: '24 h', seconds: 86400 },
  '7d': { label: '7 d', seconds: 7 * 86400 },
  '30d': { label: '30 d', seconds: 30 * 86400 },
} as const
type PowerRange = keyof typeof POWER_RANGES

const ENERGY_RANGES = {
  '1d': { label: '1 d', period: 'hour', days: 1 },
  '7d': { label: '7 d', period: 'day', days: 7 },
  '30d': { label: '30 d', period: 'day', days: 30 },
  '90d': { label: '90 d', period: 'day', days: 90 },
  '12m': { label: '1 y', period: 'month', days: 0 },
} as const
type EnergyRange = keyof typeof ENERGY_RANGES

function fetchEnergy(range: EnergyRange) {
  const today = new Date()
  const spec = ENERGY_RANGES[range]
  if (spec.period === 'hour') return api.energyHours(spec.days * 24)
  if (spec.period === 'month') {
    return api.energy('month', isoDay(new Date(today.getFullYear(), today.getMonth() - 11, 1)), isoDay(today))
  }
  const from = new Date(today)
  from.setDate(today.getDate() - spec.days + 1)
  return api.energy('day', isoDay(from), isoDay(today))
}

export default function App() {
  const [powerRange, setPowerRange] = useStoredState<PowerRange>('power-range', '24h', Object.keys(POWER_RANGES) as PowerRange[])
  const [energyRange, setEnergyRange] = useStoredState<EnergyRange>('energy-range', '30d', Object.keys(ENERGY_RANGES) as EnergyRange[])
  const [voltageRange, setVoltageRange] = useStoredState<PowerRange>('voltage-range', '24h', Object.keys(POWER_RANGES) as PowerRange[])

  const config = usePolling(api.config, 10 * 60_000)
  const live = usePolling(api.live, 5_000)

  const power = usePolling(() => api.power(...lastSeconds(powerRange)), refreshMs(powerRange), [powerRange])
  const voltage = usePolling(() => api.voltage(...lastSeconds(voltageRange)), refreshMs(voltageRange), [voltageRange])
  // The supply's current at the voltage measured now; nominal voltage until the first reading.
  const limitW = live.data?.supply_limit_w ?? (config.data && config.data.supply_limit_a * config.data.nominal_voltage_v)

  const hourlyEnergy = ENERGY_RANGES[energyRange].period === 'hour'
  const energy = usePolling(() => fetchEnergy(energyRange), hourlyEnergy ? 60_000 : 600_000, [energyRange])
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
        <PowerChart data={power.data} config={config.data} limitW={limitW ?? undefined} />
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

      <div className="grid gap-4 sm:gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <SectionCard title="Voltage">
          <VoltageNow live={live.data} config={config.data} />
        </SectionCard>
        <SectionCard
          title="Voltage history"
          action={
            <RangeToggle label="Voltage chart range" value={voltageRange} options={POWER_RANGES} onChange={setVoltageRange} />
          }
        >
          <VoltageChart data={voltage.data} config={config.data} />
        </SectionCard>
      </div>
    </div>
  )
}

/** `from` and `to` of a chart range ending now, in Unix seconds. */
function lastSeconds(range: PowerRange): [number, number] {
  const now = Math.floor(Date.now() / 1000)
  return [now - POWER_RANGES[range].seconds, now]
}

/** Short ranges come from the 5 s samples and move quickly; longer ones from minute history. */
const refreshMs = (range: PowerRange) => (POWER_RANGES[range].seconds <= 6 * 3600 ? 15_000 : 300_000)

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
