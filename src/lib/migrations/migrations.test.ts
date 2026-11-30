import { describe, expect, it } from 'vitest'
import { buildDemoDoc } from '@/demo/demo-data'
import { customerDefaults, emptyDoc } from '@/lib/model/defaults'
import { DEFAULT_TEMPLATE_ID } from '@/lib/model/types'
import { MigrationError, migrate, parseDocText } from '.'

describe('schema migration', () => {
  it('accepts a current document unchanged', () => {
    const doc = buildDemoDoc(new Date('2026-11-04T10:00:00Z'))
    expect(migrate(JSON.parse(JSON.stringify(doc)))).toEqual(doc)
  })

  it('fills missing sections of a hand-edited file', () => {
    const doc = migrate({ schemaVersion: 1, customers: [] })
    expect(doc.templates[0]!.steps).toHaveLength(24)
    expect(doc.settings.people).toEqual(['P4M', 'SDM', 'MS team'])
    expect(doc.upgrades).toEqual([])
  })

  it('treats a missing schemaVersion as version 1 and upgrades it', () => {
    expect(migrate({ customers: [] }).schemaVersion).toBe(3)
  })

  it('refuses data from a newer app version', () => {
    expect(() => migrate({ ...emptyDoc(), schemaVersion: 99 })).toThrow(/newer version/)
  })

  it('reports where invalid data is', () => {
    const bad = { ...emptyDoc(), customers: [{ id: 'x' }] }
    expect(() => migrate(bad)).toThrow(MigrationError)
    expect(() => migrate(bad)).toThrow(/customers\.0/)
  })

  it('rejects non-JSON and non-objects', () => {
    expect(() => parseDocText('not json')).toThrow(/not valid JSON/)
    expect(() => parseDocText('[1,2]')).toThrow(/expected a JSON object/)
  })

  it('round-trips accented names', () => {
    const doc = emptyDoc()
    doc.customers.push({
      id: 'c1',
      name: 'Société Générale Zürich',
      shortName: 'SGZ',
      color: '#E1292C',
      ...customerDefaults(),
      snContact: 'José Ñúñez',
    })
    expect(parseDocText(JSON.stringify(doc)).customers[0]!.name).toBe('Société Générale Zürich')
  })

  it('accepts a raster logo and rejects SVG or script URLs', () => {
    const doc = emptyDoc()
    const customer = {
      id: 'c1',
      name: 'Logo Co',
      shortName: 'LC',
      color: '#E1292C',
      snContact: '',
      consultants: [],
      instances: { dev: '', uat: '', prod: '' },
      notes: '',
      active: true,
    }
    const png =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    expect(migrate({ ...doc, customers: [{ ...customer, logo: png }] }).customers[0]!.logo).toBe(
      png,
    )
    expect(migrate({ ...doc, customers: [customer] }).customers[0]!.logo).toBeUndefined()
    expect(() =>
      migrate({ ...doc, customers: [{ ...customer, logo: 'data:image/svg+xml;base64,PHN2Zz4=' }] }),
    ).toThrow(/logo/)
    expect(() =>
      migrate({ ...doc, customers: [{ ...customer, logo: 'javascript:alert(1)' }] }),
    ).toThrow(/logo/)
  })
})

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * The demo document in the version 2 shape (as the previous app stored it):
 * time zones, Owner / Assignee, Go / No-Go per window, one template, a case link.
 */
function v2Doc(): any {
  const doc = JSON.parse(JSON.stringify(buildDemoDoc(new Date('2026-11-04T10:00:00Z'))))
  doc.schemaVersion = 2
  doc.settings.displayTimeZone = 'Europe/Lisbon'
  doc.settings.defaultWindowTimeZone = 'Europe/Zurich'
  doc.settings.owners = ['P4M', 'Client', 'P4M & Client']
  doc.settings.assignees = ['SDM', 'MS team', 'Client']
  doc.settings.people = ['Ana']
  doc.template = {
    steps: doc.templates[0].steps.map(({ defaultAssignedTo, ...s }: any) => ({
      ...s,
      defaultOwner: 'P4M',
      defaultAssignee: defaultAssignedTo === '{customer}' ? 'Client' : defaultAssignedTo,
    })),
  }
  delete doc.templates
  for (const c of doc.customers) {
    delete c.contacts
    delete c.templateId
  }
  for (const u of doc.upgrades) {
    const c = doc.customers.find((x: any) => x.id === u.customerId)
    u.snCaseUrl = 'https://example.service-now.com/case'
    for (const env of ['dev', 'uat', 'prod']) {
      const w = u.windows[env]
      if (!w) continue
      w.timeZone = 'Europe/London'
      w.goNoGo = env === 'prod' ? u.goNoGo : { decision: 'pending', date: null, by: '' }
      delete w.chg
    }
    delete u.goNoGo
    delete u.templateId
    for (const t of u.tasks) {
      t.owner = 'P4M'
      t.assignee = t.assignedTo === c.name ? 'Client' : t.assignedTo
      t.assignedTo = ''
      if (t.time) t.time.timeZone = 'Europe/London'
    }
  }
  return doc
}

describe('version 1 to 2', () => {
  /** A version 1 document as the app before that stored it. */
  function v1Doc() {
    const doc = v2Doc()
    doc.schemaVersion = 1
    delete doc.settings.people
    doc.settings.scheduleStatuses = [
      { id: 'ss-requested', label: 'Requested', tone: 'amber', category: 'planned' },
      { id: 'ss-confirmed', label: 'Confirmed', tone: 'sky', category: 'confirmed' },
      {
        id: 'ss-customer-start',
        label: 'Customer confirmed start',
        tone: 'teal',
        category: 'confirmed',
      },
      { id: 'ss-in-progress', label: 'In progress', tone: 'violet', category: 'active' },
      { id: 'ss-done', label: 'Done', tone: 'green', category: 'done' },
      { id: 'ss-cancelled', label: 'Cancelled', tone: 'slate', category: 'cancelled' },
    ]
    for (const c of doc.customers)
      for (const k of [
        'envNames',
        'currentRelease',
        'currentPatch',
        'releaseCheckedAt',
        'documents',
      ])
        delete c[k]
    for (const u of doc.upgrades) {
      for (const k of ['extraWindows', 'documents', 'lessonsLearned']) delete u[k]
      for (const env of ['dev', 'uat', 'prod']) if (u.windows[env]) delete u.windows[env].goNoGo
      for (const t of u.tasks) {
        delete t.assignedTo
        if (/freeze/i.test(t.name)) t.kind = 'milestone'
      }
    }
    for (const s of doc.template.steps) {
      s.name = s.name.replace('{test}', 'UAT')
      if (/freeze/i.test(s.name)) s.kind = 'milestone'
    }
    return doc
  }

  it('fills the new fields with safe defaults', () => {
    const doc = migrate(v1Doc())
    expect(doc.schemaVersion).toBe(3)
    expect(doc.customers[0]!.envNames).toEqual({ dev: 'DEV', uat: 'UAT', prod: 'PROD' })
    expect(doc.customers[0]!.documents).toEqual([])
    const u = doc.upgrades[0]!
    expect(u.extraWindows).toEqual([])
    expect(u.lessonsLearned).toBe('')
  })

  it('turns the statuses into the approval flow', () => {
    const raw = v1Doc()
    raw.upgrades[0].scheduleStatus = 'ss-customer-start'
    const doc = migrate(raw)
    expect(doc.settings.scheduleStatuses.map((s) => s.label)).toEqual([
      'Proposed',
      'Pending approval',
      'Approved',
      'In progress',
      'Done',
      'Cancelled',
    ])
    expect(doc.upgrades[0]!.scheduleStatus).toBe('ss-confirmed')
  })

  it('keeps status names the user changed', () => {
    const raw = v1Doc()
    raw.settings.scheduleStatuses[0].label = 'Asked customer'
    expect(migrate(raw).settings.scheduleStatuses[1]!.label).toBe('Asked customer')
  })

  it('makes freeze steps multi-day and names the test environment {test} in the template', () => {
    const doc = migrate(v1Doc())
    const steps = doc.templates[0]!.steps
    const freeze = steps.find((s) => /freeze/i.test(s.name))!
    expect(freeze.kind).toBe('task')
    expect(steps.some((s) => s.name === 'Upgrade {test} to {family} release')).toBe(true)
    expect(steps.some((s) => s.name === 'User acceptance testing')).toBe(true)
    expect(doc.upgrades[0]!.tasks.find((t) => /freeze/i.test(t.name))!.kind).toBe('task')
  })

  it('records Go when PROD is already done and sets the current release', () => {
    const raw = v1Doc()
    raw.upgrades[0].scheduleStatus = 'ss-done'
    raw.upgrades[0].windows.prod.status = 'ws-done'
    const doc = migrate(raw)
    expect(doc.upgrades[0]!.goNoGo.decision).toBe('go')
    expect(doc.customers.find((c) => c.id === doc.upgrades[0]!.customerId)!.currentRelease).toBe(
      'Australia',
    )
  })

  it('migrating twice changes nothing more', () => {
    const once = migrate(v1Doc())
    expect(migrate(JSON.parse(JSON.stringify(once)))).toEqual(once)
  })
})

describe('version 2 to 3', () => {
  it('drops time zones and keeps the same hour', () => {
    const raw = v2Doc()
    const start = raw.upgrades[0].windows.prod.start
    const doc = migrate(raw)
    const prod = doc.upgrades[0]!.windows.prod as unknown as Record<string, unknown>
    expect(prod.start).toBe(start)
    expect(prod.timeZone).toBeUndefined()
    expect('displayTimeZone' in doc.settings).toBe(false)
    const timed = doc.upgrades[0]!.tasks.find((t) => t.time)!
    expect(Object.keys(timed.time!)).toEqual(['start', 'end'])
  })

  it('merges Owner, Assignee and Assigned to into one Assigned to', () => {
    const raw = v2Doc()
    const name = raw.customers.find((c: any) => c.id === raw.upgrades[0].customerId).name
    raw.upgrades[0].tasks[0].assignee = 'MS team'
    raw.upgrades[0].tasks[0].assignedTo = 'Ana'
    raw.upgrades[0].tasks[1].assignee = 'Client'
    raw.upgrades[0].tasks[2].assignee = 'SDM'
    const doc = migrate(raw)
    const tasks = doc.upgrades[0]!.tasks
    expect(tasks[0]!.assignedTo).toBe('Ana')
    expect(tasks[1]!.assignedTo).toBe(name)
    expect(tasks[2]!.assignedTo).toBe('SDM')
    expect('owner' in tasks[0]!).toBe(false)
    expect(doc.settings.people).toEqual(['Ana', 'P4M', 'SDM', 'MS team'])
  })

  it('turns the template into the Default template with {customer}', () => {
    const doc = migrate(v2Doc())
    expect(doc.templates).toHaveLength(1)
    expect(doc.templates[0]!.id).toBe(DEFAULT_TEMPLATE_ID)
    expect(doc.templates[0]!.name).toBe('Default')
    const uat = doc.templates[0]!.steps.find((s) => s.name === 'User acceptance testing')!
    expect(uat.defaultAssignedTo).toBe('{customer}')
    expect(doc.upgrades.every((u) => u.templateId === DEFAULT_TEMPLATE_ID)).toBe(true)
    expect(doc.customers.every((c) => c.templateId === '' && c.contacts.length === 0)).toBe(true)
  })

  it('keeps only the PROD Go / No-Go, on the upgrade', () => {
    const raw = v2Doc()
    raw.upgrades[0].windows.prod.goNoGo = { decision: 'nogo', date: '2026-12-01', by: 'SDM' }
    raw.upgrades[0].windows.dev.goNoGo = { decision: 'go', date: '2026-11-20', by: 'SDM' }
    const doc = migrate(raw)
    expect(doc.upgrades[0]!.goNoGo).toEqual({ decision: 'nogo', date: '2026-12-01', by: 'SDM' })
    expect('goNoGo' in doc.upgrades[0]!.windows.dev).toBe(false)
  })

  it('adds an empty CHG to every window and drops the case link', () => {
    const doc = migrate(v2Doc())
    const u = doc.upgrades[0]!
    expect(u.windows.dev.chg).toBe('')
    expect(u.windows.prod.chg).toBe('')
    expect('snCaseUrl' in u).toBe(false)
  })

  it('reads a part written without the newest fields', () => {
    const doc = JSON.parse(JSON.stringify(buildDemoDoc(new Date('2026-11-04T10:00:00Z'))))
    delete doc.customers[0].envNames
    delete doc.customers[0].contacts
    delete doc.upgrades[0].extraWindows
    delete doc.upgrades[0].goNoGo
    delete doc.upgrades[0].windows.dev.chg
    const out = migrate(doc)
    expect(out.customers[0]!.envNames.uat).toBe('UAT')
    expect(out.customers[0]!.contacts).toEqual([])
    expect(out.upgrades[0]!.goNoGo.decision).toBe('pending')
    expect(out.upgrades[0]!.windows.dev.chg).toBe('')
  })
})

describe('people and internal status', () => {
  it('fills roles, internal status and clash settings in data saved before them', () => {
    const doc = JSON.parse(JSON.stringify(buildDemoDoc(new Date('2026-11-04T10:00:00Z'))))
    delete doc.settings.internalStatuses
    delete doc.settings.clashExempt
    for (const u of doc.upgrades) {
      delete u.roles
      delete u.internalStatus
    }
    const out = migrate(doc)
    expect(out.settings.internalStatuses.map((s) => s.label)).toContain('Team complete')
    expect(out.settings.clashExempt).toEqual(['P4M'])
    const done = out.upgrades.find((u) => u.scheduleStatus === 'ss-done')!
    const open = out.upgrades.find((u) => u.scheduleStatus !== 'ss-done')!
    expect(done.internalStatus).toBe('is-closed')
    expect(open.internalStatus).toBe('is-upcoming')
    expect(open.roles).toEqual({ sdm: '', technicalOwner: '', supportingTc: '', architect: '' })
  })
})
