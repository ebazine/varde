// Version 1.4: more ways to bring in vendors, staff, consultants and partners – PDF and Word
// documents (tables or running text), e-mails, pasted text – with names reviewed before import.
// Fixtures are fictional.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { readDocument, layoutLines, tableFromPdfPages } from '../electron/core/documents.js';
import { extractParties, guessType, looksTabular, candidatesToTable, findCountry } from '../electron/core/extract.js';
import { suggestMapping } from '../electron/core/population.js';

const FX = path.join(import.meta.dirname, 'fixtures', 'docs');
const names = (cands) => cands.map((c) => c.name);

test('people and organisations are told apart', () => {
  assert.equal(guessType('Kigali Fresh Foods Ltd'), 'organisation');
  assert.equal(guessType('Amahoro Women\'s Cooperative'), 'organisation');
  assert.equal(guessType('Ministry of Health'), 'organisation');
  assert.equal(guessType('Jean Bosco Habimana'), 'person');
  assert.equal(guessType('Kigali'), 'unknown');
  assert.equal(findCountry('Lakeview Minerals SARL (DRC)').code, 'CD');
  assert.equal(findCountry('based in Côte d\'Ivoire')?.code ?? findCountry('based in Ivory Coast').code, 'CI');
});

test('a pasted list: names, details after separators, "Surname, First names", bullets', () => {
  const c = extractParties(`Vendor list – Q3 2026
1. Kigali Fresh Foods Ltd – Rwanda – TIN 102345678
2. Umucyo Logistics Ltd, Kigali, Rwanda
3. Lakeview Minerals SARL (DRC)
- Jean Bosco Habimana, consultant, born 12 March 1975, Rwanda
- Dr. Amina Okafor – Nigeria – passport A1234567
• HABIMANA, Jean Bosco
Page 1 of 2`);
  assert.deepEqual(names(c), ['Kigali Fresh Foods Ltd', 'Umucyo Logistics Ltd', 'Lakeview Minerals SARL', 'Jean Bosco Habimana', 'Amina Okafor']);
  const kff = c[0];
  assert.equal(kff.entity_type, 'organisation');
  assert.equal(kff.registration_no, '102345678');
  assert.equal(kff.country, 'RW');
  const jb = c.find((x) => x.name === 'Jean Bosco Habimana');
  assert.equal(jb.dob, '1975-03-12');
  assert.equal(jb.role, 'consultant');
  assert.equal(jb.mentions, 2, 'the reversed "HABIMANA, Jean Bosco" is the same person');
  assert.equal(c.find((x) => x.name === 'Amina Okafor').id_number, 'A1234567');
});

test('an e-mail: names in sentences, signature, no greetings or departments', () => {
  const c = extractParties(`Dear Elies,

Following the tender we contracted Kigali Fresh Foods Ltd and Great Lakes Security Services Ltd for the workshop in Musanze. The training will be facilitated by consultant Jean Bosco Habimana and Dr. Amina Okafor from Abuja, Nigeria. Our partner Inzira Civil Society Network will host it.

Kind regards,
Diane Ingabire
Finance and Administration`);
  assert.deepEqual(names(c).sort(), ['Amina Okafor', 'Diane Ingabire', 'Great Lakes Security Services Ltd', 'Inzira Civil Society Network', 'Jean Bosco Habimana', 'Kigali Fresh Foods Ltd']);
  assert.equal(c.find((x) => x.name === 'Amina Okafor').country, 'NG');
  assert.equal(c.find((x) => x.name === 'Kigali Fresh Foods Ltd').country, undefined, 'a country later in the paragraph is not given to an earlier name');
});

test('text that is really a table is recognised', () => {
  assert.deepEqual(looksTabular('Name\tCountry\nA Person\tKenya\nB Person\tUganda'), { delimiter: '\t' });
  assert.deepEqual(looksTabular('Name;Country;TIN\nA Ltd;Kenya;1\nB Ltd;Uganda;2'), { delimiter: ';' });
  assert.equal(looksTabular('Smith, John\nDoe, Jane'), null, 'a comma between surname and first name is not a table');
  assert.equal(looksTabular('Kigali Fresh Foods Ltd\nUmucyo Logistics Ltd'), null);
});

test('reviewed names become rows the normal import matches by itself', () => {
  const t = candidatesToTable([
    { name: 'Kigali Fresh Foods Ltd', entity_type: 'organisation', country: 'RW', registration_no: '102345678', line: 2 },
    { name: 'Jean Bosco Habimana', entity_type: 'person', dob: '1975-03-12', id_number: 'X1', include: true },
    { name: 'Not this one', include: false },
  ], { sourceLabel: 'minutes.pdf' });
  assert.equal(t.rows.length, 2);
  const m = suggestMapping(t.headers);
  for (const f of ['full_name', 'entity_type', 'dob', 'country', 'id_number', 'registration_no', 'role', 'notes']) assert.ok(m[f], `${f} is matched automatically`);
  assert.match(t.rows[0][t.headers.indexOf('Notes')], /minutes\.pdf, line 2/);
});

test('PDF with a table: a two-page supplier register, wrapped cells, repeated header', async () => {
  const d = await readDocument(fs.readFileSync(path.join(FX, 'supplier-register.pdf')), 'supplier-register.pdf');
  assert.equal(d.kind, 'table');
  assert.deepEqual(d.headers, ['No.', 'Supplier name', 'Country', 'TIN', 'Category']);
  assert.equal(d.rows.length, 32);
  assert.deepEqual(d.rows[0], ['1', 'Kigali Fresh Foods Ltd', 'Rwanda', '102345678', 'Catering']);
  assert.equal(d.rows[2][3], 'CD-KIN-55421', 'a value wrapped after a hyphen is joined without a space');
  assert.equal(d.rows[3][1], 'Great Lakes Security Services Limited (formerly Great Lakes Guarding Company)');
  assert.ok(!d.rows.some((r) => r[1] === 'Supplier name'), 'the header repeated on page 2 is skipped');
  assert.equal(d.rows[31][0], '32');
  assert.equal(suggestMapping(d.headers).full_name, 'Supplier name');
  assert.equal(suggestMapping(d.headers).registration_no, 'TIN');
});

test('PDF with running text: meeting minutes', async () => {
  const d = await readDocument(fs.readFileSync(path.join(FX, 'meeting-minutes.pdf')), 'minutes.pdf');
  assert.equal(d.kind, 'text');
  const c = extractParties(d.text);
  assert.deepEqual(names(c).sort(), ['Amahoro Women\'s Cooperative', 'Amina Okafor', 'Diane Ingabire', 'Eric Nshimiyimana', 'Grace Uwase', 'Great Lakes Security Services Ltd', 'Inzira Civil Society Network', 'Jean Bosco Habimana', 'Kigali Fresh Foods Ltd']);
  assert.equal(c.find((x) => x.name === 'Jean Bosco Habimana').dob, '1975-03-12', 'a date wrapped onto the next line is still found');
});

test('a scanned PDF is explained, not silently empty', async () => {
  await assert.rejects(() => readDocument(fs.readFileSync(path.join(FX, 'scanned-register.pdf')), 'scan.pdf'), /no text layer/);
  await assert.rejects(() => readDocument(Buffer.from('%PDF-1.4 broken'), 'broken.pdf'), /could not be read/);
});

async function docx(bodyXml) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${bodyXml}</w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}
const p = (t) => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
const row = (cells) => `<w:tr>${cells.map((c) => `<w:tc>${p(c)}</w:tc>`).join('')}</w:tr>`;

test('Word: the board list table is used; without a table, names are found in the text', async () => {
  const withTable = await docx(`${p('Board of trustees 2026')}<w:tbl>${row(['Name', 'Position', 'Nationality'])}${row(['Grace Uwase', 'Chair', 'Rwanda'])}${row(['Samuel Example Okello', 'Treasurer', 'Uganda'])}</w:tbl>${p('Approved by the general assembly.')}`);
  const a = await readDocument(withTable, 'board.docx');
  assert.equal(a.kind, 'table');
  assert.deepEqual(a.headers, ['Name', 'Position', 'Nationality']);
  assert.deepEqual(a.rows[1], ['Samuel Example Okello', 'Treasurer', 'Uganda']);
  const text = await docx(`${p('Consultants contracted in 2026:')}<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t>Jean Bosco Habimana – Rwanda</w:t></w:r></w:p>${p('We also hired Twiga Office Furniture Ltd &amp; Sons for the office.')}`);
  const b = await readDocument(text, 'letter.docx');
  assert.equal(b.kind, 'text');
  const c = extractParties(b.text);
  assert.ok(names(c).includes('Jean Bosco Habimana'));
  assert.ok(names(c).some((n) => n.startsWith('Twiga Office Furniture Ltd')));
  await assert.rejects(() => readDocument(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3, 4]), 'old.doc'), /save it as \.docx/);
});

test('e-mail files: the header block is skipped and quoted-printable decoded', async () => {
  const eml = 'From: Diane <d@example.org>\r\nTo: e@example.org\r\nSubject: New consultant\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\nWe will contract consultant Jean Bosco Habimana and Kigali Fresh Foods Ltd=\r\n for the event.\r\n';
  const d = await readDocument(Buffer.from(eml), 'mail.eml');
  assert.equal(d.kind, 'text');
  assert.ok(!/Subject:/.test(d.text));
  assert.deepEqual(names(extractParties(d.text)).sort(), ['Jean Bosco Habimana', 'Kigali Fresh Foods Ltd']);
});

test('PDF layout: text runs become lines and cells', () => {
  const lines = layoutLines([
    { s: 'Name', x: 50, y: 700, w: 30, h: 10 }, { s: 'Country', x: 250, y: 700, w: 40, h: 10 },
    { s: 'Kigali', x: 50, y: 680, w: 28, h: 10 }, { s: 'Fresh Foods Ltd', x: 81, y: 680.5, w: 70, h: 10 }, { s: 'Rwanda', x: 250, y: 680, w: 35, h: 10 },
  ]);
  assert.deepEqual(lines.map((l) => l.cells.map((c) => c.s)), [['Name', 'Country'], ['Kigali Fresh Foods Ltd', 'Rwanda']]);
  const t = tableFromPdfPages([{ n: 1, items: [
    { s: 'Name', x: 50, y: 700, w: 30, h: 10 }, { s: 'Country', x: 250, y: 700, w: 40, h: 10 },
    { s: 'Kigali Fresh Foods Ltd', x: 50, y: 680, w: 100, h: 10 }, { s: 'Rwanda', x: 250, y: 680, w: 35, h: 10 },
    { s: 'Umucyo Logistics', x: 50, y: 660, w: 80, h: 10 }, { s: 'Rwanda', x: 250, y: 660, w: 35, h: 10 },
  ] }]);
  assert.deepEqual(t.rows, [['Kigali Fresh Foods Ltd', 'Rwanda'], ['Umucyo Logistics', 'Rwanda']]);
});
