import { ReleaseIcon } from '@/components/ui/Release'
import { FileSpreadsheet, Printer } from 'lucide-react'
import { exportUpgradeExcel } from '@/features/excel/exportExcel'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { DropdownMenu } from 'radix-ui'
import { motion } from 'motion/react'
import { toast } from 'sonner'
import {
  ArrowLeft,
  ArrowRight,
  CalendarPlus,
  CalendarClock,
  BookmarkPlus,
  Copy,
  FolderOpen,
  History,
  LayoutTemplate,
  Lightbulb,
  Plus,
  MoreHorizontal,
  MoveHorizontal,
  RefreshCw,
  Rocket,
  Trash2,
} from 'lucide-react'
import { undo, useTracker } from '@/store/tracker'
import { useUi } from '@/store/ui'
import type { EnvKey, Task, UpgradeWindow } from '@/lib/model/types'
import { ENV_KEYS } from '@/lib/model/types'
import { addDaysIso, diffDaysIso, formatDay } from '@/lib/dates'
import { countManual, firstStatusOf, progressOf, statusCategory } from '@/lib/template/schedule'
import {
  envLabel,
  activeUpgradeFor,
  isActiveUpgrade,
  makeWindow,
  templateById,
  upgradeEnd,
  upgradeStart,
  windowOfTask,
  windowTaskId,
  windowWarnings,
} from '@/lib/upgrade/logic'
import {
  addExtraWindow,
  removeExtraWindow,
  updateExtraWindow,
  applyTemplateToUpgrade,
  createTemplateFromUpgrade,
  deleteUpgrade,
  duplicateUpgrade,
  recalculate,
  setGoNoGo,
  setUat,
  shiftDates,
  shiftFrom,
  updateTask,
  updateUpgradeMeta,
  updateWindow,
} from '@/store/upgradeActions'
import { readString, writeString } from '@/lib/storage/local'
import { Button } from '@/components/ui/Button'
import { CustomerChip } from '@/components/ui/misc'
import { EmptyState } from '@/components/ui/EmptyState'
import { ProgressRing } from '@/components/ui/ProgressRing'
import { Segmented } from '@/components/ui/Segmented'
import { Tooltip } from '@/components/ui/Tooltip'
import { Celebration } from '@/components/ui/Celebration'
import { confirm } from '@/components/ui/confirm'
import { StatusCell } from './cells'
import { Select } from '@/components/ui/Select'
import { WindowCard } from './WindowCard'
import { TaskTable, safeUrl, type TableMode } from './TaskTable'
import { ActivityLog } from './ActivityLog'
import { DetailsPanel, previousLessons } from './DetailsPanel'
import { useIsViewer } from '@/store/auth'
import { DuplicateDialog, RecalcDialog, ShiftDialog } from './PlanDialogs'
import { useToday } from './gantt'
import { PeopleBar } from './PeopleBar'

const menuItem =
  'flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-surface-2 data-[disabled]:opacity-40'

function HeadingInput({
  value,
  onCommit,
  label,
  className,
}: {
  value: string
  onCommit: (v: string) => void
  label: string
  className?: string
}) {
  return (
    <input
      key={value}
      defaultValue={value}
      aria-label={label}
      size={Math.max(4, value.length + 1)}
      onBlur={(e) => {
        const v = e.target.value.trim()
        if (v && v !== value) onCommit(v)
        else e.target.value = value
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          e.currentTarget.value = value
          e.currentTarget.blur()
        }
      }}
      className={`min-w-0 rounded-md border border-transparent bg-transparent px-1 hover:border-border focus:border-accent focus:outline-none ${className ?? ''}`}
    />
  )
}

export default function PlanPage() {
  const { upgradeId = '' } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const doc = useTracker((s) => s.doc)
  const { settings } = doc
  const upgrade = doc.upgrades.find((u) => u.id === upgradeId)
  const customer = doc.customers.find((c) => c.id === upgrade?.customerId)
  const today = useToday()

  const [mode, setModeState] = useState<TableMode>(() =>
    readString('planMode') === 'table' ? 'table' : 'split',
  )
  const setMode = (m: TableMode) => {
    setModeState(m)
    writeString('planMode', m)
  }
  const [logOpen, setLogOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const viewer = useIsViewer()
  const [recalcOpen, setRecalcOpen] = useState(false)
  const [shiftOpen, setShiftOpen] = useState(false)
  const [dupOpen, setDupOpen] = useState(false)
  const [shiftFromTask, setShiftFromTask] = useState<Task | null>(null)
  const [celebrate, setCelebrate] = useState(false)

  const progress = upgrade ? progressOf(upgrade.tasks, settings.taskStatuses) : 0
  const prevProgress = useRef(progress)
  useEffect(() => {
    if (prevProgress.current < 1 && progress >= 1 && upgrade) {
      setCelebrate(true)
      const done = firstStatusOf(settings.scheduleStatuses, 'done')
      if (done && statusCategory(settings.scheduleStatuses, upgrade.scheduleStatus) !== 'done') {
        toast.success('Every step is complete', {
          description: `Mark the upgrade as "${done.label}"?`,
          action: {
            label: `Mark ${done.label}`,
            onClick: () => updateUpgradeMeta(upgrade.id, { scheduleStatus: done.id }),
          },
          duration: 10000,
        })
      }
    }
    prevProgress.current = progress
  }, [progress, upgrade, settings.scheduleStatuses])

  // --- linking windows and their "Upgrade …" task
  const onTaskStatus = useCallback(
    (task: Task, status: string) => {
      const state = useTracker.getState().doc
      const u = state.upgrades.find((x) => x.id === upgradeId)
      if (!u) return
      updateTask(u.id, task.id, { status })
      const env = windowOfTask(u, templateById(state.templates, u.templateId), task.id)
      const win = env ? u.windows[env] : null
      if (env && win && statusCategory(state.settings.taskStatuses, status) === 'done') {
        const wDone = firstStatusOf(state.settings.windowStatuses, 'done')
        if (wDone && statusCategory(state.settings.windowStatuses, win.status) !== 'done') {
          const name = envLabel(
            env,
            state.customers.find((c) => c.id === u.customerId),
          )
          toast(`Mark the ${name} window as ${wDone.label} too?`, {
            action: {
              label: `Mark ${name} ${wDone.label}`,
              onClick: () => updateWindow(u.id, env, { status: wDone.id }),
            },
            duration: 8000,
          })
        }
      }
    },
    [upgradeId],
  )

  if (!upgrade) {
    return (
      <div className="p-4 md:p-8">
        <EmptyState
          icon={<Rocket />}
          title="Upgrade not found"
          body="It may have been deleted or the link is from other data."
          actions={
            <Link to="/">
              <Button>Back to dashboard</Button>
            </Link>
          }
        />
      </div>
    )
  }

  const template = templateById(doc.templates, upgrade.templateId)

  const onWindowChange = (env: EnvKey, patch: Partial<Omit<UpgradeWindow, 'updatedAt'>>) => {
    updateWindow(upgrade.id, env, patch)
    if (patch.start) {
      toast(`${envLabel(env, customer)} window moved`, {
        description: 'Recalculate the task dates from the windows?',
        action: { label: 'Recalculate', onClick: () => startRecalc() },
        duration: 8000,
      })
    }
    if (patch.status && statusCategory(settings.windowStatuses, patch.status) === 'done') {
      const taskId = windowTaskId(upgrade, template, env)
      const task = upgrade.tasks.find((t) => t.id === taskId)
      const tDone = firstStatusOf(settings.taskStatuses, 'done')
      if (task && tDone && statusCategory(settings.taskStatuses, task.status) !== 'done') {
        toast(`Complete "${task.name}" too?`, {
          action: {
            label: `Mark ${tDone.label}`,
            onClick: () => updateTask(upgrade.id, task.id, { status: tDone.id }),
          },
          duration: 8000,
        })
      }
    }
  }

  const runRecalc = (overwrite: boolean) => {
    setRecalcOpen(false)
    const r = recalculate(upgrade.id, overwrite)
    toast.success(
      r.changed ? `${r.changed} task date(s) updated` : 'Dates already match the windows',
      {
        description: r.skipped && !overwrite ? `${r.skipped} manual date(s) kept.` : undefined,
      },
    )
  }
  const startRecalc = () => {
    const u = useTracker.getState().doc.upgrades.find((x) => x.id === upgrade.id)
    if (u && countManual(u.tasks) > 0) setRecalcOpen(true)
    else runRecalc(false)
  }

  const addUat = () => {
    const planned = firstStatusOf(settings.windowStatuses, 'planned')?.id ?? 'ws-planned'
    const dev = upgrade.windows.dev
    setUat(
      upgrade.id,
      makeWindow(
        addDaysIso(dev.start.slice(0, 10), 7),
        dev.start.slice(11, 16),
        dev.durationHours,
        planned,
      ),
    )
  }
  const removeUat = async () => {
    if (
      await confirm({
        title: `No ${testName} for this upgrade?`,
        body: `The ${testName} window is removed and its steps are kept with status N/A. You can add ${testName} again later (Ctrl+Z also works).`,
        confirmLabel: `Set ${testName} to N/A`,
      })
    )
      setUat(upgrade.id, null)
  }

  const blockedDuplicate = (() => {
    if (isActiveUpgrade(upgrade, settings))
      return 'Each customer does one upgrade at a time. Mark this upgrade Done (or Cancelled) before planning the next cycle.'
    const other = activeUpgradeFor(upgrade.customerId, doc, upgrade.id)
    if (other)
      return `${customer?.name ?? 'This customer'} already has an active upgrade (${other.fromFamily} → ${other.family}).`
    return null
  })()

  const testName = envLabel('uat', customer)
  const warnings = windowWarnings(upgrade.windows).map((w) =>
    w
      .replace(/\bUAT\b/g, testName)
      .replace(/\bDEV\b/g, envLabel('dev', customer))
      .replace(/\bPROD\b/g, envLabel('prod', customer)),
  )
  const earlier = previousLessons(upgrade, doc.upgrades)
  const addWindow = () => {
    const name = window.prompt('Name of the extra window (e.g. TEMP, Sandbox):', 'TEMP')?.trim()
    if (name) addExtraWindow(upgrade.id, name)
  }
  const switchTemplate = async (templateId: string) => {
    if (templateId === template.id) return
    const next = templateById(doc.templates, templateId)
    if (
      await confirm({
        title: `Use the template "${next.name}"?`,
        body: 'Its steps are added to this plan with dates from the windows. Status, notes, Assigned to and dates you set by hand are kept on matching steps; steps that are not in the template stay as custom steps.',
        confirmLabel: 'Use template',
      })
    ) {
      const r = applyTemplateToUpgrade(upgrade.id, templateId)
      toast.success(`Template "${next.name}" applied`, {
        description: `${r.added} new step(s), ${r.detached} kept as custom.`,
        action: { label: 'Undo', onClick: undo },
      })
    }
  }
  const saveAsTemplate = () => {
    const name = window
      .prompt(
        'Name of the new template:',
        `${customer?.name ?? 'Customer'} (${upgrade.fromFamily} to ${upgrade.family})`,
      )
      ?.trim()
    if (!name) return
    createTemplateFromUpgrade(upgrade.id, name)
    toast.success(`Template "${name}" saved`, {
      description: 'Find it on the Template page, or link it to the customer.',
    })
  }

  return (
    <div className="relative flex h-full flex-col gap-4 overflow-hidden px-3 pt-4 pb-4 md:px-6 md:pt-5 md:pb-5">
      {/* header */}
      <div className="flex flex-wrap items-center gap-4">
        <Tooltip content="Back">
          <Button variant="ghost" size="icon" onClick={() => navigate(-1)} aria-label="Back">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Tooltip>
        <ProgressRing value={progress} size={52} />
        <div className="min-w-0">
          <Link
            to={customer ? `/customers/${customer.id}` : '/customers'}
            className="hover:underline"
          >
            <CustomerChip
              logo={customer?.logo}
              color={customer?.color ?? '#999'}
              label={customer?.name ?? 'Unknown customer'}
              className="eyebrow !text-muted"
            />
          </Link>
          <h1 className="flex flex-wrap items-center gap-1 text-xl font-bold">
            <ReleaseIcon family={upgrade.fromFamily} size={26} className="mr-1" />
            <HeadingInput
              value={upgrade.fromFamily}
              label="From release"
              onCommit={(fromFamily) => updateUpgradeMeta(upgrade.id, { fromFamily })}
              className="text-muted"
            />
            <ArrowRight className="h-4 w-4 text-accent-text" aria-label="to" />
            <ReleaseIcon family={upgrade.family} size={26} className="mr-1" />
            <HeadingInput
              value={upgrade.family}
              label="Target release"
              onCommit={(family) => updateUpgradeMeta(upgrade.id, { family })}
            />
            <span className="ml-2 rounded-md bg-surface-3 px-1 text-sm font-medium text-muted">
              <HeadingInput
                value={upgrade.cycle}
                label="Cycle"
                onCommit={(cycle) => updateUpgradeMeta(upgrade.id, { cycle })}
              />
            </span>
          </h1>
          <Tooltip content="From the first step to the last step of the plan">
            <div className="w-fit px-1 text-xs text-muted tabular">
              Plan: {formatDay(upgradeStart(upgrade), 'EEE d MMM')} to{' '}
              {formatDay(upgradeEnd(upgrade), 'EEE d MMM yyyy')} ·{' '}
              {Math.ceil((diffDaysIso(upgradeEnd(upgrade), upgradeStart(upgrade)) + 1) / 7)} weeks
            </div>
          </Tooltip>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="px-1 text-[0.65rem] text-subtle">Approval</span>
          <Tooltip content="Approval status, agreed with the customer. Shown in exports.">
            <div>
              <StatusCell
                value={upgrade.scheduleStatus}
                statuses={settings.scheduleStatuses}
                onCommit={(scheduleStatus) => updateUpgradeMeta(upgrade.id, { scheduleStatus })}
                ariaLabel="Approval status"
                size="md"
              />
            </div>
          </Tooltip>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="px-1 text-[0.65rem] text-subtle">Internal</span>
          <Tooltip content="Internal status: our own follow-up (people, rescheduling...). Never in exports for the customer.">
            <div>
              <StatusCell
                value={upgrade.internalStatus}
                statuses={settings.internalStatuses}
                onCommit={(internalStatus) => updateUpgradeMeta(upgrade.id, { internalStatus })}
                ariaLabel="Internal status"
                size="md"
              />
            </div>
          </Tooltip>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {viewer ? (
            <span className="text-xs text-muted">Template: {template.name}</span>
          ) : (
            <Tooltip content="Template of this plan. Pick another one to add its steps.">
              <div className="w-48">
                <Select
                  size="sm"
                  ariaLabel="Template of this plan"
                  value={template.id}
                  onChange={(v) => void switchTemplate(v)}
                  options={doc.templates.map((t) => ({
                    value: t.id,
                    label: `Template: ${t.name}`,
                  }))}
                />
              </div>
            </Tooltip>
          )}
          <Segmented<TableMode>
            ariaLabel="Layout"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'split', label: 'Plan + Gantt' },
              { value: 'table', label: 'Full table' },
            ]}
          />
          <Button
            onClick={() => {
              setDetailsOpen((v) => !v)
              setLogOpen(false)
            }}
            aria-pressed={detailsOpen}
          >
            {earlier.length > 0 ? (
              <Lightbulb className="h-4 w-4 text-warning" />
            ) : (
              <FolderOpen className="h-4 w-4" />
            )}{' '}
            Docs & lessons
            {upgrade.documents.length > 0 && (
              <span className="rounded-full bg-surface-3 px-1.5 text-[0.65rem] tabular">
                {upgrade.documents.length}
              </span>
            )}
          </Button>
          <Button
            onClick={() => {
              setLogOpen((v) => !v)
              setDetailsOpen(false)
            }}
            aria-pressed={logOpen}
          >
            <History className="h-4 w-4" /> Activity
          </Button>
          <Tooltip content="Recalculate dates from the windows">
            <Button onClick={startRecalc} aria-label="Recalculate dates from windows">
              <RefreshCw className="h-4 w-4" />
            </Button>
          </Tooltip>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button size="icon" aria-label="More actions">
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={6}
                className="ut-pop z-50 min-w-60 rounded-xl border border-border bg-surface p-1 shadow-lift"
              >
                <DropdownMenu.Item className={menuItem} onSelect={startRecalc}>
                  <RefreshCw className="h-4 w-4" /> Recalculate dates from windows
                </DropdownMenu.Item>
                <DropdownMenu.Item className={menuItem} onSelect={() => setShiftOpen(true)}>
                  <MoveHorizontal className="h-4 w-4" /> Shift all dates by N days…
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className={menuItem}
                  onSelect={async () => {
                    if (
                      await confirm({
                        title: `Apply the template "${template.name}" again?`,
                        body: 'Step names, phases and template dates are refreshed. Status, notes, Assigned to and dates you set by hand are kept. New steps are added; removed steps stay as custom tasks.',
                        confirmLabel: 'Apply template',
                      })
                    ) {
                      const r = applyTemplateToUpgrade(upgrade.id)
                      toast.success('Template applied', {
                        description: `${r.added} new step(s), ${r.detached} kept as custom.`,
                      })
                    }
                  }}
                >
                  <LayoutTemplate className="h-4 w-4" /> Apply the template again…
                </DropdownMenu.Item>
                <DropdownMenu.Item className={menuItem} onSelect={saveAsTemplate}>
                  <BookmarkPlus className="h-4 w-4" /> Save this plan as a template…
                </DropdownMenu.Item>
                <DropdownMenu.Item className={menuItem} onSelect={() => setDupOpen(true)}>
                  <Copy className="h-4 w-4" /> Duplicate for next cycle…
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className={menuItem}
                  onSelect={() =>
                    useUi.getState().setIcsTarget({ kind: 'upgrade', id: upgrade.id })
                  }
                >
                  <CalendarPlus className="h-4 w-4" /> Export to calendar (.ics)…
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className={menuItem}
                  onSelect={() => void exportUpgradeExcel(upgrade.id)}
                >
                  <FileSpreadsheet className="h-4 w-4" /> Export to Excel (.xlsx)
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className={menuItem}
                  onSelect={() => navigate(`/upgrades/${upgrade.id}/print`)}
                >
                  <Printer className="h-4 w-4" /> Print / save as PDF
                </DropdownMenu.Item>
                <DropdownMenu.Separator className="my-1 h-px bg-border" />
                <DropdownMenu.Item
                  className={`${menuItem} text-danger`}
                  onSelect={async () => {
                    if (
                      await confirm({
                        title: 'Delete this upgrade?',
                        body: `${customer?.name ?? ''} ${upgrade.fromFamily} → ${upgrade.family} and its ${upgrade.tasks.length} tasks will be removed. Ctrl+Z can bring it back during this session.`,
                        confirmLabel: 'Delete upgrade',
                        danger: true,
                      })
                    ) {
                      deleteUpgrade(upgrade.id)
                      navigate('/')
                      toast('Upgrade deleted', { action: { label: 'Undo', onClick: undo } })
                    }
                  }}
                >
                  <Trash2 className="h-4 w-4" /> Delete upgrade
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>

      <PeopleBar upgrade={upgrade} doc={doc} today={today} readOnly={viewer} />

      {/* windows */}
      <motion.div
        layout
        className={
          upgrade.extraWindows.length
            ? 'flex shrink-0 snap-x gap-3 overflow-x-auto pb-1 [&>*]:min-w-[min(330px,85vw)] [&>*]:snap-start'
            : 'grid shrink-0 grid-cols-1 gap-3 md:grid-cols-3'
        }
      >
        {ENV_KEYS.map((env) => (
          <WindowCard
            key={env}
            label={envLabel(env, customer)}
            window={upgrade.windows[env]}
            settings={settings}
            readOnly={viewer}
            instanceUrl={safeUrl(customer?.instances[env] ?? '') ?? undefined}
            onChange={(patch) => onWindowChange(env, patch)}
            onRemove={env === 'uat' ? () => void removeUat() : undefined}
            onAdd={env === 'uat' ? addUat : undefined}
            goNoGo={env === 'prod' ? upgrade.goNoGo : undefined}
            onGoNoGo={viewer ? undefined : (g) => setGoNoGo(upgrade.id, g)}
          />
        ))}
        {upgrade.extraWindows.map((x) => (
          <WindowCard
            key={x.id}
            label={x.name}
            window={x}
            settings={settings}
            readOnly={viewer}
            onChange={(patch) => updateExtraWindow(upgrade.id, x.id, patch)}
            onRename={(name) => updateExtraWindow(upgrade.id, x.id, { name })}
            onDelete={async () => {
              if (
                await confirm({
                  title: `Remove the ${x.name} window?`,
                  body: 'Its steps are kept. Ctrl+Z brings the window back.',
                  confirmLabel: 'Remove window',
                  danger: true,
                })
              )
                removeExtraWindow(upgrade.id, x.id)
            }}
          />
        ))}
      </motion.div>
      {!viewer && (
        <button
          type="button"
          onClick={addWindow}
          className="-mt-2 flex w-fit cursor-pointer items-center gap-1 text-xs text-subtle hover:text-text"
        >
          <Plus className="h-3.5 w-3.5" /> Add another window (temporary instance…)
        </button>
      )}
      {warnings.length > 0 && (
        <div className="flex items-center gap-2 text-xs text-warning" role="alert">
          <CalendarClock className="h-4 w-4" /> {warnings.join(' ')}
        </div>
      )}

      <TaskTable
        upgrade={upgrade}
        settings={settings}
        mode={mode}
        today={today}
        highlightTaskId={params.get('task')}
        onStatus={onTaskStatus}
        customer={customer}
        onShiftFrom={setShiftFromTask}
      />
      <DetailsPanel
        upgrade={upgrade}
        customer={customer}
        earlier={earlier}
        open={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        readOnly={viewer}
      />

      <ActivityLog upgrade={upgrade} open={logOpen} onClose={() => setLogOpen(false)} />
      <RecalcDialog
        open={recalcOpen}
        manual={countManual(upgrade.tasks)}
        onClose={() => setRecalcOpen(false)}
        onRun={runRecalc}
      />
      {shiftOpen && (
        <ShiftDialog
          open
          onClose={() => setShiftOpen(false)}
          onRun={(days, windows) => {
            shiftDates(upgrade.id, days, windows)
            setShiftOpen(false)
            toast.success(`Dates shifted by ${days > 0 ? '+' : ''}${days} day(s)`, {
              action: { label: 'Undo', onClick: undo },
            })
          }}
        />
      )}
      {shiftFromTask && (
        <ShiftDialog
          open
          fromStep={shiftFromTask.name}
          onClose={() => setShiftFromTask(null)}
          onRun={(days) => {
            const n = shiftFrom(upgrade.id, shiftFromTask.id, days)
            setShiftFromTask(null)
            toast.success(`${n} step(s) moved ${days > 0 ? '+' : ''}${days} day(s)`, {
              description: 'Windows from that day on moved too.',
              action: { label: 'Undo', onClick: undo },
            })
          }}
        />
      )}
      {dupOpen && (
        <DuplicateDialog
          open
          upgrade={upgrade}
          blockedReason={blockedDuplicate}
          onClose={() => setDupOpen(false)}
          onRun={(opts) => {
            const id = duplicateUpgrade(upgrade.id, opts)
            setDupOpen(false)
            if (id) {
              navigate(`/upgrades/${id}`)
              toast.success('Next upgrade created', {
                description: `${opts.family}, ${opts.cycle}`,
              })
            }
          }}
        />
      )}
      <Celebration show={celebrate} onDone={() => setCelebrate(false)} />
    </div>
  )
}
