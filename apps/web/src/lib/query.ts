"use client";

import {
	MutationCache,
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

const MAX_RETRIES = 2;
const SERVER_ERROR = 500;

const shouldRetry = (failures: number, error: unknown) =>
	failures < MAX_RETRIES &&
	error instanceof ApiError &&
	(error.isNetwork || error.status >= SERVER_ERROR);

export function makeQueryClient() {
	return new QueryClient({
		defaultOptions: {
			mutations: { retry: false },
			queries: { retry: shouldRetry, staleTime: 10_000 },
		},
		mutationCache: new MutationCache(),
	});
}

/** Human message for an API error, in the interface language. */
export function useErrorText() {
	const t = useText(commonText);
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
			const known = (t as Record<string, unknown>)[`err${error.code}`];
			if (typeof known === "string") {
				// Keep the server's specific reason visible for rule and validation errors.
				const detailed =
					error.code === "VALIDATION" ||
					error.code === "BOOKING_RULE" ||
					error.code === "CONFLICT";
				return detailed && error.message ? `${known} ${error.message}` : known;
			}
			return error.message || t.errSERVER;
		},
		[t]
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
