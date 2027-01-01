import { execFile } from 'node:child_process';
import { ticketsOf, type TestBuild } from '../src/lib/testBuild.ts';

/**
 * What the test banner (#268) needs from the running copy: its git branch, the database it opens,
 * the changelog of main (to tell the lines added on the branch) and the tickets its commits close.
 * Read with git in the folder the server runs from; null fields when git cannot tell.
 */

const MAIN = 'main';

function git(args: string[], cwd: string): Promise<string | null> {
	return new Promise((resolve) => {
		execFile('git', args, { cwd, timeout: 10_000, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => resolve(err ? null : stdout));
	});
}

export async function testBuild(cwd = process.cwd()): Promise<TestBuild> {
	const [branch, mainChangelog, log] = await Promise.all([git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd), git(['show', `${MAIN}:src/lib/changelog.ts`], cwd), git(['log', '--format=%B', `${MAIN}..HEAD`], cwd)]);
	return {
		branch: branch?.trim() || null,
		space: process.env.BUDGET_DB_NOM ?? 'principale',
		mainChangelog,
		tickets: ticketsOf(log ?? '')
	};
}
