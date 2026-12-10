import { notFound } from "next/navigation";

import { AiBookingPlayground } from "./playground";

/** Day 11 AI Booking Playground: development only (404 in production builds). */
export default function AiBookingPage() {
	if (process.env.NODE_ENV === "production") {
		notFound();
	}
	return <AiBookingPlayground />;
}
