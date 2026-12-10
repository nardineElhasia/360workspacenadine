import { cn } from "@360workspacenadine/ui/lib/utils";
import { CalendarDays, Clock } from "lucide-react";
import Image from "next/image";

import { useLocale } from "@/lib/i18n";

import { SPACE_TYPE_PHOTOS } from "./media";

/**
 * A space type's picture: its real photo when one is listed in `media.ts` (lazy,
 * responsive), otherwise a branded tile (near-black, red orbit, white icon).
 */
export function SpaceVisual({
	className,
	code,
	daily,
}: {
	className?: string;
	code: string | undefined;
	daily: boolean;
}) {
	const { locale } = useLocale();
	const photo = code ? SPACE_TYPE_PHOTOS[code] : undefined;
	const Icon = daily ? CalendarDays : Clock;
	return (
		<span
			className={cn(
				"relative isolate flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-neutral-950 text-white dark:ring-1 dark:ring-white/10",
				className
			)}
		>
			{photo ? (
				<Image
					alt={photo.alt[locale]}
					className="object-cover"
					fill
					sizes="56px"
					src={photo.src}
				/>
			) : (
				<>
					<svg
						aria-hidden
						className="absolute -end-4 -top-4 -z-10 size-12 text-primary"
						fill="none"
						viewBox="0 0 48 48"
					>
						<circle
							cx="24"
							cy="24"
							r="16"
							stroke="currentColor"
							strokeDasharray="80 21"
							strokeLinecap="round"
							strokeWidth="6"
						/>
					</svg>
					<Icon aria-hidden className="size-5" />
				</>
			)}
		</span>
	);
}
