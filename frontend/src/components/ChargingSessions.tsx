import { useState } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { SessionsResponse } from '@/lib/api'
import { clockText, durationText, kwhText, wattsText } from '@/lib/format'

import { EmptyState } from './Section'

const PREVIEW_COUNT = 6

export function ChargingSessions({ data }: { data: SessionsResponse | null }) {
  const [showAll, setShowAll] = useState(false)
  if (!data) return null
  if (!data.sessions.length) return <EmptyState>No charging sessions in the last 90 days.</EmptyState>

  const visible = showAll ? data.sessions : data.sessions.slice(0, PREVIEW_COUNT)
  const totalKwh = data.sessions.reduce((sum, s) => sum + s.energy_kwh, 0)

  return (
    <div className="flex flex-col gap-3">
      <p className="px-2 text-sm text-muted-foreground max-[401px]:px-1 sm:px-0">
        {data.sessions.length} sessions, {kwhText(totalKwh, 0)} in 90 days.
        {data.charging_now && <Badge variant="secondary" className="ml-2">Charging now</Badge>}
      </p>
      {/* Tighter cells on narrow phones, so the table fits its card. */}
      <Table className="max-[401px]:[&_:is(th,td)]:px-1">
        <TableHeader>
          <TableRow>
            <TableHead>Day</TableHead>
            <TableHead>Time</TableHead>
            <TableHead className="text-right">Duration</TableHead>
            <TableHead className="text-right">Energy</TableHead>
            <TableHead className="hidden text-right sm:table-cell">Average power</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {visible.map((session) => (
            <TableRow key={session.start}>
              <TableCell>
                {new Date(session.start * 1000).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}
              </TableCell>
              <TableCell className="text-muted-foreground">
                {clockText(session.start)}–{clockText(session.end)}
              </TableCell>
              <TableCell className="text-right">{durationText(session.duration_s)}</TableCell>
              <TableCell className="text-right font-medium">{kwhText(session.energy_kwh)}</TableCell>
              <TableCell className="hidden text-right sm:table-cell">{wattsText(session.avg_power_w)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {data.sessions.length > PREVIEW_COUNT && (
        <Button variant="ghost" size="sm" className="self-start" onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Show latest only' : `Show all ${data.sessions.length}`}
        </Button>
      )}
    </div>
  )
}
