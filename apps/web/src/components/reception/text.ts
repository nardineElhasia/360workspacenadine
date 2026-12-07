import { defineText } from "@/lib/i18n";

/** Words shared by the reception screens (person search, access outcomes, offline queue). */
export const receptionText = defineText({
	ar: {
		change: "تغيير",
		denied: "مرفوض",
		entry: "دخول",
		entryRecorded: (name: string) => `تم تسجيل دخول ${name}`,
		exit: "خروج",
		exitRecorded: (name: string) => `تم تسجيل خروج ${name}`,
		granted: "مسموح",
		guest: "زائر",
		member: "مشترك",
		noMatches: "لا توجد نتائج مطابقة.",
		person: "الشخص",
		queued: (count: number) => `عمليات بانتظار المزامنة: ${count}`,
		queuedOffline: (name: string) =>
			`لا يوجد اتصال: حُفظت العملية لـ ${name} في قائمة الانتظار وستُرسل عند عودة الاتصال.`,
		reason_account_not_allowed: "الحساب غير مسموح له بالدخول",
		reason_already_inside: "الشخص موجود في الداخل مسبقًا",
		reason_device_revoked: "جهاز المشترك ملغى",
		reason_invalid_token: "رمز غير صالح",
		reason_no_booking_today: "لا يوجد حجز اليوم",
		reason_no_open_visit: "لا توجد زيارة مفتوحة لتسجيل الخروج",
		reason_reentry_not_allowed: "إعادة الدخول غير مسموحة اليوم",
		reason_subscription_inactive: "لا يوجد اشتراك فعّال",
		reason_token_expired: "انتهت صلاحية الرمز",
		reason_token_used: "الرمز مستخدم مسبقًا",
		reason_unpaid_charges: "مستحقات غير مدفوعة",
		recordEntry: "تسجيل دخول",
		recordExit: "تسجيل خروج",
		searchGuests: "ابحث عن زائر (حرفان على الأقل)",
		searchHint: "اكتب حرفين على الأقل.",
		searchMembers: "ابحث عن مشترك (الاسم، البريد، الهاتف)",
		select: "اختيار",
		selected: "المختار",
		standingBookingsBlocked: "الحجز موقوف بسبب المستحقات.",
		standingEntryBlocked: "الدخول موقوف بسبب المستحقات (الخروج متاح دائمًا).",
		standingExempt: "معفى من سياسة المستحقات",
		standingWarning: (amount: string) => `مستحقات غير مدفوعة: ${amount}`,
	},
	en: {
		change: "Change",
		denied: "Denied",
		entry: "Entry",
		entryRecorded: (name: string) => `Entry recorded for ${name}`,
		exit: "Exit",
		exitRecorded: (name: string) => `Exit recorded for ${name}`,
		granted: "Granted",
		guest: "Guest",
		member: "Member",
		noMatches: "No matches.",
		person: "Person",
		queued: (count: number) => `Operations waiting to sync: ${count}`,
		queuedOffline: (name: string) =>
			`No connection: the operation for ${name} was saved in the queue and will be sent when the connection is back.`,
		reason_account_not_allowed: "Account not allowed to enter",
		reason_already_inside: "Already inside",
		reason_device_revoked: "Member's phone was revoked",
		reason_invalid_token: "Invalid code",
		reason_no_booking_today: "No booking today",
		reason_no_open_visit: "No open visit to close",
		reason_reentry_not_allowed: "Re-entry not allowed today",
		reason_subscription_inactive: "No active subscription",
		reason_token_expired: "Code expired",
		reason_token_used: "Code already used",
		reason_unpaid_charges: "Unpaid charges",
		recordEntry: "Record entry",
		recordExit: "Record exit",
		searchGuests: "Search guests (at least 2 characters)",
		searchHint: "Type at least 2 characters.",
		searchMembers: "Search members (name, email, phone)",
		select: "Select",
		selected: "Selected",
		standingBookingsBlocked: "Bookings are blocked by unpaid charges.",
		standingEntryBlocked:
			"Entry is blocked by unpaid charges (exit is always allowed).",
		standingExempt: "Exempt from the unpaid-charges policy",
		standingWarning: (amount: string) => `Unpaid charges: ${amount}`,
	},
});

/** Translated access deny reason, or the raw code when unknown. */
export const denyReason = (
	t: typeof receptionText.en,
	reason: string | null | undefined
) => {
	if (!reason) {
		return "";
	}
	const known = (t as Record<string, unknown>)[`reason_${reason}`];
	return typeof known === "string" ? known : reason;
};
