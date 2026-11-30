/**
 * A template as a small JSON file, to share it with a colleague or keep a copy.
 * Only the template's name and steps are in the file (no customer data).
 */
import { z } from 'zod'
import { templateStepSchema } from '@/lib/model/schema'
import type { NamedTemplate, TemplateStep } from '@/lib/model/types'

const KIND = 'upgrade-tracker-template'

const fileSchema = z.object({
  kind: z.literal(KIND),
  version: z.literal(1),
  name: z.string(),
  steps: z.array(templateStepSchema).min(1).max(500),
})

export function templateFileText(t: Pick<NamedTemplate, 'name' | 'steps'>): string {
  return JSON.stringify({ kind: KIND, version: 1, name: t.name, steps: t.steps }, null, 2)
}

export function templateFileName(name: string): string {
  const clean =
    name
      .replace(/[<>:"/\\|?*]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Template'
  return `${clean}.template.json`
}

/** Read a template file. Throws an Error with a readable message when it is not one. */
export function parseTemplateFile(text: string): { name: string; steps: TemplateStep[] } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('The file is not valid JSON.')
  }
  const parsed = fileSchema.safeParse(raw)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    const where = first?.path.join('.') || 'file'
    throw new Error(
      `This is not an Upgrade Tracker template (${where}: ${first?.message ?? 'invalid'}).`,
    )
  }
  return { name: parsed.data.name, steps: parsed.data.steps }
}

/** Save text as a file in the browser's downloads. */
export function downloadText(text: string, fileName: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
