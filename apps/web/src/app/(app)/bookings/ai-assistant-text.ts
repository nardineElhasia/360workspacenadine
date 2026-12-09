import { defineText } from "@/lib/i18n";

/** AI Booking Assistant on /bookings (development only): a short guided conversation. */
export const aiAssistantText = defineText({
	ar: {
		allSet:
			"اكتملت التفاصيل! ملأتُ نموذج الحجز بالأسفل. اختر المساحة، ثم اضغط «مراجعة الحجز» (أو «حجز هذا اليوم») وأكّد. لن يُحجز شيء قبل تأكيدك.",
		askDate: "في أي يوم تودّ الحضور؟",
		askEnd: "وحتى أي ساعة؟",
		askSpace: "أي نوع من المساحات تودّ حجزه؟",
		askStart: "في أي ساعة تودّ أن تبدأ؟",
		change: "تعديل",
		checkingTimes: "جارٍ التحقق من الأوقات المتاحة…",
		choose: "اختر…",
		close: "إغلاق",
		devBadge: "للتطوير فقط",
		endInvalid: (time: string) =>
			`الانتهاء في ${time} لا يناسب الفترات المتاحة أو قواعد مدة الحجز. حتى أي ساعة تفضّل؟`,
		errAI_NO_OUTPUT:
			"لم يتمكن المساعد من فهم الطلب. أعد صياغته أو أكمل التفاصيل بالأسفل.",
		errAI_NOT_CONFIGURED: "المساعد غير متاح الآن. املأ النموذج يدويًا.",
		errAI_SDK_ERROR:
			"المساعد غير متاح الآن. حاول مرة أخرى أو املأ النموذج يدويًا.",
		errAI_TIMEOUT: "استغرق المساعد وقتًا طويلًا. حاول مرة أخرى.",
		errAI_VALIDATION:
			"لم أتمكن من قراءة تفاصيل الطلب بشكل موثوق. أعد صياغته، أو أجب عن الأسئلة بالأسفل.",
		errCONFLICT: "هناك طلب قيد الإنشاء بالفعل. انتظر قليلًا.",
		field_date: "اليوم",
		field_endsAt: "حتى",
		field_space: "المساحة",
		field_startsAt: "من",
		generate: "إنشاء مسودة",
		generating: "جارٍ الإنشاء…",
		hint: "صف حجزك بالعربية أو الإنجليزية: نوع المساحة، اليوم، والوقت.",
		needMore: "بقي القليل لإكمال الحجز:",
		noDailySpace:
			"لا توجد مساحة من هذا النوع متاحة للحجز الذاتي في ذلك اليوم. هل تختار يومًا آخر؟",
		noTimes: "لم تعد هناك أوقات متاحة في ذلك اليوم. هل تختار يومًا آخر؟",
		nothingUnderstood:
			"لم أجد تفاصيل حجز في طلبك. أخبرني أي مساحة، وأي يوم، وفي أي وقت، أو أجب عن الأسئلة بالأسفل.",
		open: "مساعد الحجز بالذكاء الاصطناعي",
		placeholder: "مثال: احجز لي غرفة اجتماعات غدًا من 2 إلى 4 مساءً",
		sentence: "طلب الحجز",
		spaceAmbiguous: (hint: string) =>
			`«${hint}» قد يعني أكثر من مساحة. أيّها تقصد؟`,
		spaceUnknown: (hint: string) =>
			`لست متأكدًا أي مساحة تقصد بـ«${hint}». أيّها تودّ؟`,
		startUnavailable: (time: string) =>
			`الساعة ${time} غير متاحة في ذلك اليوم. أي من الأوقات المتاحة يناسبك؟`,
		understood: "هذا ما فهمته من طلبك:",
		wholeDay: "اليوم كاملًا",
	},
	en: {
		allSet:
			"All set! I've filled in the booking form below. Choose a space, press “Review booking” (or “Book this day”) and confirm. Nothing is booked until you confirm.",
		askDate: "Which day would you like to come?",
		askEnd: "And until what time?",
		askSpace: "Which kind of space would you like to book?",
		askStart: "What time would you like to start?",
		change: "Change",
		checkingTimes: "Checking the free times…",
		choose: "Choose…",
		close: "Close",
		devBadge: "Development only",
		endInvalid: (time: string) =>
			`Ending at ${time} doesn't fit the free slots or the booking length rules. Until when would you like instead?`,
		errAI_NO_OUTPUT:
			"The assistant could not understand the request. Rephrase it or complete the details below.",
		errAI_NOT_CONFIGURED:
			"The assistant is not available right now. Fill the form yourself.",
		errAI_SDK_ERROR:
			"The assistant is not available right now. Try again or fill the form yourself.",
		errAI_TIMEOUT: "The assistant took too long. Please try again.",
		errAI_VALIDATION:
			"I couldn't read the request's details reliably. Rephrase it, or answer the questions below.",
		errCONFLICT: "A draft is already being generated. Please wait.",
		field_date: "Day",
		field_endsAt: "Until",
		field_space: "Space",
		field_startsAt: "From",
		generate: "Generate draft",
		generating: "Generating…",
		hint: "Describe your booking in Arabic or English: space type, day and time.",
		needMore: "Just a little more to complete the booking:",
		noDailySpace:
			"No space of this type can be self-booked on that day. Would you like to pick another day?",
		noTimes:
			"There are no free times left on that day. Would you like to pick another day?",
		nothingUnderstood:
			"I couldn't find booking details in your request. Tell me which space, which day and what time, or answer the questions below.",
		open: "AI Booking Assistant",
		placeholder: "e.g. Book me a meeting room tomorrow from 2pm to 4pm",
		sentence: "Booking request",
		spaceAmbiguous: (hint: string) =>
			`“${hint}” could mean more than one space. Which one do you mean?`,
		spaceUnknown: (hint: string) =>
			`I'm not sure which space “${hint}” means. Which one would you like?`,
		startUnavailable: (time: string) =>
			`${time} isn't free on that day. Which of the free times works for you?`,
		understood: "Here's what I understood from your request:",
		wholeDay: "Whole day",
	},
});
