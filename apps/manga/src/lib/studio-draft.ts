import type { MangaPanelLayer } from '@sdtoolbox/shared'

export interface StudioDraft {
    id: string
    projectId: string
    panelId: string
    savedAt: string
    layers: MangaPanelLayer[]
    /** Per-paint-layer PNG bytes, including strokes not yet uploaded. */
    paints: Record<string, Blob>
}

const DB_NAME = 'sdtoolbox-manga'
const STORE = 'studio-drafts'

function key(projectId: string, panelId: string): string {
    return `${projectId}:${panelId}`
}

function openDatabase(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1)
        request.onupgradeneeded = () => {
            const database = request.result
            if (!database.objectStoreNames.contains(STORE)) {
                database.createObjectStore(STORE, { keyPath: 'id' })
            }
        }
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
    })
}

async function withStore<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | undefined> {
    try {
        const database = await openDatabase()
        return await new Promise<T | undefined>((resolve, reject) => {
            const transaction = database.transaction(STORE, mode)
            const request = run(transaction.objectStore(STORE))
            request.onsuccess = () => resolve(request.result)
            request.onerror = () => reject(request.error)
            transaction.oncomplete = () => database.close()
            transaction.onerror = () => reject(transaction.error)
        })
    } catch {
        return undefined
    }
}

export async function loadStudioDraft(
    projectId: string,
    panelId: string,
): Promise<StudioDraft | undefined> {
    return withStore<StudioDraft | undefined>('readonly', (store) => store.get(key(projectId, panelId)))
}

export async function saveStudioDraft(draft: StudioDraft): Promise<void> {
    await withStore('readwrite', (store) => store.put({ ...draft, id: draft.id }))
}

export async function deleteStudioDraft(projectId: string, panelId: string): Promise<void> {
    await withStore('readwrite', (store) => store.delete(key(projectId, panelId)))
}

export { key as studioDraftKey }
