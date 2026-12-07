import { defineConfig } from "vitest/config";

/** Browser end-to-end suite: real Chrome, real API and web servers, separate test database. */
export default defineConfig({
	test: {
		fileParallelism: false,
		hookTimeout: 180_000,
		include: ["test/e2e/**/*.e2e.ts"],
		testTimeout: 60_000,
	},
});
