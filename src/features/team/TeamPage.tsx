import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { Search, UserRound, UserX, Users } from 'lucide-react'
import { useTracker } from '@/store/tracker'
import { useCustomerFilter } from '@/store/ui'
import { CustomerFilter } from '@/components/ui/CustomerFilter'
import { Segmented } from '@/components/ui/Segmented'
import { Tooltip } from '@/components/ui/Tooltip'
import { EmptyState } from '@/components/ui/EmptyState'
import { CustomerAvatar } from '@/components/ui/misc'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { cn } from '@/components/ui/cn'
import { addDaysIso, formatDay, isoWeekOf, todayCet } from '@/lib/dates'
import { ROLE_LABEL, type RoleKey } from '@/lib/model/types'
import { peopleClashes, teamWeeks, type TeamCell } from '@/lib/people'
import { isActiveUpgrade } from '@/lib/upgrade/logic'
import { useNow } from '@/lib/useNow'

type Span = '8' | '13' | '26'

const ROLE_SHORT: Record<RoleKey, string> = {
  sdm: 'SDM',
  technicalOwner: 'TO',
  supportingTc: 'TC',
  architect: 'AR',
}

/**
 * Team view for operations: one row per person or group, one column per ISO week,
 * showing which upgrades they work on. Red cells are weeks with a clash (the same
 * person on two upgrades the same day).
 */
export default function TeamPage() {
  const doc = useTracker((s) => s.doc)
  const { customers, settings } = doc
  const now = useNow(60_000)
  const today = todayCet(now)
  const [span, setSpan] = useState<Span>('13')
  const [query, setQuery] = useState('')
  const customerIds = useMemo(() => customers.map((c) => c.id), [customers])
  const picked = useCustomerFilter(customerIds)
  const customerById = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers])
  const upgradeById = useMemo(() => new Map(doc.upgrades.map((u) => [u.id, u])), [doc.upgrades])

  const filtered = useMemo(
    () =>
      picked ? { ...doc, upgrades: doc.upgrades.filter((u) => picked.has(u.customerId)) } : doc,
    [doc, picked],
  )
  const firstMonday = isoWeekOf(today).monday
  const mondays = useMemo(
    () => Array.from({ length: Number(span) }, (_, i) => addDaysIso(firstMonday, i * 7)),
    [firstMonday, span],
  )
  const to = addDaysIso(mondays.at(-1)!, 6)
  const rows = useMemo(() => teamWeeks(filtered, today, to), [filtered, today, to])
  const clashes = useMemo(
    () => peopleClashes(filtered, today).filter((c) => c.days[0]! <= to),
    [filtered, today, to],
  )
  const q = query.trim().toLowerCase()
  const shown = q ? rows.filter((r) => r.person.toLowerCase().includes(q)) : rows

  const missing = filtered.upgrades
    .filter((u) => isActiveUpgrade(u, settings))
    .map((u) => ({
      u,
      roles: (['sdm', 'technicalOwner', 'supportingTc'] as const).filter((k) => !u.roles[k]),
    }))
    .filter((x) => x.roles.length)

  const name = (customerId: string) => customerById.get(customerId)?.name ?? 'Unknown'

  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden p-3 md:p-6">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <div className="eyebrow">Operations</div>
          <h1 className="text-2xl font-bold">Team</h1>
          <p className="text-xs text-muted">
            Who works on which upgrade, week by week. From the steps' Assigned to (a role such as
            SDM counts for the person in that role) and the people of each upgrade.
          </p>
        </div>
        <label className="flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2">
          <Search className="h-3.5 w-3.5 text-subtle" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a person…"
            aria-label="Find a person"
            className="w-36 bg-transparent text-sm outline-none placeholder:text-subtle"
          />
        </label>
        <CustomerFilter />
        <Segmented<Span>
          ariaLabel="Period"
          value={span}
          onChange={setSpan}
          options={[
            { value: '8', label: '8 weeks' },
            { value: '13', label: '3 months' },
            { value: '26', label: '6 months' },
          ]}
        />
      </div>

      {(clashes.length > 0 || missing.length > 0) && (
        <div className="grid shrink-0 grid-cols-1 gap-3 lg:grid-cols-2">
          <div
            className={cn(
              'flex max-h-48 flex-col gap-1.5 overflow-y-auto rounded-2xl border bg-surface p-3',
              clashes.length ? 'border-danger/40' : 'border-border',
            )}
          >
            <div className="flex items-center gap-2 text-sm font-semibold">
              <UserRound
                className={cn('h-4 w-4', clashes.length ? 'text-danger' : 'text-subtle')}
              />
              Clashes
              <span className="rounded-full bg-surface-3 px-2 text-xs tabular">
                {clashes.length}
              </span>
            </div>
            {clashes.length === 0 && (
              <p className="text-sm text-subtle">Nobody is on two upgrades the same day.</p>
            )}
            {clashes.map((c) => (
              <div key={c.key} className="text-xs">
                <b>{c.person}</b>:{' '}
                <Link to={`/upgrades/${c.a.upgradeId}`} className="underline">
                  {name(c.a.customerId)}
                </Link>{' '}
                and{' '}
                <Link to={`/upgrades/${c.b.upgradeId}`} className="underline">
                  {name(c.b.customerId)}
                </Link>{' '}
                on{' '}
                {c.days.length === 1
                  ? formatDay(c.days[0], 'EEE d MMM')
                  : `${c.days.length} days from ${formatDay(c.days[0], 'EEE d MMM')}`}
                <span className="text-muted">
                  {' '}
                  ({c.a.tasks[0]?.name} / {c.b.tasks[0]?.name})
                </span>
              </div>
            ))}
          </div>
          <div className="flex max-h-48 flex-col gap-1.5 overflow-y-auto rounded-2xl border border-border bg-surface p-3">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <UserX className="h-4 w-4 text-subtle" /> People still missing
              <span className="rounded-full bg-surface-3 px-2 text-xs tabular">
                {missing.length}
              </span>
            </div>
            {missing.length === 0 && (
              <p className="text-sm text-subtle">Every active upgrade has its team.</p>
            )}
            {missing.map(({ u, roles }) => (
              <div key={u.id} className="flex flex-wrap items-center gap-1.5 text-xs">
                <Link to={`/upgrades/${u.id}`} className="font-semibold underline">
                  {name(u.customerId)}
                </Link>
                <span className="text-muted">
                  {u.fromFamily} → {u.family}: no {roles.map((k) => ROLE_LABEL[k]).join(', ')}
                </span>
                <StatusBadge
                  status={settings.internalStatuses.find((s) => s.id === u.internalStatus)}
                  size="sm"
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {rows.length === 0 ? (
        <EmptyState
          icon={<Users />}
          title="Nobody on an active upgrade in this period"
          body="Fill in the people of an upgrade (SDM, Technical Owner...) on its plan, or assign its steps."
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto rounded-2xl border border-border bg-surface">
          <table className="border-separate border-spacing-0 text-sm">
            <thead>
              <tr>
                <th className="sticky top-0 left-0 z-20 min-w-44 border-r border-b border-border bg-surface px-3 py-2 text-left text-xs font-medium text-muted">
                  Person or group
                </th>
                {mondays.map((m) => (
                  <th
                    key={m}
                    className="sticky top-0 z-10 min-w-32 border-b border-border bg-surface px-2 py-2 text-left text-xs font-medium whitespace-nowrap text-muted"
                  >
                    W{isoWeekOf(m).week}{' '}
                    <span className="font-normal text-subtle">{formatDay(m, 'd MMM')}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.person}>
                  <th className="sticky left-0 z-10 border-r border-b border-border/60 bg-surface px-3 py-1.5 text-left font-medium whitespace-nowrap">
                    {r.person}
                    {r.clashDays.size > 0 && (
                      <Tooltip content="On two upgrades the same day in this period">
                        <UserRound
                          className="ml-1.5 inline h-3.5 w-3.5 text-danger"
                          aria-label="Has a clash"
                        />
                      </Tooltip>
                    )}
                  </th>
                  {mondays.map((m) => {
                    const cells = r.weeks.get(m) ?? []
                    const clash = [...r.clashDays].some((d) => d >= m && d <= addDaysIso(m, 6))
                    return (
                      <td
                        key={m}
                        className={cn(
                          'border-b border-border/60 px-1.5 py-1 align-top',
                          clash && 'bg-danger-soft',
                        )}
                      >
                        <div className="flex flex-wrap gap-1">
                          {cells.map((c) => (
                            <TeamChip
                              key={c.upgradeId}
                              cell={c}
                              customer={customerById.get(c.customerId)}
                              upgradeLabel={(() => {
                                const u = upgradeById.get(c.upgradeId)
                                return u ? `${u.fromFamily} → ${u.family}` : ''
                              })()}
                            />
                          ))}
                        </div>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function TeamChip({
  cell,
  customer,
  upgradeLabel,
}: {
  cell: TeamCell
  customer: { name: string; shortName: string; color: string; logo?: string } | undefined
  upgradeLabel: string
}) {
  const steps = cell.tasks.length
  return (
    <Tooltip
      content={
        <div className="flex max-w-72 flex-col gap-0.5">
          <b>
            {customer?.name ?? 'Unknown'} · {upgradeLabel}
          </b>
          {cell.roles.length > 0 && (
            <span>Role: {cell.roles.map((k) => ROLE_LABEL[k]).join(', ')}</span>
          )}
          {cell.tasks.slice(0, 6).map((t) => (
            <span key={t.id} className="text-muted">
              {formatDay(t.start, 'EEE d MMM')}
              {t.end && t.end !== t.start ? ` to ${formatDay(t.end, 'EEE d MMM')}` : ''}: {t.name}
            </span>
          ))}
          {steps > 6 && <span className="text-subtle">{steps - 6} more step(s)</span>}
          {steps === 0 && <span className="text-subtle">No steps assigned this week</span>}
        </div>
      }
    >
      <Link
        to={`/upgrades/${cell.upgradeId}`}
        className={cn(
          'flex items-center gap-1 rounded-md border px-1 py-0.5 text-[0.7rem] hover:bg-surface-2',
          steps ? 'border-border-strong bg-surface-2' : 'border-dashed border-border opacity-70',
        )}
      >
        <CustomerAvatar
          name={customer?.name ?? 'Unknown'}
          shortName={customer?.shortName}
          color={customer?.color ?? '#999'}
          logo={customer?.logo}
          size={16}
        />
        <span className="font-medium">{customer?.shortName || customer?.name || '?'}</span>
        {cell.roles.length > 0 && (
          <span className="text-subtle">{cell.roles.map((k) => ROLE_SHORT[k]).join('/')}</span>
        )}
        {steps > 0 && <span className="text-subtle tabular">· {steps}</span>}
      </Link>
    </Tooltip>
  )
}
