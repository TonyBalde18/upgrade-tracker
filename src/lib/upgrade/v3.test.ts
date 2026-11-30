import { describe, expect, it } from 'vitest'
import { buildDemoDoc } from '@/demo/demo-data'
import { defaultSettings } from '@/lib/model/defaults'
import { DEFAULT_TEMPLATE_ID } from '@/lib/model/types'
import { generateTasks } from '@/lib/template/schedule'
import { addDaysIso } from '@/lib/dates'
import { parseTemplateFile, templateFileName, templateFileText } from '@/lib/template/file'
import {
  assignSuggestions,
  byStartDate,
  goNoGoCall,
  isArchived,
  isMilestoneEntry,
  patchFor,
  stepsFromUpgrade,
  templateById,
  templateForCustomer,
  shiftFromTask,
  upgradeEnd,
  upgradeStart,
} from './logic'

const now = new Date('2026-11-04T10:00:00Z')
const settings = defaultSettings()

describe('templates', () => {
  it('falls back to the default template', () => {
    const doc = buildDemoDoc(now)
    expect(templateById(doc.templates, 'nope').id).toBe(DEFAULT_TEMPLATE_ID)
    expect(templateForCustomer(doc, { templateId: '' }).id).toBe(DEFAULT_TEMPLATE_ID)
  })

  it('makes template steps from a past upgrade that give the same plan back', () => {
    const doc = buildDemoDoc(now)
    const u = doc.upgrades[0]!
    const c = doc.customers.find((x) => x.id === u.customerId)!
    let n = 0
    const steps = stepsFromUpgrade(u, c, doc.templates[0]!, () => `s${++n}`)
    expect(steps).toHaveLength(u.tasks.length)
    expect(steps.some((s) => s.name === 'Upgrade {test} to {family} release')).toBe(true)
    expect(steps.find((s) => s.name === 'User acceptance testing')!.defaultAssignedTo).toBe(
      '{customer}',
    )
    // the same windows give the same dates
    const again = generateTasks({
      template: { steps },
      windows: u.windows,
      family: u.family,
      settings,
      customerName: c.name,
    })
    const byName = (name: string) => [
      u.tasks.find((t) => t.name === name)!.start,
      again.find((t) => t.name === name)!.start,
    ]
    const [a, b] = byName('Run upgrade preview')
    expect(b).toBe(a)
    const [x, y] = byName('Upgrade Prod to Australia release')
    expect(y).toBe(x)
  })

  it('writes and reads a template file, and refuses other files', () => {
    const doc = buildDemoDoc(now)
    const text = templateFileText(doc.templates[0]!)
    const back = parseTemplateFile(text)
    expect(back.name).toBe('Default')
    expect(back.steps).toEqual(doc.templates[0]!.steps)
    expect(() => parseTemplateFile('{"kind":"other"}')).toThrow(/not an Upgrade Tracker template/)
    expect(() => parseTemplateFile('nope')).toThrow(/not valid JSON/)
    expect(templateFileName('A/B: test')).toBe('A B test.template.json')
  })
})

describe('order, archive, Assigned to', () => {
  it('starts an upgrade at its first step', () => {
    const doc = buildDemoDoc(now)
    const u = doc.upgrades[0]!
    const first = u.tasks
      .map((t) => t.start!)
      .filter(Boolean)
      .sort()[0]
    expect(upgradeStart(u)).toBe(first)
    const sorted = [...doc.upgrades].sort(byStartDate).map(upgradeStart)
    expect(sorted).toEqual([...sorted].sort())
  })

  it('archives finished upgrades 90 days after PROD', () => {
    const doc = buildDemoDoc(now)
    const u = { ...doc.upgrades[0]!, scheduleStatus: 'ss-done' }
    const prod = u.windows.prod.start.slice(0, 10)
    expect(isArchived(u, settings, prod)).toBe(false)
    expect(isArchived(u, settings, '2099-01-01')).toBe(true)
    expect(isArchived({ ...u, scheduleStatus: 'ss-confirmed' }, settings, '2099-01-01')).toBe(false)
  })

  it('suggests P4M, the customer, the team and the contacts', () => {
    const s = assignSuggestions(
      { people: ['SDM', 'MS team'] },
      { name: 'Acme', contacts: [{ id: '1', name: 'Jo Smith', role: 'Owner' }] },
    )
    expect(s).toEqual(['P4M', 'Acme', 'P4M & Acme', 'SDM', 'MS team', 'Jo Smith'])
  })

  it('shows the patch only while the customer is still on the from release', () => {
    const doc = buildDemoDoc(now)
    const u = doc.upgrades.find((x) => x.scheduleStatus !== 'ss-done')!
    const c = { currentRelease: 'Zurich', currentPatch: 'P4' }
    expect(patchFor(u, c, settings)).toBe('P4')
    expect(patchFor(u, { ...c, currentRelease: 'Australia' }, settings)).toBe('')
    expect(patchFor({ ...u, scheduleStatus: 'ss-done' }, c, settings)).toBe('')
  })

  it('finds the Go / No-Go call step', () => {
    const u = buildDemoDoc(now).upgrades[0]!
    expect(goNoGoCall(u)).toBe(u.tasks.find((t) => t.name === 'Go / No-Go call')!.start)
    expect(goNoGoCall({ tasks: [] })).toBeNull()
  })
})

describe('Ken meeting: plan end, shift from a step, milestones', () => {
  it('ends an upgrade at its last step', () => {
    const u = buildDemoDoc(now).upgrades[0]!
    const last = u.tasks
      .map((t) => t.end ?? t.start)
      .filter(Boolean)
      .sort()
      .at(-1)
    expect(upgradeEnd(u)).toBe(last)
    expect(upgradeEnd(u) >= upgradeStart(u)).toBe(true)
  })

  it('moves one step, the later steps and the later windows only', () => {
    const u = buildDemoDoc(now).upgrades[0]!
    const uat = u.tasks.find((t) => t.name === 'User acceptance testing')!
    const before = u.tasks.find((t) => t.start! < uat.start!)!
    const r = shiftFromTask(u, uat.id, 5)
    const get = (id: string) => r.tasks.find((t) => t.id === id)!
    expect(get(uat.id).start).toBe(addDaysIso(uat.start!, 5))
    expect(get(uat.id).datesManuallySet).toBe(true)
    expect(get(before.id).start).toBe(before.start)
    expect(r.windows.prod.start.slice(0, 10)).toBe(addDaysIso(u.windows.prod.start.slice(0, 10), 5))
    expect(r.windows.dev).toBe(u.windows.dev)
    expect(r.movedWindows).toContain('prod')
    expect(r.movedWindows).not.toContain('dev')
    expect(shiftFromTask(u, uat.id, 0).moved).toBe(0)
  })

  it('marks key events in the activity log', () => {
    expect(isMilestoneEntry({ kind: 'milestone', text: 'x' })).toBe(true)
    expect(isMilestoneEntry({ kind: 'auto', text: 'PROD window: Planned → Done' })).toBe(true)
    expect(
      isMilestoneEntry({ kind: 'auto', text: '"Freeze on DEV instance": Not Started → Completed' }),
    ).toBe(true)
    expect(isMilestoneEntry({ kind: 'auto', text: 'Task added in DEV' })).toBe(false)
    expect(isMilestoneEntry({ kind: 'note', text: 'clone done' })).toBe(false)
  })

  it('starts new upgrades with the first internal status and empty roles', () => {
    const doc = buildDemoDoc(now)
    const u = doc.upgrades[0]!
    expect(u.roles.sdm).toBe('Alex Demo')
    expect(doc.settings.internalStatuses[0]!.id).toBe('is-upcoming')
    expect(doc.settings.clashExempt).toContain('P4M')
  })
})
