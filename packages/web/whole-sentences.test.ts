import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wholeSentences } from './src/lib/whole-sentences.ts';

const first =
  'A brash but brilliant detective leads a cold case unit in Edinburgh.';

test('ends at the last sentence that fits', () => {
  assert.equal(wholeSentences(`${first} Then more happens.`, 80), first);
  assert.equal(wholeSentences(`${first} “Why?” she asks.`, 70), first);
});
test('leaves alone what fits, and what has no early end', () => {
  assert.equal(wholeSentences(first, 200), first);
  assert.equal(wholeSentences(first, 40), first);
  const names =
    'A disgraced detective comes home and joins forces with Dr. Samuel L. Hayes of the U.S. Army to find out who took her son.';
  assert.equal(wholeSentences(names, 100), names);
  const doctor = `Dr. Who ${first}`;
  assert.equal(wholeSentences(doctor, 40), doctor);
});
