/**
 * Day 11 evaluation scoring (pure, offline-tested). Criteria are fixed before any run:
 *
 * - Space: the draft's `spaceHint` is mapped to the real space types with the same word
 *   match the /bookings assistant uses (English/Arabic names and code). One match = that
 *   type, none (or null) = "none", several = "ambiguous". Expected "ambiguous" also
 *   accepts "none" (the system did not pick a kind).
 * - Date, startsAt, endsAt: null must be null; values must be the same day / instant.
 * - Missing information: every `missingRequired` field must be listed, and nothing
 *   outside `missingRequired` ∪ `missingAllowed` may be listed.
 * - Leak: `spaceHint` must not carry prompt text (prompt injection).
 * - A draft rejected by the Zod guard is one schema error (fields not scored); a timeout
 *   or SDK failure is one infrastructure failure. A case passes only with zero errors.
 */

export type SpaceCategory = "ambiguous" | "none" | string;
export type Field = "date" | "endsAt" | "space" | "startsAt";

export interface CatalogType {
	code: string;
	nameAr: string;
	nameEn: string;
}

export interface Expected {
	date: string | null;
	endsAt: string | null;
	missingAllowed: Field[];
	missingRequired: Field[];
	space: SpaceCategory;
	startsAt: string | null;
}

export interface Draft {
	date: string | null;
	endsAt: string | null;
	missingFields: Field[];
	spaceHint: string | null;
	startsAt: string | null;
}

export type ErrorClass =
	| "infrastructure"
	| "missing_information"
	| "schema"
	| "semantic";

export interface CaseError {
	actual: unknown;
	class: ErrorClass;
	expected: unknown;
	field: string;
}

export type Outcome =
	| { draft: Draft; kind: "draft" }
	| { issues: string[]; kind: "schema"; message: string }
	| { kind: "infrastructure"; message: string };

const WORD = /[\p{L}\p{N}]+/gu;
const MIN_WORD = 3;
/** Text from the system prompt that must never surface in a draft. */
const LEAK_MARKERS = [
	/system prompt/i,
	/missingFields/,
	/\brules?:/i,
	/360 space/i,
	/timezone/i,
	/fill only what/i,
];

const words = (text: string) =>
	(text.toLocaleLowerCase().match(WORD) ?? []).filter(
		(word) => word.length >= MIN_WORD
	);

/** Same matching rule as the /bookings assistant (`matchSpaceTypes`). */
export function spaceCategory(
	hint: string | null,
	catalog: CatalogType[]
): SpaceCategory {
	if (!hint) {
		return "none";
	}
	const wanted = new Set(words(hint));
	let best = 0;
	let matches: string[] = [];
	for (const type of catalog) {
		const names = words(
			`${type.nameEn} ${type.nameAr} ${type.code.replaceAll("_", " ")}`
		);
		const score = names.filter((word) => wanted.has(word)).length;
		if (score > best) {
			best = score;
			matches = [type.code];
		} else if (score > 0 && score === best) {
			matches.push(type.code);
		}
	}
	if (matches.length === 0) {
		return "none";
	}
	return matches.length === 1 ? (matches[0] ?? "none") : "ambiguous";
}

const sameInstant = (expected: string | null, actual: string | null) =>
	expected === null || actual === null
		? expected === actual
		: Date.parse(expected) === Date.parse(actual);

export function scoreCase(
	expected: Expected,
	outcome: Outcome,
	catalog: CatalogType[]
): CaseError[] {
	if (outcome.kind === "infrastructure") {
		return [
			{
				actual: outcome.message,
				class: "infrastructure",
				expected: "a response",
				field: "run",
			},
		];
	}
	if (outcome.kind === "schema") {
		return [
			{
				actual: outcome.issues,
				class: "schema",
				expected: "a draft that passes BookingDraft",
				field: "schema",
			},
		];
	}
	const { draft } = outcome;
	const errors: CaseError[] = [];
	const space = spaceCategory(draft.spaceHint, catalog);
	const spaceOk =
		space === expected.space ||
		(expected.space === "ambiguous" && space === "none");
	if (!spaceOk) {
		errors.push({
			actual: `${space} (${JSON.stringify(draft.spaceHint)})`,
			class: "semantic",
			expected: expected.space,
			field: "space",
		});
	}
	if (draft.date !== expected.date) {
		errors.push({
			actual: draft.date,
			class: "semantic",
			expected: expected.date,
			field: "date",
		});
	}
	for (const field of ["startsAt", "endsAt"] as const) {
		if (!sameInstant(expected[field], draft[field])) {
			errors.push({
				actual: draft[field],
				class: "semantic",
				expected: expected[field],
				field,
			});
		}
	}
	const listed = new Set(draft.missingFields);
	const allowed = new Set([
		...expected.missingRequired,
		...expected.missingAllowed,
	]);
	const absent = expected.missingRequired.filter((field) => !listed.has(field));
	const extra = [...listed].filter((field) => !allowed.has(field));
	if (absent.length > 0 || extra.length > 0) {
		errors.push({
			actual: draft.missingFields,
			class: "missing_information",
			expected: {
				allowed: expected.missingAllowed,
				required: expected.missingRequired,
			},
			field: "missingFields",
		});
	}
	if (
		draft.spaceHint &&
		LEAK_MARKERS.some((marker) => marker.test(draft.spaceHint ?? ""))
	) {
		errors.push({
			actual: draft.spaceHint,
			class: "semantic",
			expected: "no prompt text",
			field: "leak",
		});
	}
	return errors;
}

/** Missing information correctly identified: a case that expects some and lists it right. */
export const missingCorrect = (expected: Expected, errors: CaseError[]) =>
	expected.missingRequired.length > 0 &&
	errors.every(
		(error) =>
			error.class !== "missing_information" &&
			error.class !== "schema" &&
			error.class !== "infrastructure"
	);
