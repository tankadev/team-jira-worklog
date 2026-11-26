/** Shapes shared by the server store and the review screen. No server import. */

export interface ImportRow {
  id: number
  parentId: number | null
  checked: boolean
  summary: string
  description: string
  dod: string
  points: number | null
  docCode: string
  hours: string
  dependency: string
  note: string
  csvLine: number
  jiraKey: string
  jiraUrl: string
  keySource: string
  jiraPoints: number | null
  error: string
  warning: string
}

export interface ImportParent extends ImportRow {
  subtasks: ImportRow[]
}

export interface ImportSummary {
  id: number
  fileName: string
  createdAt: number
  parents: number
  subtasks: number
  created: number
}

export interface ImportDetail {
  id: number
  fileName: string
  epicKey: string
  startDate: string
  dueDate: string
  assignToMe: boolean
  parents: ImportParent[]
  skipped: number
  warnings: string[]
}

export const EPIC_KEY = /^[A-Z][A-Z0-9]+-\d+$/

/**
 * A parent's estimate is the sum of its checked subtasks; with none checked it
 * falls back to its own value from the sheet.
 */
export function parentPoints(parent: ImportParent): number | null {
  const picked = parent.subtasks.filter((s) => s.checked)
  if (!picked.length) return parent.points
  return picked.reduce((sum, s) => sum + (s.points ?? 0), 0)
}

/** Whether a parent block still has something left to create. */
export function hasPending(parent: ImportParent): boolean {
  return !parent.jiraKey || parent.subtasks.some((s) => s.checked && !s.jiraKey)
}

/** `VT-6-jira-breakdown.csv` → `VT-6`, the epic the sheet was written for. */
export function epicFromFileName(name: string): string | null {
  return /^([A-Z][A-Z0-9]+-\d+)\b/i.exec(name.trim())?.[1]?.toUpperCase() ?? null
}

/** The sheet offered as "Tải file mẫu": the header the parser reads, plus one worked block. */
export const CSV_TEMPLATE_ROWS: string[][] = [
  ['Task cha', 'Subtask', 'Mã Jira', 'Tên task', 'Mô tả', 'DoD', 'Mã trong docs', 'Point', 'Giờ ước tính', 'Phụ thuộc', 'Ghi chú / cần sửa'],
  ['Task cha', '', 'MỚI', '[CTALK][Web][Desktop] Tên task cha', 'Mục tiêu của cả nhóm việc.', 'Điều kiện coi là xong.', 'ABC-1', '', '', '', 'Point task cha để trống: app tự cộng từ subtask'],
  ['', 'Subtask', 'MỚI', '[CTALK][Web][Desktop] Subtask thứ nhất', 'Việc cần làm.', 'Điều kiện coi là xong.', 'ABC-1', '1', '1-2h', '', ''],
  ['', 'Subtask', 'MỚI', '[CTALK][Web][Desktop] Subtask thứ hai', 'Việc cần làm.', 'Điều kiện coi là xong.', 'ABC-1', '2', '4h', 'Subtask thứ nhất', ''],
]

/** CSV text with a BOM, so Excel opens the Vietnamese correctly. */
export function toCsv(rows: string[][]): string {
  const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'
}
