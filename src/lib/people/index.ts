/**
 * Who works on what: the people of each upgrade, clashes between upgrades and the
 * week-by-week team view. Pure functions, unit tested.
 *
 * "Assigned to" is free text. It is split into names on "&", ",", "/", "+" and " and ".
 * A role name ("SDM", "Technical Owner"...) is replaced by the person in that role on
 * the upgrade, so "SDM" on two upgrades is only a clash when it is the same SDM.
 * Customer-side names (the customer and its contacts) are never counted.
 */
import { addDaysIso, isWeekend, isoWeekOf } from '@/lib/dates'
import {
  ROLE_KEYS,
  ROLE_LABEL,
  type Customer,
  type RoleKey,
  type Task,
  type TrackerDoc,
  type Upgrade,
} from '@/lib/model/types'
import { isOpenTask } from '@/lib/agenda'
import { isActiveUpgrade, upgradeEnd, upgradeStart } from '@/lib/upgrade/logic'

type Doc = Pick<TrackerDoc, 'upgrades' | 'settings' | 'customers'>

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

/** "P4M & Acme, Jo" -> ["P4M", "Acme", "Jo"] */
export function splitNames(text: string): string[] {
  return text
    .split(/\s*(?:&|,|\/|\+|\band\b)\s*/i)
    .map((x) => x.trim().replace(/\s+/g, ' '))
    .filter(Boolean)
}

/** The role a name stands for ("sdm", "Technical owner"...), if any. */
export function roleOfName(name: string): RoleKey | undefined {
  const n = norm(name)
  return ROLE_KEYS.find((k) => norm(ROLE_LABEL[k]) === n)
}

/** The customer's own people: never part of our team view or clash check. */
function isCustomerSide(name: string, customer: Pick<Customer, 'name' | 'contacts'> | undefined) {
  if (!customer) return false
  const n = norm(name)
  return (
    n === norm(customer.name) ||
    n === 'customer' ||
    n === 'client' ||
    customer.contacts.some((c) => norm(c.name) === n)
  )
}

/**
 * The people on our side doing a step: roles resolved to the person in that role
 * (a role nobody fills stays as the role name).
 */
export function peopleOfTask(
  task: Pick<Task, 'assignedTo'>,
  upgrade: Pick<Upgrade, 'roles'>,
  customer?: Pick<Customer, 'name' | 'contacts'>,
): string[] {
  const out: string[] = []
  for (const raw of splitNames(task.assignedTo)) {
    const role = roleOfName(raw)
    const who = (role && upgrade.roles[role]?.trim()) || raw
    if (isCustomerSide(who, customer)) continue
    if (!out.some((x) => norm(x) === norm(who))) out.push(who)
  }
  return out
}

/** Days a step takes someone's time: every day for one-day steps, weekdays otherwise. */
export function workDays(task: Pick<Task, 'start' | 'end'>): string[] {
  if (!task.start) return []
  const end = task.end && task.end > task.start ? task.end : task.start
  if (end === task.start) return [task.start]
  const out: string[] = []
  for (let d = task.start; d <= end && out.length < 400; d = addDaysIso(d, 1))
    if (!isWeekend(d)) out.push(d)
  return out
}

/** Upgrades the people views look at: active ones (not done or cancelled). */
function liveUpgrades(doc: Doc): Upgrade[] {
  return doc.upgrades.filter((u) => isActiveUpgrade(u, doc.settings))
}

// --- clashes ----------------------------------------------------------------------

export interface ClashSide {
  upgradeId: string
  customerId: string
  tasks: Task[]
}

export interface PeopleClash {
  /** "<person>|<upgradeA>|<upgradeB>" */
  key: string
  person: string
  /** days both upgrades need this person, in date order */
  days: string[]
  a: ClashSide
  b: ClashSide
}

/**
 * The same person (or group) on steps of two different upgrades on the same day.
 * Only open steps of active upgrades, from `from` on. Names in settings.clashExempt
 * (P4M, a large team...) are skipped.
 */
export function peopleClashes(doc: Doc, from: string): PeopleClash[] {
  const exempt = new Set((doc.settings.clashExempt ?? []).map(norm))
  // person -> day -> upgradeId -> tasks
  const map = new Map<string, { name: string; days: Map<string, Map<string, Task[]>> }>()
  for (const u of liveUpgrades(doc)) {
    const c = doc.customers.find((x) => x.id === u.customerId)
    for (const t of u.tasks) {
      if (!isOpenTask(t, doc.settings)) continue
      const days = workDays(t).filter((d) => d >= from)
      if (!days.length) continue
      for (const person of peopleOfTask(t, u, c)) {
        const key = norm(person)
        if (exempt.has(key)) continue
        let p = map.get(key)
        if (!p) map.set(key, (p = { name: person, days: new Map() }))
        for (const d of days) {
          let perUpgrade = p.days.get(d)
          if (!perUpgrade) p.days.set(d, (perUpgrade = new Map()))
          perUpgrade.set(u.id, [...(perUpgrade.get(u.id) ?? []), t])
        }
      }
    }
  }
  const byId = new Map(doc.upgrades.map((u) => [u.id, u]))
  const out = new Map<string, PeopleClash>()
  for (const { name, days } of map.values()) {
    for (const [day, perUpgrade] of [...days.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const ids = [...perUpgrade.keys()].sort()
      for (let i = 0; i < ids.length; i++)
        for (let j = i + 1; j < ids.length; j++) {
          const [ia, ib] = [ids[i]!, ids[j]!]
          const key = `${norm(name)}|${ia}|${ib}`
          let c = out.get(key)
          if (!c) {
            const side = (id: string): ClashSide => ({
              upgradeId: id,
              customerId: byId.get(id)?.customerId ?? '',
              tasks: [],
            })
            out.set(key, (c = { key, person: name, days: [], a: side(ia), b: side(ib) }))
          }
          c.days.push(day)
          for (const [side, id] of [
            [c.a, ia],
            [c.b, ib],
          ] as const)
            for (const t of perUpgrade.get(id) ?? [])
              if (!side.tasks.some((x) => x.id === t.id)) side.tasks.push(t)
        }
    }
  }
  return [...out.values()].sort(
    (x, y) => x.days[0]!.localeCompare(y.days[0]!) || x.person.localeCompare(y.person),
  )
}

/** Clashes that touch one upgrade. */
export function clashesOf(clashes: PeopleClash[], upgradeId: string): PeopleClash[] {
  return clashes.filter((c) => c.a.upgradeId === upgradeId || c.b.upgradeId === upgradeId)
}

// --- team view --------------------------------------------------------------------

export interface TeamCell {
  upgradeId: string
  customerId: string
  /** open steps of this person in this week */
  tasks: Task[]
  /** roles this person has on the upgrade (shown while the upgrade runs) */
  roles: RoleKey[]
}

export interface TeamRow {
  person: string
  /** Monday of the ISO week -> what the person is on */
  weeks: Map<string, TeamCell[]>
  /** days with a clash */
  clashDays: Set<string>
}

/**
 * One row per person (our side), one entry per ISO week from `from` to `to`:
 * the upgrades they have steps on, and the upgrades they have a role on.
 */
export function teamWeeks(doc: Doc, from: string, to: string): TeamRow[] {
  const rows = new Map<string, TeamRow>()
  const row = (name: string) => {
    const k = norm(name)
    let r = rows.get(k)
    if (!r) rows.set(k, (r = { person: name, weeks: new Map(), clashDays: new Set() }))
    return r
  }
  const cell = (r: TeamRow, monday: string, u: Upgrade) => {
    let list = r.weeks.get(monday)
    if (!list) r.weeks.set(monday, (list = []))
    let c = list.find((x) => x.upgradeId === u.id)
    if (!c) list.push((c = { upgradeId: u.id, customerId: u.customerId, tasks: [], roles: [] }))
    return c
  }
  for (const u of liveUpgrades(doc)) {
    const c = doc.customers.find((x) => x.id === u.customerId)
    for (const t of u.tasks) {
      if (!isOpenTask(t, doc.settings)) continue
      const days = workDays(t).filter((d) => d >= from && d <= to)
      if (!days.length) continue
      const mondays = new Set(days.map((d) => isoWeekOf(d).monday))
      for (const person of peopleOfTask(t, u, c))
        for (const m of mondays) {
          const x = cell(row(person), m, u)
          if (!x.tasks.some((y) => y.id === t.id)) x.tasks.push(t)
        }
    }
    const start = upgradeStart(u) > from ? upgradeStart(u) : from
    const end = upgradeEnd(u) < to ? upgradeEnd(u) : to
    for (const k of ROLE_KEYS) {
      const who = u.roles[k]?.trim()
      if (!who || start > end) continue
      for (let m = isoWeekOf(start).monday; m <= end; m = addDaysIso(m, 7)) {
        const x = cell(row(who), m, u)
        if (!x.roles.includes(k)) x.roles.push(k)
      }
    }
  }
  for (const clash of peopleClashes(doc, from)) {
    const r = rows.get(norm(clash.person))
    if (r) for (const d of clash.days) if (d <= to) r.clashDays.add(d)
  }
  return [...rows.values()].sort((a, b) => a.person.localeCompare(b.person))
}

/** Everyone in a role on any upgrade, for suggestions. */
export function roleNames(upgrades: Pick<Upgrade, 'roles'>[]): string[] {
  const out = new Set<string>()
  for (const u of upgrades)
    for (const k of ROLE_KEYS) if (u.roles[k]?.trim()) out.add(u.roles[k].trim())
  return [...out].sort((a, b) => a.localeCompare(b))
}
