/**
 * Fictional demo data. These companies do not exist. Real customer names must
 * never be added to the code: they only live in the private tracker.json.
 * Dates are relative to "today" so the demo always looks current.
 */
import { addDaysIso, todayCet } from '@/lib/dates'
import { DEFAULT_ENV_NAMES, emptyDoc, newGoNoGo } from '@/lib/model/defaults'
import {
  DEFAULT_TEMPLATE_ID,
  type Customer,
  type Task,
  type TrackerDoc,
  type Upgrade,
  type UpgradeWindow,
} from '@/lib/model/types'
import { generateTasks, statusCategory } from '@/lib/template/schedule'

interface DemoCustomer {
  key: string
  name: string
  shortName: string
  color: string
  contact: string
  consultants: string[]
}

const CUSTOMERS: DemoCustomer[] = [
  {
    key: 'acme',
    name: 'Acme Corp',
    shortName: 'ACME',
    color: '#E1292C',
    contact: 'Jane Doe',
    consultants: ['Alex Demo'],
  },
  {
    key: 'globex',
    name: 'Globex',
    shortName: 'GLX',
    color: '#0EA5E9',
    contact: 'John Roe',
    consultants: ['Alex Demo', 'Sam Sample'],
  },
  {
    key: 'initech',
    name: 'Initech',
    shortName: 'INI',
    color: '#8B5CF6',
    contact: 'Max Mustermann',
    consultants: ['Sam Sample'],
  },
  {
    key: 'northwind',
    name: 'Northwind Traders',
    shortName: 'NWT',
    color: '#10B981',
    contact: 'Erika Mustermann',
    consultants: ['Alex Demo'],
  },
  {
    key: 'contoso',
    name: 'Contoso Health',
    shortName: 'CTH',
    color: '#F59E0B',
    contact: 'Juan Pérez',
    consultants: ['Sam Sample'],
  },
  {
    key: 'fabrikam',
    name: 'Fabrikam',
    shortName: 'FAB',
    color: '#EC4899',
    contact: 'Ola Nordmann',
    consultants: [],
  },
]

interface DemoUpgrade {
  customer: string
  dev: number
  uat: number | null
  prod: number
  time: string
  status: string
  internal: string
  /** fictional people: SDM, Technical Owner, Supporting TC, Architect */
  roles: [string, string, string, string]
  blockedStep?: string
}

const UPGRADES: DemoUpgrade[] = [
  {
    customer: 'acme',
    dev: -20,
    uat: -10,
    prod: 4,
    time: '00:15',
    status: 'ss-in-progress',
    internal: 'is-executing',
    roles: ['Alex Demo', 'Sam Sample', '', ''],
    blockedStep: 'step-15',
  },
  {
    customer: 'globex',
    dev: 6,
    uat: null,
    prod: 20,
    time: '00:15',
    status: 'ss-confirmed',
    internal: 'is-team-complete',
    roles: ['Alex Demo', 'Kim Example', '', ''],
  },
  {
    customer: 'initech',
    dev: 12,
    uat: 19,
    prod: 33,
    time: '22:00',
    status: 'ss-requested',
    internal: 'is-assigning',
    roles: ['Sam Sample', '', '', 'Alex Demo'],
  },
  {
    customer: 'northwind',
    dev: -45,
    uat: -35,
    prod: -21,
    time: '00:15',
    status: 'ss-done',
    internal: 'is-closed',
    roles: ['Sam Sample', 'Kim Example', '', ''],
  },
  {
    customer: 'contoso',
    dev: 4,
    uat: 11,
    prod: 20,
    time: '01:00',
    status: 'ss-confirmed',
    internal: 'is-upcoming',
    roles: ['Alex Demo', 'Sam Sample', 'Kim Example', ''],
  },
]

export function buildDemoDoc(now: Date = new Date()): TrackerDoc {
  const doc = emptyDoc(now)
  doc.settings.people = [...doc.settings.people, 'Alex Demo', 'Sam Sample', 'Kim Example']
  const today = todayCet(now)
  const stamp = now.toISOString()
  const ids = new Map<string, string>()

  doc.customers = CUSTOMERS.map((c): Customer => {
    const id = `demo-${c.key}`
    ids.set(c.key, id)
    const host = c.key
    return {
      id,
      name: c.name,
      shortName: c.shortName,
      color: c.color,
      snContact: c.contact,
      consultants: c.consultants,
      instances: {
        dev: `https://${host}dev.service-now.com`,
        uat: `https://${host}uat.service-now.com`,
        prod: `https://${host}.service-now.com`,
      },
      envNames: { ...DEFAULT_ENV_NAMES },
      currentRelease: 'Zurich',
      currentPatch: '',
      releaseCheckedAt: null,
      documents: [],
      contacts: [],
      templateId: '',
      notes: 'Fictional demo customer.',
      active: c.key !== 'fabrikam',
    }
  })

  const windowAt = (offset: number, time: string): UpgradeWindow => {
    const date = addDaysIso(today, offset)
    const status = offset < 0 ? 'ws-done' : offset < 8 ? 'ws-confirmed' : 'ws-planned'
    return { start: `${date}T${time}`, durationHours: 3, status, chg: '', updatedAt: stamp }
  }

  doc.upgrades = UPGRADES.map((u, i): Upgrade => {
    const windows = {
      dev: windowAt(u.dev, u.time),
      uat: u.uat == null ? null : windowAt(u.uat, u.time),
      prod: windowAt(u.prod, u.time),
    }
    const tasks: Task[] = generateTasks({
      template: doc.templates[0]!,
      windows,
      family: 'Australia',
      settings: doc.settings,
      customerName: CUSTOMERS.find((c) => c.key === u.customer)?.name,
      now,
    }).map((t) => {
      if (statusCategory(doc.settings.taskStatuses, t.status) === 'na' || !t.start || !t.end)
        return t
      let status = t.status
      if (u.status === 'ss-done' || t.end < today) status = 'ts-completed'
      else if (t.start <= today) status = 'ts-in-progress'
      if (t.templateStepId === u.blockedStep) status = 'ts-blocked'
      return { ...t, status, id: `demo-${u.customer}-${t.templateStepId}` }
    })
    return {
      id: `demo-upg-${i + 1}`,
      customerId: ids.get(u.customer) ?? '',
      family: 'Australia',
      fromFamily: 'Zurich',
      cycle: '2026-H2',
      scheduleStatus: u.status,
      internalStatus: u.internal,
      roles: {
        sdm: u.roles[0],
        technicalOwner: u.roles[1],
        supportingTc: u.roles[2],
        architect: u.roles[3],
      },
      templateId: DEFAULT_TEMPLATE_ID,
      notes: '',
      goNoGo:
        u.prod < 0
          ? { decision: 'go', date: addDaysIso(today, u.prod - 3), by: 'SDM' }
          : newGoNoGo(),
      windows,
      extraWindows: [],
      documents: [],
      lessonsLearned: '',
      tasks,
      canvas: {},
      log: [{ at: stamp, text: 'Demo upgrade created', kind: 'auto' }],
      createdAt: stamp,
      updatedAt: stamp,
    }
  })
  return doc
}
