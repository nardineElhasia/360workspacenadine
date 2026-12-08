"use client";

import {
	MutationCache,
	QueryCache,
	QueryClient,
	type QueryKey,
	useMutation,
	useQueryClient,
} from "@tanstack/react-query";
import { useCallback } from "react";
import { toast } from "sonner";

import { ApiError } from "./api";
import { useText } from "./i18n";
import { commonText } from "./messages/common";
import { translateRules, validationText } from "./messages/validation";
import { sessionKeys } from "./session";

const MAX_RETRIES = 2;

/** The distinct messages of a Zod issue list (`details` of a VALIDATION error). */
const issueMessages = (details: unknown): string[] =>
	Array.isArray(details)
		? [
				...new Set(
					details
						.map((issue: { message?: unknown } | null) => issue?.message)
						.filter((message): message is string => typeof message === "string")
				),
			]
		: [];
const SERVER_ERROR = 500;

const shouldRetry = (failures: number, error: unknown) =>
	failures < MAX_RETRIES &&
	error instanceof ApiError &&
	(error.isNetwork || error.status >= SERVER_ERROR);

const isUnauthenticated = (error: unknown) =>
	error instanceof ApiError && error.status === 401;

export function makeQueryClient() {
	// A 401 anywhere (expired, revoked or invalid session) re-checks the session; the app
	// gate then sends the visitor to /login instead of leaving an error on the page.
	const recheckSession = (error: unknown, queryKey?: QueryKey) => {
		const isSessionQuery =
			queryKey?.join("/") === sessionKeys.permissions.join("/");
		if (isUnauthenticated(error) && !isSessionQuery) {
			client.invalidateQueries({ queryKey: sessionKeys.permissions });
		}
	};
	const client: QueryClient = new QueryClient({
		defaultOptions: {
			mutations: { retry: false },
			queries: { retry: shouldRetry, staleTime: 10_000 },
		},
		mutationCache: new MutationCache({
			onError: (error) => recheckSession(error),
		}),
		queryCache: new QueryCache({
			onError: (error, query) => recheckSession(error, query.queryKey),
		}),
	});
	return client;
}

const DETAILED_CODES = new Set(["VALIDATION", "BOOKING_RULE", "CONFLICT"]);

/** A 4xx API error in the interface language; rule messages are translated when known. */
function clientErrorText(
	error: ApiError,
	t: typeof commonText.en,
	rules: typeof validationText.en
): string {
	const issues = issueMessages(error.details);
	if (error.code === "VALIDATION" && issues.length > 0) {
		const reasons = issues.map((message) => translateRules(rules, message));
		return `${t.errVALIDATION} ${reasons.join(" · ")}`;
	}
	const known = (t as Record<string, unknown>)[`err${error.code}`];
	if (typeof known !== "string") {
		return error.message ? translateRules(rules, error.message) : t.errSERVER;
	}
	// Keep the server's specific reason visible for rule and validation errors.
	return DETAILED_CODES.has(error.code) && error.message
		? `${known} ${error.message}`
		: known;
}

/** Human message for an API error, in the interface language. */
export function useErrorText() {
	const t = useText(commonText);
	const rules = useText(validationText);
	return useCallback(
		(error: unknown): string => {
			if (!(error instanceof ApiError)) {
				return error instanceof Error ? error.message : t.errSERVER;
			}
			if (error.isNetwork) {
				return t.errNETWORK;
			}
			if (error.status >= SERVER_ERROR) {
				return t.errSERVER;
			}
			return clientErrorText(error, t, rules);
		},
		[rules, t]
	);
}

interface ApiMutationOptions<TInput, TResult> {
	/** Query-key prefixes to refresh after success. */
	invalidate?: readonly QueryKey[];
	mutationFn: (input: TInput) => Promise<TResult>;
	onSuccess?: (result: TResult, input: TInput) => void;
	/** Toast after success; `false` for none. */
	successMessage?: string | false;
}

/** Mutation with the shared success/error toasts and cache refresh. */
export function useApiMutation<TInput = void, TResult = unknown>({
	invalidate = [],
	mutationFn,
	onSuccess,
	successMessage,
}: ApiMutationOptions<TInput, TResult>) {
	const client = useQueryClient();
	const errorText = useErrorText();
	const t = useText(commonText);
	return useMutation({
		mutationFn,
		onError: (error) => {
			toast.error(errorText(error));
		},
		onSuccess: async (result, input) => {
			await Promise.all(
				invalidate.map((queryKey) => client.invalidateQueries({ queryKey }))
			);
			if (successMessage !== false) {
				toast.success(successMessage ?? t.success);
			}
			onSuccess?.(result, input);
		},
	});
}
