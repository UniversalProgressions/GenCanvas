import { mount } from 'svelte'
// Third-party base styles first, then ours, so our tokens can override them.
import '@xyflow/svelte/dist/style.css'
import './app.css'
import App from './App.svelte'
import { importDirectory } from './lib/api/directory'

/**
 * The composition root: the one place that knows both halves exist.
 *
 * It hands the app a way to import a directory rather than letting the app reach for one.
 * The indirection is not decoration — it is what keeps `App.svelte`, and the canvas and
 * inspector under it, out of the program that imports the server's types, which is what
 * `tsconfig.guard.json` is built on. It also means a test can mount the app with a directory
 * that has no server behind it.
 */
const app = mount(App, {
  target: document.getElementById('app')!,
  props: { importDirectory },
})

export default app
