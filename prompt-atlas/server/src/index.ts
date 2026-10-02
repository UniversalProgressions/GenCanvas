import { app } from "./app";

const port = Number(Bun.env.PORT ?? 3000);

app.listen(port);

console.log(`prompt-atlas-server listening on ${port}`);
