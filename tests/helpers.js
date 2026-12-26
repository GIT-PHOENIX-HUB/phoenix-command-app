import { recordList } from '../src/field/store.ts';

export function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    get length() { return values.size; },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => { values.set(key, String(value)); },
    removeItem: (key) => { values.delete(key); },
  };
}

export function chainLock() {
  const chains = new Map();
  return (name, work) => {
    const result = (chains.get(name) ?? Promise.resolve()).then(() => work());
    chains.set(name, result.catch(() => undefined));
    return result;
  };
}

export const PLACE = { lat: 33.45, lng: -112.07, accuracy: 12, at: '2026-12-14T15:00:00.000Z' };
export const JOB_A = { id: 'TEST-1001', title: 'Test Customer Alpha' };
export const JOB_B = { id: 'TEST-1002', title: 'Test Customer Beta' };

export function counter(prefix = 'id') {
  let n = 0;
  return () => `${prefix}-${++n}`;
}

export function punch(overrides = {}) {
  return {
    id: 'p-1',
    action: 'in',
    reason: 'shift_start',
    at: '2026-12-14T15:00:00.000Z',
    job: JOB_A,
    fromJob: null,
    look: null,
    place: PLACE,
    state: 'waiting',
    tries: 0,
    lastTryAt: null,
    sentAt: null,
    officeId: '',
    officeTime: null,
    problem: null,
    ...overrides,
  };
}

export function logForm(overrides = {}) {
  return {
    date: '2026-12-14',
    job: JOB_A,
    phase: 'rough',
    crew: 'Sample Tech, Sample Helper',
    hours: '7.5',
    work: 'Pulled wire on the second floor',
    items: [
      { task: 'Can lights', qty: '8', time: '1 hr', finished: true },
      { task: 'Panel make-up', qty: '1', time: '', finished: false },
      { task: '  ', qty: '', time: '', finished: true },
    ],
    unfinished: 'Panel waits on breakers',
    materials: '250 ft 12/2',
    needed: 'Two 20 A breakers',
    photos: [{ id: 'photo-1', name: 'panel.jpg' }],
    techName: 'Sample Tech',
    techSigned: true,
    byHand: {},
    ...overrides,
  };
}

export function logRecord(overrides = {}) {
  return {
    id: 'log-1',
    writtenAt: '2026-12-14T23:00:00.000Z',
    form: logForm(),
    state: 'waiting',
    tries: 0,
    lastTryAt: null,
    sentAt: null,
    officeId: '',
    officeTime: null,
    problem: null,
    ...overrides,
  };
}

export function listOf(records, lock = chainLock(), storage = memoryStorage()) {
  storage.setItem('list', JSON.stringify(records));
  return recordList(storage, 'list', lock);
}
