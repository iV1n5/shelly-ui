// Types and fetchers for the backend API (see backend/shelly_monitor/api.py).

export type ChannelConfig = { id: number; name: string }

export type AppConfig = {
  channels: ChannelConfig[]
  car_channel: number | null
  timezone: string
  poll_interval_s: number
  supply_limit_a: number
  nominal_voltage_v: number
}

export type Reading = {
  channel: number
  ts: number
  act_power: number | null
  aprt_power: number | null
  voltage: number | null
  current: number | null
  pf: number | null
  freq: number | null
  total_act_energy: number | null
}

export type LiveResponse = {
  now: number
  online: boolean
  last_ok_ts: number | null
  last_error: string | null
  last_error_ts: number | null
  last_history_sync_ts: number | null
  total_power_w: number
  voltage: number | null
  /** supply_limit_a at the voltage measured now. */
  supply_limit_w: number
  channels: { id: number; name: string; reading: Reading | null; today_kwh: number }[]
}

export type PowerPoint = { ts: number; avg: number | null; max: number | null }
export type PowerResponse = {
  from: number
  to: number
  resolution_s: number
  series: Record<string, PowerPoint[]>
  /** The supply limit over time: rated current times the voltage of the moment. */
  limit: { ts: number; w: number }[]
}

export type VoltagePoint = { ts: number; avg: number | null; min: number | null; max: number | null }
export type VoltageResponse = { from: number; to: number; resolution_s: number; points: VoltagePoint[] }

export type EnergyResponse = {
  period: 'hour' | 'day' | 'month'
  from: string
  to: string
  rows: { period: string; kwh: Record<string, number> }[]
}

export type ChargingSession = {
  start: number
  end: number
  duration_s: number
  energy_kwh: number
  avg_power_w: number
  max_power_w: number
}
export type SessionsResponse = { charging_now: boolean; sessions: ChargingSession[] }

export type MinimumResponse = {
  days: number
  watts: number | null
  ts: number | null
  yearly_kwh: number | null
  daily: { day: string; watts: number }[]
}

async function getJson<T>(path: string, params?: Record<string, string | number>): Promise<T> {
  const query = params ? '?' + new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])) : ''
  const response = await fetch(`/api${path}${query}`)
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
  return response.json() as Promise<T>
}

export const api = {
  config: () => getJson<AppConfig>('/config'),
  live: () => getJson<LiveResponse>('/live'),
  power: (from: number, to: number) => getJson<PowerResponse>('/power', { from, to }),
  voltage: (from: number, to: number) => getJson<VoltageResponse>('/voltage', { from, to }),
  energy: (period: 'day' | 'month', from: string, to: string) => getJson<EnergyResponse>('/energy', { period, from, to }),
  energyHours: (hours: number) => getJson<EnergyResponse>('/energy', { period: 'hour', hours }),
  sessions: (days: number) => getJson<SessionsResponse>('/sessions', { days }),
  minimum: (days: number) => getJson<MinimumResponse>('/minimum', { days, history_days: 30 }),
}
