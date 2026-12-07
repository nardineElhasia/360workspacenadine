import { defineText } from "@/lib/i18n";

export const homeText = defineText({
	ar: {
		book: "حجز مساحة",
		credits: "الأرصدة",
		endsOn: (date: string) => `ينتهي في ${date}`,
		greeting: (name: string) => `مرحبًا، ${name}`,
		inside: (time: string) => `داخل المكان منذ ${time}`,
		intro: "ملخص اشتراكك وحجوزاتك وحضورك اليوم.",
		noBookings: "لا توجد حجوزات قريبة.",
		noSubscription:
			"لا يوجد اشتراك فعّال. اطّلع على الباقات أو تواصل مع الاستقبال للاشتراك.",
		outside: "لست داخل المكان حاليًا.",
		overtimeRunning: (amount: string) =>
			`وقت إضافي جارٍ — التكلفة التقديرية ${amount}`,
		presence: "الحضور الآن",
		showQr: "عرض رمز الدخول",
		standingBlocked:
			"بعض الخدمات موقوفة حتى سداد المستحقات (الخروج متاح دائمًا).",
		standingWarning: (amount: string) =>
			`لديك مستحقات غير مدفوعة بقيمة ${amount}. يرجى السداد لدى الاستقبال.`,
		subscription: "الاشتراك الحالي",
		timeLeft: (time: string) => `المتبقي: ${time}`,
		todayBookings: "حجوزات اليوم وغدًا",
		viewCharges: "عرض المستحقات",
		viewPlans: "عرض الباقات",
	},
	en: {
		book: "Book a space",
		credits: "Credits",
		endsOn: (date: string) => `Ends on ${date}`,
		greeting: (name: string) => `Hello, ${name}`,
		inside: (time: string) => `Inside since ${time}`,
		intro: "Your subscription, bookings and attendance at a glance.",
		noBookings: "No upcoming bookings.",
		noSubscription:
			"No active subscription. See the plans or ask reception to subscribe.",
		outside: "You are not inside right now.",
		overtimeRunning: (amount: string) =>
			`Overtime running — estimated ${amount}`,
		presence: "Presence now",
		showQr: "Show entry code",
		standingBlocked:
			"Some services are blocked until the charges are paid (exit is always allowed).",
		standingWarning: (amount: string) =>
			`You have unpaid charges of ${amount}. Please pay at reception.`,
		subscription: "Current subscription",
		timeLeft: (time: string) => `Time left: ${time}`,
		todayBookings: "Today and tomorrow",
		viewCharges: "View charges",
		viewPlans: "View plans",
	},
});
