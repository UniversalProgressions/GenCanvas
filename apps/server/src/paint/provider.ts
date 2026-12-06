import { ForgeError, forgePaint, type ForgePaintInput, type ForgePaintResult } from '../forge/client'

export type PaintRequest = ForgePaintInput
export type PaintResult = ForgePaintResult

export interface PaintProvider {
  readonly name: string
  paint(input: PaintRequest): Promise<PaintResult>
}

class ForgePaintProvider implements PaintProvider {
  readonly name = 'forge'

  paint(input: PaintRequest): Promise<PaintResult> {
    return forgePaint(input)
  }
}

/**
 * Select the paint backend from server configuration. Forge Classic is the
 * first implementation; another provider only has to implement PaintProvider.
 */
export function paintProviderFromEnv(): PaintProvider {
  const name = (process.env.PAINT_PROVIDER ?? 'forge').trim().toLowerCase()
  if (name === '' || name === 'forge') return new ForgePaintProvider()
  throw new ForgeError('FORGE_FAILED', `unsupported paint provider: ${name}`)
}
