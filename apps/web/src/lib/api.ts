// Type-only: erased at build time, the web bundle never contains server code.

import { hc } from "hono/client";
import type { ApiRoutes } from "../../../server/src/app";

/**
 * Typed client for the Hono API (`/api/v1`). Response types are inferred from the server
 * routes; the browser sends the Better Auth session cookie with every request.
 */
export const api = hc<ApiRoutes>(
	`${process.env.NEXT_PUBLIC_SERVER_URL}/api/v1`,
	{
		init: { credentials: "include" },
	}
);

/** API failure: `status` 0 means no response (offline, DNS, CORS, server down). */
export class ApiError extends Error {
	readonly code: string;
	readonly details: unknown;
	readonly status: number;

	constructor(
		message: string,
		options: {
			cause?: unknown;
			code: string;
			details?: unknown;
			status: number;
		}
	) {
		super(message, { cause: options.cause });
		this.name = "ApiError";
		this.status = options.status;
		this.code = options.code;
		this.details = options.details;
	}

	get isNetwork() {
		return this.status === 0;
	}
}

interface ErrorBody {
	error?: { code?: string; details?: unknown; message?: string };
}

interface JsonResponse<T> {
	json: () => Promise<T>;
	ok: boolean;
	status: number;
}

/** Awaits a client call and returns its JSON body, or throws an {@link ApiError}. */
export async function unwrap<T>(request: Promise<JsonResponse<T>>): Promise<T> {
	let response: JsonResponse<T>;
	try {
		response = await request;
	} catch (error) {
		throw new ApiError(
			error instanceof Error ? error.message : "Network error",
			{ cause: error, code: "NETWORK", status: 0 }
		);
	}
	if (response.ok) {
		return await response.json();
	}
	const body = (await response.json().catch(() => ({}))) as ErrorBody;
	throw new ApiError(
		body.error?.message ?? `Request failed (${response.status})`,
		{
			code: body.error?.code ?? "HTTP_ERROR",
			details: body.error?.details,
			status: response.status,
		}
	);
}

/** Better Auth client results (`{ data, error }`) as a value or an {@link ApiError}. */
export async function unwrapAuth<T>(
	request: Promise<{
		data: T | null;
		error: { code?: string; message?: string; status: number } | null;
	}>
): Promise<T> {
	let result: Awaited<typeof request>;
	try {
		result = await request;
	} catch (error) {
		throw new ApiError(
			error instanceof Error ? error.message : "Network error",
			{ cause: error, code: "NETWORK", status: 0 }
		);
	}
	if (result.error) {
		throw new ApiError(result.error.message ?? "Request failed", {
			code: result.error.code ?? "AUTH_ERROR",
			status: result.error.status,
		});
	}
	return result.data as T;
}

/** ISO range helpers for list filters (server expects ISO 8601 with offset). */
export const isoDay = (date: Date) => date.toISOString();

/**
 * Request options carrying a JSON body. The server validates bodies with strict Zod
 * schemas inside the handlers, so the client cannot infer them: pass as the second
 * argument, e.g. `api.bookings.$post({}, json({ spaceId, date }))`.
 */
export const json = (body: unknown) => ({
	headers: { "Content-Type": "application/json" },
	init: { body: JSON.stringify(body) },
});
