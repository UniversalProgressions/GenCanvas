import { mount } from 'svelte'
// Third-party base styles first, then ours, so our tokens can override them.
import '@xyflow/svelte/dist/style.css'
import './app.css'
import App from './App.svelte'

const app = mount(App, {
  target: document.getElementById('app')!,
})

export default app
