import { z } from 'zod'
import { toneNames } from '@/theme/brand'
import { PHASES, SCHEMA_VERSION, type TrackerDoc } from './types'

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD')
const localDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'expected YYYY-MM-DDTHH:mm')
const hhmm = z.string().regex(/^\d{2}:\d{2}$/, 'expected HH:mm')

const statusDef = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  tone: z.enum(toneNames),
  category: z.enum(['planned', 'confirmed', 'active', 'done', 'blocked', 'cancelled', 'na']),
})

// raster images only (no SVG: it could carry scripts), and a size cap
const logoDataUrl = z
  .string()
  .regex(
    /^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+/=]+$/,
    'logo must be a PNG, WebP or JPEG data URL',
  )
  .max(200_000, 'logo is too large')

const settings = z.object({
  weekStartsMonday: z.boolean(),
  reducedMotion: z.enum(['system', 'on', 'off']),
  theme: z.enum(['system', 'light', 'dark']),
  defaultWindowDurationHours: z.number().positive(),
  people: z.array(z.string()),
  clashExempt: z.array(z.string()),
  scheduleStatuses: z.array(statusDef).min(1),
  internalStatuses: z.array(statusDef).min(1),
  windowStatuses: z.array(statusDef).min(1),
  taskStatuses: z.array(statusDef).min(1),
  releaseLogos: z.record(z.string(), logoDataUrl).optional(),
})

const docLink = z.object({ id: z.string().min(1), name: z.string(), url: z.string() })

const customer = z.object({
  id: z.string().min(1),
  name: z.string(),
  shortName: z.string(),
  color: z.string(),
  snContact: z.string(),
  consultants: z.array(z.string()),
  instances: z.object({ dev: z.string(), uat: z.string(), prod: z.string() }),
  envNames: z.object({ dev: z.string(), uat: z.string(), prod: z.string() }),
  currentRelease: z.string(),
  currentPatch: z.string(),
  releaseCheckedAt: isoDate.nullable(),
  documents: z.array(docLink),
  contacts: z.array(z.object({ id: z.string().min(1), name: z.string(), role: z.string() })),
  templateId: z.string(),
  notes: z.string(),
  active: z.boolean(),
  logo: logoDataUrl.optional(),
})

const phase = z.enum(['Preparation', 'DEV', 'UAT', 'Go-live', 'PROD', 'Hypercare'])
// keep in step with PHASES
void PHASES
const env = z.enum(['dev', 'uat', 'prod'])
const kind = z.enum(['task', 'milestone'])

export const templateStepSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  phase,
  defaultAssignedTo: z.string(),
  anchor: env,
  offsetDays: z.number().int(),
  durationDays: z.number().int().min(1),
  kind,
  avoidWeekend: z.boolean(),
  timeMode: z.enum(['none', 'window', 'fixed']),
  fixedTime: hhmm.nullable(),
})

const window = z.object({
  start: localDateTime,
  durationHours: z.number().positive(),
  status: z.string(),
  chg: z.string(),
  updatedAt: z.string(),
})

const goNoGo = z.object({
  decision: z.enum(['pending', 'go', 'nogo']),
  date: isoDate.nullable(),
  by: z.string(),
})

const extraWindow = window.extend({ id: z.string().min(1), name: z.string() })

const task = z.object({
  id: z.string().min(1),
  templateStepId: z.string().nullable(),
  name: z.string(),
  phase,
  kind,
  assignedTo: z.string(),
  status: z.string(),
  start: isoDate.nullable(),
  end: isoDate.nullable(),
  time: z.object({ start: hhmm, end: hhmm.nullable() }).nullable(),
  datesManuallySet: z.boolean(),
  notes: z.string(),
  link: z.string(),
  order: z.number(),
  updatedAt: z.string(),
})

const upgrade = z.object({
  id: z.string().min(1),
  customerId: z.string(),
  family: z.string(),
  fromFamily: z.string(),
  cycle: z.string(),
  scheduleStatus: z.string(),
  internalStatus: z.string(),
  roles: z.object({
    sdm: z.string(),
    technicalOwner: z.string(),
    supportingTc: z.string(),
    architect: z.string(),
  }),
  templateId: z.string(),
  notes: z.string(),
  goNoGo,
  windows: z.object({ dev: window, uat: window.nullable(), prod: window }),
  extraWindows: z.array(extraWindow),
  documents: z.array(docLink),
  lessonsLearned: z.string(),
  tasks: z.array(task),
  canvas: z.object({
    nodePositions: z.record(z.string(), z.object({ x: z.number(), y: z.number() })).optional(),
  }),
  log: z.array(
    z.object({ at: z.string(), text: z.string(), kind: z.enum(['auto', 'note', 'milestone']) }),
  ),
  createdAt: z.string(),
  updatedAt: z.string(),
})

export const trackerDocSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  updatedAt: z.string(),
  settings,
  customers: z.array(customer),
  templates: z
    .array(
      z.object({ id: z.string().min(1), name: z.string(), steps: z.array(templateStepSchema) }),
    )
    .min(1),
  upgrades: z.array(upgrade),
})

// Compile-time check that the validator and the TypeScript model agree.
type Parsed = z.infer<typeof trackerDocSchema>
type AssertEqual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never
export const _schemaMatchesModel: AssertEqual<Parsed, TrackerDoc> = true
