import { CHANGELOG, currentVersion, newRoutes, routeDotsFor, unseenReleases, type Release, type RouteDots } from './changelog';

/**
 * Device-local state of the « Nouveautés » panel (#242): the last version whose notes were opened
 * and the pages visited since the update. The keys are not prefixed `budget:` on purpose: those are
 * mirrored into the shared database, and what one device has read says nothing about another.
 */

const SEEN_KEY = 'app:seen-version';
const DOTS_KEY = 'app:new-routes';

function readLocal(key: string): string | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
	} catch {
		return null;
	}
}

function writeLocal(key: string, value: string): void {
	try {
		if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
	} catch {
		return;
	}
}

function readDots(): RouteDots | null {
	try {
		const raw = readLocal(DOTS_KEY);
		return raw ? (JSON.parse(raw) as RouteDots) : null;
	} catch {
		return null;
	}
}

export const VERSION = currentVersion(CHANGELOG);

const initialSeen = readLocal(SEEN_KEY);

export const changelogState = $state({
	seen: initialSeen,
	dots: routeDotsFor(readDots(), VERSION, initialSeen)
});

writeLocal(DOTS_KEY, JSON.stringify(changelogState.dots));

const dotted = $derived(newRoutes(CHANGELOG, changelogState.dots.base, changelogState.dots.visited));

/** The running version's notes have not been opened on this device yet. */
export function hasUnseen(): boolean {
	return changelogState.seen !== VERSION;
}

/** Releases not read yet, for the « nouveau » marks of the panel. */
export function unseen(): Release[] {
	return hasUnseen() ? unseenReleases(CHANGELOG, changelogState.seen) : [];
}

/** Opening the notes marks the running version as read. */
export function markSeen(): void {
	if (!hasUnseen()) return;
	changelogState.seen = VERSION;
	writeLocal(SEEN_KEY, VERSION);
}

/** The page changed in a release this device had not seen, and has not been visited since. */
export function isNewRoute(path: string): boolean {
	return dotted.has(path);
}

/** A visit clears the page's dot. */
export function visitRoute(path: string): void {
	if (!dotted.has(path)) return;
	changelogState.dots = { ...changelogState.dots, visited: [...changelogState.dots.visited, path] };
	writeLocal(DOTS_KEY, JSON.stringify(changelogState.dots));
}
