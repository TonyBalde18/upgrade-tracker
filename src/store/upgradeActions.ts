/**
 * Edits to upgrades, tasks, windows, the template and customers.
 * Each call is one undo step and one line in the next save's commit message,
 * e.g. `Acme Corp - Australia: "Upgrade DEV to Australia release" → Completed`.
 */
import type { Draft } from 'immer'
import { addDaysIso, formatDay } from '@/lib/dates'
import { newId } from '@/lib/id'
import {
  DEFAULT_TEMPLATE_ID,
  type Customer,
  type DocLink,
  type EnvKey,
  type ExtraWindow,
  type GoNoGo,
  type NamedTemplate,
  type Phase,
  type Task,
  type RoleKey,
  ROLE_LABEL,
  type TemplateStep,
  type TrackerDoc,
  type Upgrade,
  type UpgradeWindow,
} from '@/lib/model/types'
import { defaultTemplate } from '@/lib/model/defaults'
import {
  envLabel,
  stepsFromUpgrade,
  templateById,
  applyTemplate,
  buildUpgrade,
  duplicateForNextCycle,
  moveTask,
  setUatWindow,
  shiftFromTask,
  shiftUpgrade,
  MILESTONE_STEP,
  type NewUpgradeInput,
} from '@/lib/upgrade/logic'
import { fillFamily, recalculateTasks, firstStatusOf } from '@/lib/template/schedule'
import { useTracker } from './tracker'

const st = () => useTracker.getState()

function label(doc: TrackerDoc, u: Pick<Upgrade, 'customerId' | 'family'>): string {
  const c = doc.customers.find((x) => x.id === u.customerId)
  return `${c?.name ?? 'Unknown'} - ${u.family}`
}

function customerOf(doc: Pick<TrackerDoc, 'customers'>, u: Pick<Upgrade, 'customerId'>) {
  return doc.customers.find((x) => x.id === u.customerId)
}

/** The customer's name for an environment, e.g. "PRP" for the test one. */
function envName(doc: Pick<TrackerDoc, 'customers'>, u: Pick<Upgrade, 'customerId'>, env: EnvKey) {
  return envLabel(env, customerOf(doc, u))
}

/** The template an upgrade was made from (the default one if it was deleted). */
function templateOf(doc: Pick<TrackerDoc, 'templates'>, u: Pick<Upgrade, 'templateId'>) {
  return templateById(doc.templates as NamedTemplate[], u.templateId)
}

function customerName(doc: Pick<TrackerDoc, 'customers'>, u: Pick<Upgrade, 'customerId'>) {
  return customerOf(doc, u)?.name ?? 'Customer'
}

const GO_LABEL: Record<GoNoGo['decision'], string> = {
  pending: 'Pending',
  go: 'Go',
  nogo: 'No-Go',
}

function statusLabel(
  doc: TrackerDoc,
  list: 'scheduleStatuses' | 'internalStatuses' | 'windowStatuses' | 'taskStatuses',
  id: string,
) {
  return doc.settings[list].find((s) => s.id === id)?.label ?? id
}

/** Run a recipe on one upgrade draft; bumps updatedAt. */
function editUpgrade(
  id: string,
  description: (doc: TrackerDoc, u: Upgrade) => string,
  recipe: (u: Draft<Upgrade>, doc: Draft<TrackerDoc>) => void,
) {
  const doc = st().doc
  const u = doc.upgrades.find((x) => x.id === id)
  if (!u) return
  st().commit(description(doc, u), (d) => {
    const du = d.upgrades.find((x) => x.id === id)
    if (!du) return
    recipe(du, d)
    du.updatedAt = new Date().toISOString()
  })
}

function log(u: Draft<Upgrade>, text: string, kind: 'auto' | 'note' | 'milestone' = 'auto') {
  u.log.unshift({ at: new Date().toISOString(), text, kind })
  if (u.log.length > 500) u.log.length = 500
}

// --- upgrades ------------------------------------------------------------------

export function createUpgrade(input: NewUpgradeInput): string {
  const doc = st().doc
  const u = buildUpgrade(
    {
      ...input,
      testName: input.testName ?? envName(doc, input, 'uat'),
      customerName: input.customerName ?? customerName(doc, input),
    },
    templateById(doc.templates, input.templateId),
    doc.settings,
  )
  st().commit(
    `${label(doc, u)}: upgrade created (${u.fromFamily} → ${u.family}, ${u.cycle})`,
    (d) => {
      d.upgrades.push(u)
    },
  )
  return u.id
}

export type UpgradeMeta = Partial<
  Pick<
    Upgrade,
    | 'family'
    | 'fromFamily'
    | 'cycle'
    | 'notes'
    | 'scheduleStatus'
    | 'internalStatus'
    | 'lessonsLearned'
  >
>

export function updateUpgradeMeta(id: string, patch: UpgradeMeta) {
  editUpgrade(
    id,
    (doc, u) => {
      if (patch.scheduleStatus)
        return `${label(doc, u)}: schedule status → ${statusLabel(doc, 'scheduleStatuses', patch.scheduleStatus)}`
      if (patch.internalStatus)
        return `${label(doc, u)}: internal status → ${statusLabel(doc, 'internalStatuses', patch.internalStatus)}`
      return `${label(doc, u)}: edit ${Object.keys(patch).join(', ')}`
    },
    (u, d) => {
      if (patch.scheduleStatus && patch.scheduleStatus !== u.scheduleStatus) {
        log(
          u,
          `Schedule status: ${statusLabel(d as TrackerDoc, 'scheduleStatuses', u.scheduleStatus)} → ${statusLabel(d as TrackerDoc, 'scheduleStatuses', patch.scheduleStatus)}`,
          'milestone',
        )
      }
      if (patch.internalStatus && patch.internalStatus !== u.internalStatus) {
        log(
          u,
          `Internal status: ${statusLabel(d as TrackerDoc, 'internalStatuses', u.internalStatus)} → ${statusLabel(d as TrackerDoc, 'internalStatuses', patch.internalStatus)}`,
          'milestone',
        )
      }
      if (patch.family != null && patch.family !== u.family) {
        // keep generated names in step with the release ("Upgrade DEV to {family} release")
        const steps = new Map(templateOf(d, u).steps.map((s) => [s.id, s]))
        for (const t of u.tasks) {
          const step = t.templateStepId ? steps.get(t.templateStepId) : undefined
          const test = envName(d, u, 'uat')
          if (step && t.name === fillFamily(step.name, u.family, test))
            t.name = fillFamily(step.name, patch.family, test)
        }
        log(u, `Target release: ${u.family} → ${patch.family}`)
      }
      Object.assign(u, patch)
    },
  )
}

export function updateWindow(
  id: string,
  env: EnvKey,
  patch: Partial<Omit<UpgradeWindow, 'updatedAt'>>,
) {
  editUpgrade(
    id,
    (doc, u) => {
      if (patch.status)
        return `${label(doc, u)}: ${envName(doc, u, env)} window → ${statusLabel(doc, 'windowStatuses', patch.status)}`
      if (patch.start)
        return `${label(doc, u)}: ${envName(doc, u, env)} window moved to ${formatDay(patch.start.slice(0, 10))} ${patch.start.slice(11)}`
      return `${label(doc, u)}: edit ${envName(doc, u, env)} window`
    },
    (u, d) => {
      const w = u.windows[env]
      if (!w) return
      if (patch.status && patch.status !== w.status)
        log(
          u,
          `${envName(d, u, env)} window: ${statusLabel(d as TrackerDoc, 'windowStatuses', w.status)} → ${statusLabel(d as TrackerDoc, 'windowStatuses', patch.status)}`,
          'milestone',
        )
      if (patch.chg !== undefined && patch.chg.trim() !== w.chg)
        log(u, `${envName(d, u, env)} CHG: ${patch.chg.trim() || 'removed'}`)
      if (patch.start && patch.start !== w.start)
        log(
          u,
          `${envName(d, u, env)} window moved: ${formatDay(w.start.slice(0, 10))} ${w.start.slice(11)} → ${formatDay(patch.start.slice(0, 10))} ${patch.start.slice(11)}`,
          'milestone',
        )
      Object.assign(w, patch, { updatedAt: new Date().toISOString() })
      if (patch.chg !== undefined) w.chg = patch.chg.trim()
    },
  )
}

/** Record the Go / No-Go decision for PROD. */
export function setGoNoGo(id: string, goNoGo: GoNoGo) {
  editUpgrade(
    id,
    (doc, u) => `${label(doc, u)}: Go / No-Go → ${GO_LABEL[goNoGo.decision]}`,
    (u) => {
      if (goNoGo.decision !== u.goNoGo.decision)
        log(
          u,
          `Go / No-Go: ${GO_LABEL[u.goNoGo.decision]} → ${GO_LABEL[goNoGo.decision]}`,
          'milestone',
        )
      u.goNoGo = goNoGo
    },
  )
}

/** Add (window) or remove (null) the UAT window. */
export function setUat(id: string, uat: UpgradeWindow | null) {
  editUpgrade(
    id,
    (doc, u) =>
      `${label(doc, u)}: ${uat ? `add ${envName(doc, u, 'uat')} window` : `${envName(doc, u, 'uat')} not applicable`}`,
    (u, d) => {
      const next = setUatWindow(
        u as Upgrade,
        uat,
        templateOf(d as TrackerDoc, u),
        d.settings as TrackerDoc['settings'],
      )
      u.windows = next.windows
      u.tasks = next.tasks
      log(
        u,
        uat
          ? `${envName(d, u, 'uat')} window added (${formatDay(uat.start.slice(0, 10))})`
          : `${envName(d, u, 'uat')} set to N/A: its steps marked N/A`,
      )
    },
  )
}

export function updateTask(
  id: string,
  taskId: string,
  patch: Partial<Omit<Task, 'id' | 'updatedAt'>>,
) {
  editUpgrade(
    id,
    (doc, u) => {
      const t = u.tasks.find((x) => x.id === taskId)
      const name = t?.name ?? 'task'
      if (patch.status)
        return `${label(doc, u)}: "${name}" → ${statusLabel(doc, 'taskStatuses', patch.status)}`
      if (patch.start !== undefined || patch.end !== undefined)
        return `${label(doc, u)}: "${name}" dates changed`
      return `${label(doc, u)}: edit "${name}"`
    },
    (u, d) => {
      const t = u.tasks.find((x) => x.id === taskId)
      if (!t) return
      if (patch.status && patch.status !== t.status)
        log(
          u,
          `"${t.name}": ${statusLabel(d as TrackerDoc, 'taskStatuses', t.status)} → ${statusLabel(d as TrackerDoc, 'taskStatuses', patch.status)}`,
          t.kind === 'milestone' || MILESTONE_STEP.test(t.name) ? 'milestone' : 'auto',
        )
      const datesTouched = patch.start !== undefined || patch.end !== undefined
      Object.assign(t, patch)
      if (datesTouched) {
        t.datesManuallySet = patch.datesManuallySet ?? true
        // keep start <= end; a milestone is a single day
        if (t.start && (!t.end || t.end < t.start)) t.end = t.start
        if (t.end && !t.start) t.start = t.end
        if (t.kind === 'milestone') t.end = t.start
      }
      if (patch.kind === 'milestone') t.end = t.start
      t.updatedAt = new Date().toISOString()
    },
  )
}

export function addTask(id: string, phase: Phase): string {
  const taskId = newId('tsk')
  editUpgrade(
    id,
    (doc, u) => `${label(doc, u)}: add task in ${phase}`,
    (u, d) => {
      const sorted = [...u.tasks].sort((a, b) => a.order - b.order)
      const lastInPhase = [...sorted].reverse().find((t) => t.phase === phase)
      const ref = lastInPhase?.end ?? lastInPhase?.start ?? u.windows.dev.start.slice(0, 10)
      const insertAt = lastInPhase ? sorted.indexOf(lastInPhase) + 1 : sorted.length
      const task: Task = {
        id: taskId,
        templateStepId: null,
        name: 'New task',
        phase,
        kind: 'task',
        assignedTo: '',
        status:
          firstStatusOf(
            d.settings.taskStatuses as TrackerDoc['settings']['taskStatuses'],
            'planned',
          )?.id ?? 'ts-not-started',
        start: ref,
        end: ref,
        time: null,
        datesManuallySet: true,
        notes: '',
        link: '',
        order: insertAt,
        updatedAt: new Date().toISOString(),
      }
      sorted.splice(insertAt, 0, task as Draft<Task>)
      sorted.forEach((t, i) => (t.order = i))
      u.tasks = sorted
      log(u, `Task added in ${phase}`)
    },
  )
  return taskId
}

export function deleteTask(id: string, taskId: string) {
  editUpgrade(
    id,
    (doc, u) =>
      `${label(doc, u)}: delete "${u.tasks.find((t) => t.id === taskId)?.name ?? 'task'}"`,
    (u) => {
      const t = u.tasks.find((x) => x.id === taskId)
      if (t) log(u, `Task deleted: "${t.name}"`)
      u.tasks = u.tasks.filter((x) => x.id !== taskId)
      u.tasks.sort((a, b) => a.order - b.order).forEach((x, i) => (x.order = i))
    },
  )
}

export function reorderTask(id: string, activeId: string, overId: string) {
  editUpgrade(
    id,
    (doc, u) => `${label(doc, u)}: reorder tasks`,
    (u) => {
      u.tasks = moveTask(u.tasks as Task[], activeId, overId)
    },
  )
}

export function recalculate(
  id: string,
  overwriteManual: boolean,
): { changed: number; skipped: number } {
  const doc = st().doc
  const u = doc.upgrades.find((x) => x.id === id)
  if (!u) return { changed: 0, skipped: 0 }
  const res = recalculateTasks(u, templateOf(doc, u), doc.settings, overwriteManual)
  if (res.changed === 0) return { changed: 0, skipped: res.skippedManual }
  editUpgrade(
    id,
    (d, x) => `${label(d, x)}: recalculate dates from windows`,
    (du) => {
      du.tasks = res.tasks
      log(
        du,
        `Dates recalculated from the windows (${res.changed} task(s)${res.skippedManual ? `, ${res.skippedManual} manual kept` : ''})`,
      )
    },
  )
  return { changed: res.changed, skipped: res.skippedManual }
}

export function shiftDates(id: string, days: number, includeWindows: boolean) {
  if (days === 0) return
  editUpgrade(
    id,
    (doc, u) => `${label(doc, u)}: shift all dates by ${days > 0 ? '+' : ''}${days} day(s)`,
    (u) => {
      const next = shiftUpgrade(u as Upgrade, days, includeWindows)
      u.windows = next.windows
      u.extraWindows = next.extraWindows
      u.tasks = next.tasks
      log(
        u,
        `All ${includeWindows ? 'windows and task ' : 'task '}dates shifted by ${days > 0 ? '+' : ''}${days} day(s)`,
      )
    },
  )
}

/** Move one step and everything after it by N days (see shiftFromTask). */
export function shiftFrom(id: string, taskId: string, days: number): number {
  const doc = st().doc
  const u = doc.upgrades.find((x) => x.id === id)
  const t = u?.tasks.find((x) => x.id === taskId)
  if (!u || !t || days === 0) return 0
  const res = shiftFromTask(u, taskId, days)
  if (res.moved === 0) return 0
  const sign = days > 0 ? '+' : ''
  editUpgrade(
    id,
    (d, x) => `${label(d, x)}: "${t.name}" and later steps ${sign}${days} day(s)`,
    (du, d) => {
      du.tasks = res.tasks
      du.windows = res.windows
      du.extraWindows = res.extraWindows
      const wins = res.movedWindows.map((k) =>
        k.startsWith('x:')
          ? (u.extraWindows.find((x) => `x:${x.id}` === k)?.name ?? 'Extra')
          : envName(d, u, k as EnvKey),
      )
      log(
        du,
        `From "${t.name}" on: ${res.moved} step(s)${wins.length ? ` and the ${wins.join(', ')} window(s)` : ''} moved ${sign}${days} day(s)`,
        'milestone',
      )
    },
  )
  return res.moved
}

/** Set a person of an upgrade (SDM, Technical Owner, Supporting TC, Architect). */
export function setRole(id: string, role: RoleKey, name: string) {
  const clean = name.trim().replace(/\s+/g, ' ')
  const u = st().doc.upgrades.find((x) => x.id === id)
  if (!u || (u.roles[role] ?? '') === clean) return
  editUpgrade(
    id,
    (doc, x) => `${label(doc, x)}: ${ROLE_LABEL[role]} → ${clean || 'nobody'}`,
    (x) => {
      log(x, `${ROLE_LABEL[role]}: ${clean || 'removed'}`)
      x.roles[role] = clean
    },
  )
}

/** Re-apply the upgrade's template, or switch it to another template. */
export function applyTemplateToUpgrade(
  id: string,
  templateId?: string,
): { added: number; detached: number } {
  const doc = st().doc
  const u = doc.upgrades.find((x) => x.id === id)
  if (!u) return { added: 0, detached: 0 }
  const tpl = templateById(doc.templates, templateId ?? u.templateId)
  const res = applyTemplate(
    u,
    tpl,
    doc.settings,
    new Date(),
    envName(doc, u, 'uat'),
    customerName(doc, u),
  )
  editUpgrade(
    id,
    (d, x) => `${label(d, x)}: apply template ${tpl.name}`,
    (du) => {
      du.tasks = res.tasks
      du.templateId = tpl.id
      log(
        du,
        `Template "${tpl.name}" applied (${res.added} new step(s)${res.detached ? `, ${res.detached} kept as custom` : ''})`,
      )
    },
  )
  return res
}

export function duplicateUpgrade(
  id: string,
  opts: { family: string; cycle: string; shiftDays: number },
): string | null {
  const doc = st().doc
  const u = doc.upgrades.find((x) => x.id === id)
  if (!u) return null
  const copy = duplicateForNextCycle(
    u,
    { ...opts, testName: envName(doc, u, 'uat'), customerName: customerName(doc, u) },
    templateOf(doc, u),
    doc.settings,
  )
  st().commit(`${label(doc, copy)}: duplicated for ${copy.cycle}`, (d) => {
    d.upgrades.push(copy)
  })
  return copy.id
}

export function deleteUpgrade(id: string) {
  const doc = st().doc
  const u = doc.upgrades.find((x) => x.id === id)
  if (!u) return
  st().commit(`${label(doc, u)}: upgrade deleted`, (d) => {
    d.upgrades = d.upgrades.filter((x) => x.id !== id)
  })
}

export function addNote(id: string, text: string) {
  const clean = text.trim()
  if (!clean) return
  editUpgrade(
    id,
    (doc, u) => `${label(doc, u)}: note added`,
    (u) => log(u, clean, 'note'),
  )
}

export function deleteLogEntry(id: string, at: string, text: string) {
  editUpgrade(
    id,
    (doc, u) => `${label(doc, u)}: note removed`,
    (u) => {
      u.log = u.log.filter((e) => !(e.at === at && e.text === text))
    },
  )
}

export function saveCanvasPositions(
  id: string,
  positions: Record<string, { x: number; y: number }> | undefined,
) {
  editUpgrade(
    id,
    (doc, u) => `${label(doc, u)}: canvas layout`,
    (u) => {
      u.canvas.nodePositions = positions
    },
  )
}

// --- templates -----------------------------------------------------------------

function tplDraft(d: Draft<TrackerDoc>, templateId: string) {
  return d.templates.find((t) => t.id === templateId)
}

function tplName(templateId: string) {
  return st().doc.templates.find((t) => t.id === templateId)?.name ?? 'Template'
}

export function updateStep(
  templateId: string,
  stepId: string,
  patch: Partial<Omit<TemplateStep, 'id'>>,
) {
  const step = templateById(st().doc.templates, templateId).steps.find((s) => s.id === stepId)
  st().commit(`${tplName(templateId)}: edit "${patch.name ?? step?.name ?? stepId}"`, (d) => {
    const s = tplDraft(d, templateId)?.steps.find((x) => x.id === stepId)
    if (!s) return
    Object.assign(s, patch)
    if (s.kind === 'milestone') s.durationDays = 1
    if (s.timeMode !== 'fixed') s.fixedTime = null
    else if (!s.fixedTime) s.fixedTime = '10:00'
  })
}

export function addStep(templateId: string, afterId?: string): string {
  const id = newId('step')
  st().commit(`${tplName(templateId)}: add step`, (d) => {
    const steps = tplDraft(d, templateId)?.steps
    if (!steps) return
    const i = afterId ? steps.findIndex((s) => s.id === afterId) : steps.length - 1
    const ref = steps[i]
    steps.splice(i + 1, 0, {
      id,
      name: 'New step',
      phase: ref?.phase ?? 'Preparation',
      defaultAssignedTo: ref?.defaultAssignedTo ?? '',
      anchor: ref?.anchor ?? 'dev',
      offsetDays: ref?.offsetDays ?? 0,
      durationDays: 1,
      kind: 'task',
      avoidWeekend: true,
      timeMode: 'none',
      fixedTime: null,
    })
  })
  return id
}

export function deleteStep(templateId: string, stepId: string) {
  const step = templateById(st().doc.templates, templateId).steps.find((s) => s.id === stepId)
  st().commit(`${tplName(templateId)}: delete "${step?.name ?? stepId}"`, (d) => {
    const t = tplDraft(d, templateId)
    if (t) t.steps = t.steps.filter((s) => s.id !== stepId)
  })
}

export function moveStep(templateId: string, activeId: string, overId: string) {
  st().commit(`${tplName(templateId)}: reorder steps`, (d) => {
    const steps = tplDraft(d, templateId)?.steps
    if (!steps) return
    const from = steps.findIndex((s) => s.id === activeId)
    const to = steps.findIndex((s) => s.id === overId)
    if (from < 0 || to < 0) return
    const [item] = steps.splice(from, 1)
    if (item) steps.splice(to, 0, item)
  })
}

/** Replace a template's steps with the standard 24 steps. */
export function resetTemplate(templateId: string) {
  st().commit(`${tplName(templateId)}: reset to the standard 24 steps`, (d) => {
    const t = tplDraft(d, templateId)
    if (!t) return
    const std = defaultTemplate().steps
    // other templates get new step ids, so their upgrades never mix with the default one
    t.steps =
      templateId === DEFAULT_TEMPLATE_ID ? std : std.map((s) => ({ ...s, id: newId('step') }))
  })
}

/** A new template with these steps (copied, with new ids). Returns its id. */
export function createTemplate(name: string, steps: TemplateStep[]): string {
  const id = newId('tpl')
  const clean = name.trim() || 'New template'
  st().commit(`Template "${clean}" created`, (d) => {
    d.templates.push({ id, name: clean, steps: steps.map((s) => ({ ...s, id: newId('step') })) })
  })
  return id
}

/** A new template made from the steps of an upgrade done before. */
export function createTemplateFromUpgrade(upgradeId: string, name: string): string | null {
  const doc = st().doc
  const u = doc.upgrades.find((x) => x.id === upgradeId)
  if (!u) return null
  const steps = stepsFromUpgrade(u, customerOf(doc, u), templateOf(doc, u), () => newId('step'))
  return createTemplate(name, steps)
}

export function renameTemplate(templateId: string, name: string) {
  const clean = name.trim()
  if (!clean) return
  st().commit(`Template "${tplName(templateId)}" renamed to "${clean}"`, (d) => {
    const t = tplDraft(d, templateId)
    if (t) t.name = clean
  })
}

/** Delete a template (not the default one). Customers using it go back to the default. */
export function deleteTemplate(templateId: string) {
  if (templateId === DEFAULT_TEMPLATE_ID) return
  st().commit(`Template "${tplName(templateId)}" deleted`, (d) => {
    d.templates = d.templates.filter((t) => t.id !== templateId)
    for (const c of d.customers) if (c.templateId === templateId) c.templateId = ''
  })
}

/** Use this template for the customer's next upgrades ("" = default). */
export function setCustomerTemplate(customerId: string, templateId: string) {
  const c = st().doc.customers.find((x) => x.id === customerId)
  if (!c) return
  st().commit(`${c.name}: template → ${templateId ? tplName(templateId) : 'Default'}`, (d) => {
    const dc = d.customers.find((x) => x.id === customerId)
    if (dc) dc.templateId = templateId === DEFAULT_TEMPLATE_ID ? '' : templateId
  })
}

// --- customers -----------------------------------------------------------------

export function deleteCustomer(id: string): boolean {
  const doc = st().doc
  if (doc.upgrades.some((u) => u.customerId === id)) return false
  const c = doc.customers.find((x) => x.id === id)
  st().commit(`Delete customer ${c?.name ?? id}`, (d) => {
    d.customers = d.customers.filter((x) => x.id !== id)
  })
  return true
}

/**
 * Move a window by N days (timeline drag). Optionally shift the tasks anchored on
 * that window by the same amount, keeping their relative spacing (and manual tweaks).
 */
export function moveWindow(id: string, env: EnvKey, days: number, shiftDependents: boolean) {
  if (days === 0) return
  editUpgrade(
    id,
    (doc, u) =>
      `${label(doc, u)}: ${envName(doc, u, env)} window moved ${days > 0 ? '+' : ''}${days} day(s)${shiftDependents ? ' with its tasks' : ''}`,
    (u, d) => {
      const w = u.windows[env]
      if (!w) return
      const from = w.start
      const stamp = new Date().toISOString()
      w.start = `${addDaysIso(w.start.slice(0, 10), days)}${w.start.slice(10)}`
      w.updatedAt = stamp
      let shifted = 0
      if (shiftDependents) {
        const anchor = new Map(templateOf(d, u).steps.map((s) => [s.id, s.anchor]))
        for (const t of u.tasks) {
          if (!t.templateStepId || anchor.get(t.templateStepId) !== env) continue
          if (t.start) t.start = addDaysIso(t.start, days)
          if (t.end) t.end = addDaysIso(t.end, days)
          if (t.start || t.end) {
            t.updatedAt = stamp
            shifted++
          }
        }
      }
      log(
        u,
        `${envName(d, u, env)} window moved: ${formatDay(from.slice(0, 10))} → ${formatDay(w.start.slice(0, 10))}${shiftDependents ? ` (${shifted} task(s) moved too)` : ''}`,
        'milestone',
      )
    },
  )
}

/** Auto-layout: forget dragged canvas positions for these upgrades (one undo step). */
export function resetCanvasPositions(ids: string[]) {
  const targets = st().doc.upgrades.filter((u) => ids.includes(u.id) && u.canvas.nodePositions)
  if (targets.length === 0) return
  st().commit(`Canvas: auto-layout ${targets.length} lane(s)`, (d) => {
    for (const u of d.upgrades) if (ids.includes(u.id)) u.canvas.nodePositions = undefined
  })
}

// --- extra windows, Go / No-Go, documents ----------------------------------------

/** Update a standard ("dev", "uat", "prod") or extra ("x:<id>") window. */
export function updateWindowByKey(
  id: string,
  key: string,
  patch: Partial<Omit<UpgradeWindow, 'updatedAt'>>,
) {
  if (key === 'dev' || key === 'uat' || key === 'prod') updateWindow(id, key, patch)
  else if (key.startsWith('x:')) updateExtraWindow(id, key.slice(2), patch)
}

/** Add a window outside DEV / test / PROD (temporary instance...), one week after PROD. */
export function addExtraWindow(id: string, name: string): string {
  const xid = newId('win')
  editUpgrade(
    id,
    (doc, u) => `${label(doc, u)}: add window "${name}"`,
    (u) => {
      const p = u.windows.prod
      u.extraWindows.push({
        ...p,
        id: xid,
        name,
        start: `${addDaysIso(p.start.slice(0, 10), 7)}${p.start.slice(10)}`,
        status: u.windows.dev.status,
        chg: '',
        updatedAt: new Date().toISOString(),
      })
      log(u, `Window "${name}" added`)
    },
  )
  return xid
}

export function updateExtraWindow(
  id: string,
  windowId: string,
  patch: Partial<Omit<ExtraWindow, 'id' | 'updatedAt'>>,
) {
  editUpgrade(
    id,
    (doc, u) => {
      const x = u.extraWindows.find((w) => w.id === windowId)
      return `${label(doc, u)}: edit window "${x?.name ?? ''}"`
    },
    (u, d) => {
      const x = u.extraWindows.find((w) => w.id === windowId)
      if (!x) return
      if (patch.status && patch.status !== x.status)
        log(
          u,
          `${x.name} window: ${statusLabel(d as TrackerDoc, 'windowStatuses', x.status)} → ${statusLabel(d as TrackerDoc, 'windowStatuses', patch.status)}`,
          'milestone',
        )
      if (patch.chg !== undefined && patch.chg.trim() !== x.chg)
        log(u, `${x.name} CHG: ${patch.chg.trim() || 'removed'}`)
      if (patch.start && patch.start !== x.start)
        log(
          u,
          `${x.name} window moved: ${formatDay(x.start.slice(0, 10))} → ${formatDay(patch.start.slice(0, 10))}`,
        )
      Object.assign(x, patch, { updatedAt: new Date().toISOString() })
    },
  )
}

export function removeExtraWindow(id: string, windowId: string) {
  editUpgrade(
    id,
    (doc, u) => {
      const x = u.extraWindows.find((w) => w.id === windowId)
      return `${label(doc, u)}: remove window "${x?.name ?? ''}"`
    },
    (u) => {
      const x = u.extraWindows.find((w) => w.id === windowId)
      u.extraWindows = u.extraWindows.filter((w) => w.id !== windowId)
      if (x) log(u, `Window "${x.name}" removed`)
    },
  )
}

export function setUpgradeDocuments(id: string, documents: DocLink[], what: string) {
  editUpgrade(
    id,
    (doc, u) => `${label(doc, u)}: ${what}`,
    (u) => {
      u.documents = documents
    },
  )
}

export function setCustomerDocuments(customerId: string, documents: DocLink[], what: string) {
  const c = st().doc.customers.find((x) => x.id === customerId)
  if (!c) return
  st().commit(`${c.name}: ${what}`, (d) => {
    const dc = d.customers.find((x) => x.id === customerId)
    if (dc) dc.documents = documents
  })
}

// --- several steps at once ------------------------------------------------------

export type BulkPatch = Partial<Pick<Task, 'status' | 'assignedTo'>> & {
  /** move start and end by this many days */
  shiftDays?: number
}

/** Apply the same change to several steps of one upgrade (one undo step). */
export function bulkUpdateTasks(id: string, taskIds: string[], patch: BulkPatch): number {
  const ids = new Set(taskIds)
  let n = 0
  const { shiftDays, ...fields } = patch
  editUpgrade(
    id,
    (doc, u) => {
      const what = patch.status
        ? `→ ${statusLabel(doc, 'taskStatuses', patch.status)}`
        : shiftDays
          ? `dates ${shiftDays > 0 ? '+' : ''}${shiftDays} day(s)`
          : `edit ${Object.keys(fields).join(', ')}`
      return `${label(doc, u)}: ${ids.size} steps ${what}`
    },
    (u, d) => {
      const stamp = new Date().toISOString()
      for (const t of u.tasks) {
        if (!ids.has(t.id)) continue
        Object.assign(t, fields)
        if (shiftDays && (t.start || t.end)) {
          if (t.start) t.start = addDaysIso(t.start, shiftDays)
          if (t.end) t.end = addDaysIso(t.end, shiftDays)
          t.datesManuallySet = true
        }
        t.updatedAt = stamp
        n++
      }
      const what = patch.status
        ? `status → ${statusLabel(d as TrackerDoc, 'taskStatuses', patch.status)}`
        : shiftDays
          ? `dates moved ${shiftDays > 0 ? '+' : ''}${shiftDays} day(s)`
          : Object.entries(fields)
              .map(([k, v]) => `${k === 'assignedTo' ? 'assigned to' : k} → ${v || 'nobody'}`)
              .join(', ')
      log(u, `${n} steps changed at once: ${what}`)
    },
  )
  return n
}

// --- customers ------------------------------------------------------------------

/** Whole-word, case-sensitive match of an environment name inside a step name. */
export function renameWord(text: string, from: string, to: string): string {
  if (!from) return text
  const esc = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return text.replace(new RegExp(`(^|[^A-Za-z0-9])${esc}(?=$|[^A-Za-z0-9])`, 'g'), `$1${to}`)
}

/**
 * Change what a customer calls its environments. A renamed environment
 * ("UAT" -> "PRP") is also renamed in the step names of that customer's upgrades.
 */
export function setEnvNames(customerId: string, envNames: Customer['envNames']) {
  const c = st().doc.customers.find((x) => x.id === customerId)
  if (!c) return
  const clean = {
    dev: envNames.dev.trim() || 'DEV',
    uat: envNames.uat.trim() || 'UAT',
    prod: envNames.prod.trim() || 'PROD',
  }
  const renames = (['dev', 'uat', 'prod'] as const)
    .map((k) => ({ from: c.envNames[k], to: clean[k] }))
    .filter((r) => r.from && r.from !== r.to)
  if (renames.length === 0) return
  st().commit(`${c.name}: environment names ${clean.dev} / ${clean.uat} / ${clean.prod}`, (d) => {
    const dc = d.customers.find((x) => x.id === customerId)
    if (!dc) return
    dc.envNames = clean
    for (const u of d.upgrades) {
      if (u.customerId !== customerId) continue
      let changed = 0
      for (const t of u.tasks) {
        let name = t.name
        for (const r of renames) name = renameWord(name, r.from, r.to)
        if (name !== t.name) {
          t.name = name
          changed++
        }
      }
      if (changed) {
        u.updatedAt = new Date().toISOString()
        log(
          u,
          `${renames.map((r) => `${r.from} renamed to ${r.to}`).join(', ')} in ${changed} step name(s)`,
        )
      }
    }
  })
}
