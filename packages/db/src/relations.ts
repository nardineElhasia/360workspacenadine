import { defineRelations } from "drizzle-orm";

import { authRelations, authTables } from "./schema/auth";

export const relations = {
	...defineRelations(authTables),
	...authRelations,
};
