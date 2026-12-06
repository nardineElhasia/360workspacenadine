/**
 * Generates the physical ERDs (Mermaid) from live PostgreSQL metadata, so the
 * diagrams always show the real schema: `npm run db:erd -w @360workspacenadine/db`.
 */
import "varlock/auto-load";

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";

interface Column {
	column: string;
	nullable: boolean;
	table: string;
	type: string;
}

interface ForeignKey {
	childColumns: string[];
	childTable: string;
	name: string;
	parentTable: string;
}

const DOMAINS: Record<string, { tables: string[]; title: string }> = {
	access: {
		tables: ["devices", "qr_tokens", "visits"],
		title: "Access control",
	},
	auth: {
		tables: ["user", "session", "account", "verification"],
		title: "Authentication",
	},
	billing: {
		tables: ["subscriptions", "payments", "credit_ledger"],
		title: "Subscriptions and credits",
	},
	bookings: { tables: ["bookings"], title: "Bookings" },
	catalog: {
		tables: ["plans", "plan_credits", "space_types", "spaces"],
		title: "Catalog",
	},
	system: {
		tables: ["notifications", "audit_logs", "system_settings"],
		title: "Notifications, audit and settings",
	},
};

const outDir = fileURLToPath(
	new URL("../../../docs/diagrams/src/", import.meta.url)
);

const COLUMNS_SQL = `
select c.table_name as table, c.column_name as column, c.udt_name as type,
       c.is_nullable = 'YES' as nullable
from information_schema.columns c
join information_schema.tables t
  on t.table_name = c.table_name and t.table_schema = c.table_schema
where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
order by c.table_name, c.ordinal_position`;

const KEYS_SQL = `
select conrelid::regclass::text as table, contype as kind,
       array(select attname from unnest(conkey) k join pg_attribute a
             on a.attrelid = conrelid and a.attnum = k)::text[] as columns
from pg_constraint
where connamespace = 'public'::regnamespace and contype in ('p', 'u')`;

const FOREIGN_KEYS_SQL = `
select conname as name, conrelid::regclass::text as "childTable",
       confrelid::regclass::text as "parentTable",
       array(select attname from unnest(conkey) k join pg_attribute a
             on a.attrelid = conrelid and a.attnum = k)::text[] as "childColumns"
from pg_constraint
where connamespace = 'public'::regnamespace and contype = 'f'
order by conrelid::regclass::text, conname`;

const unquote = (name: string) => name.replaceAll('"', "");
const entity = (name: string) => name;

function relationLine(
	fk: ForeignKey,
	columns: Column[],
	uniques: Set<string>
): string {
	const fkColumns = columns.filter(
		(c) => c.table === fk.childTable && fk.childColumns.includes(c.column)
	);
	const optional = fkColumns.some((c) => c.nullable);
	const oneToOne = uniques.has(`${fk.childTable}:${fk.childColumns.join(",")}`);
	const parentSide = optional ? "|o" : "||";
	const childSide = oneToOne ? "o|" : "o{";
	return `  ${entity(fk.parentTable)} ${parentSide}--${childSide} ${entity(fk.childTable)} : "${fk.childColumns.join(", ")}"`;
}

function entityBlock(
	table: string,
	columns: Column[],
	keyInfo: Map<string, string[]>
): string {
	const rows = columns
		.filter((c) => c.table === table)
		.map((c) => {
			const keys = keyInfo.get(`${table}.${c.column}`) ?? [];
			const marker = keys.length > 0 ? ` ${keys.join(", ")}` : "";
			const note = c.nullable ? ' "null"' : "";
			return `    ${c.type} ${c.column}${marker}${note}`;
		});
	return `  ${entity(table)} {\n${rows.join("\n")}\n  }`;
}

async function main() {
	const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
	await client.connect();
	const columns = (await client.query<Column>(COLUMNS_SQL)).rows;
	const keys = (
		await client.query<{ columns: string[]; kind: string; table: string }>(
			KEYS_SQL
		)
	).rows.map((k) => ({ ...k, table: unquote(k.table) }));
	const foreignKeys = (
		await client.query<ForeignKey>(FOREIGN_KEYS_SQL)
	).rows.map((fk) => ({
		...fk,
		childTable: unquote(fk.childTable),
		parentTable: unquote(fk.parentTable),
	}));
	await client.end();

	const keyInfo = new Map<string, string[]>();
	const mark = (table: string, column: string, label: string) => {
		const id = `${table}.${column}`;
		const list = keyInfo.get(id) ?? [];
		if (!list.includes(label)) {
			list.push(label);
		}
		keyInfo.set(id, list);
	};
	const uniques = new Set<string>();
	for (const key of keys) {
		if (key.kind === "u") {
			uniques.add(`${key.table}:${key.columns.join(",")}`);
		}
		if (key.kind === "p" || key.columns.length === 1) {
			for (const column of key.columns) {
				mark(key.table, column, key.kind === "p" ? "PK" : "UK");
			}
		}
	}
	for (const fk of foreignKeys) {
		for (const column of fk.childColumns) {
			mark(fk.childTable, column, "FK");
		}
	}

	const tables = [...new Set(columns.map((c) => c.table))];
	const header = (title: string) =>
		`---\ntitle: "${title} (generated from PostgreSQL)"\n---\nerDiagram\n`;

	const overview = [
		header("Physical ERD overview"),
		...tables.map((t) => `  ${entity(t)} {\n  }`),
		...foreignKeys.map((fk) => relationLine(fk, columns, uniques)),
	].join("\n");
	writeFileSync(`${outDir}physical-erd-overview.mmd`, `${overview}\n`);

	for (const [key, domain] of Object.entries(DOMAINS)) {
		const related = foreignKeys.filter(
			(fk) =>
				domain.tables.includes(fk.childTable) ||
				domain.tables.includes(fk.parentTable)
		);
		const stubs = [
			...new Set(related.flatMap((fk) => [fk.childTable, fk.parentTable])),
		].filter((t) => !domain.tables.includes(t));
		const body = [
			header(`Physical ERD: ${domain.title}`),
			...domain.tables.map((t) => entityBlock(t, columns, keyInfo)),
			...stubs.map((t) => `  ${entity(t)} {\n  }`),
			...related.map((fk) => relationLine(fk, columns, uniques)),
		].join("\n");
		writeFileSync(`${outDir}physical-erd-${key}.mmd`, `${body}\n`);
	}
	console.log(
		`Wrote ${Object.keys(DOMAINS).length + 1} physical ERDs for ${tables.length} tables and ${foreignKeys.length} foreign keys.`
	);
}

await main();
