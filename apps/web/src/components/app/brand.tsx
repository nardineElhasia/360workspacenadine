/**
 * Official Tanmia 360 logo assets (docs/design/BRAND-GUIDELINES.md). The files come from
 * tanmia360.org and are shown unaltered: never recoloured, stretched, cropped or redrawn.
 * There is no dedicated 360 Space logo, so the product name is set in text beside the
 * Tanmia 360 mark. No light-on-dark variant exists, so in dark mode the logo sits on a white tile.
 */
import { cn } from "@360workspacenadine/ui/lib/utils";
import Image from "next/image";

const HORIZONTAL = {
	height: 54,
	src: "/brand/tanmia-360-logo.png",
	width: 164,
};
const STACKED = {
	height: 256,
	src: "/brand/tanmia-360-logo-stacked.png",
	width: 188,
};

const widthFor = (height: number, asset: { height: number; width: number }) =>
	Math.round((height * asset.width) / asset.height);

/** Horizontal lockup for headers. `height` in px; the width keeps the aspect ratio. */
export function TanmiaLogo({
	className,
	height = 28,
	priority,
}: {
	className?: string;
	height?: number;
	priority?: boolean;
}) {
	const width = widthFor(height, HORIZONTAL);
	return (
		<Image
			alt="Tanmia 360"
			className={cn(
				"shrink-0 select-none dark:box-content dark:rounded-md dark:bg-white dark:p-1",
				className
			)}
			height={height}
			priority={priority}
			src={HORIZONTAL.src}
			style={{ height, width }}
			width={width}
		/>
	);
}

/** Stacked mark for the sign-in brand panel. */
export function TanmiaMark({
	className,
	height = 96,
}: {
	className?: string;
	height?: number;
}) {
	const width = widthFor(height, STACKED);
	return (
		<Image
			alt="Tanmia 360"
			className={cn(
				"shrink-0 select-none dark:box-content dark:rounded-md dark:bg-white dark:p-1",
				className
			)}
			height={height}
			priority
			src={STACKED.src}
			style={{ height, width }}
			width={width}
		/>
	);
}

/** Tanmia 360 logo with the product name, for the sidebar and the auth header. */
export function ProductLockup({
	className,
	compact,
	name,
	priority,
}: {
	className?: string;
	/** Hide the product name on phones (it stays available to screen readers). */
	compact?: boolean;
	name: string;
	priority?: boolean;
}) {
	return (
		<span className={cn("flex min-w-0 items-center gap-3", className)}>
			<TanmiaLogo height={24} priority={priority} />
			<span
				aria-hidden
				className={cn(
					"h-5 w-px shrink-0 bg-border",
					compact && "hidden sm:block"
				)}
			/>
			<span
				className={cn(
					"truncate font-heading font-semibold text-sm tracking-tight",
					compact && "sr-only sm:not-sr-only"
				)}
			>
				{name}
			</span>
		</span>
	);
}
