/**
 * 360 Assistant: read-only workspace facts for the assistant's tools.
 *
 * `dbWorkspaceData()` wraps the existing services with the member's identity bound in a
 * closure: no method takes a user id, so no tool can read another member's data. Every
 * method only reads. Staff-only data (guest tariffs, other people, staff permissions)
 * is not exposed, because members cannot see it in the app either.
 */
import type { Database } from "@360workspacenadine/db";
import { paymentMethod } from "@360workspacenadine/db/schema/enums";

import type { AppDeps } from "../../src/context";
import { overtimeEnabled } from "../../src/lib/overtime";
import { setting } from "../../src/lib/settings";
import { accountStanding } from "../../src/lib/standing";
import { businessClock } from "../../src/lib/time";
import { listBookings } from "../../src/modules/bookings/service";
import { listCharges } from "../../src/modules/charges/service";
import { explainTerms, quoteTerms } from "../../src/modules/overtime/service";
import { listPlans } from "../../src/modules/plans/service";
import {
	listSpaces,
	listSpaceTypes,
	availability as spaceAvailability,
} from "../../src/modules/spaces/service";
import { mySubscriptions } from "../../src/modules/subscriptions/service";

const DIRHAMS_PER_DINAR = 1000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const BOOKING_WINDOW_DAYS = 62;
const MAX_CLOSED_DATES = 10;
const MAX_START_TIMES = 24;

export interface Money {
	dirham: number;
	lyd: number;
	text: string;
}

/** Amounts are integer dirhams in the database (1 LYD = 1000 dirhams). */
export const money = (dirham: number): Money => ({
	dirham,
	lyd: dirham / DIRHAMS_PER_DINAR,
	text: `${(dirham / DIRHAMS_PER_DINAR).toFixed(3)} LYD`,
});

const hhmm = (minutes: number) =>
	`${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** The facts the assistant may read. Each method returns plain JSON-safe data. */
export interface WorkspaceData {
	availability: (date: string, spaceType: string) => Promise<unknown>;
	centerPolicies: () => Promise<unknown>;
	myAccount: () => Promise<unknown>;
	myBookings: () => Promise<unknown>;
	openingHours: () => Promise<unknown>;
	overtimeTerms: (spaceType: string) => Promise<unknown>;
	paymentMethods: () => Promise<unknown>;
	plans: () => Promise<unknown>;
	spaceTypes: () => Promise<unknown>;
}

const notConfigured = (what: string) => ({
	configured: false,
	note: `${what} is not configured in the system.`,
});

/** Finds an active space type by id, code or English/Arabic name (case-insensitive). */
async function findType(db: Database, wanted: string) {
	const types = await listSpaceTypes(db, false);
	const key = wanted.trim().toLowerCase();
	return types.find((type) =>
		[type.id, type.code, type.nameEn, type.nameAr]
			.map((value) => value.toLowerCase())
			.includes(key)
	);
}

export function dbWorkspaceData(
	deps: AppDeps,
	userId: string,
	today: string
): WorkspaceData {
	const { db } = deps;
	return {
		async availability(date, spaceType) {
			if (!DATE.test(date)) {
				return { error: "date must be YYYY-MM-DD" };
			}
			const type = await findType(db, spaceType);
			if (!type) {
				return { error: `No active space type matches "${spaceType}".` };
			}
			if (date < today) {
				return { date, error: "That day has passed." };
			}
			const data = await spaceAvailability(deps, {
				date,
				spaceTypeId: type.id,
			});
			const now = Date.now();
			const clock = (iso: Date) =>
				new Intl.DateTimeFormat("en-GB", {
					hour: "2-digit",
					hourCycle: "h23",
					minute: "2-digit",
					timeZone: data.timeZone,
				}).format(iso);
			return {
				bookingMode: type.bookingMode,
				closesAt: clock(data.closesAt),
				date,
				opensAt: clock(data.opensAt),
				spaces: data.spaces.map((space) => {
					const open = space.slots.filter(
						(slot) => slot.free > 0 && slot.startsAt.getTime() > now
					);
					return type.bookingMode === "daily"
						? { freeAllDay: open.length > 0, name: space.nameEn }
						: {
								freeStartTimes: open
									.slice(0, MAX_START_TIMES)
									.map((slot) => clock(slot.startsAt)),
								name: space.nameEn,
							};
				}),
				spaceType: type.nameEn,
			};
		},

		async centerPolicies() {
			const standing = await accountStanding(db, userId);
			const types = await listSpaceTypes(db, false);
			return {
				booking: {
					checkInEarlyMinutes: await setting(
						db,
						"booking.checkInEarlyMinutes",
						null
					),
					noShowGraceMinutes: await setting(
						db,
						"booking.noShowGraceMinutes",
						null
					),
					perSpaceType: types.map((type) => ({
						cancellationDeadlineMinutes: type.cancellationDeadlineMinutes,
						lateCancellationRestoresCredit: type.lateCancellationRestoresCredit,
						maxAdvanceDays: type.maxAdvanceDays,
						name: type.nameEn,
					})),
					selfServiceRule:
						"Members book their own spaces in the app; a booking cannot start in the past.",
				},
				overtime: {
					enabled: await overtimeEnabled(db),
					note: "Overtime terms differ per space and plan; use get_overtime_terms.",
				},
				unpaidCharges: {
					graceDays: standing.policy.graceDays,
					mode: standing.policy.mode,
					threshold: money(standing.policy.thresholdDirham),
				},
			};
		},

		async myAccount() {
			const subscriptions = await mySubscriptions(deps, userId);
			const standing = await accountStanding(db, userId);
			const charges = await listCharges(db, { userId });
			const open = charges.filter(
				(charge) => charge.dueDirham > charge.paidDirham
			);
			return {
				openCharges: open.map((charge) => ({
					createdAt: charge.createdAt,
					description: charge.description,
					kind: charge.kind,
					remaining: money(charge.dueDirham - charge.paidDirham),
				})),
				standing: {
					bookingsPaused: standing.restrictions.bookings,
					entryPaused: standing.restrictions.entry,
					exempt: standing.exempt,
					outstanding: money(standing.outstandingDirham),
					overdue: money(standing.overdueDirham),
				},
				subscriptions: subscriptions.map((item) => {
					const snapshot = item.planSnapshot as {
						nameAr?: string;
						nameEn?: string;
					} | null;
					return {
						creditsRemaining: item.balances ?? {},
						endsAt: item.endsAt,
						plan: snapshot?.nameEn ?? null,
						planAr: snapshot?.nameAr ?? null,
						price: money(item.priceDirham),
						startsAt: item.startsAt,
						status: item.status,
					};
				}),
			};
		},

		async myBookings() {
			const from = new Date();
			const to = new Date(from.getTime() + BOOKING_WINDOW_DAYS * 86_400_000);
			const rows = await listBookings(deps, { from, to, userId });
			const { timeZone } = await businessClock(db);
			// Local day and clock time (like availability), so the model never converts UTC.
			const day = new Intl.DateTimeFormat("en-CA", { timeZone });
			const clock = new Intl.DateTimeFormat("en-GB", {
				hour: "2-digit",
				hourCycle: "h23",
				minute: "2-digit",
				timeZone,
			});
			return {
				timeZone,
				upcoming: rows.map((row) => ({
					date: day.format(row.startsAt),
					endsAt: clock.format(row.endsAt),
					space: row.spaceCode,
					startsAt: clock.format(row.startsAt),
					status: row.status,
				})),
			};
		},

		async openingHours() {
			const clock = await businessClock(db);
			const closed = await setting<string[]>(db, "closedDates", []);
			return {
				closedDatesAhead: closed
					.filter((day) => day >= today)
					.sort()
					.slice(0, MAX_CLOSED_DATES),
				closesAt: hhmm(clock.closeMinutes),
				opensAt: hhmm(clock.openMinutes),
				timeZone: clock.timeZone,
			};
		},

		async overtimeTerms(spaceType) {
			const type = await findType(db, spaceType);
			if (!type) {
				return { error: `No active space type matches "${spaceType}".` };
			}
			const [space] = await listSpaces(db, {
				includeInactive: false,
				spaceTypeId: type.id,
			});
			if (!space) {
				return notConfigured(`A bookable ${type.nameEn}`);
			}
			const { terms } = await quoteTerms(db, space.id, userId);
			const explanation = explainTerms(terms);
			if (!explanation.billed) {
				return { billed: false, spaceType: type.nameEn };
			}
			return {
				billed: true,
				cap:
					explanation.capDirham === null ? null : money(explanation.capDirham),
				capMinutes: explanation.capMinutes,
				freeMinutesAfterEnd: explanation.freeMinutesAfterEnd,
				pricePerUnit: money(explanation.pricePerUnitDirham),
				ratePerHour: money(explanation.rateDirhamPerHour),
				spaceType: type.nameEn,
				unitMinutes: explanation.unitMinutes,
			};
		},

		paymentMethods() {
			return Promise.resolve({
				bankAccountDetails: notConfigured("Bank account details for transfers"),
				memberBookings:
					"Member bookings take no payment: they are covered by the subscription (credit where the space type uses it).",
				methods: [...paymentMethod.enumValues],
				onlinePayment: false,
				where: "Subscriptions and charges are paid at reception.",
			});
		},

		async plans() {
			const plans = await listPlans(deps, false);
			if (plans.length === 0) {
				return notConfigured("Subscription plans");
			}
			return {
				plans: plans.map((plan) => ({
					billingUnit: plan.billingUnit,
					credits: plan.credits.map((credit) => ({
						amount: credit.amount,
						renewal: credit.renewal,
						rollover: credit.rollover,
						type: credit.creditType,
					})),
					description: plan.descriptionEn,
					descriptionAr: plan.descriptionAr,
					durationDays: plan.durationDays,
					id: plan.id,
					internetMbps: plan.internetMbps,
					maxActiveBookings: plan.maxActiveBookings,
					maxAdvanceDays: plan.maxAdvanceDays,
					name: plan.nameEn,
					nameAr: plan.nameAr,
					price: money(plan.priceDirham),
				})),
			};
		},

		async spaceTypes() {
			const types = await listSpaceTypes(db, false);
			if (types.length === 0) {
				return notConfigured("Space types");
			}
			const spaces = await listSpaces(db, { includeInactive: false });
			return {
				memberPricing:
					"Members pay no money per booking. A space type with consumesCredit uses that subscription credit (one unit per minute booked); others are included in the subscription. Overtime may be billed (get_overtime_terms). Guest tariffs are not shown to members.",
				spaceTypes: types.map((type) => {
					const own = spaces.filter((space) => space.spaceTypeId === type.id);
					return {
						bookingMode: type.bookingMode,
						cancellationDeadlineMinutes: type.cancellationDeadlineMinutes,
						consumesCredit: type.consumesCredit,
						id: type.id,
						maxAdvanceDays: type.maxAdvanceDays,
						maxMinutes: type.maxMinutes,
						minMinutes: type.minMinutes,
						name: type.nameEn,
						nameAr: type.nameAr,
						slotMinutes: type.slotMinutes,
						spaces: own.length,
						totalCapacity: own.reduce((sum, space) => sum + space.capacity, 0),
					};
				}),
			};
		},
	};
}
