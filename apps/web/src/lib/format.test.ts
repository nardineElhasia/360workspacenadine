import { describe, expect, it } from "vitest";

import { formatDuration } from "./format";

const AR = "ar-LY-u-nu-latn";
const EN = "en-GB";

describe("formatDuration: natural in both languages", () => {
	it("Arabic uses natural units, including the dual", () => {
		expect(formatDuration(120, "ar", AR)).toBe("ساعتان");
		expect(formatDuration(60, "ar", AR)).toBe("ساعة");
		expect(formatDuration(90, "ar", AR)).toBe("ساعة و30 دقيقة");
		expect(formatDuration(30, "ar", AR)).toBe("30 دقيقة");
	});

	it("English never shows a zero part", () => {
		expect(formatDuration(120, "en", EN)).toBe("2 hours");
		expect(formatDuration(90, "en", EN)).toBe("1 hr 30 min");
		expect(formatDuration(30, "en", EN)).toBe("30 min");
	});
});
