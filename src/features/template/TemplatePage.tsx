import { memo, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type Modifier,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  Copy,
  Download,
  GripVertical,
  History,
  Info,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react'
import { toast } from 'sonner'
import { useTracker, undo } from '@/store/tracker'
import {
  addStep,
  createTemplate,
  createTemplateFromUpgrade,
  deleteStep,
  deleteTemplate,
  moveStep,
  renameTemplate,
  resetTemplate,
  setCustomerTemplate,
  updateStep,
} from '@/store/upgradeActions'
import {
  DEFAULT_TEMPLATE_ID,
  PHASES,
  type EnvKey,
  type NamedTemplate,
  type Phase,
  type StepKind,
  type TemplateStep,
  type TimeMode,
} from '@/lib/model/types'
import { addDaysIso, formatDay, todayCet } from '@/lib/dates'
import { defaultWindows, templateById, upgradeLabel } from '@/lib/upgrade/logic'
import { generateTasks, statusCategory } from '@/lib/template/schedule'
import {
  downloadText,
  parseTemplateFile,
  templateFileName,
  templateFileText,
} from '@/lib/template/file'
import { readString, writeString } from '@/lib/storage/local'
import { Select } from '@/components/ui/Select'
import { Dialog } from '@/components/ui/Dialog'
import { Field, Input } from '@/components/ui/Input'
import { useIsViewer } from '@/store/auth'

const ANCHOR_LABEL = { dev: 'DEV', uat: 'Test (UAT)', prod: 'PROD' } as const
/** Suggestions for Assigned to in a template */
const TPL_ASSIGN_LIST = 'tpl-assign-suggestions'
import { phaseTone } from '@/theme/brand'
import { Button } from '@/components/ui/Button'
import { SectionTitle } from '@/components/ui/misc'
import { Switch } from '@/components/ui/Switch'
import { Tooltip } from '@/components/ui/Tooltip'
import { confirm } from '@/components/ui/confirm'
import { cn } from '@/components/ui/cn'
import { ChoiceCell, NumberCell, TextCell } from '@/features/plan/cells'
import { GanttHeader, GanttTrack, computeRange, useElementWidth } from '@/features/plan/gantt'

const COLS = [
  { key: 'handle', label: '', w: 28 },
  { key: 'n', label: '#', w: 32 },
  { key: 'name', label: 'Step', w: 330 },
  { key: 'phase', label: 'Phase', w: 118 },
  { key: 'kind', label: 'Kind', w: 108 },
  { key: 'anchor', label: 'Anchor', w: 82 },
  { key: 'offset', label: 'Offset (days)', w: 92 },
  { key: 'duration', label: 'Days', w: 64 },
  { key: 'assignedTo', label: 'Assigned to', w: 170 },
  { key: 'weekend', label: 'Skip weekend', w: 96 },
  { key: 'time', label: 'Time', w: 150 },
  { key: 'actions', label: '', w: 34 },
] as const
const TOTAL = COLS.reduce((s, c) => s + c.w, 0)

const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 })

const StepRow = memo(function StepRow({
  templateId,
  step,
  index,
}: {
  templateId: string
  step: TemplateStep
  index: number
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: step.id })
  const style: CSSProperties = { transform: CSS.Translate.toString(transform), transition }
  const up = (patch: Partial<TemplateStep>) => updateStep(templateId, step.id, patch)
  const tone = phaseTone[step.phase]

  return (
    <div
      ref={setNodeRef}
      data-row
      style={style}
      className={cn(
        'group flex h-11 items-center border-b border-border/60 bg-surface',
        isDragging && 'relative z-20 shadow-lift',
      )}
    >
      {COLS.map((c) => (
        <div key={c.key} className="flex min-w-0 items-center px-0.5" style={{ width: c.w }}>
          {c.key === 'handle' && (
            <button
              ref={setActivatorNodeRef}
              {...attributes}
              {...listeners}
              aria-label={`Drag to reorder ${step.name}`}
              className="flex h-8 w-6 cursor-grab items-center justify-center text-subtle opacity-0 group-hover:opacity-100 focus:opacity-100"
            >
              <GripVertical className="h-4 w-4" />
            </button>
          )}
          {c.key === 'n' && (
            <span className="flex items-center gap-1.5 pl-1 text-xs text-subtle tabular">
              <span
                className="h-2 w-2 rounded-[2px]"
                style={{ backgroundColor: `var(--tone-${tone}-solid)` }}
              />
              {index + 1}
            </span>
          )}
          {c.key === 'name' && (
            <TextCell
              col="name"
              value={step.name}
              ariaLabel="Step name"
              onCommit={(name) => name && up({ name })}
              className="w-full"
            />
          )}
          {c.key === 'phase' && (
            <ChoiceCell<Phase>
              col="phase"
              value={step.phase}
              ariaLabel="Phase"
              options={PHASES.map((p) => ({ value: p, label: p }))}
              onCommit={(phase) => up({ phase })}
            />
          )}
          {c.key === 'kind' && (
            <ChoiceCell<StepKind>
              col="kind"
              value={step.kind}
              ariaLabel="Kind"
              options={[
                { value: 'task', label: 'Task' },
                { value: 'milestone', label: 'Milestone' },
              ]}
              onCommit={(kind) => up({ kind })}
            />
          )}
          {c.key === 'anchor' && (
            <ChoiceCell<EnvKey>
              col="anchor"
              value={step.anchor}
              ariaLabel="Anchor window"
              options={(['dev', 'uat', 'prod'] as const).map((e) => ({
                value: e,
                label: ANCHOR_LABEL[e],
              }))}
              onCommit={(anchor) => up({ anchor })}
            />
          )}
          {c.key === 'offset' && (
            <NumberCell
              col="offset"
              value={step.offsetDays}
              ariaLabel="Offset in days"
              onCommit={(offsetDays) => up({ offsetDays })}
            />
          )}
          {c.key === 'duration' && (
            <NumberCell
              col="duration"
              value={step.durationDays}
              min={1}
              disabled={step.kind === 'milestone'}
              ariaLabel="Duration in days"
              onCommit={(durationDays) => up({ durationDays })}
            />
          )}
          {c.key === 'assignedTo' && (
            <TextCell
              col="assignedTo"
              value={step.defaultAssignedTo}
              list={TPL_ASSIGN_LIST}
              placeholder="Nobody"
              ariaLabel="Assigned to"
              onCommit={(defaultAssignedTo) => up({ defaultAssignedTo })}
              className="w-full"
            />
          )}
          {c.key === 'weekend' && (
            <div className="flex w-full justify-center">
              <Switch
                checked={step.avoidWeekend}
                onCheckedChange={(avoidWeekend) => up({ avoidWeekend })}
                label="Move off weekends"
              />
            </div>
          )}
          {c.key === 'time' && (
            <div className="flex w-full items-center gap-1">
              <div className="flex-1">
                <ChoiceCell<TimeMode>
                  col="time"
                  value={step.timeMode}
                  ariaLabel="Time of day"
                  options={[
                    { value: 'none', label: 'Date only' },
                    { value: 'window', label: 'Window time' },
                    { value: 'fixed', label: 'Fixed time' },
                  ]}
                  onCommit={(timeMode) => up({ timeMode })}
                />
              </div>
              {step.timeMode === 'fixed' && (
                <input
                  type="time"
                  aria-label="Fixed time"
                  defaultValue={step.fixedTime ?? '10:00'}
                  key={step.fixedTime}
                  onBlur={(e) =>
                    e.target.value &&
                    e.target.value !== step.fixedTime &&
                    up({ fixedTime: e.target.value })
                  }
                  className="h-8 w-[4.6rem] rounded-md border border-border bg-surface px-1 text-xs tabular focus:border-accent focus:outline-none"
                />
              )}
            </div>
          )}
          {c.key === 'actions' && (
            <Tooltip content="Delete step">
              <button
                type="button"
                aria-label={`Delete ${step.name}`}
                onClick={() => {
                  deleteStep(templateId, step.id)
                  toast('Step deleted', { action: { label: 'Undo', onClick: undo } })
                }}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-subtle opacity-0 group-hover:opacity-100 hover:bg-danger-soft hover:text-danger focus:opacity-100"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
          )}
        </div>
      ))}
    </div>
  )
})

function Preview({ template }: { template: NamedTemplate }) {
  const settings = useTracker((s) => s.doc.settings)
  const today = todayCet()
  const [withUat, setWithUat] = useState(true)
  const base = useMemo(() => defaultWindows(today, settings), [today, settings])
  const windows = useMemo(() => (withUat ? base : { ...base, uat: null }), [base, withUat])
  const tasks = useMemo(
    () => generateTasks({ template, windows, family: 'Australia', settings }),
    [template, windows, settings],
  )
  const range = useMemo(
    () =>
      computeRange(
        [...tasks.flatMap((t) => [t.start, t.end]), addDaysIso(windows.prod.start.slice(0, 10), 2)],
        today,
      ),
    [tasks, windows, today],
  )
  const { ref, width } = useElementWidth<HTMLDivElement>()
  const nameW = 300
  const dayW = Math.max(14, Math.floor((width - nameW - 4) / range.days))

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <h2 className="font-semibold">Live preview</h2>
        <span className="text-xs text-muted">
          Sample: DEV {formatDay(windows.dev.start.slice(0, 10))}
          {windows.uat ? `, UAT ${formatDay(windows.uat.start.slice(0, 10))}` : ', no UAT'}, PROD{' '}
          {formatDay(windows.prod.start.slice(0, 10))}
        </span>
        <label className="ml-auto flex items-center gap-2 text-xs text-muted">
          <Switch checked={withUat} onCheckedChange={setWithUat} label="Sample has UAT" /> Sample
          has UAT
        </label>
      </div>
      <div
        ref={ref}
        className="min-h-0 flex-1 overflow-auto rounded-xl border border-border bg-surface"
      >
        <div style={{ minWidth: nameW + range.days * dayW }}>
          <div className="sticky top-0 z-10 flex border-b border-border bg-surface-2">
            <div className="eyebrow sticky left-0 z-10 flex w-[300px] shrink-0 items-end border-r border-border bg-surface-2 px-3 pb-1.5">
              Step
            </div>
            <GanttHeader range={range} dayW={dayW} today={today} />
          </div>
          {tasks.map((t) => (
            <div key={t.id} className="flex border-b border-border/50">
              <div
                className={cn(
                  'sticky left-0 z-[1] flex w-[300px] shrink-0 items-center justify-between gap-2 border-r border-border bg-surface px-3 text-xs',
                  !t.start && 'text-subtle',
                )}
                style={{ height: 30 }}
              >
                <span className="truncate">{t.name}</span>
                <span className="shrink-0 text-subtle tabular">
                  {t.start ? formatDay(t.start, 'EEE d MMM') : 'N/A'}
                </span>
              </div>
              <GanttTrack
                range={range}
                dayW={dayW}
                today={today}
                height={30}
                bar={{
                  start: t.start,
                  end: t.end,
                  phase: t.phase,
                  milestone: t.kind === 'milestone',
                  category: statusCategory(settings.taskStatuses, t.status),
                  label: t.name,
                }}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/** Make a template from the steps of an upgrade done before. */
function FromUpgradeDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean
  onClose: () => void
  onCreated: (id: string) => void
}) {
  const doc = useTracker((s) => s.doc)
  const upgrades = useMemo(
    () =>
      [...doc.upgrades].sort((a, b) => b.windows.prod.start.localeCompare(a.windows.prod.start)),
    [doc.upgrades],
  )
  const [upgradeId, setUpgradeId] = useState(upgrades[0]?.id ?? '')
  const upgrade = upgrades.find((u) => u.id === upgradeId)
  const customer = doc.customers.find((c) => c.id === upgrade?.customerId)
  const [name, setName] = useState('')
  const [link, setLink] = useState(true)
  const finalName = name.trim() || (customer ? `${customer.name} template` : 'New template')

  const create = () => {
    if (!upgrade) return
    const id = createTemplateFromUpgrade(upgrade.id, finalName)
    if (!id) return
    if (link && customer) setCustomerTemplate(customer.id, id)
    toast.success(`Template "${finalName}" created`, {
      description: `${upgrade.tasks.length} steps${link && customer ? `, linked to ${customer.name}` : ''}.`,
      action: { label: 'Undo', onClick: undo },
    })
    onCreated(id)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Template from a past upgrade"
      description="The steps, phases and Assigned to of that plan, with each date turned into days before or after its window. The release, the test environment and the customer's name become {family}, {test} and {customer}."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={create} disabled={!upgrade}>
            Create template
          </Button>
        </>
      }
    >
      {upgrades.length === 0 ? (
        <p className="text-sm text-muted">There are no upgrades yet.</p>
      ) : (
        <div className="flex flex-col gap-4">
          <Field label="Upgrade">
            <Select
              ariaLabel="Upgrade"
              value={upgradeId}
              onChange={setUpgradeId}
              options={upgrades.map((u) => ({
                value: u.id,
                label: `${upgradeLabel(u, doc.customers)} (${u.cycle}, ${u.tasks.length} steps)`,
              }))}
            />
          </Field>
          <Field label="Template name" htmlFor="tpl-name">
            <Input
              id="tpl-name"
              value={name}
              placeholder={finalName}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          {customer && (
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={link} onCheckedChange={setLink} label="Link to the customer" />
              Use it for {customer.name}'s next upgrades
            </label>
          )}
        </div>
      )}
    </Dialog>
  )
}

export default function TemplatePage() {
  const templates = useTracker((s) => s.doc.templates)
  const settings = useTracker((s) => s.doc.settings)
  const customers = useTracker((s) => s.doc.customers)
  const viewer = useIsViewer()
  const [selectedId, setSelectedId] = useState(
    () => readString('templateId') ?? DEFAULT_TEMPLATE_ID,
  )
  const template = templateById(templates, selectedId)
  const select = (id: string) => {
    setSelectedId(id)
    writeString('templateId', id)
  }
  const steps = template.steps
  const isDefault = template.id === DEFAULT_TEMPLATE_ID
  const linked = customers.filter((c) =>
    isDefault
      ? !c.templateId || !templates.some((t) => t.id === c.templateId)
      : c.templateId === template.id,
  )
  const [fromUpgradeOpen, setFromUpgradeOpen] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const assignOptions = useMemo(
    () => [...new Set(['P4M', '{customer}', 'P4M & {customer}', ...settings.people])],
    [settings.people],
  )

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const onDragEnd = (e: DragEndEvent) => {
    if (e.over && e.active.id !== e.over.id)
      moveStep(template.id, String(e.active.id), String(e.over.id))
  }

  const copy = () => {
    const name = window.prompt('Name of the new template:', `${template.name} (copy)`)?.trim()
    if (!name) return
    select(createTemplate(name, template.steps))
    toast.success(`Template "${name}" created`, { action: { label: 'Undo', onClick: undo } })
  }
  const rename = () => {
    const name = window.prompt('New name of the template:', template.name)?.trim()
    if (name) renameTemplate(template.id, name)
  }
  const remove = async () => {
    if (
      await confirm({
        title: `Delete the template "${template.name}"?`,
        body: `Existing upgrades keep their steps. ${linked.length ? `${linked.map((c) => c.name).join(', ')} go${linked.length === 1 ? 'es' : ''} back to the Default template.` : ''}`,
        confirmLabel: 'Delete template',
        danger: true,
      })
    ) {
      deleteTemplate(template.id)
      select(DEFAULT_TEMPLATE_ID)
      toast('Template deleted', { action: { label: 'Undo', onClick: undo } })
    }
  }
  const importFile = async (file: File | undefined) => {
    if (!file) return
    try {
      const t = parseTemplateFile(await file.text())
      const name = templates.some((x) => x.name === t.name) ? `${t.name} (imported)` : t.name
      select(createTemplate(name, t.steps))
      toast.success(`Template "${name}" imported`, { description: `${t.steps.length} steps.` })
    } catch (e) {
      toast.error('Import failed', { description: (e as Error).message })
    }
  }

  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden p-3 md:p-6">
      <SectionTitle
        eyebrow="Plans"
        title="Upgrade templates"
        actions={
          <>
            <div className="w-56">
              <Select
                ariaLabel="Template"
                value={template.id}
                onChange={select}
                options={templates.map((t) => ({
                  value: t.id,
                  label: t.id === DEFAULT_TEMPLATE_ID ? `${t.name} (standard)` : t.name,
                }))}
              />
            </div>
            {!viewer && (
              <>
                <Tooltip content="New template: a copy of this one">
                  <Button onClick={copy}>
                    <Copy className="h-4 w-4" /> Copy
                  </Button>
                </Tooltip>
                <Tooltip content="New template made from an upgrade done before">
                  <Button onClick={() => setFromUpgradeOpen(true)}>
                    <History className="h-4 w-4" /> From a past upgrade
                  </Button>
                </Tooltip>
                {!isDefault && (
                  <>
                    <Tooltip content="Rename">
                      <Button size="icon" onClick={rename} aria-label="Rename template">
                        <Pencil className="h-4 w-4" />
                      </Button>
                    </Tooltip>
                    <Tooltip content="Delete this template">
                      <Button
                        size="icon"
                        onClick={() => void remove()}
                        aria-label="Delete template"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </Tooltip>
                  </>
                )}
              </>
            )}
            <Tooltip content="Save this template as a file">
              <Button
                size="icon"
                aria-label="Export template"
                onClick={() =>
                  downloadText(templateFileText(template), templateFileName(template.name))
                }
              >
                <Download className="h-4 w-4" />
              </Button>
            </Tooltip>
            {!viewer && (
              <>
                <Tooltip content="Import a template file">
                  <Button
                    size="icon"
                    aria-label="Import template"
                    onClick={() => fileRef.current?.click()}
                  >
                    <Upload className="h-4 w-4" />
                  </Button>
                </Tooltip>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => {
                    void importFile(e.target.files?.[0])
                    e.target.value = ''
                  }}
                />
                <Button
                  onClick={async () => {
                    if (
                      await confirm({
                        title: `Reset "${template.name}"?`,
                        body: 'All its steps go back to the standard 24 steps. Existing upgrades are not changed.',
                        confirmLabel: 'Reset template',
                        danger: true,
                      })
                    )
                      resetTemplate(template.id)
                  }}
                >
                  <RotateCcw className="h-4 w-4" /> Reset to standard
                </Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    const id = addStep(template.id)
                    setTimeout(() => {
                      const el = document.querySelector<HTMLInputElement>(
                        `[data-step-id="${id}"] input`,
                      )
                      el?.scrollIntoView?.({ block: 'center' })
                      el?.select()
                    }, 80)
                  }}
                >
                  <Plus className="h-4 w-4" /> Add step
                </Button>
              </>
            )}
          </>
        }
      />
      <p className="flex items-start gap-2 text-xs text-muted">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          {isDefault
            ? 'The standard template, used by every customer without a template of its own.'
            : `Used by: ${linked.length ? linked.map((c) => c.name).join(', ') : 'no customer yet (link it on the Customers page)'}.`}{' '}
          Offsets are calendar days from the anchor window (negative = before).{' '}
          <code className="rounded bg-surface-3 px-1">{'{family}'}</code> becomes the target
          release, <code className="rounded bg-surface-3 px-1">{'{test}'}</code> the customer's name
          for the test environment and{' '}
          <code className="rounded bg-surface-3 px-1">{'{customer}'}</code> the customer's name.
          Changes apply to new upgrades; use “Apply the template again” on a plan to update an
          existing one.
        </span>
      </p>
      <datalist id={TPL_ASSIGN_LIST}>
        {assignOptions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>

      <div
        data-grid
        className="min-h-0 flex-[3] overflow-auto rounded-xl border border-border bg-surface"
      >
        <div style={{ minWidth: TOTAL }}>
          <div className="sticky top-0 z-10 flex h-9 items-end border-b border-border bg-surface-2 pb-1.5">
            {COLS.map((c) => (
              <div key={c.key} className="eyebrow truncate px-2.5" style={{ width: c.w }}>
                {c.label}
              </div>
            ))}
          </div>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={onDragEnd}
            modifiers={[verticalOnly]}
          >
            <SortableContext items={steps.map((s) => s.id)} strategy={verticalListSortingStrategy}>
              {steps.map((s, i) => (
                <div key={s.id} data-step-id={s.id}>
                  <StepRow templateId={template.id} step={s} index={i} />
                </div>
              ))}
            </SortableContext>
          </DndContext>
          {steps.length === 0 && (
            <p className="p-6 text-center text-sm text-subtle">
              No steps. Add one or reset to the standard template.
            </p>
          )}
        </div>
      </div>

      <div className="flex min-h-0 flex-[2] flex-col">
        <Preview template={template} />
      </div>
      {fromUpgradeOpen && (
        <FromUpgradeDialog
          open
          onClose={() => setFromUpgradeOpen(false)}
          onCreated={(id) => {
            setFromUpgradeOpen(false)
            select(id)
          }}
        />
      )}
    </div>
  )
}
