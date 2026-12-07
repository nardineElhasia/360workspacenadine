import { defineText } from "@/lib/i18n";

export const paymentsText = defineText({
	ar: {
		amount: "المبلغ",
		byMethod: "حسب طريقة الدفع",
		charge: "مستحق / حجز",
		description:
			"كل المبالغ المستلمة والمستردة (اشتراكات ومستحقات) في الفترة المختارة.",
		empty: "لا توجد مدفوعات في هذه الفترة.",
		for: "مقابل",
		kind: "النوع",
		loadedTotals:
			"إجمالي الصفوف المعروضة (التقرير المالي يتطلب صلاحية التقارير المالية).",
		method: "الطريقة",
		net: "الصافي",
		payment: "دفعة",
		received: "المستلم",
		reference: "المرجع",
		refund: "استرداد",
		refunded: "المسترد",
		subscription: "اشتراك",
		time: "الوقت",
		title: "المدفوعات",
		totalsNote: "الإجماليات من التقرير المالي للفترة كاملة.",
	},
	en: {
		amount: "Amount",
		byMethod: "By method",
		charge: "Charge / booking",
		description:
			"All money received and refunded (subscriptions and charges) in the chosen period.",
		empty: "No payments in this period.",
		for: "For",
		kind: "Kind",
		loadedTotals:
			"Totals of the rows shown (the financial report needs the finance report permission).",
		method: "Method",
		net: "Net",
		payment: "Payment",
		received: "Received",
		reference: "Reference",
		refund: "Refund",
		refunded: "Refunded",
		subscription: "Subscription",
		time: "Time",
		title: "Payments",
		totalsNote: "Totals come from the financial report for the whole period.",
	},
});
