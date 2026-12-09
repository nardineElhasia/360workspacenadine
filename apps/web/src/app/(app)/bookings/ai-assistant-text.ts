import { defineText } from "@/lib/i18n";

/** AI Booking Assistant on /bookings (development only). */
export const aiAssistantText = defineText({
	ar: {
		applied:
			"تم ملء نموذج الحجز من المسودة. راجعه وعدّله إن لزم، ثم اضغط «مراجعة» أو «حجز هذا اليوم» وأكّد. لا يُحجز شيء قبل تأكيدك.",
		close: "إغلاق",
		devBadge: "للتطوير فقط",
		errAI_NO_OUTPUT:
			"لم يتمكن المساعد من فهم الطلب. أعد صياغته أو املأ النموذج يدويًا.",
		errAI_NOT_CONFIGURED: "المساعد غير متاح الآن. املأ النموذج يدويًا.",
		errAI_SDK_ERROR:
			"المساعد غير متاح الآن. حاول مرة أخرى أو املأ النموذج يدويًا.",
		errAI_TIMEOUT: "استغرق المساعد وقتًا طويلًا. حاول مرة أخرى.",
		errAI_VALIDATION: "لم يُرجع المساعد مسودة صالحة. أعد صياغة الطلب.",
		errCONFLICT: "هناك طلب قيد الإنشاء بالفعل. انتظر قليلًا.",
		field_date: "التاريخ",
		field_endsAt: "وقت الانتهاء",
		field_space: "نوع المساحة",
		field_startsAt: "وقت البداية",
		generate: "إنشاء مسودة",
		generating: "جارٍ الإنشاء…",
		hint: "صف حجزك بالعربية أو الإنجليزية: نوع المساحة، اليوم، والوقت.",
		missing: "أكمل في النموذج:",
		noSpaceMatch: (hint: string) =>
			`لم نجد نوع مساحة يطابق «${hint}». اختر النوع من القائمة.`,
		open: "مساعد الحجز بالذكاء الاصطناعي",
		placeholder: "مثال: احجز لي غرفة اجتماعات غدًا من 2 إلى 4 مساءً",
		sentence: "طلب الحجز",
	},
	en: {
		applied:
			"The booking form was filled from the draft. Check it, edit if needed, then press “Review” or “Book this day” and confirm. Nothing is booked until you confirm.",
		close: "Close",
		devBadge: "Development only",
		errAI_NO_OUTPUT:
			"The assistant could not understand the request. Rephrase it or fill the form yourself.",
		errAI_NOT_CONFIGURED:
			"The assistant is not available right now. Fill the form yourself.",
		errAI_SDK_ERROR:
			"The assistant is not available right now. Try again or fill the form yourself.",
		errAI_TIMEOUT: "The assistant took too long. Please try again.",
		errAI_VALIDATION:
			"The assistant did not return a valid draft. Rephrase the request.",
		errCONFLICT: "A draft is already being generated. Please wait.",
		field_date: "Date",
		field_endsAt: "End time",
		field_space: "Space type",
		field_startsAt: "Start time",
		generate: "Generate draft",
		generating: "Generating…",
		hint: "Describe your booking in Arabic or English: space type, day and time.",
		missing: "Complete in the form:",
		noSpaceMatch: (hint: string) =>
			`No space type matches “${hint}”. Pick the type from the list.`,
		open: "AI Booking Assistant",
		placeholder: "e.g. Book me a meeting room tomorrow from 2pm to 4pm",
		sentence: "Booking request",
	},
});
