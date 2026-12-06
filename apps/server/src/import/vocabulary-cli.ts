import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { importVocabulary } from './vocabulary'

const args = Bun.argv.slice(2)
let file = resolve(process.cwd(), '../../data/vocabulary/danbooru_e621_merged_2026-10-01_pt20-ia-dd-ed-spc.csv')
let commitSha: string | null = null
let license = 'Unlicense'
let sourceUrl: string | undefined

for (let index = 0; index < args.length; index += 1) {
  const arg = args[index]
  if (arg === '--file') file = resolve(args[++index] ?? file)
  else if (arg === '--commit') commitSha = args[++index] ?? null
  else if (arg === '--license') license = args[++index] ?? license
  else if (arg === '--source-url') sourceUrl = args[++index]
  else {
    console.error('usage: bun run vocab:import --file <csv> [--commit <sha>] [--license <name>]')
    process.exit(2)
  }
}

if (!existsSync(file)) {
  console.error(`vocabulary file not found: ${file}`)
  process.exit(1)
}

try {
  const summary = importVocabulary(file, {
    ...(sourceUrl === undefined ? {} : { sourceUrl }),
    commitSha,
    license,
  })
  console.log(JSON.stringify(summary, null, 2))
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
