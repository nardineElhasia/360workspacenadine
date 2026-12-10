import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { secureHeaders } from "hono/secure-headers";

import type { AppDeps, AppEnv } from "./context";
import { normalizeClientIp } from "./lib/client-ip";
import { errorBody, handleError } from "./lib/errors";
import { rateLimit } from "./lib/rate-limit";
import { loadSession } from "./middleware/auth";
import {
	accessRoutes,
	adminDeviceRoutes,
	myDeviceRoutes,
	receptionAccessRoutes,
} from "./modules/access/routes";
import { receptionAttendanceRoutes } from "./modules/attendance/routes";
import { bookingRoutes, receptionRoutes } from "./modules/bookings/routes";
import { adminChargeRoutes, myChargeRoutes } from "./modules/charges/routes";
import { cronJobRoutes } from "./modules/cron/routes";
import { healthRoutes } from "./modules/health/routes";
import {
	adminInsightRoutes,
	myPermissionRoutes,
	myVisitRoutes,
	receptionHistoryRoutes,
} from "./modules/insights/routes";
import { myNotificationRoutes } from "./modules/notifications/routes";
import {
	adminOvertimeRoutes,
	myAttendanceRoutes,
	overtimeQuoteRoutes,
} from "./modules/overtime/routes";
import { adminPlanRoutes, planRoutes } from "./modules/plans/routes";
import {
	adminPolicyRoutes,
	receptionQuoteRoutes,
} from "./modules/policies/routes";
import { financeReportRoutes } from "./modules/reports/routes";
import { adminSettingsRoutes } from "./modules/settings/routes";
import { adminSpaceRoutes, spaceRoutes } from "./modules/spaces/routes";
import { adminStaffRoutes } from "./modules/staff/routes";
import {
	adminPaymentRoutes,
	adminSubscriptionRoutes,
	mySubscriptionRoutes,
} from "./modules/subscriptions/routes";
import { adminUserRoutes, meRoutes } from "./modules/users/routes";

const MAX_BODY_BYTES = 100 * 1024;

export interface AppOptions {
	corsOrigin: string;
	/** Shared secret of GET /api/cron/jobs (scheduled jobs on serverless hosts); unset disables it. */
	cronSecret?: string;
	/** Development-only routes under /api/v1/dev (never passed in production). */
	devRoutes?: Hono<AppEnv>;
	logRequests?: boolean;
	rateLimitPerMinute?: number;
	/** Reverse proxies whose X-Forwarded-For entries are trusted (default 0: none). */
	trustedProxyHops?: number;
}

export function createApp(deps: AppDeps, options: AppOptions) {
	const app = new Hono<AppEnv>();

	// First: every later step (rate limits, Better Auth, audit) sees only the trusted client IP.
	app.use(normalizeClientIp(options.trustedProxyHops ?? 0));

	if (options.logRequests ?? true) {
		app.use(logger());
	}
	app.use(secureHeaders());
	app.use(
		"/*",
		cors({
			allowHeaders: ["Content-Type", "Authorization", "X-Device-Key"],
			allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
			credentials: true,
			origin: options.corsOrigin,
		})
	);
	app.use(
		bodyLimit({
			maxSize: MAX_BODY_BYTES,
			onError: (c) =>
				c.json(errorBody("BAD_REQUEST", "Request body too large"), 413),
		})
	);
	app.use(async (c, next) => {
		c.set("deps", deps);
		await next();
	});

	app.route("/api/cron", cronJobRoutes(options.cronSecret));

	app.on(["POST", "GET"], "/api/auth/*", (c) => deps.auth.handler(c.req.raw));

	const api = createApiRoutes(options.rateLimitPerMinute ?? 300);

	if (options.devRoutes) {
		app.use("/api/v1/dev/*", rateLimit({ max: 30, windowMs: 60_000 }));
		app.route("/api/v1/dev", options.devRoutes);
	}

	app.route("/api/v1", api);

	app.notFound((c) => c.json(errorBody("NOT_FOUND", "Route not found"), 404));
	app.onError(handleError);

	return app;
}

/** All `/api/v1` routes, chained so the web client can infer typed responses (`hc<ApiRoutes>`). */
export function createApiRoutes(rateLimitPerMinute: number) {
	return new Hono<AppEnv>()
		.use(rateLimit({ max: rateLimitPerMinute, windowMs: 60_000 }))
		.use(loadSession)
		.route("/health", healthRoutes)
		.route("/me/subscriptions", mySubscriptionRoutes)
		.route("/me/devices", myDeviceRoutes)
		.route("/me/charges", myChargeRoutes)
		.route("/me/attendance", myAttendanceRoutes)
		.route("/me/notifications", myNotificationRoutes)
		.route("/me/visits", myVisitRoutes)
		.route("/me/permissions", myPermissionRoutes)
		.route("/me", meRoutes)
		.route("/plans", planRoutes)
		.route("/spaces", overtimeQuoteRoutes)
		.route("/spaces", spaceRoutes)
		.route("/bookings", bookingRoutes)
		.route("/access", accessRoutes)
		.route("/reception", receptionAccessRoutes)
		.route("/reception", receptionAttendanceRoutes)
		.route("/reception", receptionQuoteRoutes)
		.route("/reception", receptionRoutes)
		.route("/reception", receptionHistoryRoutes)
		.route("/admin/spaces", adminSpaceRoutes)
		.route("/admin/users", adminUserRoutes)
		.route("/admin/plans", adminPlanRoutes)
		.route("/admin/subscriptions", adminSubscriptionRoutes)
		.route("/admin/payments", adminPaymentRoutes)
		.route("/admin/staff", adminStaffRoutes)
		.route("/admin/reports", financeReportRoutes)
		.route("/admin/devices", adminDeviceRoutes)
		.route("/admin/charges", adminChargeRoutes)
		.route("/admin/overtime", adminOvertimeRoutes)
		.route("/admin/settings", adminSettingsRoutes)
		.route("/admin", adminPolicyRoutes)
		.route("/admin", adminInsightRoutes);
}

export type ApiApp = ReturnType<typeof createApp>;
export type ApiRoutes = ReturnType<typeof createApiRoutes>;
