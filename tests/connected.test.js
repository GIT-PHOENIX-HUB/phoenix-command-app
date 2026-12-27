import assert from 'node:assert/strict';
import test from 'node:test';

import { GatewayProblem } from '../src/api/errors.ts';
import { linkOf, probe } from '../src/field/connected.ts';
import { punch } from './helpers.js';

const problem = (kind, status) => new GatewayProblem({ kind, status }).problem;

test('review 2: "stored" is said only after the office said it stored a record of that kind', () => {
  assert.equal(linkOf([]), 'unknown', 'nothing sent yet is not "connected"');
  assert.equal(linkOf([punch({ state: 'waiting' })]), 'unknown');
  assert.equal(linkOf([punch({ state: 'received' })]), 'not_stored', 'the gateway as it is today: answered, nothing stored');
  assert.equal(linkOf([punch({ state: 'stored' })]), 'yes');
  assert.equal(linkOf([punch({ state: 'stored' }), punch({ state: 'received' })]), 'not_stored', 'the newest answer decides');
});

test('review 2: a missing route and a refused sign-in are told apart from "not tried"', () => {
  assert.equal(linkOf([punch({ state: 'waiting', problem: problem('missing', 404) })]), 'no_route');
  assert.equal(linkOf([punch({ state: 'waiting', problem: problem('refused', 403) })]), 'shut');
  assert.equal(linkOf([punch({ state: 'waiting', problem: problem('signin', 401) })]), 'shut');
  assert.equal(linkOf([punch({ state: 'waiting', problem: problem('offline', 0) })]), 'unknown', 'no signal says nothing about the office');
  assert.equal(linkOf([punch({ state: 'refused', problem: problem('invalid', 422) })]), 'unknown', 'one refused record says nothing about the rest');
});

test('review 2: a read counts as connected only when the answer was live', async () => {
  assert.equal(await probe(async () => true), 'yes');
  assert.equal(await probe(async () => false), 'not_stored');
  assert.equal(await probe(async () => { throw new GatewayProblem({ kind: 'missing', status: 404 }); }), 'no_route');
  assert.equal(await probe(async () => { throw new GatewayProblem({ kind: 'signin', status: 401 }); }), 'shut');
  assert.equal(await probe(async () => { throw new GatewayProblem({ kind: 'timeout' }); }), 'unknown');
});
