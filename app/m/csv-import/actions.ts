'use server'

import { revalidatePath } from 'next/cache'

import { jiraFetch, readCreds } from '@/lib/jira/client'
import { type EpicOption, createIssue, listEpics } from '@/lib/jira/create'
import { updateStoryPoints } from '@/lib/jira/issues'
import { getProjectMeta, standardTypes, subtaskTypes } from '@/lib/jira/meta'
import { EPIC_KEY, type ImportDetail, type ImportRow, epicFromFileName, parentPoints } from '@/lib/modules/csv-import/model'
import { parseBreakdown } from '@/lib/modules/csv-import/parse'
import {
  deleteImport,
  getImport,
  importIdOfRow,
  listImports,
  patchImportRow,
  saveParsedImport,
  updateImportSettings,
} from '@/lib/modules/csv-import/store'
import { isModuleEnabled } from '@/lib/modules/state'

const HREF = '/m/csv-import'
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export interface ImportResult {
  ok: boolean
  message: string
  id?: number
}

export interface RowResult {
  ok: boolean
  message: string
  row?: ImportRow
}

const errorText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback)

function enabled(): boolean {
  return isModuleEnabled('csv-import')
}

export async function importCsvAction(fileName: string, text: string): Promise<ImportResult> {
  if (!enabled()) return { ok: false, message: 'Module đang tắt' }
  try {
    const parsed = parseBreakdown(text)
    if (!parsed.parents.length) return { ok: false, message: 'Không tìm thấy dòng "Task cha" nào trong file' }

    // The sheet is usually named after its epic; otherwise reuse the last one.
    const epicKey = epicFromFileName(fileName) ?? getImport(listImports()[0]?.id ?? 0)?.epicKey ?? ''
    const id = saveParsedImport({ fileName, epicKey, parsed, jiraBaseUrl: readCreds()?.baseUrl ?? '' })
    revalidatePath(HREF)
    const subtasks = parsed.parents.reduce((n, p) => n + p.subtasks.length, 0)
    return { ok: true, message: `Đã đọc ${parsed.parents.length} task cha, ${subtasks} subtask`, id }
  } catch (error) {
    return { ok: false, message: errorText(error, 'Không đọc được file') }
  }
}

export async function deleteImportAction(id: number): Promise<ImportResult> {
  if (!enabled()) return { ok: false, message: 'Module đang tắt' }
  deleteImport(id)
  revalidatePath(HREF)
  return { ok: true, message: 'Đã xoá bản import' }
}

export async function updateImportSettingsAction(
  id: number,
  patch: Partial<{ epicKey: string; startDate: string; dueDate: string; assignToMe: boolean }>,
): Promise<ImportResult> {
  if (!enabled()) return { ok: false, message: 'Module đang tắt' }
  const clean = { ...patch }
  if (clean.epicKey != null) clean.epicKey = clean.epicKey.trim().toUpperCase()
  for (const k of ['startDate', 'dueDate'] as const) {
    if (clean[k] && !ISO_DATE.test(clean[k]!)) return { ok: false, message: 'Ngày không hợp lệ' }
  }
  updateImportSettings(id, clean)
  revalidatePath(HREF)
  return { ok: true, message: 'Đã lưu' }
}

/** Open epics of the team, for the picker. Loaded after the page so the review still opens without Jira. */
export async function epicOptionsAction(): Promise<{ ok: boolean; message: string; epics: EpicOption[] }> {
  if (!enabled()) return { ok: false, message: 'Module đang tắt', epics: [] }
  try {
    return { ok: true, message: '', epics: await listEpics() }
  } catch (error) {
    return { ok: false, message: errorText(error, 'Không tải được danh sách epic'), epics: [] }
  }
}

/** The key must name an epic: a Task filed under anything else would land outside it. */
async function resolveEpic(key: string): Promise<EpicOption> {
  if (!EPIC_KEY.test(key)) throw new Error('Chưa chọn epic hợp lệ (ví dụ VT-6)')
  const issue = await jiraFetch<{ key: string; fields?: { summary?: string; issuetype?: { name?: string; hierarchyLevel?: number } } }>(
    `/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,issuetype`,
  )
  const type = issue.fields?.issuetype
  if (type?.hierarchyLevel !== 1) throw new Error(`${issue.key} là ${type?.name ?? 'issue'}, không phải epic`)
  return { key: issue.key, summary: issue.fields?.summary ?? '' }
}

export async function lookupEpicAction(key: string): Promise<{ ok: boolean; message: string; epic?: EpicOption }> {
  if (!enabled()) return { ok: false, message: 'Module đang tắt' }
  try {
    return { ok: true, message: '', epic: await resolveEpic(key.trim().toUpperCase()) }
  } catch (error) {
    return { ok: false, message: errorText(error, 'Không tìm thấy epic') }
  }
}

/** Checkbox and edit dialog. A row already on Jira is locked. */
export async function updateRowAction(
  id: number,
  patch: Partial<{ checked: boolean; summary: string; description: string; dod: string; points: number | null }>,
): Promise<RowResult> {
  if (!enabled()) return { ok: false, message: 'Module đang tắt' }
  const row = findRow(id)
  if (!row) return { ok: false, message: 'Không tìm thấy dòng' }
  const isEdit = patch.summary != null || patch.description != null || patch.dod != null || patch.points !== undefined
  if (row.jiraKey && isEdit) return { ok: false, message: `${row.jiraKey} đã có trên Jira, sửa ở đó` }

  if (patch.summary != null && !patch.summary.trim()) return { ok: false, message: 'Tên task đang trống' }
  if (patch.points != null && ![1, 2, 3].includes(patch.points) && row.parentId != null) {
    return { ok: false, message: 'Point của subtask là 1, 2 hoặc 3' }
  }

  patchImportRow(id, {
    ...patch,
    ...(patch.summary != null ? { summary: patch.summary.trim() } : {}),
  })
  revalidatePath(HREF)
  return { ok: true, message: 'Đã lưu', row: findRow(id) ?? undefined }
}

function findRow(id: number): ImportRow | null {
  const importId = importIdOfRow(id)
  const detail = importId ? getImport(importId) : null
  return locate(detail, id)?.row ?? null
}

function locate(detail: ImportDetail | null, id: number) {
  for (const parent of detail?.parents ?? []) {
    if (parent.id === id) return { row: parent as ImportRow, parent }
    const sub = parent.subtasks.find((s) => s.id === id)
    if (sub) return { row: sub, parent }
  }
  return null
}

/** Rows being created right now, so a double click cannot file the same task twice. */
const inFlight = new Set<number>()

/**
 * Files one row on Jira. The client calls it for the parent first, then for each
 * checked subtask in turn, so every row reports its own result as it lands.
 */
export async function createRowAction(id: number): Promise<RowResult> {
  if (!enabled()) return { ok: false, message: 'Module đang tắt' }
  if (inFlight.has(id)) return { ok: false, message: 'Dòng này đang được tạo' }

  const importId = importIdOfRow(id)
  const detail = importId ? getImport(importId) : null
  const found = locate(detail, id)
  if (!detail || !found) return { ok: false, message: 'Không tìm thấy dòng' }
  const { row, parent } = found
  if (row.jiraKey) return { ok: true, message: `${row.jiraKey} đã có`, row }

  const isParent = row.id === parent.id
  const fail = (message: string): RowResult => {
    patchImportRow(id, { error: message })
    return { ok: false, message, row: { ...row, error: message } }
  }

  if (!row.summary.trim()) return fail('Tên task đang trống')
  if (!isParent && !row.checked) return fail('Subtask đang bỏ check')
  if (!isParent && !parent.jiraKey) return fail('Task cha chưa được tạo')
  if (detail.startDate && detail.dueDate && detail.dueDate < detail.startDate) {
    return fail('Due date không được sớm hơn start date')
  }

  inFlight.add(id)
  try {
    if (isParent) await resolveEpic(detail.epicKey)
    const meta = await getProjectMeta()
    const type = isParent
      ? (standardTypes(meta).find((t) => t.name.toLowerCase() === 'task') ?? standardTypes(meta)[0])
      : subtaskTypes(meta)[0]
    if (!type) return fail(isParent ? 'Project không có issue type Task' : 'Project không có issue type Sub-task')

    const points = isParent ? parentPoints(parent) : row.points
    const created = await createIssue({
      issueTypeId: type.id,
      summary: row.summary,
      description: row.description,
      dod: row.dod,
      parentKey: isParent ? detail.epicKey : parent.jiraKey,
      storyPoints: points,
      assignToMe: detail.assignToMe,
      startDate: detail.startDate || null,
      dueDate: detail.dueDate || null,
    })

    const warning = created.storyPointsPending ? 'Đã tạo nhưng chưa ghi được story point' : ''
    patchImportRow(id, {
      jiraKey: created.key,
      jiraUrl: created.url,
      jiraPoints: isParent ? points : null,
      error: '',
      warning,
    })
    revalidatePath('/', 'layout')
    return { ok: true, message: `Đã tạo ${created.key}`, row: findRow(id) ?? undefined }
  } catch (error) {
    return fail(errorText(error, 'Không tạo được issue'))
  } finally {
    inFlight.delete(id)
  }
}

/**
 * After a batch of subtasks: when the parent was created here and the checked
 * subtasks now add up to something else (more were checked later, say), bring
 * its estimate in line. A parent that already existed is left alone.
 */
export async function syncParentPointsAction(parentId: number): Promise<RowResult> {
  if (!enabled()) return { ok: false, message: 'Module đang tắt' }
  const importId = importIdOfRow(parentId)
  const parent = (importId ? getImport(importId) : null)?.parents.find((p) => p.id === parentId)
  if (!parent?.jiraKey || parent.keySource === 'csv') return { ok: true, message: '' }

  const points = parentPoints(parent)
  if (points == null || points === parent.jiraPoints) return { ok: true, message: '' }
  try {
    await updateStoryPoints(parent.jiraKey, points)
    patchImportRow(parentId, { jiraPoints: points, warning: '' })
    return { ok: true, message: `${parent.jiraKey}: point → ${points}`, row: findRow(parentId) ?? undefined }
  } catch (error) {
    const warning = `Chưa cập nhật được point task cha: ${errorText(error, 'lỗi Jira')}`
    patchImportRow(parentId, { warning })
    return { ok: false, message: warning, row: findRow(parentId) ?? undefined }
  }
}
