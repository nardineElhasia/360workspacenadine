/**
 * SIMULATOR — NOT REAL HARDWARE. Plays the role of a scanner, door or turnstile against the
 * access API so the flow can be exercised without equipment. Register it in the admin API
 * with kind "simulator": its decisions are recorded, but it can never confirm that a
 * physical door opened. Real devices must be integrated and verified on site.
 *
 *   SIM_API_URL=http://localhost:3000/api/v1 SIM_DEVICE_KEY=... \
 *     npx tsx src/scripts/access-simulator.ts heartbeat
 *   ... access-simulator.ts scan <token> [entry|exit]
 */
import process from "node:process";

const api = process.env.SIM_API_URL ?? "http://localhost:3000/api/v1";
const key = process.env.SIM_DEVICE_KEY;
const [command, token, direction] = process.argv.slice(2);

async function post(path: string, body?: unknown) {
	if (!key) {
		throw new Error(
			"SIM_DEVICE_KEY is required (shown once when the device is created)"
		);
	}
	const response = await fetch(`${api}${path}`, {
		body: body === undefined ? undefined : JSON.stringify(body),
		headers: { "Content-Type": "application/json", "X-Device-Key": key },
		method: "POST",
	});
	process.stdout.write(
		`[SIMULATOR] ${response.status} ${JSON.stringify(await response.json())}\n`
	);
}

if (command === "heartbeat") {
	await post("/access/heartbeat");
} else if (command === "scan" && token) {
	await post("/access/scan", { direction, token });
} else {
	process.stdout.write(
		"[SIMULATOR] usage: heartbeat | scan <token> [entry|exit]\n"
	);
	process.exitCode = 1;
}
