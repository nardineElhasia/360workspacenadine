import { cn } from "@360workspacenadine/ui/lib/utils";

const SIZES = {
	lg: "size-14",
	md: "size-9",
	sm: "size-7",
} as const;

/**
 * 360 Assistant's mark: an open 360° orbit around a four-point spark, white on brand
 * red. Drawn inline (no image request) and decorative (the name is always shown next
 * to it or announced by the panel).
 */
export function AssistantAvatar({
	className,
	size = "sm",
}: {
	className?: string;
	size?: keyof typeof SIZES;
}) {
	return (
		<span
			aria-hidden
			className={cn(
				"flex shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-primary/30 shadow-sm",
				SIZES[size],
				className
			)}
		>
			<svg aria-hidden className="size-[70%]" fill="none" viewBox="0 0 32 32">
				{/* Orbit: 300° of a circle, the gap where the dot travels. */}
				<path
					d="M27.2 10.4A12.5 12.5 0 1 1 21.6 4.8"
					stroke="currentColor"
					strokeLinecap="round"
					strokeWidth="2.6"
				/>
				<circle cx="25.4" cy="6.6" fill="currentColor" r="2.3" />
				{/* Spark: the assistant. */}
				<path
					d="M16 9.5c.5 3.4 3.1 6 6.5 6.5-3.4.5-6 3.1-6.5 6.5-.5-3.4-3.1-6-6.5-6.5 3.4-.5 6-3.1 6.5-6.5Z"
					fill="currentColor"
				/>
			</svg>
		</span>
	);
}
