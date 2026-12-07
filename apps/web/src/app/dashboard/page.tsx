import { redirect } from "next/navigation";

/** Kept for old links: the landing page is now `/home` (redirects per role). */
export default function DashboardPage() {
	redirect("/home");
}
