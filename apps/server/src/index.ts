import { serve } from "@hono/node-server";

import { createApp } from "./app";
import { ENV } from "./env.server";
import { startWorker } from "./jobs/worker";
import { auth, db } from "./services";

const PORT = 3000;

const app = createApp(
	{ auth, db },
	{
		corsOrigin: ENV.CORS_ORIGIN,
		trustedProxyHops: ENV.TRUSTED_PROXY_HOPS ?? 0,
	}
);

serve({ fetch: app.fetch, port: PORT }, (info) => {
	console.log(`Server is running on http://localhost:${info.port}`);
});

// Scheduled jobs run in-process; the database queue makes extra instances safe.
await startWorker(db);
