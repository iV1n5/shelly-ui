const locale = 'en-GB'

export function formatWatts(watts: number | null | undefined): { value: string; unit: string } {
  if (watts == null) return { value: '–', unit: 'W' }
  if (Math.abs(watts) >= 1000) {
    return { value: (watts / 1000).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }), unit: 'kW' }
  }
  return { value: Math.round(watts).toLocaleString(locale), unit: 'W' }
}

export const wattsText = (watts: number | null | undefined) => {
  const { value, unit } = formatWatts(watts)
  return `${value} ${unit}`
}

export const voltText = (volts: number | null | undefined, digits = 1) =>
  volts == null ? '–' : `${volts.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })} V`

export const kwhText = (kwh: number | null | undefined, digits = 1) =>
  kwh == null ? '–' : `${kwh.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })} kWh`

export const numberText = (value: number | null | undefined, digits = 0) =>
  value == null ? '–' : value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })

/** Whether `timeText` shows days for this span, rather than times of day. */
const showsDays = (spanSeconds: number) => spanSeconds > 2 * 86400

export function timeText(ts: number, spanSeconds: number): string {
  const date = new Date(ts * 1000)
  if (!showsDays(spanSeconds)) return date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  return date.toLocaleDateString(locale, { day: 'numeric', month: 'short' })
}

export const dateTimeText = (ts: number) =>
  new Date(ts * 1000).toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export const clockText = (ts: number) =>
  new Date(ts * 1000).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })

export function durationText(seconds: number): string {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.round((seconds % 3600) / 60)
  return hours ? `${hours} h ${minutes.toString().padStart(2, '0')} min` : `${minutes} min`
}

export function agoText(seconds: number): string {
  if (seconds < 60) return `${Math.max(0, Math.round(seconds))} s ago`
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`
  return `${Math.round(seconds / 86400)} days ago`
}

/** Energy period, "YYYY-MM", "YYYY-MM-DD" or "YYYY-MM-DDTHH:00", as an axis label. */
export const periodLabel = (period: string) => (period.includes('T') ? period.slice(11) : dayLabel(period))

/** Energy period as a tooltip title: an hour also shows its day and its end. */
export function periodTitle(period: string): string {
  if (!period.includes('T')) return dayLabel(period)
  const [year, month, day] = period.slice(0, 10).split('-').map(Number)
  const hour = Number(period.slice(11, 13))
  const date = new Date(year, month - 1, day).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' })
  return `${date}, ${period.slice(11)}–${String((hour + 1) % 24).padStart(2, '0')}:00`
}

export function dayLabel(period: string): string {
  if (period.length === 7) {
    const [year, month] = period.split('-').map(Number)
    return new Date(year, month - 1, 1).toLocaleDateString(locale, { month: 'short', year: '2-digit' })
  }
  const [year, month, day] = period.split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString(locale, { day: 'numeric', month: 'short' })
}

const onWeekend = (date: Date) => date.getDay() === 0 || date.getDay() === 6

/** Whether a "YYYY-MM-DD" energy period falls on a Saturday or Sunday. */
export function isWeekendPeriod(period: string): boolean {
  if (period.length !== 10) return false
  const [year, month, day] = period.split('-').map(Number)
  return onWeekend(new Date(year, month - 1, day))
}

/** Whether the label `timeText` gives this time names a Saturday or Sunday. */
export const isWeekendTime = (ts: number, spanSeconds: number) => showsDays(spanSeconds) && onWeekend(new Date(ts * 1000))

export function isoDay(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}
