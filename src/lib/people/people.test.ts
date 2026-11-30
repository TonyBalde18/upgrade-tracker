import { describe, expect, it } from 'vitest'
import { buildDemoDoc } from '@/demo/demo-data'
import { addDaysIso, isoWeekOf } from '@/lib/dates'
import type { Task, TrackerDoc } from '@/lib/model/types'
import {
  clashesOf,
  peopleClashes,
  peopleOfTask,
  roleOfName,
  splitNames,
  teamWeeks,
  workDays,
} from '.'

const now = new Date('2026-11-04T10:00:00Z')
const MON = '2026-11-30'

/** Two active demo upgrades with one step each on the given days, assigned as given. */
function twoUpgrades(a: [string, string, string], b: [string, string, string]): TrackerDoc {
  const doc = buildDemoDoc(now)
  const live = doc.upgrades.filter((u) => u.scheduleStatus !== 'ss-done').slice(0, 2)
  const step = (who: string, start: string, end: string, id: string): Task => ({
    ...live[0]!.tasks[0]!,
    id,
    name: `Step ${id}`,
    assignedTo: who,
    start,
    end,
    status: 'ts-not-started',
  })
  live[0]!.tasks = [step(a[0], a[1], a[2], 'a1')]
  live[1]!.tasks = [step(b[0], b[1], b[2], 'b1')]
  doc.upgrades = live
  return doc
}

describe('names', () => {
  it('splits Assigned to into names', () => {
    expect(splitNames('P4M & Acme, Jo Smith / MS team + Ana and Bo')).toEqual([
      'P4M',
      'Acme',
      'Jo Smith',
      'MS team',
      'Ana',
      'Bo',
    ])
    expect(splitNames('  ')).toEqual([])
  })

  it('knows the role names', () => {
    expect(roleOfName('sdm')).toBe('sdm')
    expect(roleOfName('Technical owner')).toBe('technicalOwner')
    expect(roleOfName('Supporting TC')).toBe('supportingTc')
    expect(roleOfName('MS team')).toBeUndefined()
  })

  it('puts the person in the role and leaves out the customer side', () => {
    const u = { roles: { sdm: 'Ana', technicalOwner: '', supportingTc: '', architect: '' } }
    const c = { name: 'Acme', contacts: [{ id: '1', name: 'Jo Smith', role: '' }] }
    expect(peopleOfTask({ assignedTo: 'SDM & Acme' }, u, c)).toEqual(['Ana'])
    expect(peopleOfTask({ assignedTo: 'Technical Owner, Jo Smith' }, u, c)).toEqual([
      'Technical Owner',
    ])
  })

  it('counts weekdays only for steps of several days', () => {
    expect(workDays({ start: '2026-12-04', end: '2026-12-08' })).toEqual([
      '2026-12-04',
      '2026-12-07',
      '2026-12-08',
    ])
    expect(workDays({ start: '2026-12-05', end: '2026-12-05' })).toEqual(['2026-12-05'])
    expect(workDays({ start: null, end: null })).toEqual([])
  })
})

describe('clashes', () => {
  it('finds the same person on two upgrades the same day', () => {
    const doc = twoUpgrades(['Ana', MON, MON], ['Ana & Bo', MON, addDaysIso(MON, 1)])
    const c = peopleClashes(doc, '2026-11-01')
    expect(c).toHaveLength(1)
    expect(c[0]!.person).toBe('Ana')
    expect(c[0]!.days).toEqual([MON])
    expect(c[0]!.a.tasks).toHaveLength(1)
    expect(clashesOf(c, doc.upgrades[0]!.id)).toHaveLength(1)
  })

  it('is no clash on different days, before the start date or for exempt names', () => {
    expect(
      peopleClashes(
        twoUpgrades(['Ana', MON, MON], ['Ana', addDaysIso(MON, 1), addDaysIso(MON, 1)]),
        '2026-11-01',
      ),
    ).toHaveLength(0)
    expect(
      peopleClashes(twoUpgrades(['Ana', MON, MON], ['Ana', MON, MON]), addDaysIso(MON, 1)),
    ).toHaveLength(0)
    expect(
      peopleClashes(twoUpgrades(['P4M', MON, MON], ['P4M', MON, MON]), '2026-11-01'),
    ).toHaveLength(0)
  })

  it('resolves roles: SDM is only a clash when it is the same SDM', () => {
    const doc = twoUpgrades(['SDM', MON, MON], ['SDM', MON, MON])
    doc.upgrades[0]!.roles.sdm = 'Ana'
    doc.upgrades[1]!.roles.sdm = 'Bo'
    expect(peopleClashes(doc, '2026-11-01')).toHaveLength(0)
    doc.upgrades[1]!.roles.sdm = 'ana'
    expect(peopleClashes(doc, '2026-11-01')).toHaveLength(1)
  })

  it('skips done steps', () => {
    const doc = twoUpgrades(['Ana', MON, MON], ['Ana', MON, MON])
    doc.upgrades[1]!.tasks[0]!.status = 'ts-completed'
    expect(peopleClashes(doc, '2026-11-01')).toHaveLength(0)
  })
})

describe('team view', () => {
  it('shows each person per week, with steps, roles and clashes', () => {
    const doc = twoUpgrades(['Ana', MON, MON], ['Ana', MON, MON])
    doc.upgrades[0]!.roles.technicalOwner = 'Cy'
    const rows = teamWeeks(doc, '2026-11-01', '2027-03-01')
    const ana = rows.find((r) => r.person === 'Ana')!
    const week = ana.weeks.get(isoWeekOf(MON).monday)!
    expect(week.map((c) => c.upgradeId).sort()).toEqual(doc.upgrades.map((u) => u.id).sort())
    expect(ana.clashDays.has(MON)).toBe(true)
    const cy = rows.find((r) => r.person === 'Cy')!
    expect([...cy.weeks.values()][0]![0]!.roles).toEqual(['technicalOwner'])
  })
})
