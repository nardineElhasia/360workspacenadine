"use client";

import { type Role, roles } from "@360workspacenadine/auth/permissions";
import { useQuery } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useMemo } from "react";

import { api, unwrap } from "./api";

export type StaffPermission =
	| "payment.read"
	| "payment.record"
	| "payment.installment"
	| "payment.refund"
	| "report.finance"
	| "attendance.correct_entry"
	| "attendance.correct_exit"
	| "attendance.review"
	| "charge.adjust"
	| "charge.waive"
	| "charge.discount"
	| "charge.approve";

type RolePermissions = Parameters<(typeof roles)["admin"]["authorize"]>[0];

export interface AppSession {
	/** Role permission check (same matrix the server enforces). */
	can: (permissions: RolePermissions) => boolean;
	/** Per-receptionist grant check (admins hold every grant). */
	has: (permission: StaffPermission) => boolean;
	me: Awaited<ReturnType<typeof fetchProfile>>;
	role: Role;
	staffPermissions: readonly StaffPermission[];
	timeZone: string;
}

const fetchProfile = () => unwrap(api.me.$get());
const fetchPermissions = () => unwrap(api.me.permissions.$get());

export const sessionKeys = {
	me: ["me"] as const,
	permissions: ["me", "permissions"] as const,
};

export function usePermissionsQuery() {
	return useQuery({
		queryFn: fetchPermissions,
		queryKey: sessionKeys.permissions,
		staleTime: 30_000,
	});
}

export function useProfileQuery(enabled: boolean) {
	return useQuery({
		enabled,
		queryFn: fetchProfile,
		queryKey: sessionKeys.me,
		staleTime: 30_000,
	});
}

const isRole = (value: unknown): value is Role =>
	typeof value === "string" && value in roles;

export function buildSession(
	me: AppSession["me"],
	permissions: Awaited<ReturnType<typeof fetchPermissions>>
): AppSession | null {
	const { role } = permissions;
	if (!isRole(role)) {
		return null;
	}
	const granted = new Set<string>(permissions.staffPermissions);
	return {
		can: (wanted) => roles[role].authorize(wanted).success,
		has: (permission) => role === "admin" || granted.has(permission),
		me,
		role,
		staffPermissions: permissions.staffPermissions,
		timeZone: permissions.timeZone,
	};
}

const SessionContext = createContext<AppSession | null>(null);

export function SessionProvider({
	children,
	session,
}: {
	children: ReactNode;
	session: AppSession;
}) {
	return (
		<SessionContext.Provider value={session}>
			{children}
		</SessionContext.Provider>
	);
}

/** The approved, signed-in user inside the app shell. */
export function useAppSession(): AppSession {
	const session = useContext(SessionContext);
	if (!session) {
		throw new Error("useAppSession must be used inside the app shell");
	}
	return session;
}

/** Same as {@link useAppSession} but `null` outside the shell (e.g. the login page). */
export function useOptionalSession(): AppSession | null {
	return useContext(SessionContext);
}

export function useTimeZone() {
	const session = useOptionalSession();
	return useMemo(() => session?.timeZone ?? "Africa/Tripoli", [session]);
}
