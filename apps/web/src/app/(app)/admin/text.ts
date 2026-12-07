import { defineText } from "@/lib/i18n";

export const overviewText = defineText({
	ar: {
		bookingsToday: "حجوزات اليوم",
		chargesInReview: "رسوم بانتظار المراجعة",
		description: "صورة حية عن التسجيلات والاشتراكات والإشغال والمستحقات.",
		open: "فتح",
		openCharges: "مستحقات مفتوحة",
		outstanding: (amount: string) => `غير المدفوع: ${amount}`,
		pendingApprovals: "طلبات بانتظار الموافقة",
		peopleInside: "داخل المكان الآن",
		quickLinks: "اختصارات",
		subscriptions: "الاشتراكات حسب الحالة",
		title: "لوحة التحكم",
		updated: (time: string) => `آخر تحديث: ${time}`,
	},
	en: {
		bookingsToday: "Bookings today",
		chargesInReview: "Charges in review",
		description:
			"Live view of registrations, subscriptions, occupancy and receivables.",
		open: "Open",
		openCharges: "Open charges",
		outstanding: (amount: string) => `Unpaid: ${amount}`,
		pendingApprovals: "Waiting for approval",
		peopleInside: "Inside now",
		quickLinks: "Shortcuts",
		subscriptions: "Subscriptions by status",
		title: "Dashboard",
		updated: (time: string) => `Updated: ${time}`,
	},
});
