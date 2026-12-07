import { defineRelations } from "drizzle-orm";

import {
	accessEvents,
	devices,
	qrTokens,
	subscriberDevices,
	visits,
} from "./schema/access";
import { attendanceCorrections, offlineOperations } from "./schema/attendance";
import { account, session, user, verification } from "./schema/auth";
import {
	chargeAdjustments,
	charges,
	creditLedger,
	debtExemptions,
	guestRates,
	payments,
	staffDiscountLimits,
	subscriptions,
} from "./schema/billing";
import { bookings } from "./schema/bookings";
import { planCredits, plans, spaces, spaceTypes } from "./schema/catalog";
import { guests } from "./schema/guests";
import { jobs } from "./schema/jobs";
import { accessPoints, locations } from "./schema/locations";
import { overtimePolicies, overtimeSessions } from "./schema/overtime";
import {
	auditLogs,
	notifications,
	staffPermissions,
	systemSettings,
} from "./schema/system";

export const tables = {
	accessEvents,
	accessPoints,
	account,
	attendanceCorrections,
	auditLogs,
	bookings,
	chargeAdjustments,
	charges,
	creditLedger,
	debtExemptions,
	devices,
	guestRates,
	guests,
	jobs,
	locations,
	notifications,
	offlineOperations,
	overtimePolicies,
	overtimeSessions,
	payments,
	planCredits,
	plans,
	qrTokens,
	session,
	spaces,
	spaceTypes,
	staffDiscountLimits,
	staffPermissions,
	subscriberDevices,
	subscriptions,
	systemSettings,
	user,
	verification,
	visits,
};

export const relations = defineRelations(tables, (r) => ({
	accessEvents: {
		accessPoint: r.one.accessPoints({
			from: r.accessEvents.accessPointId,
			to: r.accessPoints.id,
		}),
		guest: r.one.guests({ from: r.accessEvents.guestId, to: r.guests.id }),
		user: r.one.user({ from: r.accessEvents.userId, to: r.user.id }),
		visit: r.one.visits({ from: r.accessEvents.visitId, to: r.visits.id }),
	},
	accessPoints: {
		devices: r.many.devices({
			from: r.accessPoints.id,
			to: r.devices.accessPointId,
		}),
		location: r.one.locations({
			from: r.accessPoints.locationId,
			to: r.locations.id,
		}),
	},
	account: {
		user: r.one.user({ from: r.account.userId, to: r.user.id }),
	},
	bookings: {
		guest: r.one.guests({ from: r.bookings.guestId, to: r.guests.id }),
		space: r.one.spaces({ from: r.bookings.spaceId, to: r.spaces.id }),
		subscription: r.one.subscriptions({
			from: r.bookings.subscriptionId,
			to: r.subscriptions.id,
		}),
		user: r.one.user({ from: r.bookings.userId, to: r.user.id }),
		visits: r.many.visits({ from: r.bookings.id, to: r.visits.bookingId }),
	},
	creditLedger: {
		subscription: r.one.subscriptions({
			from: r.creditLedger.subscriptionId,
			to: r.subscriptions.id,
		}),
	},
	guests: {
		bookings: r.many.bookings({ from: r.guests.id, to: r.bookings.guestId }),
		visits: r.many.visits({ from: r.guests.id, to: r.visits.guestId }),
	},
	locations: {
		accessPoints: r.many.accessPoints({
			from: r.locations.id,
			to: r.accessPoints.locationId,
		}),
		children: r.many.locations({
			from: r.locations.id,
			to: r.locations.parentId,
		}),
		spaces: r.many.spaces({ from: r.locations.id, to: r.spaces.locationId }),
	},
	notifications: {
		user: r.one.user({ from: r.notifications.userId, to: r.user.id }),
	},
	payments: {
		subscription: r.one.subscriptions({
			from: r.payments.subscriptionId,
			to: r.subscriptions.id,
		}),
	},
	plans: {
		credits: r.many.planCredits({
			from: r.plans.id,
			to: r.planCredits.planId,
		}),
	},
	session: {
		user: r.one.user({ from: r.session.userId, to: r.user.id }),
	},
	spaces: {
		bookings: r.many.bookings({ from: r.spaces.id, to: r.bookings.spaceId }),
		type: r.one.spaceTypes({
			from: r.spaces.spaceTypeId,
			to: r.spaceTypes.id,
		}),
	},
	spaceTypes: {
		spaces: r.many.spaces({ from: r.spaceTypes.id, to: r.spaces.spaceTypeId }),
	},
	subscriberDevices: {
		user: r.one.user({ from: r.subscriberDevices.userId, to: r.user.id }),
	},
	subscriptions: {
		bookings: r.many.bookings({
			from: r.subscriptions.id,
			to: r.bookings.subscriptionId,
		}),
		ledger: r.many.creditLedger({
			from: r.subscriptions.id,
			to: r.creditLedger.subscriptionId,
		}),
		payments: r.many.payments({
			from: r.subscriptions.id,
			to: r.payments.subscriptionId,
		}),
		plan: r.one.plans({ from: r.subscriptions.planId, to: r.plans.id }),
		user: r.one.user({ from: r.subscriptions.userId, to: r.user.id }),
	},
	user: {
		accounts: r.many.account({ from: r.user.id, to: r.account.userId }),
		bookings: r.many.bookings({ from: r.user.id, to: r.bookings.userId }),
		notifications: r.many.notifications({
			from: r.user.id,
			to: r.notifications.userId,
		}),
		sessions: r.many.session({ from: r.user.id, to: r.session.userId }),
		subscriptions: r.many.subscriptions({
			from: r.user.id,
			to: r.subscriptions.userId,
		}),
		visits: r.many.visits({ from: r.user.id, to: r.visits.userId }),
	},
	visits: {
		booking: r.one.bookings({ from: r.visits.bookingId, to: r.bookings.id }),
		device: r.one.devices({
			from: r.visits.checkInDeviceId,
			to: r.devices.id,
		}),
		user: r.one.user({ from: r.visits.userId, to: r.user.id }),
	},
}));
