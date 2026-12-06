import { adminClient, inferAdditionalFields } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

export type ApprovalStatus = "pending" | "approved" | "rejected";

export const authClient = createAuthClient({
	baseURL: process.env.NEXT_PUBLIC_SERVER_URL,
	plugins: [
		adminClient(),
		// Mirrors packages/auth user.additionalFields (kept local so the client bundle has no server imports).
		inferAdditionalFields({
			user: {
				approvalStatus: { input: false, required: false, type: "string" },
				locale: { required: false, type: "string" },
				phone: { required: true, type: "string" },
			},
		}),
	],
});
