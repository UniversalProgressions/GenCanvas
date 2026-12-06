import { app } from './app'

const port = Number(process.env.PORT ?? 3000)
const hostname = process.env.HOST ?? '127.0.0.1'

const server = Bun.serve({
  port,
  hostname,
  fetch: app.fetch,
})

console.log(`SD Toolbox server: http://${server.hostname}:${server.port}`)
