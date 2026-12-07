import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const HASH = /^[0-9a-f]{64}$/

export class AssetStore {
  readonly root: string

  constructor(root = process.env.ASSET_DIR ?? resolve(import.meta.dir, '../../../../data/assets')) {
    this.root = root
    mkdirSync(root, { recursive: true })
  }

  storageKey(hash: string): string {
    if (!HASH.test(hash)) throw new Error(`invalid asset hash: ${hash}`)
    return `${hash.slice(0, 2)}/${hash}`
  }

  pathFor(hash: string): string {
    return join(this.root, this.storageKey(hash))
  }

  has(hash: string): boolean {
    return existsSync(this.pathFor(hash))
  }

  write(hash: string, bytes: Uint8Array): string {
    const target = this.pathFor(hash)
    if (existsSync(target)) return this.storageKey(hash)

    mkdirSync(dirname(target), { recursive: true })
    const temporary = `${target}.tmp-${crypto.randomUUID()}`
    writeFileSync(temporary, bytes)
    renameSync(temporary, target)
    return this.storageKey(hash)
  }

  file(hash: string) {
    return Bun.file(this.pathFor(hash))
  }

  remove(hash: string): void {
    if (!HASH.test(hash)) throw new Error(`invalid asset hash: ${hash}`)
    const target = this.pathFor(hash)
    if (existsSync(target)) unlinkSync(target)
  }
}
