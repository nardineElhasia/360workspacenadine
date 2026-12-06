import { z } from "zod";

import { AppError } from "./errors";

export const MAX_PAGE_SIZE = 100;

export const pageQuery = z.object({
	cursor: z.string().optional(),
	limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(25),
});

const invalidCursor = (cause: unknown) =>
	new AppError(400, "BAD_REQUEST", "Invalid cursor", undefined, { cause });

export interface Cursor {
	createdAt: Date;
	id: string;
}

export function encodeCursor(cursor: Cursor): string {
	return Buffer.from(
		JSON.stringify([cursor.createdAt.toISOString(), cursor.id])
	).toString("base64url");
}

export function decodeCursor(value: string | undefined): Cursor | null {
	if (!value) {
		return null;
	}
	try {
		const [createdAt, id] = JSON.parse(
			Buffer.from(value, "base64url").toString("utf8")
		) as [string, string];
		const date = new Date(createdAt);
		if (Number.isNaN(date.getTime()) || typeof id !== "string") {
			throw new Error("bad cursor");
		}
		return { createdAt: date, id };
	} catch (error) {
		throw invalidCursor(error);
	}
}

/** Given limit+1 rows, returns the page and the next cursor. */
export function toPage<T extends Cursor>(rows: T[], limit: number) {
	const items = rows.slice(0, limit);
	const last = items.at(-1);
	return {
		items,
		nextCursor: rows.length > limit && last ? encodeCursor(last) : null,
	};
}
