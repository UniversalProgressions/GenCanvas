import { server } from "./app";

const port = Number(Bun.env.PORT ?? 3000);

server.listen(port);

console.log(`prompt-atlas-server listening on ${port}`);
