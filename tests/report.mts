/**
 * Daily report rendering: the picked tasks, the "Off" line and the heading date.
 *
 * Run: npx tsx tests/report.mts
 */
import { DEFAULT_TEMPLATE, renderReport } from '@/lib/report'
import { groupByParent, pickedLines } from '@/lib/report-tree'
import { earlierReportDay, previousWorkday, reportReachBack } from '@/lib/time'

let n = 0
let bad = 0
const eq = (a: unknown, b: unknown, m: string) => {
  n++
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    bad++
    console.log('FAIL', m, '\n  got:', JSON.stringify(a), '\n  want:', JSON.stringify(b))
  }
}

eq(previousWorkday('2026-10-05'), '2026-10-02', 'Monday looks back to Friday')
eq(previousWorkday('2026-10-04'), '2026-10-02', 'Sunday looks back to Friday')
eq(previousWorkday('2026-10-07'), '2026-10-06', 'midweek is the day before')

// A holiday as the previous day: the report can offer the day worked before it.
// 2026-11-25 is a Wednesday; 24/11 (Tue) a holiday, 23/11 (Mon) worked.
{
  const set = (days: string[]) => (d: string) => days.includes(d)
  eq(earlierReportDay('2026-11-24', set(['2026-11-23']), set(['2026-11-24'])), '2026-11-23',
    'holiday yesterday offers the day before it')
  eq(earlierReportDay('2026-11-24', set(['2026-11-24', '2026-11-23']), set(['2026-11-24'])), null,
    'a holiday that was worked anyway needs nothing earlier')
  eq(earlierReportDay('2026-11-24', set(['2026-11-23']), set([])), null,
    'an ordinary empty day is a missing log, not a day off to look past')
  eq(earlierReportDay('2026-11-24', set(['2026-11-20']), set(['2026-11-24', '2026-11-23'])), '2026-11-20',
    'a run of days off is walked past, over the weekend, to the Friday worked')
  eq(earlierReportDay('2026-11-24', set(['2026-11-20']), set(['2026-11-24'])), null,
    'and stops at an ordinary workday left empty')
  eq(earlierReportDay('2026-11-23', set(['2026-11-22', '2026-11-20']), set(['2026-11-23'])), '2026-11-22',
    'a worked Sunday before a Monday holiday is the day reported')
  eq(reportReachBack('2026-11-25', set(['2026-11-24', '2026-11-23'])), '2026-11-20',
    'the fetch reaches back past the days off to the Friday')
  eq(reportReachBack('2026-11-25', set([])), '2026-11-24', 'and no further than the previous workday otherwise')
}

const issue = { key: 'VT-1', summary: 'Fix login', seconds: 7200 }
const today = [{ key: 'VT-2', summary: 'Build form', seconds: 0 }]

eq(
  renderReport(DEFAULT_TEMPLATE, { date: '2026-10-02', reportDate: '2026-10-05', issues: [issue], totalSeconds: 7200, todayIssues: today }),
  'Daily Report 05-10-2026\n\nPrevious day:\n- Fix login\nToday:\n- Build form\n- ',
  'Monday report headed with Monday, not Friday + 1',
)

eq(
  renderReport(DEFAULT_TEMPLATE, { date: '2026-10-02', reportDate: '2026-10-05', issues: [], totalSeconds: 0, previousOff: true, showKey: true }),
  'Daily Report 05-10-2026\n\nPrevious day:\n- Off\nToday:\n- ',
  'Off line carries no key separator, even with keys shown',
)

eq(
  renderReport('{{#issues}}- {{summary}} ({{time}})\n{{/issues}}', { date: '2026-10-02', issues: [], totalSeconds: 0, previousOff: true }),
  '- Off\n',
  'Off line drops the time',
)

eq(
  renderReport('{{#issues}}- {{summary}} ({{time}})\n{{/issues}}', { date: '2026-10-02', issues: [issue], totalSeconds: 7200, previousOff: true }),
  '- Fix login (2h)\n',
  'Off is ignored when there are logs',
)

eq(
  renderReport('{{#issues}}- {{key}} | {{summary}}\n{{/issues}}', { date: '2026-10-02', issues: [issue], totalSeconds: 7200, showKey: true }),
  '- VT-1 | Fix login\n',
  'keys still shown on real issues',
)

// ---- Tree picks: a ticked parent stands for its group, children stand alone.
const logs = [
  { key: 'VT-11', summary: 'API', seconds: 3600, parentKey: 'VT-10', parentSummary: 'Login page' },
  { key: 'VT-20', summary: 'Standalone bug', seconds: 1800 },
  { key: 'VT-12', summary: 'UI', seconds: 7200, parentKey: 'VT-10', parentSummary: 'Login page' },
  // Time logged straight onto a parent that also has subtasks in the list.
  { key: 'VT-30', summary: 'Settings', seconds: 900 },
  { key: 'VT-31', summary: 'Tab', seconds: 600, parentKey: 'VT-30', parentSummary: 'Settings' },
]
const groups = groupByParent(logs)
eq(
  groups.map((g) => [g.parent?.key ?? null, g.items.map((i) => i.key), g.seconds]),
  [['VT-10', ['VT-11', 'VT-12'], 10800], [null, ['VT-20'], 1800], ['VT-30', ['VT-30', 'VT-31'], 1500]],
  'grouped under parents in first-seen order; own log joins its parent group',
)
const on = (keys: string[]) => (k: string) => keys.includes(k)
eq(
  pickedLines(groups, on(['VT-11', 'VT-12', 'VT-20']), on(['VT-10'])).map((l) => [l.key, l.summary, l.seconds]),
  [['VT-10', 'Login page', 10800], ['VT-20', 'Standalone bug', 1800]],
  'ticked parent is one line with the whole group time, children not repeated',
)
eq(
  pickedLines(groups, on(['VT-12']), on([])).map((l) => l.key),
  ['VT-12'],
  'ticked child alone: no parent line',
)
eq(
  pickedLines(groups, on([]), on(['VT-30'])).map((l) => [l.key, l.seconds]),
  [['VT-30', 1500]],
  'parent counts its own log too',
)

console.log(bad ? `${bad}/${n} failed` : `all ${n} ok`)
if (bad) process.exit(1)
