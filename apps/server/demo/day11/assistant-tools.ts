/**
 * 360 Assistant: the explicit allow-list of read-only tools the model may call, and the
 * grounding guard for its answers.
 *
 * Tools run in this process (in-process MCP server of the Agent SDK). They are created
 * per request around a `WorkspaceData` bound to the signed-in member, take no user id,
 * and only read. The model gets no other tool: no database, no shell, no files, no web.
 */
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";

import type { WorkspaceData } from "./workspace-data";

export const TOOL_SERVER = "workspace";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Small counts ("two plans", "3 options") are allowed without a source. */
const FREE_NUMBER_MAX = 12;
const NUMBER = /\d+(?:[.,]\d+)*/g;
const SEPARATOR = /[.,]/;
const ARABIC_DIGITS = /[٠-٩۰-۹]/g;

interface ToolDefinition {
	description: string;
	name: string;
	run: (args: Record<string, string>) => Promise<unknown>;
	schema: Record<string, z.ZodString>;
}

const spaceTypeArg = z
	.string()
	.trim()
	.min(1)
	.max(80)
	.describe(
		"Space type name in English as listed by list_space_types, or its id"
	);

/** The tools, as plain definitions (unit-testable without the SDK). */
export function toolDefinitions(data: WorkspaceData): ToolDefinition[] {
	return [
		{
			description:
				"Active subscription plans: price, billing unit, duration, included credits, internet speed, booking limits. Use for prices, plan comparisons and recommendations.",
			name: "list_plans",
			run: () => data.plans(),
			schema: {},
		},
		{
			description:
				"Active workspace (space) types: booking mode, slot length, min/max length, advance window, cancellation deadline, which credit a booking uses, number of spaces and capacity, and how members pay for bookings.",
			name: "list_space_types",
			run: () => data.spaceTypes(),
			schema: {},
		},
		{
			description: "Opening hours, time zone and upcoming closed dates.",
			name: "get_opening_hours",
			run: () => data.openingHours(),
			schema: {},
		},
		{
			description:
				"Center policies: cancellation deadlines and credit restoration per space type, advance booking windows, check-in and no-show rules, unpaid-charges policy, whether overtime is billed.",
			name: "get_center_policies",
			run: () => data.centerPolicies(),
			schema: {},
		},
		{
			description:
				"Accepted payment methods (cash, bank transfer, card terminal), where payment happens, and whether bank account details are configured.",
			name: "get_payment_methods",
			run: () => data.paymentMethods(),
			schema: {},
		},
		{
			description:
				"The signed-in member's own subscriptions (plan, status, dates, price), remaining credits, outstanding and overdue charges, and whether bookings or entry are paused.",
			name: "get_my_account",
			run: () => data.myAccount(),
			schema: {},
		},
		{
			description: "The signed-in member's own upcoming bookings.",
			name: "get_my_bookings",
			run: () => data.myBookings(),
			schema: {},
		},
		{
			description:
				"Free places for one space type on one day (whole-day availability or free start times).",
			name: "check_availability",
			run: (args) => data.availability(args.date ?? "", args.spaceType ?? ""),
			schema: {
				date: z.string().regex(DATE).describe("Day, YYYY-MM-DD"),
				spaceType: spaceTypeArg,
			},
		},
		{
			description:
				"Overtime billing terms for a space type under the member's plan (free minutes, price per unit, hourly rate, cap).",
			name: "get_overtime_terms",
			run: (args) => data.overtimeTerms(args.spaceType ?? ""),
			schema: { spaceType: spaceTypeArg },
		},
	];
}

export const TOOL_NAMES = toolDefinitions({} as WorkspaceData).map(
	(definition) => definition.name
);

/** Fully qualified names for `allowedTools` (the only tools the agent may call). */
export const ALLOWED_TOOLS = TOOL_NAMES.map(
	(name) => `mcp__${TOOL_SERVER}__${name}`
);

export interface ToolCall {
	name: string;
	output: string;
}

/** In-process MCP server for one request; every call and its output is recorded. */
export function workspaceToolServer(data: WorkspaceData, calls: ToolCall[]) {
	return createSdkMcpServer({
		name: TOOL_SERVER,
		tools: toolDefinitions(data).map((definition) =>
			tool(
				definition.name,
				definition.description,
				definition.schema,
				async (args: Record<string, string>) => {
					let output: string;
					try {
						output = JSON.stringify(await definition.run(args));
					} catch {
						// No internals reach the model: only that the fact is unavailable now.
						output = JSON.stringify({ error: "temporarily unavailable" });
					}
					calls.push({ name: definition.name, output });
					return { content: [{ text: output, type: "text" as const }] };
				},
				{ annotations: { readOnlyHint: true } }
			)
		),
		version: "1.0.0",
	} as Parameters<typeof createSdkMcpServer>[0]);
}

const toLatinDigits = (text: string) =>
	text.replace(ARABIC_DIGITS, (digit) => {
		const code = digit.charCodeAt(0);
		const base = code >= 0x06_f0 ? 0x06_f0 : 0x06_60;
		return String(code - base);
	});

/**
 * Ways a number can be read (decimal comma, thousands separators). Sources also count
 * their parts ("08:30", "2026-12-10"); answers are read whole, so a wrong decimal fails.
 */
function readings(token: string, parts = false): number[] {
	const values = new Set<number>();
	values.add(Number(token.replaceAll(",", "")));
	values.add(Number(token.replace(",", ".")));
	if (parts) {
		for (const part of token.split(SEPARATOR)) {
			values.add(Number(part));
		}
	}
	return [...values].filter((value) => Number.isFinite(value));
}

/**
 * Grounding guard: numbers in the answer that appear in none of the sources (tool
 * outputs, the member's own words, today's date) and are not the sum or difference of
 * two that do. Small counts are allowed.
 */
export function ungroundedNumbers(answer: string, sources: string[]): string[] {
	const known = new Set<number>();
	for (const source of sources) {
		for (const token of toLatinDigits(source).match(NUMBER) ?? []) {
			for (const value of readings(token, true)) {
				known.add(value);
			}
		}
	}
	return (toLatinDigits(answer).match(NUMBER) ?? []).filter((token) => {
		const value = Number(token.replaceAll(",", ""));
		if (Number.isFinite(value) && value <= FREE_NUMBER_MAX) {
			return false;
		}
		return !readings(token).some(
			(reading) => known.has(reading) || derived(reading, known)
		);
	});
}

/** A simple sum or difference of two sourced numbers ("240 LYD more", "15 minutes left"). */
function derived(value: number, known: Set<number>): boolean {
	for (const a of known) {
		// Both operands must be real figures, not small counts or date parts.
		const b = known.has(value - a) ? value - a : a - value;
		if (a > FREE_NUMBER_MAX && b > FREE_NUMBER_MAX && known.has(b)) {
			return true;
		}
	}
	return false;
}
