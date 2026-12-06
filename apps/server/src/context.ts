import type { Auth, Session } from "@360workspacenadine/auth";
import type { Database } from "@360workspacenadine/db";

export interface AppDeps {
	auth: Auth;
	db: Database;
}

export type SessionUser = Session["user"];

export interface AppEnv {
	Variables: {
		deps: AppDeps;
		session: Session["session"] | null;
		user: SessionUser | null;
	};
}
