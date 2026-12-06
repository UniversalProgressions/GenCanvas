import { treaty } from '@elysiajs/eden'
import type { App } from '@gencanvas/server'

/**
 * The Eden client is the typed contract with the composed Elysia app. It lives in web-common so
 * both frontends use the same route tree; the server package is a type-only dependency here.
 */
export function createApi(baseUrl = '') {
  const resolved =
    baseUrl ||
    (typeof location === 'undefined' ? 'http://127.0.0.1:3000' : location.origin)
  return treaty<App>(resolved)
}

export type Api = ReturnType<typeof createApi>
