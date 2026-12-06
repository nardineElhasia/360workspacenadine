import { createAuth } from "@360workspacenadine-/auth";
import { createDb } from "@360workspacenadine-/db";

import { ENV } from "./env.server";

export const db = createDb(ENV);
export const auth = createAuth(ENV, db);
