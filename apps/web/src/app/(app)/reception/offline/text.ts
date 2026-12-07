import { defineText } from "@/lib/i18n";

export const offlineText = defineText({
	ar: {
		applied: "طُبّقت",
		description:
			"عمليات الدخول والخروج المسجَّلة أثناء انقطاع الاتصال تُحفظ على هذا الجهاز وتُرسل تلقائيًا عند عودته.",
		duplicate: "مُرسلة سابقًا",
		empty: "لا توجد عمليات بانتظار المزامنة.",
		error: "توقفت المزامنة",
		kind: "العملية",
		needsKey:
			"المزامنة تتطلب مفتاح جهاز «ماسح استقبال» على هذا المتصفح (من مكتب الاستقبال) وجلسة موظف.",
		needsScanner: "لا تقبل المزامنة إلا مفتاح جهاز من نوع «ماسح استقبال».",
		occurred: "وقت التسجيل",
		offlineNow: "أنت غير متصل الآن؛ ستبدأ المزامنة عند عودة الاتصال.",
		person: "الشخص",
		queueTitle: "قائمة الانتظار على هذا الجهاز",
		rejected: "مرفوضة",
		resultsTitle: "نتائج المزامنة",
		retrying: "سيُعاد المحاولة تلقائيًا.",
		review: "للمراجعة",
		reviewLink: "مراجعة العمليات المعلّقة",
		rules:
			"يطبّق الخادم العملية في وقت حدوثها. العمليات المتعارضة أو القديمة جدًا (حسب حد يضبطه المدير) أو ذات فرق ساعة كبير تذهب للمراجعة. الخروج المسجَّل دون اتصال ليس دفعًا ولا تأكيدًا لفتح الباب.",
		setKey: "ضبط مفتاح الجهاز",
		syncing: "جارٍ المزامنة…",
		syncNow: "مزامنة الآن",
		title: "العمل دون اتصال",
	},
	en: {
		applied: "Applied",
		description:
			"Entries and exits recorded while the connection is down are kept on this device and sent automatically when it is back.",
		duplicate: "Already sent",
		empty: "Nothing is waiting to sync.",
		error: "Sync stopped",
		kind: "Operation",
		needsKey:
			"Sync needs a “reception scanner” device key on this browser (set on the reception desk) and a staff session.",
		needsScanner: "Only a “reception scanner” device key is accepted for sync.",
		occurred: "Recorded at",
		offlineNow: "You are offline; sync starts when the connection is back.",
		person: "Person",
		queueTitle: "Queue on this device",
		rejected: "Rejected",
		resultsTitle: "Sync results",
		retrying: "It will retry automatically.",
		review: "To review",
		reviewLink: "Review pending operations",
		rules:
			"The server applies each operation at the time it happened. Conflicting operations, very old ones (limit set by an administrator) or ones with a large clock difference go to review. An exit recorded offline is neither a payment nor a door confirmation.",
		setKey: "Set the device key",
		syncing: "Syncing…",
		syncNow: "Sync now",
		title: "Offline mode",
	},
});
