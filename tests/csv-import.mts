/**
 * The breakdown CSV parser and the parent point rule.
 *
 * Run: npx tsx tests/csv-import.mts
 */
import { CSV_TEMPLATE_ROWS, epicFromFileName, parentPoints, toCsv, type ImportParent, type ImportRow } from '@/lib/modules/csv-import/model'
import { parseBreakdown, parseCsv, splitInlineDod } from '@/lib/modules/csv-import/parse'

let n = 0
let bad = 0
const eq = (a: unknown, b: unknown, m: string) => {
  n++
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    bad++
    console.log('FAIL', m, '\n  got:', JSON.stringify(a), '\n  want:', JSON.stringify(b))
  }
}

/* ── csv ───────────────────────────────────────────────────────────────── */
eq(parseCsv('﻿a,b\r\n"x, y","he said ""hi"""\n'), [['a', 'b'], ['x, y', 'he said "hi"']], 'BOM, CRLF, quotes')
eq(parseCsv('a,"line1\nline2"\nb,c'), [['a', 'line1\nline2'], ['b', 'c']], 'line break inside a quoted field')
eq(parseCsv('a,b'), [['a', 'b']], 'no trailing newline')

/* ── DoD split ─────────────────────────────────────────────────────────── */
eq(splitInlineDod('Do the thing. DoD: it works; no regressions.'), { description: 'Do the thing.', dod: 'it works; no regressions.' }, 'inline DoD')
eq(splitInlineDod('Nothing special'), { description: 'Nothing special', dod: '' }, 'no DoD')

/* ── breakdown ─────────────────────────────────────────────────────────── */
const HEADER = 'Task cha,Subtask,Mã Jira,Tên task,Mô tả,Xử lý,Mã trong docs,Point,Giờ ước tính,Phụ thuộc,Ghi chú / cần sửa'
const csv = [
  HEADER,
  'Task cha,,MỚI,[CTALK] Parent A,Body A. DoD: done A,Tạo mới,CMN-1,3,,-,first',
  ',Subtask,MỚI,[CTALK] Sub A1,Body A1,Tạo mới,CMN-1,1,1-2h,-,',
  ',Subtask,MỚI,[CTALK] Sub A2,Body A2,Tạo mới,CMN-1,2,4h,Icons,wait',
  '',
  'Task cha,,VT-77,[CTALK] Parent B,,Giữ nguyên,-,,,-,',
  ',Subtask,MỚI,[CTALK] Sub B1,,Tạo mới,-,5,,-,',
  ',,,,,,,,,,',
  'Task hiện có trong VT-6 (không đổi task cha ở trên)',
  'Task hiện có,,VT-434,Old one,,Giữ nguyên,-,,Done,,',
  'Task hiện có,,VT-45,Old two,,Giữ nguyên,-,,To Do,,',
].join('\r\n')

const r = parseBreakdown(csv)
eq(r.parents.map((p) => p.summary), ['[CTALK] Parent A', '[CTALK] Parent B'], 'parents in order')
eq(r.parents.map((p) => p.subtasks.map((s) => s.summary)), [['[CTALK] Sub A1', '[CTALK] Sub A2'], ['[CTALK] Sub B1']], 'subtasks attach to the nearest parent')
eq(r.skipped, 2, 'existing-task rows skipped, title line not counted')
eq([r.parents[0].description, r.parents[0].dod], ['Body A.', 'done A'], 'parent DoD split')
eq([r.parents[0].jiraKey, r.parents[1].jiraKey], [null, 'VT-77'], '"MỚI" is new, a real key is kept')
eq(r.parents[0].subtasks[1], { summary: '[CTALK] Sub A2', description: 'Body A2', dod: '', points: 2, jiraKey: null, docCode: 'CMN-1', hours: '4h', dependency: 'Icons', note: 'wait', line: 4 }, 'subtask fields')
eq(r.parents[1].docCode, '', '"-" reads as empty')
eq(r.warnings, ['Dòng 7: point 5 ngoài 1 / 2 / 3'], 'out-of-range point flagged')

const orphan = parseBreakdown([HEADER, ',Subtask,MỚI,Lost,,,,1,,,'].join('\n'))
eq([orphan.parents.length, orphan.warnings.length], [0, 1], 'subtask before any parent is reported, not attached')

/* ── header mapping ────────────────────────────────────────────────────── */
const reordered = parseBreakdown(
  ['Tên task,Point,Subtask,Task cha,DoD,Mô tả', 'Lorem,,,Task cha,dolor,ipsum', 'Sit,2,Subtask,,amet,"x DoD: not split"'].join('\n'),
)
eq(reordered.parents.map((p) => [p.summary, p.description, p.dod, p.subtasks.map((s) => [s.summary, s.points, s.description, s.dod])]),
   [['Lorem', 'ipsum', 'dolor', [['Sit', 2, 'x DoD: not split', 'amet']]]], 'columns found by name; a DoD column wins over inline')
eq(reordered.warnings, [], 'recognised header, no warning')

const headerless = parseBreakdown(['a,b,c', 'Task cha,,MỚI,Lorem,,,,1,,,'].join('\n'))
eq([headerless.parents.map((p) => p.summary), headerless.warnings.length], [['Lorem'], 1], 'unknown header falls back to the fixed layout')

const template = parseBreakdown(toCsv(CSV_TEMPLATE_ROWS))
eq([template.parents.length, template.parents[0].subtasks.map((s) => s.points), template.parents[0].dod, template.warnings],
   [1, [1, 2], 'Điều kiện coi là xong.', []], 'the downloadable template parses cleanly')

/* ── parent points ─────────────────────────────────────────────────────── */
const row = (id: number, points: number | null, checked = true): ImportRow => ({
  id, parentId: 1, checked, summary: 's', description: '', dod: '', points, docCode: '', hours: '', dependency: '', note: '',
  csvLine: 0, jiraKey: '', jiraUrl: '', keySource: '', jiraPoints: null, error: '', warning: '',
})
const parent = (points: number | null, subtasks: ImportRow[]): ImportParent => ({ ...row(1, points), parentId: null, subtasks })
eq(parentPoints(parent(9, [row(2, 3), row(3, 2), row(4, 1, false)])), 5, 'sum of checked subtasks only')
eq(parentPoints(parent(4, [row(2, 3, false)])), 4, 'nothing checked → the sheet value')
eq(parentPoints(parent(null, [])), null, 'no subtasks, no value')

eq([epicFromFileName('VT-6-jira-breakdown.csv'), epicFromFileName('breakdown.csv')], ['VT-6', null], 'epic from file name')

console.log(bad ? `\n${bad} of ${n} FAILED` : `\nall ${n} ok`)
if (bad) process.exit(1)
