import { defineText } from "@/lib/i18n";

export const qrText = defineText({
	ar: {
		clockHint: "إن تكرر الخطأ فتحقق من ضبط ساعة الجهاز.",
		code: "رمزك",
		description:
			"اعرض الرمز على ماسح الاستقبال أو الباب. الرمز صالح لمرة واحدة ولمدة قصيرة، ويتجدد تلقائيًا.",
		devices: "أجهزتي",
		enroll: "تسجيل الجهاز",
		enrollBody:
			"لإصدار رموز الدخول يُسجَّل هاتفك مرة واحدة: يُنشأ مفتاح خاص داخل المتصفح ولا يغادر الجهاز، ثم يوافق عليه المدير.",
		enrolled: "تم إرسال الجهاز للموافقة",
		enrollTitle: "تسجيل هذا الجهاز",
		issuing: "جارٍ إصدار الرمز…",
		label: "اسم الجهاز",
		labelDefault: "هاتفي",
		lastUsed: (date: string) => `آخر استخدام ${date}`,
		manualEntry: "عند تعذّر الرمز يمكن للاستقبال تسجيل دخولك يدويًا.",
		missingHere:
			"المفتاح المحفوظ على هذا المتصفح لم يعد مسجلًا. سجّل الجهاز من جديد.",
		noDevices: "لا توجد أجهزة مسجلة.",
		offline:
			"لا يمكن إصدار رمز دون اتصال بالإنترنت، لأن الخادم يصدر كل رمز ويتحقق منه. تواصل مع الاستقبال للدخول اليدوي.",
		paused: "توقف التجديد أثناء إخفاء الصفحة.",
		pending: "بانتظار موافقة المدير على هذا الجهاز. ستصلك رسالة عند الموافقة.",
		refreshesIn: (seconds: string) => `يتجدد خلال ${seconds} ث`,
		refreshNow: "تجديد الآن",
		registered: (date: string) => `سُجّل ${date}`,
		resume: "متابعة",
		revoke: "إلغاء",
		revokeBody: "لن يتمكن الجهاز من إصدار رموز دخول بعد الآن.",
		revoked: "تم إلغاء الجهاز",
		revokedHere: "تم إلغاء هذا الجهاز. سجّل الجهاز من جديد إن احتجت.",
		revokeTitle: "إلغاء هذا الجهاز؟",
		thisDevice: "هذا الجهاز",
		title: "رمز الدخول QR",
		unsupported:
			"هذا المتصفح لا يدعم التشفير المطلوب (WebCrypto وIndexedDB). استخدم متصفحًا حديثًا عبر اتصال آمن.",
	},
	en: {
		clockHint:
			"If this keeps happening, check that the device clock is set correctly.",
		code: "Your code",
		description:
			"Show the code to the reception scanner or door reader. Each code works once, for a short time, and refreshes automatically.",
		devices: "My devices",
		enroll: "Register device",
		enrollBody:
			"To issue entry codes, register your phone once: a private key is created inside the browser and never leaves the device, then an administrator approves it.",
		enrolled: "Device sent for approval",
		enrollTitle: "Register this device",
		issuing: "Issuing code…",
		label: "Device name",
		labelDefault: "My phone",
		lastUsed: (date: string) => `Last used ${date}`,
		manualEntry:
			"If the code is unavailable, reception can register your entry manually.",
		missingHere:
			"The key saved in this browser is no longer registered. Register the device again.",
		noDevices: "No registered devices.",
		offline:
			"A code cannot be issued offline, because the server issues and checks every code. Ask reception for a manual entry.",
		paused: "Refreshing paused while the page is hidden.",
		pending:
			"Waiting for an administrator to approve this device. You will be notified.",
		refreshesIn: (seconds: string) => `Refreshes in ${seconds}s`,
		refreshNow: "Refresh now",
		registered: (date: string) => `Registered ${date}`,
		resume: "Resume",
		revoke: "Revoke",
		revokeBody: "The device will no longer be able to issue entry codes.",
		revoked: "Device revoked",
		revokedHere: "This device was revoked. Register it again if you need to.",
		revokeTitle: "Revoke this device?",
		thisDevice: "This device",
		title: "Entry QR code",
		unsupported:
			"This browser does not support the required cryptography (WebCrypto and IndexedDB). Use a modern browser over a secure connection.",
	},
});
