import { Elysia } from 'elysia'
import { platform } from './platform'
import { atlas } from './atlas'
import { manga } from './manga'
export const app = new Elysia({ prefix: '/api' })
  .use(platform)
  .use(atlas)
  .use(manga)

export type App = typeof app
