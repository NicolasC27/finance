/** Disk holding the data (#285): when it is close to full, the database may fail to save. */

export const DISK_MIN_FREE = 2 * 1024 ** 3;
export const DISK_MAX_USED = 0.95;

export interface DiskSpace {
	free: number;
	size: number;
}

/** The warning to show, null while there is room. */
export function diskWarning(d: DiskSpace): { freeGb: number; usedPct: number } | null {
	if (!(d.size > 0) || d.free < 0) return null;
	const used = 1 - d.free / d.size;
	if (used < DISK_MAX_USED && d.free >= DISK_MIN_FREE) return null;
	return { freeGb: Math.floor((d.free / 1024 ** 3) * 10) / 10, usedPct: Math.round(used * 100) };
}
