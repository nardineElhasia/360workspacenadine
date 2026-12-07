"use client";

import { PageHeader } from "@/components/app/ui";
import { useFormat } from "@/lib/format";
import { useText } from "@/lib/i18n";

import { MyBookings } from "./my-bookings";
import { NewBooking } from "./new-booking";
import { bookingsText } from "./text";

export default function BookingsPage() {
	const t = useText(bookingsText);
	const f = useFormat();
	return (
		<div>
			<PageHeader description={t.description} title={t.title} />
			<div className="grid gap-4 xl:grid-cols-2">
				<NewBooking today={f.dayKey(new Date())} />
				<MyBookings />
			</div>
		</div>
	);
}
