/**
 * Development only: one approved account per role so every screen can be tried.
 *
 *   npm run dev:accounts -w server
 *
 * - admin@360space.test (admin), reception@360space.test (receptionist), member@360space.test
 *   (subscriber, with a paid subscription on the first active monthly plan).
 * - Passwords are random, printed once, never written to disk or committed. Running it
 *   again leaves existing accounts and passwords untouched (`--reset-passwords` renews them).
 * - The receptionist gets the day-to-day grants (payments, discounts, attendance
 *   corrections, offline review); an admin can change them on the staff screen.
 * - Refuses to run against production.
 */
import { randomBytes } from "node:crypto";
import { account, user } from "@360workspacenadine/db/schema/auth";
import { plans } from "@360workspacenadine/db/schema/catalog";
import { and, asc, eq } from "drizzle-orm";

import type { StaffPermission } from "../lib/financial";
import { setStaffPermission } from "../modules/staff/service";
import {
	createSubscription,
	recordPayment,
} from "../modules/subscriptions/service";
import { auth, db } from "../services";

const PASSWORD_BYTES = 12;
const ACTOR = { id: "", ipAddress: null };

const ACCOUNTS = [
	{
		email: "admin@360space.test",
		name: "Demo Administrator",
		phone: "+218910000001",
		role: "admin",
	},
	{
		email: "reception@360space.test",
		name: "Demo Receptionist",
		phone: "+218910000002",
		role: "receptionist",
	},
	{
		email: "member@360space.test",
		name: "Demo Member",
		phone: "+218910000003",
		role: "subscriber",
	},
] as const;

const RECEPTION_GRANTS: StaffPermission[] = [
	"payment.read",
	"payment.record",
	"payment.installment",
	"charge.discount",
	"attendance.correct_entry",
	"attendance.correct_exit",
	"attendance.review",
];

async function ensureAccount(
	spec: (typeof ACCOUNTS)[number],
	resetPasswords: boolean
) {
	const password = randomBytes(PASSWORD_BYTES).toString("base64url");
	const [existing] = await db
		.select({ id: user.id })
		.from(user)
		.where(eq(user.email, spec.email));
	if (existing) {
		if (resetPasswords) {
			const hash = await (await auth.$context).password.hash(password);
			await db
				.update(account)
				.set({ password: hash })
				.where(
					and(
						eq(account.userId, existing.id),
						eq(account.providerId, "credential")
					)
				);
		}
		await db
			.update(user)
			.set({ approvalStatus: "approved", role: spec.role })
			.where(eq(user.id, existing.id));
		return { id: existing.id, password: resetPasswords ? password : null };
	}
	const created = await auth.api.signUpEmail({
		body: {
			email: spec.email,
			name: spec.name,
			password,
			phone: spec.phone,
		},
	});
	await db
		.update(user)
		.set({ approvalStatus: "approved", role: spec.role })
		.where(eq(user.id, created.user.id));
	return { id: created.user.id, password };
}

async function main() {
	if (process.env.NODE_ENV === "production") {
		throw new Error("dev:accounts is for development databases only");
	}
	const resetPasswords = process.argv.includes("--reset-passwords");
	const ids: Record<(typeof ACCOUNTS)[number]["role"], string> = {
		admin: "",
		receptionist: "",
		subscriber: "",
	};
	for (const spec of ACCOUNTS) {
		// biome-ignore lint/performance/noAwaitInLoops: accounts are created one by one.
		const { id, password } = await ensureAccount(spec, resetPasswords);
		ids[spec.role] = id;
		console.log(
			`${spec.role.padEnd(13)} ${spec.email}  ${password ? `password: ${password}` : "(exists, password unchanged)"}`
		);
	}
	const adminActor = { ...ACTOR, id: ids.admin };
	for (const permission of RECEPTION_GRANTS) {
		// biome-ignore lint/performance/noAwaitInLoops: each grant is its own audited change.
		await setStaffPermission(
			{ auth, db },
			{ granted: true, permission, userId: ids.receptionist },
			adminActor
		);
	}
	const [plan] = await db
		.select()
		.from(plans)
		.where(and(eq(plans.isActive, true), eq(plans.billingUnit, "month")))
		.orderBy(asc(plans.sortOrder))
		.limit(1);
	if (plan) {
		try {
			const subscription = await createSubscription(
				{ auth, db },
				{ planId: plan.id, userId: ids.subscriber },
				adminActor
			);
			if (subscription.status === "pending_payment") {
				await recordPayment(
					{ auth, db },
					subscription.id,
					{
						amountDirham: plan.priceDirham,
						kind: "payment",
						method: "cash",
						note: "Development demo account",
					},
					adminActor,
					new Set(["payment.record"])
				);
			}
			console.log(`member subscription: ${plan.code} (active, paid)`);
		} catch (error) {
			// Already subscribed for this period: keep the existing subscription.
			console.log(
				`member subscription unchanged: ${error instanceof Error ? error.message : error}`
			);
		}
	} else {
		console.log("No active monthly plan: run `npm run db:seed` first.");
	}
	await db.$client.end();
}

await main();
