/**
 * Whether a drag contains a directory. The canvas only processes plain files; the old FSA import
 * door is gone, while directory drops are still identified so they are not reported as bad images.
 */
export async function carriesFolder(items: readonly DataTransferItem[]): Promise<boolean> {
  for (const item of items) {
    const handle = await (
      item as DataTransferItem & {
        getAsFileSystemHandle?: () => Promise<{ kind?: string } | null>
      }
    )
      .getAsFileSystemHandle?.()
      .catch(() => undefined)
    if (handle?.kind === 'directory') return true
  }
  return false
}
