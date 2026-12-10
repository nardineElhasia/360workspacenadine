import { describe, expect, it } from "vitest";

import { createApp } from "../src/app";

// Only the authorization gate: it answers before touching the database.
const deps = {} as never;

function appWith(cronSecret?: string) {
	return createApp(deps, {
		corsOrigin: "http://localhost:3001",
		cronSecret,
		logRequests: false,
	});
}

describe("GET /api/cron/jobs", () => {
	it("is disabled without a secret", async () => {
		const res = await appWith().request("/api/cron/jobs");
		expect(res.status).toBe(503);
	});

	it("rejects a missing or wrong bearer token", async () => {
		const secret = "s".repeat(32);
		const app = appWith(secret);
		expect((await app.request("/api/cron/jobs")).status).toBe(401);
		const wrong = await app.request("/api/cron/jobs", {
			headers: { authorization: `Bearer ${"x".repeat(32)}` },
		});
		expect(wrong.status).toBe(401);
	});
});
