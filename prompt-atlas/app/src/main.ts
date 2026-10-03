import { mount } from 'svelte'
// Third-party base styles first, then ours, so our tokens can override them.
import '@xyflow/svelte/dist/style.css'
import './app.css'
import App from './App.svelte'
import { importDirectory } from './lib/api/directory'
import { projectSource } from './lib/api/project'
import { projectSession } from './lib/project-session.svelte'

/**
 * The composition root: the one place that knows both halves exist.
 *
 * It hands the app a way to import a directory rather than letting the app reach for one.
 * The indirection is not decoration — it is what keeps `App.svelte`, and the canvas and
 * inspector under it, out of the program that imports the server's types, which is what
 * `tsconfig.guard.json` is built on. It also means a test can mount the app with a directory
 * that has no server behind it.
 *
 * The project session is built here for the same reason and by the same rule: the shell renders it,
 * the client that talks to the server is handed to it, and only this file knows that both exist.
 */
const app = mount(App, {
  target: document.getElementById('app')!,
  props: {
    importDirectory,
    projects: projectSession(projectSource),
  },
})

export default app
