/** Starts the Pecunia API (routes live in app.ts). Binds to 127.0.0.1 only. */
import { serve } from "@hono/node-server";
import { IS_PROD, PORT } from "./config.js";
import { app } from "./app.js";
import { startAutoPull } from "./autopull.js";

serve({ fetch: app.fetch, port: PORT, hostname: "127.0.0.1" }, (i) =>
  console.log(`Pecunia API → http://127.0.0.1:${i.port}${IS_PROD ? "" : "  (web dev server: http://127.0.0.1:5173)"}`),
);

startAutoPull();
