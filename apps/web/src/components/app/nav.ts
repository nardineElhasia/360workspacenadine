import {
	Activity,
	BarChart3,
	Bell,
	Building2,
	CalendarDays,
	ClipboardCheck,
	ClipboardList,
	CloudOff,
	CreditCard,
	DoorOpen,
	FileClock,
	Gauge,
	Home,
	KeyRound,
	LayoutDashboard,
	type LucideIcon,
	Package,
	QrCode,
	Receipt,
	ScanLine,
	Settings,
	ShieldCheck,
	Sparkles,
	Tags,
	Timer,
	User,
	UserCog,
	Users,
	Wallet,
} from "lucide-react";

import type { commonText } from "@/lib/messages/common";
import type { AppSession } from "@/lib/session";

type NavLabel = Extract<keyof typeof commonText.en, `nav${string}`>;

export interface NavItem {
	/** Who may open the page; the server enforces the same rule on every endpoint. */
	allow: (session: AppSession) => boolean;
	area: "member" | "reception" | "admin";
	href: string;
	icon: LucideIcon;
	label: NavLabel;
}

const subscriber = (s: AppSession) => s.role === "subscriber";
const anyone = () => true;

export const NAV_ITEMS: readonly NavItem[] = [
	{
		allow: subscriber,
		area: "member",
		href: "/home",
		icon: Home,
		label: "navHome",
	},
	{
		allow: subscriber,
		area: "member",
		href: "/subscriptions",
		icon: Package,
		label: "navSubscriptions",
	},
	{
		allow: subscriber,
		area: "member",
		href: "/bookings",
		icon: CalendarDays,
		label: "navBookings",
	},
	{
		allow: subscriber,
		area: "member",
		href: "/qr",
		icon: QrCode,
		label: "navQr",
	},
	{
		allow: subscriber,
		area: "member",
		href: "/attendance",
		icon: Timer,
		label: "navAttendance",
	},
	{
		allow: subscriber,
		area: "member",
		href: "/charges",
		icon: Wallet,
		label: "navCharges",
	},
	{
		allow: anyone,
		area: "member",
		href: "/notifications",
		icon: Bell,
		label: "navNotifications",
	},
	{
		allow: anyone,
		area: "member",
		href: "/profile",
		icon: User,
		label: "navProfile",
	},
	{
		allow: (s) => s.can({ attendance: ["check-in"] }),
		area: "reception",
		href: "/reception",
		icon: ScanLine,
		label: "navReceptionDesk",
	},
	{
		allow: (s) => s.can({ attendance: ["read"] }),
		area: "reception",
		href: "/reception/occupancy",
		icon: Activity,
		label: "navReceptionOccupancy",
	},
	{
		allow: (s) => s.can({ booking: ["read-any"] }),
		area: "reception",
		href: "/reception/bookings",
		icon: CalendarDays,
		label: "navReceptionBookings",
	},
	{
		allow: (s) => s.can({ booking: ["create-any"] }),
		area: "reception",
		href: "/reception/people",
		icon: Users,
		label: "navReceptionPeople",
	},
	{
		allow: (s) => s.has("payment.read"),
		area: "reception",
		href: "/reception/charges",
		icon: Receipt,
		label: "navReceptionCharges",
	},
	{
		allow: (s) => s.can({ attendance: ["read"] }),
		area: "reception",
		href: "/reception/corrections",
		icon: ClipboardCheck,
		label: "navReceptionCorrections",
	},
	{
		allow: (s) => s.can({ attendance: ["check-in", "check-out"] }),
		area: "reception",
		href: "/reception/offline",
		icon: CloudOff,
		label: "navReceptionOffline",
	},
	{
		allow: (s) => s.can({ report: ["read"] }),
		area: "admin",
		href: "/admin",
		icon: LayoutDashboard,
		label: "navAdminOverview",
	},
	{
		allow: (s) => s.can({ user: ["update"] }),
		area: "admin",
		href: "/admin/users",
		icon: ShieldCheck,
		label: "navAdminUsers",
	},
	{
		allow: (s) => s.can({ user: ["set-role"] }),
		area: "admin",
		href: "/admin/staff",
		icon: UserCog,
		label: "navAdminStaff",
	},
	{
		allow: (s) => s.can({ plan: ["manage"] }),
		area: "admin",
		href: "/admin/plans",
		icon: Package,
		label: "navAdminPlans",
	},
	{
		allow: (s) => s.can({ subscription: ["read"] }),
		area: "admin",
		href: "/admin/subscriptions",
		icon: CreditCard,
		label: "navAdminSubscriptions",
	},
	{
		allow: (s) => s.can({ space: ["manage"] }),
		area: "admin",
		href: "/admin/spaces",
		icon: Building2,
		label: "navAdminSpaces",
	},
	{
		allow: (s) => s.can({ settings: ["manage"] }),
		area: "admin",
		href: "/admin/pricing",
		icon: Tags,
		label: "navAdminPricing",
	},
	{
		allow: (s) => s.can({ attendance: ["read"] }),
		area: "admin",
		href: "/admin/attendance",
		icon: ClipboardList,
		label: "navAdminAttendance",
	},
	{
		allow: (s) => s.can({ device: ["manage"] }),
		area: "admin",
		href: "/admin/devices",
		icon: DoorOpen,
		label: "navAdminDevices",
	},
	{
		allow: (s) => s.has("payment.read"),
		area: "admin",
		href: "/admin/payments",
		icon: Wallet,
		label: "navAdminPayments",
	},
	{
		allow: (s) => s.can({ report: ["read"] }) || s.has("report.finance"),
		area: "admin",
		href: "/admin/reports",
		icon: BarChart3,
		label: "navAdminReports",
	},
	{
		allow: (s) => s.can({ settings: ["manage"] }),
		area: "admin",
		href: "/admin/settings",
		icon: Settings,
		label: "navAdminSettings",
	},
	{
		allow: (s) => s.can({ audit: ["read"] }),
		area: "admin",
		href: "/admin/audit",
		icon: FileClock,
		label: "navAdminAudit",
	},
	// Day 11 AI Booking Playground: development builds only, staff only (server enforces too).
	...(process.env.NODE_ENV === "production"
		? []
		: [
				{
					allow: (s: AppSession) => s.can({ booking: ["create-any"] }),
					area: "reception" as const,
					href: "/dev/ai-booking",
					icon: Sparkles,
					label: "navDevAiBooking" as const,
				},
			]),
];

/** Landing page per role after sign-in. */
export const homeOf = (session: AppSession) => {
	if (session.role === "admin") {
		return "/admin";
	}
	return session.role === "receptionist" ? "/reception" : "/home";
};

/** Most specific nav entry for a path (e.g. /admin/users/x → /admin/users). */
export function navItemFor(pathname: string): NavItem | undefined {
	let best: NavItem | undefined;
	for (const item of NAV_ITEMS) {
		const matches =
			pathname === item.href || pathname.startsWith(`${item.href}/`);
		if (matches && (!best || item.href.length > best.href.length)) {
			best = item;
		}
	}
	return best;
}

export const AREA_ICONS = { admin: KeyRound, member: User, reception: Gauge };
