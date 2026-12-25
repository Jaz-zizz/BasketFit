import assert from 'node:assert/strict';
import test from 'node:test';
import { markRecorded, visitorToRecord } from './visitor.mjs';

test('keeps one random id and records each day once', () => {
  const values = new Map();
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  let created = 0;
  const createId = () => `id-${created += 1}`;
  assert.equal(visitorToRecord(storage, '2026-12-28', createId), 'id-1');
  assert.equal(visitorToRecord(storage, '2026-12-28', createId), 'id-1', 'an unsent day is tried again');
  markRecorded(storage, '2026-12-28');
  assert.equal(visitorToRecord(storage, '2026-12-28', createId), null);
  assert.equal(visitorToRecord(storage, '2026-12-30', createId), 'id-1');
  assert.equal(created, 1);
});
