import { varlockNextConfigPlugin } from "@varlock/nextjs-integration/plugin";

const withVarlock = varlockNextConfigPlugin();

import type { NextConfig } from "next";

/**
 * Baseline security headers for every page (Day 10 review, A02). The reception scanner
 * needs the camera on this origin only. A full script CSP is not set yet (Next.js inline
 * scripts need nonces); `frame-ancestors` already blocks clickjacking.
 */
const SECURITY_HEADERS = [
	{ key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
	{ key: "X-Frame-Options", value: "DENY" },
	{ key: "X-Content-Type-Options", value: "nosniff" },
	{ key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
	{
		key: "Permissions-Policy",
		value: "camera=(self), microphone=(), geolocation=(), payment=()",
	},
	...(process.env.NODE_ENV === "production"
		? [
				{
					key: "Strict-Transport-Security",
					value: "max-age=31536000; includeSubDomains",
				},
			]
		: []),
];

const nextConfig: NextConfig = {
	// The floating 360 Assistant launcher uses the bottom corner (end side) in both
	// directions; the dev route indicator would cover it. Build errors still show.
	devIndicators: false,
	headers: () =>
		Promise.resolve([{ headers: SECURITY_HEADERS, source: "/:path*" }]),
	// Day 11 AI Booking Playground: `page.dev.tsx` files are routes in development only;
	// a production build does not see them, so the page and its chunks are never shipped.
	pageExtensions:
		process.env.NODE_ENV === "production"
			? ["tsx", "ts", "jsx", "js"]
			: ["dev.tsx", "tsx", "ts", "jsx", "js"],
	poweredByHeader: false,
	reactCompiler: true,
	typedRoutes: true,
};

export default withVarlock(nextConfig);
