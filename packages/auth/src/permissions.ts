import { createAccessControl } from "better-auth/plugins/access";
import { adminAc, defaultStatements } from "better-auth/plugins/admin/access";

/**
 * Server-enforced permission matrix. Roles are fixed in code; every API route
 * must check one of these permissions, never only the UI.
 */
export const statement = {
	...defaultStatements,
	attendance: ["check-in", "check-out", "read"],
	audit: ["read"],
	booking: [
		"create-own",
		"create-any",
		"cancel-own",
		"cancel-any",
		"read-own",
		"read-any",
	],
	device: ["manage"],
	payment: ["create", "read"],
	plan: ["manage", "read"],
	report: ["read", "export"],
	settings: ["manage"],
	space: ["manage", "read"],
	subscription: ["manage", "read", "record-usage"],
} as const;

export const ac = createAccessControl(statement);

export const admin = ac.newRole({
	...adminAc.statements,
	attendance: ["check-in", "check-out", "read"],
	audit: ["read"],
	booking: [
		"create-own",
		"create-any",
		"cancel-own",
		"cancel-any",
		"read-own",
		"read-any",
	],
	device: ["manage"],
	payment: ["create", "read"],
	plan: ["manage", "read"],
	report: ["read", "export"],
	settings: ["manage"],
	space: ["manage", "read"],
	subscription: ["manage", "read", "record-usage"],
});

export const receptionist = ac.newRole({
	attendance: ["check-in", "check-out", "read"],
	booking: ["create-any", "cancel-any", "read-any"],
	plan: ["read"],
	space: ["read"],
	subscription: ["read", "record-usage"],
	user: ["create", "list", "get"],
});

export const subscriber = ac.newRole({
	booking: ["create-own", "cancel-own", "read-own"],
	plan: ["read"],
	space: ["read"],
});

export const roles = { admin, receptionist, subscriber };

export type Role = keyof typeof roles;
