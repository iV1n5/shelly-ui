import type { ChartConfig } from '@/components/ui/chart'

import type { AppConfig } from './api'

/** Apartment-type channels use chart-1 (cobalt), the car channel chart-2 (amber). */
export function channelColor(channelId: number, config: AppConfig | null): string {
  return config?.car_channel === channelId ? 'var(--chart-2)' : 'var(--chart-1)'
}

/** shadcn chart config keyed by channel id, so series can use var(--color-<id>). */
export function channelChartConfig(config: AppConfig): ChartConfig {
  return Object.fromEntries(
    config.channels.map((c) => [`ch${c.id}`, { label: c.name, color: channelColor(c.id, config) }]),
  )
}
