import { defineText } from "@/lib/i18n";

export const auditText = defineText({
	ar: {
		action: "الإجراء",
		actionHint: "مثال: settings.update",
		actor: "المنفّذ",
		clear: "مسح",
		data: "البيانات",
		description:
			"كل تغيير حساس (مالي، صلاحيات، إعدادات، أجهزة، حضور) مع منفّذه ووقته. السجل للقراءة فقط.",
		empty: "لا توجد سجلات مطابقة.",
		entity: "السجل",
		entityHint: "مثال: subscription",
		entityType: "نوع السجل",
		filter: "تصفية",
		ip: "عنوان IP",
		system: "النظام",
		time: "الوقت",
		title: "سجل التدقيق",
	},
	en: {
		action: "Action",
		actionHint: "e.g. settings.update",
		actor: "By",
		clear: "Clear",
		data: "Data",
		description:
			"Every sensitive change (money, permissions, settings, devices, attendance) with who did it and when. Read-only.",
		empty: "No matching entries.",
		entity: "Record",
		entityHint: "e.g. subscription",
		entityType: "Record type",
		filter: "Filter",
		ip: "IP address",
		system: "System",
		time: "Time",
		title: "Audit log",
	},
});
