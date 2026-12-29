import test from 'node:test';
import assert from 'node:assert/strict';
import { FIELDS, describe, erCount, erFields, erNeeded, merge, parseCsv, place, readOnline, repeated, writeCsv, writeOnline } from '../roster.js';

const doc = (id, name, more = {}) => ({
  ...Object.fromEntries(FIELDS.map(f => [f, ''])), id, name, gender: 'Male', speciality: 'ENT', should_have_er: 'Yes', er_count_range: '2', ...more,
});
const names = list => list.map(d => d.name).join(' ');

test('a CSV comes back byte for byte', () => {
  for (const text of ['\ufeffname,Notes\r\nعلي,"a, b"\r\nسارة,"say ""hi"""\r\n', 'name,x\nعلي,\n', 'a\n"line\nbreak"\n']) {
    assert.equal(writeCsv(parseCsv(text)), text);
  }
  assert.deepEqual(parseCsv('a,b\n1\n\n,\n2,3').rows, [['1', ''], ['2', '3']]);
  assert.throws(() => parseCsv('a\n"open'));
});

test('the online list comes back as it was', () => {
  const list = [doc('1', 'علي', { Notes: 'avoid, "thu"' }), doc('2', 'سارة')];
  assert.deepEqual(readOnline(writeOnline(list)), list);
  assert.throws(() => readOnline('name\nعلي\n'), /'id'/);
});

test('ER count is one number', () => {
  assert.deepEqual(erFields(0), { should_have_er: 'No', er_count_range: '0' });
  assert.deepEqual(erFields(4), { should_have_er: 'Yes', er_count_range: '4' });
  const count = (er_count_range, should_have_er = 'Yes') => erCount(doc('1', 'x', { er_count_range, should_have_er }));
  assert.deepEqual([count('4'), count('0'), count('10'), count('2-3'), count(''), count('', 'No'), count('2', 'No')], [4, 0, 10, 3, null, 0, 0]);
});

test('ERs a month needs', () => {
  assert.deepEqual([erNeeded(2027, 1), erNeeded(2027, 2), erNeeded(2028, 2), erNeeded(2027, 4)], [217, 196, 203, 210]);
});

test('merge takes changes from both sides', () => {
  const base = [doc('1', 'علي'), doc('2', 'سارة'), doc('3', 'نور'), doc('4', 'زيد')];
  const mine = [doc('1', 'علي', { er_count_range: '3' }), doc('2', 'سارة'), doc('4', 'زيد'), doc('5', 'هدى')];
  const theirs = [doc('1', 'علي', { Notes: 'n' }), doc('3', 'نور'), doc('4', 'زيد كريم'), doc('6', 'مها')];
  const { list, conflicts } = merge(base, mine, theirs);
  assert.deepEqual(conflicts, []);
  assert.equal(names(list), 'علي زيد كريم هدى مها');
  assert.equal(list[0].er_count_range, '3');
  assert.equal(list[0].Notes, 'n');
});

test('merge reports clashes and follows the preference', () => {
  const base = [doc('1', 'علي'), doc('2', 'سارة')];
  const mine = [doc('1', 'علي', { er_count_range: '3' })];
  const theirs = [doc('1', 'علي', { er_count_range: '4' }), doc('2', 'سارة', { Notes: 'n' })];
  const a = merge(base, mine, theirs, 'mine'), b = merge(base, mine, theirs, 'theirs');
  assert.equal(a.conflicts.length, 2);
  assert.deepEqual([names(a.list), a.list[0].er_count_range], ['علي', '3']);
  assert.deepEqual([names(b.list), b.list[0].er_count_range], ['علي سارة', '4']);
  const c = merge(base, theirs, mine, 'mine');
  assert.deepEqual([names(c.list), c.list[0].er_count_range], ['علي سارة', '4']);
});

test('placing, describing, repeated names', () => {
  const list = [doc('1', 'علي'), doc('2', 'سارة', { speciality: 'Urology' })];
  assert.equal(names(place(list, doc('3', 'نور'))), 'علي نور سارة');
  assert.equal(names(place(list, doc('3', 'نور', { speciality: 'New' }))), 'علي سارة نور');
  assert.deepEqual(describe(list, [doc('1', 'علي', { Notes: 'n' }), doc('3', 'نور')]),
    ['Removed سارة (Urology)', 'علي: Notes (empty) -> n', 'Added نور (ENT, ER 2)']);
  assert.deepEqual(repeated([doc('1', 'علي حسن'), doc('2', 'علي  حسن'), doc('3', 'نور')]), ['علي حسن']);
});
