import { connection } from 'next/server'

import { readCreds } from '@/lib/jira/client'
import { ModuleGate } from '@/lib/modules/gate'
import { getImport, listImports } from '@/lib/modules/csv-import/store'
import { isModuleEnabled } from '@/lib/modules/state'
import { SETTING_KEYS, getSetting, getTeamScope } from '@/lib/settings'

import { Workspace } from './workspace'

/**
 * Reads only SQLite, so the review works with Jira unreachable; Jira is only
 * touched when a "Tạo" button is pressed.
 */
export default async function CsvImportPage(props: PageProps<'/m/csv-import'>) {
  await connection()
  if (!isModuleEnabled('csv-import')) return <ModuleGate id="csv-import">{null}</ModuleGate>

  const sp = await props.searchParams
  const wanted = Number(Array.isArray(sp.id) ? sp.id[0] : sp.id)
  const imports = listImports()
  const team = getTeamScope()
  const current = getImport(imports.some((i) => i.id === wanted) ? wanted : (imports[0]?.id ?? 0))

  return (
    <Workspace
      // Another import is another working set; remount rather than carry state over.
      key={current?.id ?? 0}
      imports={imports}
      current={current}
      jiraReady={Boolean(readCreds())}
      teamPrefix={team.prefix}
      teamLabel={team.label}
      pointBudgets={[
        getSetting(SETTING_KEYS.pointBudget1) ?? '1-2h',
        getSetting(SETTING_KEYS.pointBudget2) ?? '4h',
        getSetting(SETTING_KEYS.pointBudget3) ?? '1d-2d',
      ]}
    />
  )
}
