import { mount } from 'svelte'
// Third-party base styles first, then ours, so our tokens can override them.
import '@xyflow/svelte/dist/style.css'
import './app.css'
import App from './App.svelte'
import { fsa } from './lib/fsa/browser'
import { projectSession } from './lib/project-session.svelte'

/**
 * The composition root: the one place that knows both halves exist.
 *
 * It hands the app the browser's File System Access surface rather than letting the app reach for
 * `showDirectoryPicker` — which is what keeps `App.svelte`, and the canvas and inspector under it,
 * out of the module that touches a global, and what lets a test mount the app with a folder that has
 * no disk behind it.
 *
 * One `fsa()` for both, deliberately. The session and the import door are two callers of one surface,
 * and the remembered folders they read and write are the same list: two instances would be two stores
 * pretending to be one.
 */
const fs = fsa()

const app = mount(App, {
  target: document.getElementById('app')!,
  props: {
    fs,
    projects: projectSession(fs),
  },
})

export default app
