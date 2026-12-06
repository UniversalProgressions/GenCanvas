import { PROJECT_SUFFIX } from '@sdtoolbox/shared'

export function locateIn(
  names: readonly string[],
  folderName: string,
): { ok: true; file: string } | { ok: false; code: 'NOT_A_PROJECT'; message: string } {
  const candidates = names.filter((name) => name.endsWith(PROJECT_SUFFIX)).sort()
  const own = `${folderName}${PROJECT_SUFFIX}`
  if (candidates.includes(own)) return { ok: true, file: own }
  const first = candidates[0]
  if (first === undefined) return { ok: true, file: own }
  if (candidates.length > 1) {
    return {
      ok: false,
      code: 'NOT_A_PROJECT',
      message: `${folderName} holds more than one project file: ${candidates.join(', ')}`,
    }
  }
  return { ok: true, file: first }
}
