import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { authClient } from "@/lib/auth-client";

export default async function DashboardPage() {
	const session = await authClient.getSession({
		fetchOptions: {
			headers: await headers(),
			throw: true,
		},
	});

	if (!session?.user) {
		redirect("/login");
	}

	return (
		<div>
			<h1>Dashboard</h1>
			<p>Welcome {session.user.name}</p>
			{session.user.approvalStatus === "approved" ? null : (
				<p role="status">
					{session.user.approvalStatus === "rejected"
						? "Your registration was not approved. Please contact reception."
						: "Your account is waiting for administrator approval."}
				</p>
			)}
		</div>
	);
}
