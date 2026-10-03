import { IDLE_TIMEOUT, server } from "./app";

const port = Number(Bun.env.PORT ?? 3000);

// The idle timeout comes from the app, because it is a fact about the routes rather than about
// starting a process: see the note on `IDLE_TIMEOUT`.
server.listen({ port, idleTimeout: IDLE_TIMEOUT });

console.log(`prompt-atlas-server listening on ${port}`);
