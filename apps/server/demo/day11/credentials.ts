/**
 * Day 11 credentials: reads `CLAUDE_CODE_OAUTH_TOKEN` from the git-ignored
 * `apps/server/.env.day11` into a private object on each call. The value is never copied
 * into `process.env`, logged, printed or returned to a client.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const ENV_FILE = fileURLToPath(new URL("../../.env.day11", import.meta.url));

export function credentialEnv(): NodeJS.ProcessEnv {
	try {
		const parsed = parseEnv(readFileSync(ENV_FILE, "utf8"));
		return { CLAUDE_CODE_OAUTH_TOKEN: parsed.CLAUDE_CODE_OAUTH_TOKEN };
	} catch {
		return {};
	}
}
