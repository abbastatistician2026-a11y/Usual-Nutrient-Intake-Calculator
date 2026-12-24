// Files that cannot be read must say why in everyday words.   node test/uploads.test.mjs
import assert from 'node:assert/strict';
import { readTableFile, num, numLenient } from '../src/io/table.js';
import { summary } from '../src/stats/describe.js';
import { loadRecipeDbFile } from '../src/core/recipedb.js';

const file = (name, bytes) => new File([typeof bytes === 'string' ? bytes : new Uint8Array(bytes)], name);
const says = async (name, bytes, re, read = readTableFile) => assert.rejects(() => read(file(name, bytes)), re, name);

await says('a.csv', '', /empty/);
await says('a.xls', 'x', /\.xls files/);
await says('report.pdf', '%PDF-1.7', /PDF/);
await says('notes.docx', [0x50, 0x4b, 3, 4], /Word/);
await says('a.xlsx', [0xd0, 0xcf, 0x11, 0xe0, 0, 0], /password/);
await says('a.xlsx', 'id,grams\n1,2', /not a real Excel file/);
await says('a.csv', [0x50, 0x4b, 3, 4, 0, 0], /Rename it to \.xlsx/);
await says('a.csv', [1, 0, 0, 2], /not a text table/);
await says('cut.xlsx', [0x50, 0x4b, 3, 4, 1, 2, 3], /could not be opened/);
await says('db.json', '{"foods": [', /cut off/, loadRecipeDbFile);
await says('db.xlsx', 'plain', /not a real Excel file/, loadRecipeDbFile);

// Excel's "Unicode text" export
const utf16 = [0xff, 0xfe, ...[...'ID\tgrams\nP1\t20\n'].flatMap((c) => [c.charCodeAt(0), 0])];
const [t] = await readTableFile(file('a.txt', utf16));
assert.deepEqual(t.columns, ['ID', 'grams']);
assert.equal(t.records[0].ID, 'P1');
// commas: thousands are dropped, a decimal comma is never read as a bigger number
assert.equal(num('1,234.5'), 1234.5);
assert.equal(num('1,23,456'), 123456);
assert.equal(num('12,5'), null);
assert.equal(numLenient('12,5 g'), null);
assert.equal(numLenient('1,250 g'), 1250);
const [semi] = await readTableFile(file('s.csv', 'ID;Name;Grams\nP1;"Rice, cooked, plain, white";12,5\n'));
assert.deepEqual(semi.columns, ['ID', 'Name', 'Grams']);
assert.equal(semi.records[0].Grams, '12.5');

// a very large file, and summaries of very long lists
const big = 'ID,Energy_kcal\n' + Array.from({ length: 200000 }, (_, i) => `P${i},${1000 + (i % 900)}`).join('\n');
assert.equal((await readTableFile(file('big.csv', big)))[0].records.length, 200000);
assert.equal(summary(Array.from({ length: 300000 }, (_, i) => i)).max, 299999);
// a participant file without weight, height or nutrients is recognised as participant information
const { detectLayout } = await import('../src/core/ingest.js');
const { DEFAULT_NUTRIENTS } = await import('../src/core/nutrients.js');
const who = [{ Participant_ID: 'P1', Sex: 'F', Age_Months: '30', District: 'Eluru' }];
assert.equal(detectLayout(Object.keys(who[0]), who, DEFAULT_NUTRIENTS), 'anthro');
console.log('uploads: all checks passed');
