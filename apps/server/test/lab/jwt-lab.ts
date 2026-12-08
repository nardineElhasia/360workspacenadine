/**
 * Day 10 JWT lab (trainer's stretch exercise). TEST-ONLY: lives under `test/`, is never
 * imported by `src/`, and is not part of the production bundle (tsdown builds `src/index.ts`).
 * Production authentication stays on Better Auth database sessions; this only shows why a
 * JWT whose payload was edited without re-signing is rejected.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";

export interface LabClaims {
	exp: number;
	role: "admin" | "subscriber";
	sub: string;
}

const encode = (value: object) =>
	Buffer.from(JSON.stringify(value)).toString("base64url");

const sign = (input: string, secret: string) =>
	createHmac("sha256", secret).update(input).digest("base64url");

/** HS256 compact JWS. */
export function signLabToken(claims: LabClaims, secret: string): string {
	const unsigned = `${encode({ alg: "HS256", typ: "JWT" })}.${encode(claims)}`;
	return `${unsigned}.${sign(unsigned, secret)}`;
}

/** Decodes the payload WITHOUT verifying it (what anyone holding the token can do). */
export function decodeLabPayload(token: string): LabClaims {
	return JSON.parse(
		Buffer.from(token.split(".")[1] ?? "", "base64url").toString()
	) as LabClaims;
}

/** Replaces the payload but keeps the original signature (the attack). */
export function tamperLabToken(token: string, claims: LabClaims): string {
	const [header, , signature] = token.split(".");
	return `${header}.${encode(claims)}.${signature}`;
}

/** Verifies alg, signature (constant time) and expiry; returns null on any failure. */
export function verifyLabToken(
	token: string,
	secret: string,
	now = Date.now()
): LabClaims | null {
	const parts = token.split(".");
	if (parts.length !== 3) {
		return null;
	}
	const [header, payload, signature] = parts as [string, string, string];
	try {
		const { alg } = JSON.parse(Buffer.from(header, "base64url").toString()) as {
			alg?: string;
		};
		if (alg !== "HS256") {
			return null;
		}
		const expected = Buffer.from(sign(`${header}.${payload}`, secret));
		const given = Buffer.from(signature);
		if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
			return null;
		}
		const claims = decodeLabPayload(token);
		return claims.exp * 1000 > now ? claims : null;
	} catch {
		return null;
	}
}

/** Protected test endpoint: 401 for a missing/invalid token, 403 for a valid non-admin token. */
export function createJwtLabApp(secret: string) {
	return new Hono().get("/lab/admin-only", (c) => {
		const header = c.req.header("Authorization") ?? "";
		const token = header.startsWith("Bearer ") ? header.slice(7) : "";
		const claims = verifyLabToken(token, secret);
		if (!claims) {
			return c.json({ error: { code: "INVALID_TOKEN" } }, 401);
		}
		if (claims.role !== "admin") {
			return c.json({ error: { code: "FORBIDDEN" } }, 403);
		}
		return c.json({ ok: true, sub: claims.sub });
	});
}
