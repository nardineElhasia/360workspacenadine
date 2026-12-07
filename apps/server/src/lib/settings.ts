import { systemSettings } from "@360workspacenadine/db/schema/system";
import { eq } from "drizzle-orm";

import type { Executor } from "./db";

/** Business setting from `system_settings`, or the documented default. */
export async function setting<T>(
	executor: Executor,
	key: string,
	fallback: T
): Promise<T> {
	const [row] = await executor
		.select({ value: systemSettings.value })
		.from(systemSettings)
		.where(eq(systemSettings.key, key));
	return (row?.value as T | undefined) ?? fallback;
}

/** Guest rules. Prices are tariffs in `guest_rates` (admin-set, with history), not settings. */
export interface GuestPolicy {
	allowedSpaceTypeIds: string[] | null;
	allowReentry: boolean;
}

export const DEFAULT_GUEST_POLICY: GuestPolicy = {
	allowedSpaceTypeIds: null,
	allowReentry: true,
};

export const guestPolicy = async (
	executor: Executor
): Promise<GuestPolicy> => ({
	...DEFAULT_GUEST_POLICY,
	...(await setting<Partial<GuestPolicy>>(executor, "guests.policy", {})),
});
