import { Badge } from '@/components/ui/badge'
import type { LiveResponse } from '@/lib/api'
import { agoText } from '@/lib/format'

export function StatusLine({ live, fetchError }: { live: LiveResponse | null; fetchError: string | null }) {
  if (fetchError && !live) {
    return <Status ok={false} text="Server unreachable" detail="Check that the containers are running." />
  }
  if (!live) return null
  if (!live.last_ok_ts) {
    return <Status ok={false} text="Waiting for the first reading" detail="The collector has not reached the Shelly yet." />
  }
  const age = live.now - live.last_ok_ts
  if (live.online) {
    const history = live.last_history_sync_ts
      ? `Minute history downloaded ${agoText(live.now - live.last_history_sync_ts)}`
      : undefined
    return <Status ok text={`Connected, ${agoText(age)}`} detail={history} />
  }
  return (
    <Status
      ok={false}
      text={`Offline for ${agoText(age).replace(' ago', '')}`}
      detail="Missing minutes will be filled in from the device history."
    />
  )
}

function Status({ ok, text, detail }: { ok: boolean; text: string; detail?: string }) {
  return (
    <Badge variant="outline" role="status" title={detail} className="gap-2 px-2.5 py-1 text-muted-foreground">
      <span aria-hidden className="relative flex size-2">
        {ok && <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60 motion-reduce:hidden" />}
        <span className={`relative inline-flex size-2 rounded-full ${ok ? 'bg-success' : 'bg-destructive'}`} />
      </span>
      {text}
    </Badge>
  )
}
