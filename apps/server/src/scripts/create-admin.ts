/**
 * Bootstraps (or promotes) an administrator account.
 *
 *   ADMIN_EMAIL=… ADMIN_PHONE=… [ADMIN_NAME=…] [ADMIN_PASSWORD=…] npm run admin:create -w server
 *
 * Without ADMIN_PASSWORD a random password is generated and printed once.
 * Credentials are never written to disk or committed.
 */
import { randomBytes } from "node:crypto";
import { user } from "@360workspacenadine/db/schema/auth";
import { eq } from "drizzle-orm";

import { auth, db } from "../services";

const GENERATED_PASSWORD_BYTES = 18;

function required(name: string): string {
	const value = process.env[name]?.trim();
	if (!value) {
		throw new Error(`${name} is required`);
	}
	return value;
}

async function main() {
	const email = required("ADMIN_EMAIL").toLowerCase();
	const phone = required("ADMIN_PHONE");
	const name = process.env.ADMIN_NAME?.trim() || "Administrator";
	const provided = process.env.ADMIN_PASSWORD;
	const password =
		provided || randomBytes(GENERATED_PASSWORD_BYTES).toString("base64url");

	const [existing] = await db
		.select({ id: user.id })
		.from(user)
		.where(eq(user.email, email));

	if (!existing) {
		await auth.api.signUpEmail({ body: { email, name, password, phone } });
	}
	await db
		.update(user)
		.set({ approvalStatus: "approved", role: "admin" })
		.where(eq(user.email, email));

	if (existing) {
		console.log(
			`Promoted existing user ${email} to admin (password unchanged).`
		);
	} else if (provided) {
		console.log(`Created admin ${email}.`);
	} else {
		console.log(`Created admin ${email} with generated password: ${password}`);
		console.log("Store it in a password manager; it is not shown again.");
	}
	await db.$client.end();
}

await main();
