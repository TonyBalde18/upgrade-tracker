import { useMemo } from 'react'
import { Link } from 'react-router'
import { UserRound, Users } from 'lucide-react'
import {
  ROLE_KEYS,
  ROLE_LABEL,
  type RoleKey,
  type TrackerDoc,
  type Upgrade,
} from '@/lib/model/types'
import { formatDay } from '@/lib/dates'
import { clashesOf, peopleClashes, roleNames } from '@/lib/people'
import { setRole } from '@/store/upgradeActions'
import { Tooltip } from '@/components/ui/Tooltip'

const ROLE_HINT: Record<RoleKey, string> = {
  sdm: 'Service Delivery Manager: plans the upgrade with the customer',
  technicalOwner: 'Technical Owner: runs the upgrade',
  supportingTc: 'Supporting TC: helps the Technical Owner and takes over when needed',
  architect: 'Architect: optional, for upgrades that need one',
}

const LIST = 'role-suggestions'

/**
 * The people of one upgrade (SDM, Technical Owner, Supporting TC, Architect) and a
 * warning when someone working on it is also on another upgrade the same day.
 * A step "Assigned to" a role name (e.g. "SDM") counts for the person in that role.
 */
export function PeopleBar({
  upgrade,
  doc,
  today,
  readOnly,
}: {
  upgrade: Upgrade
  doc: Pick<TrackerDoc, 'upgrades' | 'settings' | 'customers'>
  today: string
  readOnly: boolean
}) {
  const suggestions = useMemo(
    () => [...new Set([...doc.settings.people, ...roleNames(doc.upgrades)])],
    [doc.settings.people, doc.upgrades],
  )
  const clashes = useMemo(
    () => clashesOf(peopleClashes(doc, today), upgrade.id),
    [doc, today, upgrade.id],
  )
  const customerName = (id: string) => doc.customers.find((c) => c.id === id)?.name ?? '?'

  return (
    <div className="flex shrink-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span className="flex items-center gap-1.5 text-xs font-medium text-muted">
          <Users className="h-3.5 w-3.5" /> People
        </span>
        <datalist id={LIST}>
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        {ROLE_KEYS.map((k) => (
          <label key={k} className="flex items-center gap-1.5">
            <Tooltip content={ROLE_HINT[k]}>
              <span className="text-xs text-subtle">{ROLE_LABEL[k]}</span>
            </Tooltip>
            {readOnly ? (
              <span className="text-sm">{upgrade.roles[k] || 'N/A'}</span>
            ) : (
              <input
                key={upgrade.roles[k]}
                defaultValue={upgrade.roles[k]}
                list={LIST}
                placeholder="Nobody"
                aria-label={ROLE_LABEL[k]}
                onBlur={(e) => setRole(upgrade.id, k, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                  if (e.key === 'Escape') {
                    e.currentTarget.value = upgrade.roles[k]
                    e.currentTarget.blur()
                  }
                }}
                className="h-7 w-36 rounded-md border border-border bg-surface px-2 text-sm placeholder:text-subtle focus:border-accent focus:outline-none"
              />
            )}
          </label>
        ))}
      </div>
      {clashes.length > 0 && (
        <div
          role="alert"
          className="flex flex-col gap-1 rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-xs"
        >
          {clashes.slice(0, 4).map((c) => {
            const other = c.a.upgradeId === upgrade.id ? c.b : c.a
            const mine = c.a.upgradeId === upgrade.id ? c.a : c.b
            return (
              <div key={c.key} className="flex flex-wrap items-center gap-1">
                <UserRound className="h-3.5 w-3.5 text-danger" />
                <b>{c.person}</b> is also on{' '}
                <Link to={`/upgrades/${other.upgradeId}`} className="font-semibold underline">
                  {customerName(other.customerId)}
                </Link>{' '}
                on{' '}
                {c.days.length === 1 ? formatDay(c.days[0], 'EEE d MMM') : `${c.days.length} days`}
                {c.days.length > 1 &&
                  ` (${formatDay(c.days[0], 'd MMM')} to ${formatDay(c.days.at(-1), 'd MMM')})`}
                <span className="text-muted">
                  : {mine.tasks[0]?.name} / {other.tasks[0]?.name}
                </span>
              </div>
            )
          })}
          {clashes.length > 4 && (
            <Link to="/team" className="text-muted underline">
              {clashes.length - 4} more on the Team page
            </Link>
          )}
        </div>
      )}
    </div>
  )
}
