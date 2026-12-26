import assert from 'node:assert/strict';
import test from 'node:test';

import { checkJobs, checkLine, flaggedTotal } from '../src/office/billing.ts';

const line = (task, billed, logged) => ({ task, billed, logged, by: [] });

test('a line is flagged when what was logged is not what was billed', () => {
  assert.deepEqual([checkLine(line('Can lights', 100, 120)).difference, checkLine(line('Can lights', 100, 120)).flag], [20, 'over']);
  assert.deepEqual([checkLine(line('Switch legs', 12, 9)).difference, checkLine(line('Switch legs', 12, 9)).flag], [-3, 'under']);
  assert.deepEqual([checkLine(line('Boxes', 8, 8)).difference, checkLine(line('Boxes', 8, 8)).flag], [0, 'match']);
});

test('a number the office did not send is never treated as zero', () => {
  for (const [billed, logged] of [[null, 5], [5, null], [null, null]]) {
    assert.deepEqual([checkLine(line('Panel', billed, logged)).difference, checkLine(line('Panel', billed, logged)).flag], [null, 'unknown']);
  }
  assert.equal(checkLine(line('Panel', 0, 0)).flag, 'match');
  assert.equal(checkLine(line('Panel', 0, 2)).flag, 'over');
});

test('jobs with a difference come first, and the differences are counted', () => {
  const jobs = checkJobs([
    { id: 'TEST-1003', title: 'C', lines: [line('a', 1, 1)] },
    { id: 'TEST-1002', title: 'B', lines: [line('a', 1, 2), line('b', 4, 3), line('c', null, 3)] },
    { id: 'TEST-1001', title: 'A', lines: [line('a', 2, 2), line('b', null, null)] },
    { id: 'TEST-1000', title: 'Empty', lines: [] },
  ]);
  assert.deepEqual(jobs.map((job) => [job.id, job.flagged]), [['TEST-1002', 2], ['TEST-1000', 0], ['TEST-1001', 0], ['TEST-1003', 0]]);
  assert.equal(flaggedTotal(jobs), 2);
  assert.equal(flaggedTotal(checkJobs([])), 0);
});
