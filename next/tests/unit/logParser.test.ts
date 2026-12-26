import { describe, expect, it } from 'vitest';
import { buildDailyLog, emptyLogDraft, logDate, logDraftHasContent, parseSegment, parseWorkRows } from '../../src/core/logParser';
import { MAX_DAILY_LOG_LENGTH } from '../../src/core/api';

describe('turning speech into log rows', () => {
  it('handles the example from the vision document', () => {
    const rows = parseWorkRows('Installed 24 can lights took about 2 hours. Ran 12 switch legs about an hour and a half. Set 8 boxes for the kitchen 45 minutes.');
    expect(rows.map(({ taskItem, qty, estTime }) => ({ taskItem, qty, estTime }))).toEqual([
      { taskItem: 'Installed can lights', qty: 24, estTime: '2 hours' },
      { taskItem: 'Ran switch legs', qty: 12, estTime: 'an hour and a half' },
      { taskItem: 'Set boxes for the kitchen', qty: 8, estTime: '45 minutes' },
    ]);
    expect(rows[0].description).toBe('Installed 24 can lights took about 2 hours');
  });

  it('handles Spanish', () => {
    const rows = parseWorkRows('Instalé 24 luces empotradas, me tomó como 2 horas. Corrí 12 bajadas de interruptor en hora y media; puse ocho cajas en la cocina 45 minutos');
    expect(rows.map(({ qty, estTime }) => ({ qty, estTime }))).toEqual([
      { qty: 24, estTime: '2 horas' },
      { qty: 12, estTime: 'hora y media' },
      { qty: 8, estTime: '45 minutos' },
    ]);
    expect(rows[0].taskItem).toBe('Instalé luces empotradas');
    expect(rows[2].taskItem).toBe('Puse cajas en la cocina');
  });

  it('does not mistake wire sizes, amps or decimals for a quantity', () => {
    expect(parseSegment('Pulled 12/2 to the garage 1.5 hours')).toMatchObject({ qty: 0, estTime: '1.5 hours' });
    expect(parseSegment('Ran 3 circuits of 12-2')).toMatchObject({ qty: 3 });
    expect(parseSegment('Panel make-up')).toEqual({ taskItem: 'Panel make-up', qty: 0, estTime: '', description: 'Panel make-up' });
  });

  it('understands half hours and "an hour"', () => {
    expect(parseSegment('Labeled the panel half an hour').estTime).toBe('half an hour');
    expect(parseSegment('Etiqueté el panel media hora').estTime).toBe('media hora');
    expect(parseSegment('Hung 6 fixtures in an hour')).toMatchObject({ qty: 6, estTime: 'an hour', taskItem: 'Hung fixtures' });
    expect(parseSegment('Trimmed 30 devices 90 min')).toMatchObject({ qty: 30, estTime: '90 min' });
  });

  it('splits on "then", new lines and semicolons, and ignores empty input', () => {
    expect(parseWorkRows('set 4 boxes then pulled 2 home runs\nlabeled panel')).toHaveLength(3);
    expect(parseWorkRows('')).toEqual([]);
    expect(parseWorkRows('   ...  ')).toEqual([]);
  });

  it('never loses the words: the full sentence stays in description', () => {
    const text = 'Something odd the parser cannot split 7 ways';
    expect(parseWorkRows(text)[0].description).toBe(text);
  });
});

describe('building the daily log the gateway already accepts', () => {
  const me = { id: 'alex', displayName: 'Alex', role: 'tech' as const };
  const job = { id: 'job-a', name: 'Sample job A', address: '100 Example Street', phase: 'rough-in' as const, start: '07:00' };
  const now = new Date(2026, 0, 15, 15, 30);

  it('fills every field of the existing contract', () => {
    const log = buildDailyLog({ ...emptyLogDraft(), jobId: 'job-a', done: 'Set 8 boxes 45 minutes', notDone: 'Panel make-up, no breakers', material: 'Two 20 amp breakers', voiceNoteIds: ['v1'] }, me, job, now, 'en');
    expect(log).toMatchObject({
      date: '01/15/2026',
      technicianName: 'Alex',
      jobAddress: 'Sample job A — 100 Example Street',
      phase: 'rough-in',
      notes: 'Panel make-up, no breakers',
      materialNeeded: 'Two 20 amp breakers',
      techSignature: 'signed',
      leadSignature: '',
      photos: [],
      jobId: 'job-a',
      voiceNoteIds: ['v1'],
      lang: 'en',
    });
    expect(log.completedWork).toHaveLength(1);
    expect(log.incompleteWork).toHaveLength(1);
    expect(log.notes.length).toBeLessThan(MAX_DAILY_LOG_LENGTH);
  });

  it('a voice-only log is valid: empty rows plus the voice note id', () => {
    const log = buildDailyLog({ ...emptyLogDraft(), voiceNoteIds: ['v1'] }, me, undefined, now, 'es');
    expect(log).toMatchObject({ completedWork: [], incompleteWork: [], jobAddress: '', voiceNoteIds: ['v1'], lang: 'es' });
  });

  it('knows whether there is anything to send', () => {
    expect(logDraftHasContent(emptyLogDraft())).toBe(false);
    expect(logDraftHasContent({ ...emptyLogDraft(), done: '  ' })).toBe(false);
    expect(logDraftHasContent({ ...emptyLogDraft(), material: 'wire' })).toBe(true);
    expect(logDraftHasContent({ ...emptyLogDraft(), voiceNoteIds: ['v'] })).toBe(true);
  });

  it('uses the same date format as the existing screen', () => {
    expect(logDate(new Date(2026, 11, 5))).toBe('12/05/2026');
  });
});
