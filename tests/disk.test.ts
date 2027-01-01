import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diskWarning } from '../src/lib/disk';

const GB = 1024 ** 3;

test('disk warning: from 95 % used or under 2 GB free', () => {
	assert.equal(diskWarning({ free: 50 * GB, size: 300 * GB }), null);
	assert.deepEqual(diskWarning({ free: 4.7 * GB, size: 309 * GB }), { freeGb: 4.7, usedPct: 98 });
	assert.deepEqual(diskWarning({ free: 1.5 * GB, size: 16 * GB }), { freeGb: 1.5, usedPct: 91 });
	assert.equal(diskWarning({ free: 0, size: 0 }), null);
});
