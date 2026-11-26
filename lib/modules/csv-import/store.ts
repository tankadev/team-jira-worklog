import 'server-only'

import { asc, desc, eq, sql } from 'drizzle-orm'

import { db } from '@/lib/db'
import { type CsvImportRow, csvImportRows, csvImports } from '@/lib/db/schema'

import type { ImportDetail, ImportParent, ImportRow, ImportSummary } from './model'
import type { ParsedBreakdown, ParsedTask } from './parse'

const stamp = () => sql`(strftime('%s','now'))` as unknown as number

function toRow(r: CsvImportRow): ImportRow {
  return {
    id: r.id,
    parentId: r.parentId,
    checked: r.checked,
    summary: r.summary,
    description: r.description,
    dod: r.dod,
    points: r.points,
    docCode: r.docCode,
    hours: r.hours,
    dependency: r.dependency,
    note: r.note,
    csvLine: r.csvLine,
    jiraKey: r.jiraKey,
    jiraUrl: r.jiraUrl,
    keySource: r.keySource,
    jiraPoints: r.jiraPoints,
    error: r.error,
    warning: r.warning,
  }
}

export function saveParsedImport(input: {
  fileName: string
  epicKey: string
  parsed: ParsedBreakdown
  jiraBaseUrl: string
}): number {
  const { parsed } = input
  const base = input.jiraBaseUrl.replace(/\/+$/, '')

  return db.transaction((tx) => {
    const created = tx
      .insert(csvImports)
      .values({
        fileName: input.fileName,
        epicKey: input.epicKey,
        skipped: parsed.skipped,
        warnings: JSON.stringify(parsed.warnings),
      })
      .returning({ id: csvImports.id })
      .get()

    let position = 0
    const values = (t: ParsedTask, parentId: number | null) => ({
      importId: created.id,
      parentId,
      position: position++,
      summary: t.summary,
      description: t.description,
      dod: t.dod,
      points: t.points,
      docCode: t.docCode,
      hours: t.hours,
      dependency: t.dependency,
      note: t.note,
      csvLine: t.line,
      // A row that names an existing issue is already "created" — locked, and
      // a parent like that still takes new subtasks under it.
      jiraKey: t.jiraKey ?? '',
      jiraUrl: t.jiraKey && base ? `${base}/browse/${t.jiraKey}` : '',
      keySource: t.jiraKey ? 'csv' : '',
    })

    for (const parent of parsed.parents) {
      const row = tx.insert(csvImportRows).values(values(parent, null)).returning({ id: csvImportRows.id }).get()
      if (parent.subtasks.length) {
        tx.insert(csvImportRows).values(parent.subtasks.map((s) => values(s, row.id))).run()
      }
    }

    return created.id
  })
}

export function listImports(): ImportSummary[] {
  const imports = db.select().from(csvImports).orderBy(desc(csvImports.id)).all()
  const counts = db
    .select({
      importId: csvImportRows.importId,
      parents: sql<number>`sum(case when ${csvImportRows.parentId} is null then 1 else 0 end)`,
      subtasks: sql<number>`sum(case when ${csvImportRows.parentId} is not null then 1 else 0 end)`,
      created: sql<number>`sum(case when ${csvImportRows.jiraKey} != '' and ${csvImportRows.keySource} != 'csv' then 1 else 0 end)`,
    })
    .from(csvImportRows)
    .groupBy(csvImportRows.importId)
    .all()
  const byId = new Map(counts.map((c) => [c.importId, c]))
  return imports.map((i) => ({
    id: i.id,
    fileName: i.fileName,
    createdAt: i.createdAt,
    parents: Number(byId.get(i.id)?.parents ?? 0),
    subtasks: Number(byId.get(i.id)?.subtasks ?? 0),
    created: Number(byId.get(i.id)?.created ?? 0),
  }))
}

export function getImport(id: number): ImportDetail | null {
  const head = db.select().from(csvImports).where(eq(csvImports.id, id)).get()
  if (!head) return null

  const rows = db
    .select()
    .from(csvImportRows)
    .where(eq(csvImportRows.importId, id))
    .orderBy(asc(csvImportRows.position))
    .all()
    .map(toRow)

  const parents: ImportParent[] = rows.filter((r) => r.parentId == null).map((r) => ({ ...r, subtasks: [] }))
  const byId = new Map(parents.map((p) => [p.id, p]))
  for (const r of rows) if (r.parentId != null) byId.get(r.parentId)?.subtasks.push(r)

  let warnings: string[] = []
  try {
    warnings = JSON.parse(head.warnings)
  } catch {}

  return {
    id: head.id,
    fileName: head.fileName,
    epicKey: head.epicKey,
    startDate: head.startDate,
    dueDate: head.dueDate,
    assignToMe: head.assignToMe,
    parents,
    skipped: head.skipped,
    warnings,
  }
}

export function importIdOfRow(id: number): number | null {
  return (
    db.select({ importId: csvImportRows.importId }).from(csvImportRows).where(eq(csvImportRows.id, id)).get()
      ?.importId ?? null
  )
}

export function updateImportSettings(
  id: number,
  patch: Partial<{ epicKey: string; startDate: string; dueDate: string; assignToMe: boolean }>,
) {
  db.update(csvImports)
    .set({ ...patch, updatedAt: stamp() })
    .where(eq(csvImports.id, id))
    .run()
}

export type RowPatch = Partial<
  Pick<
    CsvImportRow,
    'checked' | 'summary' | 'description' | 'dod' | 'points' | 'jiraKey' | 'jiraUrl' | 'jiraPoints' | 'error' | 'warning'
  >
>

export function patchImportRow(id: number, patch: RowPatch) {
  db.update(csvImportRows).set(patch).where(eq(csvImportRows.id, id)).run()
}

export function deleteImport(id: number) {
  db.transaction((tx) => {
    tx.delete(csvImportRows).where(eq(csvImportRows.importId, id)).run()
    tx.delete(csvImports).where(eq(csvImports.id, id)).run()
  })
}
