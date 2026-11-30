import { ReleasePath } from '@/components/ui/Release'
import { memo, type CSSProperties } from 'react'
import { Link, useNavigate } from 'react-router'
import { useDraggable } from '@dnd-kit/core'
import type { Customer, EnvKey, GoNoGo, Settings, Upgrade } from '@/lib/model/types'
import { addDaysIso, diffDaysIso, formatDay } from '@/lib/dates'
import { phaseSpans, windowPosition, windowState, windowTimeRange } from '@/lib/timeline'
import { allWindows, goNoGoCall, patchFor, upgradeEnd, upgradeStart } from '@/lib/upgrade/logic'
import type { PeopleClash } from '@/lib/people'
import { progressOf, statusCategory } from '@/lib/template/schedule'
import { phaseTone } from '@/theme/brand'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Tooltip } from '@/components/ui/Tooltip'
import { CustomerAvatar } from '@/components/ui/misc'
import { cn } from '@/components/ui/cn'
import { Flag, UserRound } from 'lucide-react'

export const LABEL_W = 320
/** Narrow screens: logo and name only */
export const LABEL_W_COMPACT = 150
export const labelWidthFor = (viewW: number) =>
  viewW > 0 && viewW < 640 ? LABEL_W_COMPACT : LABEL_W
/** Rows are compact: two short lines per upgrade. */
export const ROW_H = 44

const ENV_TONE: Record<EnvKey, string> = {
  dev: phaseTone.DEV,
  uat: phaseTone.UAT,
  prod: phaseTone.PROD,
}

export interface DragPreview {
  markerId: string
  days: number
}

interface MarkerProps {
  upgrade: Upgrade
  /** "dev" | "uat" | "prod" | "x:<id>" */
  wkey: string
  label: string
  settings: Settings
  top: number
  x: number
  px: number
  showLabel: boolean
  clash: boolean
  preview: DragPreview | null
}

function WindowMarker({
  upgrade,
  wkey,
  label,
  settings,
  top,
  x,
  px,
  showLabel,
  clash,
  preview,
}: MarkerProps) {
  const extra = wkey.startsWith('x:')
  const w = extra
    ? upgrade.extraWindows.find((x) => `x:${x.id}` === wkey)!
    : upgrade.windows[wkey as EnvKey]!
  const id = `${upgrade.id}:${wkey}`
  // extra windows are moved in the plan, not by dragging
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id,
    data: { upgradeId: upgrade.id, env: wkey },
    disabled: extra,
  })
  const cat = windowState(w, settings)
  const status = settings.windowStatuses.find((s) => s.id === w.status)
  const tone = ENV_TONE[wkey as EnvKey] ?? 'slate'
  const days = preview?.markerId === id ? preview.days : 0
  const style: CSSProperties = {
    top,
    left: x - 9,
    transform: days ? `translateX(${days * px}px)` : undefined,
  }

  const go: GoNoGo | null = wkey === 'prod' ? upgrade.goNoGo : null

  const marker = (
    <button
      ref={setNodeRef}
      type="button"
      data-marker
      {...attributes}
      {...listeners}
      aria-label={`${label} window ${formatDay(w.start.slice(0, 10))} ${w.start.slice(11)}.${extra ? '' : ' Drag to reschedule.'}`}
      className={cn(
        'absolute z-10 flex h-[18px] w-[18px] items-center justify-center touch-none focus:outline-none',
        extra ? 'cursor-default' : 'cursor-grab active:cursor-grabbing',
        isDragging && 'z-30',
      )}
      style={style}
    >
      <span
        className={cn(
          'block h-3.5 w-3.5 rotate-45 rounded-[3px] border-2 transition-transform group-hover/row:scale-110',
          cat === 'active' && 'shadow-glow',
          clash && 'ring-2 ring-danger ring-offset-1 ring-offset-[var(--ut-surface)]',
          isDragging && 'scale-125 shadow-lift',
        )}
        style={{
          borderColor: `var(--tone-${tone}-solid)`,
          backgroundColor: cat === 'planned' ? 'var(--ut-surface)' : `var(--tone-${tone}-solid)`,
          opacity: cat === 'cancelled' ? 0.35 : 1,
        }}
      />
      {showLabel && (
        <span className="pointer-events-none absolute -top-[15px] left-1/2 -translate-x-1/2 text-[0.58rem] font-bold tracking-wider text-muted">
          {label}
        </span>
      )}
      {days !== 0 && (
        <span className="pointer-events-none absolute top-6 left-1/2 -translate-x-1/2 rounded-md bg-accent px-1.5 py-0.5 text-[0.65rem] font-semibold whitespace-nowrap text-accent-fg shadow-lift tabular">
          {days > 0 ? '+' : ''}
          {days}d · {formatDay(addDaysIso(w.start.slice(0, 10), days), 'EEE d MMM')}
        </span>
      )}
    </button>
  )
  if (isDragging) return marker
  return (
    <Tooltip
      content={
        <div className="flex flex-col gap-0.5">
          <b>
            {label} window · {status?.label ?? 'Unknown'}
          </b>
          <span>
            {formatDay(w.start.slice(0, 10))} · {windowTimeRange(w)} CET
          </span>
          {w.chg && <span className="font-mono">{w.chg}</span>}
          {clash && (
            <span className="text-danger">Another customer has a window the same night.</span>
          )}
          {go && go.decision !== 'pending' && (
            <span className={go.decision === 'go' ? 'text-success' : 'text-danger'}>
              {go.decision === 'go' ? 'Go' : 'No-Go'}
              {go.date ? ` on ${formatDay(go.date)}` : ''}
              {go.by ? ` by ${go.by}` : ''}
            </span>
          )}
          <span className="text-subtle">
            {extra ? 'Change it in the plan' : 'Drag to reschedule'}
          </span>
        </div>
      }
    >
      {marker}
    </Tooltip>
  )
}

export const TimelineRow = memo(function TimelineRow({
  upgrade,
  customer,
  settings,
  rangeStart,
  px,
  width,
  firstOfGroup,
  clashKeys,
  people,
  customers,
  preview,
  suppressClick,
  labelW = LABEL_W,
  rowH = ROW_H,
}: {
  upgrade: Upgrade
  customer: Customer | undefined
  settings: Settings
  rangeStart: string
  px: number
  width: number
  firstOfGroup: boolean
  /** "<upgradeId>:<window key>" of windows that clash with another customer */
  clashKeys: Set<string>
  /** the same person on this and another upgrade the same day */
  people?: PeopleClash[]
  customers?: Customer[]
  preview: DragPreview | null
  suppressClick: () => boolean
  labelW?: number
  rowH?: number
}) {
  const compact = labelW < LABEL_W
  const mid = Math.round(rowH / 2)
  const pending = statusCategory(settings.scheduleStatuses, upgrade.scheduleStatus) === 'planned'
  const navigate = useNavigate()
  const spans = phaseSpans(upgrade, settings)
  const pct = Math.round(progressOf(upgrade.tasks, settings.taskStatuses) * 100)
  const status = settings.scheduleStatuses.find((s) => s.id === upgrade.scheduleStatus)
  const internal = settings.internalStatuses.find((s) => s.id === upgrade.internalStatus)
  const xOf = (iso: string) => diffDaysIso(iso, rangeStart) * px
  const open = () => {
    if (!suppressClick()) navigate(`/upgrades/${upgrade.id}`)
  }

  return (
    <div
      className={cn(
        'group/row flex',
        firstOfGroup ? 'border-t border-border-strong' : 'border-t border-border/50',
      )}
      style={{ height: rowH }}
    >
      <Link
        to={`/upgrades/${upgrade.id}`}
        data-nopan
        className="sticky left-0 z-20 flex shrink-0 items-center gap-3 border-r border-border bg-surface px-3 transition-colors hover:bg-surface-2"
        style={{ width: labelW }}
      >
        <span
          className="absolute top-1 bottom-1 left-0 w-[3px] rounded-r"
          style={{ backgroundColor: `var(--tone-${status?.tone ?? 'slate'}-solid)` }}
          aria-hidden
        />
        <CustomerAvatar
          name={customer?.name ?? 'Unknown'}
          shortName={customer?.shortName}
          color={customer?.color ?? '#999'}
          logo={customer?.logo}
          size={compact ? 24 : 28}
          className={cn(!firstOfGroup && 'opacity-60')}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-0">
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5">
              <Tooltip
                content={
                  <span>
                    Plan: {formatDay(upgradeStart(upgrade))} to {formatDay(upgradeEnd(upgrade))}
                    <br />
                    Internal: {internal?.label ?? 'N/A'}
                    {upgrade.roles.sdm && (
                      <>
                        <br />
                        SDM: {upgrade.roles.sdm}
                      </>
                    )}
                    {upgrade.roles.technicalOwner && (
                      <>
                        <br />
                        Technical Owner: {upgrade.roles.technicalOwner}
                      </>
                    )}
                  </span>
                }
              >
                <span
                  className={cn('truncate text-sm', firstOfGroup ? 'font-semibold' : 'text-muted')}
                >
                  {customer?.name ?? 'Unknown'}
                </span>
              </Tooltip>
              {internal && (
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: `var(--tone-${internal.tone}-solid)` }}
                  aria-label={`Internal status: ${internal.label}`}
                />
              )}
              {people && people.length > 0 && (
                <Tooltip
                  content={
                    <div className="flex flex-col gap-0.5">
                      <b className="text-danger">Same person on two upgrades the same day</b>
                      {people.slice(0, 5).map((c) => {
                        const other = c.a.upgradeId === upgrade.id ? c.b : c.a
                        return (
                          <span key={c.key}>
                            {c.person}:{' '}
                            {customers?.find((x) => x.id === other.customerId)?.name ?? '?'},{' '}
                            {formatDay(c.days[0], 'EEE d MMM')}
                            {c.days.length > 1 ? ` (+${c.days.length - 1} day(s))` : ''}
                          </span>
                        )
                      })}
                    </div>
                  }
                >
                  <UserRound
                    className="h-3.5 w-3.5 shrink-0 text-danger"
                    aria-label="People clash"
                  />
                </Tooltip>
              )}
            </span>
            {!compact && (
              <Tooltip content={`${pct}% of the steps done`}>
                <span className="flex shrink-0 items-center gap-1.5">
                  <span className="h-1.5 w-14 overflow-hidden rounded-full bg-surface-3">
                    <span
                      className="block h-full rounded-full bg-success"
                      style={{ width: `${pct}%` }}
                    />
                  </span>
                  <span className="w-8 text-right text-xs text-subtle tabular">{pct}%</span>
                </span>
              </Tooltip>
            )}
          </div>
          <div
            className={cn(
              'flex items-center justify-between gap-2 text-[0.7rem] leading-tight',
              compact && 'hidden',
            )}
          >
            <span className="flex min-w-0 items-center gap-1 truncate text-muted">
              <ReleasePath
                from={upgrade.fromFamily}
                to={upgrade.family}
                fromPatch={patchFor(upgrade, customer, settings)}
                size={12}
              />
            </span>
            <StatusBadge status={status} size="sm" />
          </div>
        </div>
      </Link>
      <div className="relative" style={{ width }}>
        {spans.map((s) => {
          const tone = phaseTone[s.phase]
          const left = xOf(s.start)
          const w = Math.max(3, (diffDaysIso(s.end, s.start) + 1) * px)
          return (
            <Tooltip
              key={s.phase}
              content={
                <span>
                  <b>{s.phase === 'UAT' ? (customer?.envNames.uat ?? 'UAT') : s.phase}</b> ·{' '}
                  {s.done}/{s.total} done
                  {pending && (
                    <>
                      <br />
                      <span className="text-warning">Not approved yet ({status?.label})</span>
                    </>
                  )}
                  <br />
                  {formatDay(s.start)} to {formatDay(s.end)}
                </span>
              }
            >
              <div
                role="button"
                tabIndex={-1}
                onClick={open}
                className={cn(
                  'absolute h-2.5 cursor-pointer rounded-full transition-opacity hover:opacity-100',
                  pending && 'bg-pending-stripes',
                  s.state === 'active' && 'ring-2 ring-accent',
                  s.state === 'blocked' && 'bg-problem-stripes ring-2 ring-danger',
                )}
                style={{
                  top: mid - 4,
                  left,
                  width: w,
                  backgroundColor:
                    s.state === 'blocked'
                      ? undefined
                      : s.state === 'planned'
                        ? `var(--tone-${tone}-bg)`
                        : `var(--tone-${tone}-solid)`,
                  border: s.state === 'planned' ? `1px solid var(--tone-${tone}-solid)` : undefined,
                  opacity: s.state === 'done' ? 0.5 : pending ? 0.6 : 0.92,
                }}
              />
            </Tooltip>
          )
        })}
        {(() => {
          const call = goNoGoCall(upgrade)
          if (!call) return null
          const d = upgrade.goNoGo.decision
          const color =
            d === 'go'
              ? 'var(--ut-success)'
              : d === 'nogo'
                ? 'var(--ut-danger)'
                : 'var(--tone-amber-solid)'
          return (
            <Tooltip
              content={
                <span>
                  <b>Go / No-Go call</b> · {formatDay(call)}
                  <br />
                  {d === 'go' ? 'Go' : d === 'nogo' ? 'No-Go' : 'No decision yet'}
                  {upgrade.goNoGo.by ? ` (${upgrade.goNoGo.by})` : ''}
                </span>
              }
            >
              <span
                role="img"
                aria-label={`Go / No-Go call ${formatDay(call)}`}
                className="absolute z-[5] flex h-4 w-4 items-center justify-center"
                style={{ top: mid - 16, left: xOf(call) + px / 2 - 4 }}
              >
                <Flag className="h-3.5 w-3.5" style={{ color, fill: color }} />
              </span>
            </Tooltip>
          )
        })()}
        {allWindows(upgrade, customer).map((nw) => {
          const pos = windowPosition(nw.window)
          return (
            <WindowMarker
              key={nw.key}
              upgrade={upgrade}
              wkey={nw.key}
              label={nw.label}
              settings={settings}
              top={mid - 9}
              x={xOf(pos.date) + pos.fraction * px}
              px={px}
              showLabel={px * 7 >= 56}
              clash={clashKeys.has(`${upgrade.id}:${nw.key}`)}
              preview={preview}
            />
          )
        })}
      </div>
    </div>
  )
})
