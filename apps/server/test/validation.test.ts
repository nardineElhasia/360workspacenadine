import {
	emailSchema,
	isValidPersonName,
	normalizeLibyanPhone,
	personNameSchema,
} from "@360workspacenadine/auth/validation";
import { describe, expect, it } from "vitest";

describe("Libyan mobile numbers", () => {
	it.each([
		["0912345678", "+218912345678"],
		["912345678", "+218912345678"],
		["+218 92-123-4567", "+218921234567"],
		["00218931234567", "+218931234567"],
		["218941234567", "+218941234567"],
		["(095) 123 4567", "+218951234567"],
		["٠٩١٢٣٤٥٦٧٨", "+218912345678"],
		["۰۹۲۱۲۳۴۵۶۷", "+218921234567"],
		["‎+218 91 234 5678", "+218912345678"],
	])("normalizes %s", (typed, stored) => {
		expect(normalizeLibyanPhone(typed)).toBe(stored);
	});

	it.each([
		"",
		"call me",
		"+218212345678", // Tripoli landline
		"0612345678", // Benghazi landline
		"0962345678", // no such mobile operator
		"0902345678",
		"091234567", // too short
		"09123456789", // too long
		"+201001234567", // Egypt
		"+447700900123", // UK
		"+218 91 234 567x",
	])("rejects %s", (typed) => {
		expect(normalizeLibyanPhone(typed)).toBeNull();
	});
});

describe("person names", () => {
	it.each([
		"Ali",
		"نردين الحاسية",
		"عبد الرحمن بن عبد الله آل سعود", // compound Arabic name
		"مُحَمَّد عَلِيّ", // with tashkeel (diacritics)
		"عبـــد الله", // with tatweel
		"Mary-Jane O'Neil",
		"José Ñúñez",
		"Zoë Brontë",
		"Nguyễn Văn An",
		"Ørsted Åberg",
		"J. Smith",
		"O’Brien", // typographic apostrophe
	])("accepts %s", (name) => {
		expect(isValidPersonName(name)).toBe(true);
	});

	it.each([
		"A",
		"Ali 2",
		"علي ٢", // Arabic-Indic digit
		"<b>",
		"--",
		"@ali",
		"ali_x",
		" ",
		"ـــ", // tatweel only, no letters
		"مُ", // one letter with a diacritic
		"Ali 😀",
		"a".repeat(121),
	])("rejects %s", (name) => {
		expect(isValidPersonName(name)).toBe(false);
	});

	it("trims and collapses spaces", () => {
		expect(personNameSchema.parse("  Ali   Omar ")).toBe("Ali Omar");
	});
});

describe("email", () => {
	it("trims and lower-cases", () => {
		expect(emailSchema.parse("  Ali@Example.LY ")).toBe("ali@example.ly");
	});

	it("rejects malformed addresses", () => {
		expect(emailSchema.safeParse("ali@").success).toBe(false);
	});
});
