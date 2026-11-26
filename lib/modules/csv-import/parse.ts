/**
 * The Jira breakdown CSV → a tree of parent tasks with their subtasks.
 *
 * Pure, no server import: the test suite runs it directly, and it is the one
 * place the column layout is known.
 *
 * Layout (first line is the header; columns are matched by name, see
 * HEADER_ALIASES, and only Task cha / Subtask / Tên task are required):
 *   Task cha | Subtask | Mã Jira | Tên task | Mô tả | DoD | Mã trong docs |
 *   Point | Giờ ước tính | Phụ thuộc | Ghi chú / cần sửa
 * Without a DoD column, a "DoD: ..." tail in Mô tả is split off instead.
 *
 * A parent row has "Task cha" in A and B empty; the subtask rows right after it
 * have A empty and "Subtask" in B. A trailing section of existing tasks — a
 * title in A alone, then rows with "Task hiện có" in A — is not imported.
 */

export interface ParsedTask {
  summary: string
  description: string
  dod: string
  /** 1 / 2 / 3 on a subtask; on a parent, whatever the sheet says (the sum is recomputed). */
  points: number | null
  /** An existing Jira key from "Mã Jira", when the row is not new. */
  jiraKey: string | null
  docCode: string
  hours: string
  dependency: string
  note: string
  /** 1-based line of the row in the file, for pointing at it in a warning. */
  line: number
}

export interface ParsedParent extends ParsedTask {
  subtasks: ParsedTask[]
}

export interface ParsedBreakdown {
  parents: ParsedParent[]
  /** Rows deliberately left out (the "existing tasks" section). */
  skipped: number
  warnings: string[]
}

/** RFC 4180: quoted fields may hold commas, doubled quotes and line breaks. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false

  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += c
      continue
    }
    if (c === '"') quoted = true
    else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += c
  }
  if (field || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

const JIRA_KEY = /^[A-Z][A-Z0-9]+-\d+$/
/** Placeholders the sheet uses for "nothing here". */
const EMPTY = new Set(['', '-', '–'])

const clean = (v: string | undefined) => {
  const value = (v ?? '').trim()
  return EMPTY.has(value) ? '' : value
}

/** "Mô tả ... DoD: ..." → the body and the Definition of Done, which Jira gets under its own heading. */
export function splitInlineDod(text: string): { description: string; dod: string } {
  const at = text.search(/\bDoD\s*:/i)
  if (at < 0) return { description: text.trim(), dod: '' }
  return {
    description: text.slice(0, at).trim(),
    dod: text.slice(at).replace(/^DoD\s*:\s*/i, '').trim(),
  }
}

type Column = 'kind' | 'sub' | 'key' | 'summary' | 'description' | 'dod' | 'docCode' | 'points' | 'hours' | 'dependency' | 'note'

/** Header text (lowercased, diacritics stripped) → column. "Xử lý" is informational and not read. */
const HEADER_ALIASES: Record<string, Column> = {
  'task cha': 'kind',
  subtask: 'sub',
  'ma jira': 'key',
  'ten task': 'summary',
  'mo ta': 'description',
  dod: 'dod',
  'definition of done': 'dod',
  'ma trong docs': 'docCode',
  point: 'points',
  'gio uoc tinh': 'hours',
  'phu thuoc': 'dependency',
  'ghi chu / can sua': 'note',
  'ghi chu': 'note',
}

/** The original fixed layout, used when the header names nothing recognisable. */
const POSITIONAL: Record<Column, number> = {
  kind: 0, sub: 1, key: 2, summary: 3, description: 4, dod: -1, docCode: 6, points: 7, hours: 8, dependency: 9, note: 10,
}

const normalise = (v: string) =>
  v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').trim().toLowerCase().replace(/\s+/g, ' ')

/** Columns are found by header name, so they can be reordered and optional ones left out. */
export function mapHeader(header: string[]): Record<Column, number> | null {
  const map = Object.fromEntries(Object.keys(POSITIONAL).map((k) => [k, -1])) as Record<Column, number>
  header.forEach((h, i) => {
    const col = HEADER_ALIASES[normalise(h)]
    if (col && map[col] < 0) map[col] = i
  })
  return map.kind >= 0 && map.sub >= 0 && map.summary >= 0 ? map : null
}

function toTask(cells: string[], cols: Record<Column, number>, line: number): ParsedTask {
  const at = (c: Column) => (cols[c] >= 0 ? cells[cols[c]] : undefined)
  const dodCell = clean(at('dod'))
  const split = splitInlineDod(at('description') ?? '')
  const key = clean(at('key')).toUpperCase()
  const points = Number(clean(at('points')))
  return {
    summary: clean(at('summary')),
    description: dodCell ? (at('description') ?? '').trim() : split.description,
    dod: dodCell || split.dod,
    points: Number.isFinite(points) && points > 0 ? points : null,
    jiraKey: JIRA_KEY.test(key) ? key : null,
    docCode: clean(at('docCode')),
    hours: clean(at('hours')),
    dependency: clean(at('dependency')),
    note: clean(at('note')),
    line,
  }
}

export function parseBreakdown(text: string): ParsedBreakdown {
  const rows = parseCsv(text)
  const parents: ParsedParent[] = []
  const warnings: string[] = []
  let skipped = 0
  let inExistingSection = false

  const mapped = mapHeader(rows[0] ?? [])
  if (!mapped) warnings.push('Không nhận ra header, đọc theo thứ tự cột mặc định')
  const cols = mapped ?? POSITIONAL

  rows.forEach((cells, i) => {
    const line = i + 1
    if (i === 0) return
    const a = (cells[cols.kind] ?? '').trim()
    const b = (cells[cols.sub] ?? '').trim()
    if (!cells.some((c) => c.trim())) return

    if (a.toLowerCase() === 'task cha' && !b) {
      inExistingSection = false
      const task = toTask(cells, cols, line)
      if (!task.summary) warnings.push(`Dòng ${line}: task cha không có tên`)
      parents.push({ ...task, subtasks: [] })
      return
    }

    if (!a && b.toLowerCase() === 'subtask') {
      if (inExistingSection) {
        skipped++
        return
      }
      const parent = parents[parents.length - 1]
      if (!parent) {
        warnings.push(`Dòng ${line}: subtask đứng trước mọi task cha, bỏ qua`)
        return
      }
      const task = toTask(cells, cols, line)
      if (!task.summary) warnings.push(`Dòng ${line}: subtask không có tên`)
      if (task.points != null && ![1, 2, 3].includes(task.points)) {
        warnings.push(`Dòng ${line}: point ${task.points} ngoài 1 / 2 / 3`)
      }
      parent.subtasks.push(task)
      return
    }

    // The section title (text in A only) or one of its "Task hiện có" rows.
    inExistingSection = true
    if (b || cells.some((c, j) => j !== cols.kind && c.trim())) skipped++
  })

  return { parents, skipped, warnings }
}
