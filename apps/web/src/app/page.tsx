import { redirect } from "next/navigation";

/** The app shell sends each role to its own landing page. */
export default function Index() {
	redirect("/home");
}
