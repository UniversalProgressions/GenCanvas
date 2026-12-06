const locks = new Map<string, Promise<unknown>>()

/**
 * Serialise snapshot+mutate per project. Bun can interleave requests from two tabs; the file
 * snapshot and the database write are not one transaction, so they must not overlap.
 */
export async function withProjectLock<T>(
  projectId: string,
  operation: () => T | Promise<T>,
): Promise<T> {
  const previous = locks.get(projectId) ?? Promise.resolve()
  const run = previous.catch(() => undefined).then(operation)
  // The queue's tail must never reject: the caller still receives `run`, and an unhandled
  // rejection here would surface between tests as a phantom failure.
  const tracked = run.then(
    () => undefined,
    () => undefined,
  ).finally(() => {
    if (locks.get(projectId) === tracked) locks.delete(projectId)
  })
  locks.set(projectId, tracked)
  return run
}
