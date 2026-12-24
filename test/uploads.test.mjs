// Files that cannot be read must say why in everyday words.   node test/uploads.test.mjs
import assert from 'node:assert/strict';
import { readTableFile } from '../src/io/table.js';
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
console.log('uploads: all checks passed');
