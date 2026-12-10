/**
 * Photographs for 360 Assistant. Only real photos of 360 Space belong here: the
 * official Tanmia 360 website (checked 2026-12-10) has no photos of the workspace
 * itself, only portraits and event photos of identifiable people, which are not used.
 *
 * To add photos: put an optimized WebP (≈1200 px wide, < 150 KB) under
 * `apps/web/public/assistant/` and list it here. `next/image` serves responsive sizes
 * and lazy-loads them. Until a photo is listed, the branded illustration is shown and
 * no image request is made.
 */
export interface Photo {
	alt: { ar: string; en: string };
	src: string;
}

/** Wide photo for the welcome section, for example the open area. */
export const WELCOME_PHOTO: Photo | null = null;

/** One photo per space type, keyed by its code (for example "meeting-room"). */
export const SPACE_TYPE_PHOTOS: Record<string, Photo> = {};
