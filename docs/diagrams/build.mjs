/**
 * Builds docs/diagrams/README.md (Mermaid blocks, rendered by GitHub) and
 * docs/diagrams/index.html (viewer for the SVG exports) from src/*.mmd.
 *
 *   node docs/diagrams/build.mjs
 *
 * SVGs are rendered separately (see README "Rendering"); the viewer shows the
 * Mermaid source for any diagram whose SVG is missing.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DATA_PLACEHOLDER = /\/\*__DIAGRAMS__\*\/\s*\[\]/;

const root = fileURLToPath(new URL("./", import.meta.url));

/** Order, grouping and implementation status of every diagram. */
/** Order, grouping, implementation status and Arabic explanation of every diagram. */
const DIAGRAMS = [
	[
		"Architecture",
		"system-architecture",
		"System architecture",
		"partial",
		"مكوّنات النظام: الواجهة، الخادم، قاعدة البيانات، العامل الخلفي، والأجهزة. الأخضر منفّذ والرمادي مخطط.",
	],
	[
		"Architecture",
		"deployment",
		"Deployment architecture",
		"planned",
		"خطة النشر على خادم واحد بـ Docker؛ لم يُنشر شيء بعد ويحتاج موافقة.",
	],
	[
		"Architecture",
		"data-flow",
		"Data flow diagram",
		"partial",
		"كيف تنتقل البيانات بين المستخدمين والعمليات والجداول.",
	],
	[
		"Architecture",
		"physical-access",
		"Physical access topology",
		"hardware",
		"المواقع ونقاط الدخول والأجهزة؛ الماسح والمحاكي مختبران، والأبواب والبوابات الحقيقية لم تُختبر بعد.",
	],
	[
		"Data model",
		"conceptual-erd",
		"Conceptual ERD",
		"design",
		"الكيانات التجارية وعلاقاتها بلغة العمل، دون تفاصيل تقنية.",
	],
	[
		"Data model",
		"logical-erd",
		"Logical ERD",
		"design",
		"الكيانات بمفاتيحها (PK / FK / UK) وأهم الحقول، مستقلة عن نوع قاعدة البيانات.",
	],
	[
		"Data model",
		"physical-erd-overview",
		"Physical ERD: overview",
		"implemented",
		"كل الجداول الفعلية (31) وعلاقاتها، مولّدة آلياً من PostgreSQL.",
	],
	[
		"Data model",
		"physical-erd-auth",
		"Physical ERD: authentication",
		"implemented",
		"جداول تسجيل الدخول (Better Auth): المستخدم والجلسات والحسابات.",
	],
	[
		"Data model",
		"physical-erd-catalog",
		"Physical ERD: catalog",
		"implemented",
		"الباقات وأرصدتها وسياسة الترحيل، وأنواع المساحات والمساحات.",
	],
	[
		"Data model",
		"physical-erd-locations",
		"Physical ERD: locations and access points",
		"implemented",
		"الموقع ← الطابق ← المنطقة، ونقاط الدخول والخروج المرتبطة بها.",
	],
	[
		"Data model",
		"physical-erd-billing",
		"Physical ERD: subscriptions and credits",
		"implemented",
		"الاشتراكات والدفعات وسجل الأرصدة غير القابل للتعديل.",
	],
	[
		"Data model",
		"physical-erd-bookings",
		"Physical ERD: bookings",
		"implemented",
		"الحجوزات: مالك واحد (مشترك أو زائر)، وربط إعادة الجدولة.",
	],
	[
		"Data model",
		"physical-erd-guests",
		"Physical ERD: guests",
		"implemented",
		"الزوار دون حساب: بيانات اتصال أقل، ودمج السجلات المكررة.",
	],
	[
		"Data model",
		"physical-erd-access",
		"Physical ERD: access control",
		"implemented",
		"أجهزة المشتركين ورموز QR وأجهزة الدخول والأحداث والزيارات.",
	],
	[
		"Data model",
		"physical-erd-system",
		"Physical ERD: notifications, audit, settings, jobs, staff permissions",
		"implemented",
		"الإشعارات وسجل التدقيق والإعدادات وطابور المهام، وصلاحيات الاستقبال المالية.",
	],
	[
		"Data model",
		"physical-erd-charges",
		"Physical ERD: charges, guest tariffs and debt policy",
		"implemented",
		"المستحقات وتعديلاتها غير القابلة للحذف، وتعرفة الزوار بسجلها التاريخي، وسقف خصم كل موظف، وإعفاءات الديون؛ المستحق منفصل عن المدفوع.",
	],
	[
		"Data model",
		"physical-erd-overtime",
		"Physical ERD: overtime tariffs and sessions",
		"implemented",
		"تعرفة الوقت الإضافي حسب الباقة ونوع المساحة، وجلسة واحدة لكل حجز بشروط مجمّدة.",
	],
	[
		"Data model",
		"physical-erd-attendance",
		"Physical ERD: attendance corrections and offline queue",
		"implemented",
		"تصحيحات الحضور (القيمة القديمة والجديدة والسبب) وعمليات الاستقبال دون اتصال.",
	],
	[
		"Behaviour",
		"use-cases",
		"Use case diagram",
		"partial",
		"ما يستطيع كل دور فعله، مع تمييز المنفّذ والمخطط والمعتمد على العتاد.",
	],
	[
		"Behaviour",
		"seq-auth-approval",
		"Sequence: authentication and approval",
		"implemented",
		"التسجيل ثم الانتظار حتى موافقة المدير، مع الإشعار والتدقيق.",
	],
	[
		"Behaviour",
		"seq-device-enrollment",
		"Sequence: device enrollment and revocation",
		"implemented",
		"تسجيل هاتف المشترك بمفتاح تشفير، والموافقة عليه، وإلغاؤه أو استبداله.",
	],
	[
		"Behaviour",
		"seq-booking",
		"Sequence: booking",
		"partial",
		"إنشاء حجز مع تجميد تعرفة الوقت الإضافي؛ الخادم منفّذ ومختبر والواجهة في المرحلة 7.",
	],
	[
		"Behaviour",
		"booking-concurrency",
		"Booking concurrency",
		"implemented",
		"طلبان في اللحظة نفسها على آخر مقعد: ينجح واحد فقط.",
	],
	[
		"Behaviour",
		"seq-cancellation",
		"Sequence: cancellation and credit restoration",
		"partial",
		"الإلغاء قبل الموعد يعيد الرصيد مرة واحدة فقط، بقيود في قاعدة البيانات.",
	],
	[
		"Behaviour",
		"seq-guest-walk-in",
		"Sequence: walk-in guest",
		"partial",
		"الاستقبال يسجّل زائراً ويعرض السعر والتوفر قبل التأكيد؛ السعر من تعرفة يعتمدها المدير ويُحفظ وقت الإصدار، والخصم بسبب وضمن سقف الموظف.",
	],
	[
		"Behaviour",
		"seq-subscription-renewal",
		"Sequence: subscription, renewal and rollover",
		"partial",
		"الشراء والتجديد وترحيل الرصيد حسب الشروط المحفوظة وقت الشراء.",
	],
	[
		"Behaviour",
		"seq-entry-exit",
		"Sequence: entry and exit",
		"hardware",
		"الدخول والخروج باتجاه صريح، والتحقق من الجهاز، وتأكيد فتح الباب من العتاد فقط.",
	],
	[
		"Behaviour",
		"attendance-flow",
		"Attendance: building vs space",
		"implemented",
		"التمييز بين الدخول للمبنى (زيارة) واستخدام المساحة (حجز)، والخروج يغلق الاثنين.",
	],
	[
		"Behaviour",
		"seq-qr",
		"Sequence: dynamic QR",
		"implemented",
		"رمز QR لمرة واحدة صالح 30 ثانية، مرتبط بالجهاز والجلسة، ومحفوظ كـ hash فقط.",
	],
	[
		"Behaviour",
		"overtime-flow",
		"Overtime billing flow",
		"implemented",
		"متى يُحتسب الوقت الإضافي، ومتى يتوقف، ومتى يذهب للمراجعة.",
	],
	[
		"Behaviour",
		"seq-overtime",
		"Sequence: smart overtime billing",
		"implemented",
		"التسعيرة قبل الحجز، التنبيه، التمديد، بدء الاحتساب، الإخلاء، الإغلاق والدفع.",
	],
	[
		"Behaviour",
		"seq-offline-sync",
		"Sequence: offline sync",
		"implemented",
		"تسجيل الدخول والخروج دون اتصال ثم المزامنة دون تكرار، مع مراجعة التعارضات.",
	],
	[
		"Behaviour",
		"payments-charges",
		"Payments and charges",
		"implemented",
		"المستحق والمدفوع منفصلان؛ الخصم والإعفاء والتصحيح قيود تعويضية بصلاحيات منفصلة.",
	],
	[
		"Behaviour",
		"staff-permissions",
		"Staff permissions",
		"implemented",
		"الصلاحيات المالية وصلاحيات الحضور لكل موظف استقبال، يمنحها المدير فقط.",
	],
	[
		"Behaviour",
		"seq-scheduled-jobs",
		"Sequence: scheduled jobs",
		"implemented",
		"مهام مجدولة لا تتكرر آثارها حتى مع إعادة المحاولة أو تعدد العمّال.",
	],
	[
		"States",
		"state-booking",
		"State: booking",
		"implemented",
		"حالات الحجز: تسجيل الدخول للمساحة، التمديد، الوقت الإضافي (مفروضة بـ trigger).",
	],
	[
		"States",
		"state-subscription",
		"State: subscription",
		"implemented",
		"حالات الاشتراك؛ التجديد صف جديد وليس حالة.",
	],
	[
		"States",
		"state-visit",
		"State: visit",
		"implemented",
		"الزيارة تُفتح بالدخول وتُغلق بالخروج؛ المفتوحة بعد الإغلاق تُعلَّم للمراجعة دون خروج وهمي، وتُغلق بتصحيح موثق بسبب يعيد حساب المستحق.",
	],
	[
		"States",
		"state-overtime",
		"State: overtime session",
		"implemented",
		"جلسة الوقت الإضافي: تعمل ثم تُغلق مرة واحدة، أو تذهب للمراجعة عند الحد الأقصى.",
	],
	[
		"States",
		"state-subscriber-device",
		"State: subscriber device",
		"implemented",
		"جهاز المشترك: معلّق ثم فعّال ثم ملغى نهائياً.",
	],
	[
		"States",
		"state-job",
		"State: job",
		"implemented",
		"دورة حياة المهمة: انتظار، تنفيذ، نجاح، أو فشل نهائي.",
	],
].map(([group, id, title, status, ar]) => ({ ar, group, id, status, title }));

const STATUS_TEXT = {
	design: "Design model (implemented in the physical schema)",
	hardware:
		"Hardware-dependent (simulator only until real devices are verified)",
	implemented: "Implemented and verified by automated tests",
	partial:
		"Partly implemented (server and database tested; UI planned for Phase 7)",
	planned: "Planned (not implemented)",
};

const source = (id) => readFileSync(`${root}src/${id}.mmd`, "utf8").trim();
const escapeHtml = (text) =>
	text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function buildReadme() {
	const groups = [...new Set(DIAGRAMS.map((d) => d.group))];
	const toc = groups
		.map(
			(group) =>
				`- **${group}:** ${DIAGRAMS.filter((d) => d.group === group)
					.map((d) => `[${d.title}](#${d.id})`)
					.join(" · ")}`
		)
		.join("\n");
	const sections = DIAGRAMS.map(
		(d) =>
			`<a id="${d.id}"></a>\n\n### ${d.title}\n\n> ${d.ar}\n\nStatus: ${STATUS_TEXT[d.status]} · Source: [src/${d.id}.mmd](src/${d.id}.mmd) · SVG: [svg/${d.id}.svg](svg/${d.id}.svg)\n\n\`\`\`mermaid\n${source(d.id)}\n\`\`\``
	).join("\n\n");
	const readme = `# Diagrams

Generated by \`node docs/diagrams/build.mjs\` from \`src/*.mmd\`. Do not edit by hand.
Physical ERDs are generated from live PostgreSQL metadata (\`npm run db:erd -w @360workspacenadine/db\`).
Open \`index.html\` for the zoomable viewer. Audit findings: [../ARCHITECTURE-AUDIT.md](../ARCHITECTURE-AUDIT.md).

Conventions: green solid = implemented, blue dotted = partly implemented, grey dashed = planned, orange dashed = hardware-dependent, blue = data store, amber = people/external.
Keys: \`PK\` primary, \`FK\` foreign, \`UK\` unique; \`"null"\` marks a nullable column. Several foreign keys between the same two tables share one line, joined with " / ".
ER notation is crow's foot: \`||\` exactly one, \`|o\` zero or one, \`o{\` zero or many.

**Rendering** (SVGs in \`svg/\`): with Mermaid CLI 12 and a local Chrome, run for each source
\`mmdc -p puppeteer.json -b white -i src/<id>.mmd -o svg/<id>.svg\` where \`puppeteer.json\` sets \`executablePath\` to Chrome; then \`node docs/diagrams/build.mjs\`.
Mermaid CLI is not a project dependency (it bundles a headless browser). The viewer embeds every SVG, so \`index.html\` works on its own (file://, offline, no CDN).

${toc}

${sections}
`;
	writeFileSync(`${root}README.md`, readme);
}

const ROOT_SVG = /^<svg\b[^>]*>/;
const VIEW_BOX = /viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/;
const SIZE_ATTRIBUTES = /\s(?:width|height)="[^"]*"/g;

/** Mermaid exports width="100%"; give each SVG its intrinsic size so <img> and browsers can scale it. */
function normalizeSvg(id) {
	const file = `${root}svg/${id}.svg`;
	if (!existsSync(file)) {
		return false;
	}
	const svg = readFileSync(file, "utf8");
	const [rootTag] = svg.match(ROOT_SVG) ?? [];
	const box = rootTag?.match(VIEW_BOX);
	if (!(rootTag && box)) {
		throw new Error(`svg/${id}.svg has no root viewBox`);
	}
	const width = Math.ceil(Number(box[1]));
	const height = Math.ceil(Number(box[2]));
	const sized = rootTag
		.replace(SIZE_ATTRIBUTES, "")
		.replace("<svg", `<svg width="${width}" height="${height}"`);
	writeFileSync(file, svg.replace(rootTag, sized));
	return true;
}

function buildViewer() {
	const items = DIAGRAMS.map((d) => ({
		...d,
		hasSvg: normalizeSvg(d.id),
		source: source(d.id),
	}));
	const template = readFileSync(`${root}viewer.template.html`, "utf8");
	if (!DATA_PLACEHOLDER.test(template)) {
		throw new Error(
			"viewer.template.html lost its /*__DIAGRAMS__*/ [] placeholder"
		);
	}
	const data = JSON.stringify(
		items.map(({ ar, group, hasSvg, id, status, title, source: text }) => ({
			ar,
			group,
			id,
			kind: status,
			source: escapeHtml(text),
			status: STATUS_TEXT[status],
			svg: hasSvg
				? `data:image/svg+xml;base64,${readFileSync(`${root}svg/${id}.svg`).toString("base64")}`
				: null,
			title,
		}))
	).replaceAll("</", "<\\/");
	// Function replacement: the data must not be read as a replacement pattern.
	const html = template.replace(DATA_PLACEHOLDER, () => data);
	writeFileSync(`${root}index.html`, html);
	return items.filter((d) => !d.hasSvg).map((d) => d.id);
}

buildReadme();
const missing = buildViewer();
console.log(
	`Built README.md and index.html for ${DIAGRAMS.length} diagrams; SVG missing for ${missing.length}${missing.length ? `: ${missing.join(", ")}` : ""}.`
);
