import { defineText } from "@/lib/i18n";

export const deskText = defineText({
	ar: {
		camera: "الكاميرا",
		cameraDenied: "تعذر تشغيل الكاميرا (الإذن مرفوض أو لا توجد كاميرا).",
		cameraUnavailable:
			"الكاميرا أو قارئ QR غير مدعوم في هذا المتصفح؛ استخدم القارئ أو الصق الرمز.",
		clearKey: "إزالة المفتاح",
		description:
			"مسح رموز الدخول، وتسجيل الدخول والخروج يدويًا، ومتابعة قائمة الانتظار دون اتصال.",
		deviceKey: "مفتاح الجهاز",
		direction: "الاتجاه",
		directionAuto: "حسب نقطة الدخول",
		directionRequired:
			"هذا الماسح يخدم الدخول والخروج معًا: اختر «دخول» أو «خروج».",
		keyCleared: "تمت إزالة مفتاح الجهاز",
		keySaved: "تم حفظ مفتاح الجهاز",
		lastScans: "آخر عمليات المسح",
		manualHelp:
			"ابحث عن المشترك أو الزائر ثم سجّل الدخول أو الخروج. الخروج لا يُمنع أبدًا. عند انقطاع الاتصال تُحفظ العملية وتُرسل لاحقًا.",
		manualTitle: "الدخول والخروج اليدوي",
		openQueue: "فتح قائمة العمل دون اتصال",
		replaceKey: "استبدال المفتاح",
		resultDenied: (reason: string) => `مرفوض: ${reason}`,
		resultGranted: "مسموح",
		saveKey: "حفظ المفتاح",
		scan: "تحقق",
		scanHelp:
			"وجّه قارئ الباركود إلى الحقل أو الصق الرمز ثم اضغط Enter. يمكن أيضًا استخدام الكاميرا إن كانت متاحة.",
		scanNeedsKey: "اضبط مفتاح الجهاز أولًا لتفعيل المسح.",
		scannerConfigured: (suffix: string) =>
			`مفتاح الجهاز محفوظ (ينتهي بـ ${suffix}).`,
		scannerHelp:
			"ينشئ المدير جهاز «ماسح استقبال» أو «محاكي» من شاشة الأجهزة ويظهر مفتاحه مرة واحدة. الصقه هنا ليعمل هذا الحاسوب كجهاز مسح. يُحفظ المفتاح في هذا المتصفح فقط؛ استخدمه على حاسوب الاستقبال المخصص.",
		scannerMissing: "لم يُضبط مفتاح جهاز على هذا المتصفح بعد.",
		scannerTitle: "جهاز المسح على هذا المتصفح",
		scanTitle: "مسح رمز QR",
		stopCamera: "إيقاف الكاميرا",
		title: "مكتب الاستقبال",
		token: "الرمز",
	},
	en: {
		camera: "Camera",
		cameraDenied:
			"Could not start the camera (permission denied or no camera).",
		cameraUnavailable:
			"Camera QR reading is not supported in this browser; use the reader or paste the code.",
		clearKey: "Remove key",
		description:
			"Scan entry codes, record entries and exits by hand, and follow the offline queue.",
		deviceKey: "Device key",
		direction: "Direction",
		directionAuto: "From the access point",
		directionRequired:
			"This scanner serves both entry and exit: choose Entry or Exit.",
		keyCleared: "Device key removed",
		keySaved: "Device key saved",
		lastScans: "Recent scans",
		manualHelp:
			"Find the member or guest, then record the entry or exit. Exit is never refused. Without a connection the operation is saved and sent later.",
		manualTitle: "Manual entry and exit",
		openQueue: "Open the offline queue",
		replaceKey: "Replace key",
		resultDenied: (reason: string) => `Denied: ${reason}`,
		resultGranted: "Granted",
		saveKey: "Save key",
		scan: "Check",
		scanHelp:
			"Point the barcode reader at the field or paste the code and press Enter. The camera can be used too when available.",
		scanNeedsKey: "Set the device key first to enable scanning.",
		scannerConfigured: (suffix: string) =>
			`Device key saved (ends with ${suffix}).`,
		scannerHelp:
			"An administrator creates a “reception scanner” or “simulator” device on the devices screen; its key is shown once. Paste it here so this computer acts as a scanner. The key is stored in this browser only: use it on the dedicated reception computer.",
		scannerMissing: "No device key is set on this browser yet.",
		scannerTitle: "Scanner on this browser",
		scanTitle: "Scan a QR code",
		stopCamera: "Stop camera",
		title: "Reception desk",
		token: "Code",
	},
});
