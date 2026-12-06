import { serve } from "@hono/node-server";

import { createApp } from "./app";
import { ENV } from "./env.server";
import { auth, db } from "./services";

const PORT = 3000;

const app = createApp({ auth, db }, { corsOrigin: ENV.CORS_ORIGIN });

serve({ fetch: app.fetch, port: PORT }, (info) => {
	console.log(`Server is running on http://localhost:${info.port}`);
});
