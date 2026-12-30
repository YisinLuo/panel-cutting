'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const order = require('../js/order.js');
const { zipSync, unzipSync } = require('../vendor/fflate/fflate.min.js');

// --- 假的裁板料單（欄位位置和標題照實際匯出的樣子，內容是編的） ---
const HEAD = ['訂單編號', '採購訂單號碼', 'Text76', '數量之總計2', '厚', '數量之總計', '顏色', '數量之總計1', 'Text77', '櫃體編號', '項次', '組 件名稱', '文字47', '長', '長邊', '寬', '短邊', '文字45', '數量', '備註'];
const group = (T, color) => { const r = Array(20).fill(''); if (T) r[4] = T; if (color) r[6] = color; return r; };
const item = (name, color, L, W, T, Q, remark) => { const r = Array(20).fill(''); r[9] = 1; r[10] = 2; r[11] = name; r[12] = color; r[13] = L; r[15] = W; r[17] = T; r[18] = Q; r[19] = remark; return r; };
const totals = (n) => { const r = Array(20).fill(''); r[2] = 99.9; r[3] = n; return r; };
const GRID = [
  ['115/1/2', 1234],
  HEAD,
  totals(15),
  group(18),
  group('', '測試白'),
  item('側板', '測試白', 673, 561, 18, 4, '1-1'),
  group('', '測試灰(六面)'),
  item('門板-外訂', '測試灰(六面)', 796, 596, 18, 1, '1-1 左開 <A&B>'),
  item('抽頭-外訂', '測試灰(六面)', 596, 289, 18, 2, '1-2 KD'),
  item('假門-外訂', '', 500, 300, '', 3, ''),
  item('側封 －外訂', '測試灰(六面)', 700, 60, 18, 4, '1-4'),
  item('層板-外訂', '測試灰(六面)', 700, 300, 18, 1, '1-5'),
];

/** 要跟廠商訂的（不含廠內自己做的） */
const ordered = (rows) => rows.filter((r) => r.group);

test('裁板料單：找出四種外訂料件，其他外訂名稱另外標示', () => {
  const { rows, total } = order.parseOrderSheet(GRID);
  assert.equal(rows.length, 6); // 廠內自己做的也讀進來，給選字用
  assert.deepEqual([rows[0].name, rows[0].group, rows[0].known], ['側板', null, false]);
  const items = ordered(rows);
  assert.deepEqual(total, { expected: 15, actual: 15 });
  assert.deepEqual(items.map((x) => [x.name, x.known]), [
    ['門板-外訂', true],
    ['抽頭-外訂', true],
    ['假門-外訂', true],
    ['側封 －外訂', true], // 全形橫線、多空白也認得
    ['層板-外訂', false],
  ]);
  assert.deepEqual(items[0], { i: 1, group: 'board', name: '門板-外訂', color: '測試灰(六面)', L: 796, edgeL: '', W: 596, edgeW: '', T: 18, Q: 1, remark: '1-1 左開 <A&B>', known: true, mark: false });
  assert.deepEqual(items.map((x) => x.mark), [false, true, false, false, false]); // 備註有 KD 的自動標黃
  // 顏色、厚度空白時用上面群組標題的
  assert.equal(items[2].color, '測試灰(六面)');
  assert.equal(items[2].T, 18);
});

test('裁板料單：玻璃、鋁門各自分類，鋁門上的玻璃不會重複訂', () => {
  const edge = (row, L, W) => { row[14] = L; row[16] = W; return row; };
  const { rows } = order.parseOrderSheet([
    HEAD,
    totals(0),
    edge(item('8mm玻璃', '8mm玻璃', 161, 152, 8, 2, '1-1'), '二光', '二光'),
    edge(item('5MM 灰玻璃', '5mm灰玻', 300, 200, 5, 1, ''), '', '二光'),
    item('5mm無銅鏡', '5mm無銅鏡', 1600, 300, 5, 1, '1-3 KD'),
    item('活動層板', '8mm黑玻', 400, 300, 8, 1, '1-4'), // 名稱沒寫，材質整個是玻璃
    edge(item('鋁門+無銅鏡', '測試銀(鋁)+5mm無銅鏡', 1059, 666, 18, 1, '1-5 左開'), '二光', ''),
    item('鋁門 ＋灰玻', '測試銀（鋁）+5mm灰玻', 739, 496, 18, 2, '1-6'),
    item('門板-外訂', '測試白+5mm玻璃', 700, 300, 18, 1, '1-7'),
    item('15mm玻璃', '15mm玻璃', 500, 400, 15, 1, '1-8'), // 不是指定的厚度
    item('木框門', '測試白+5mm玻璃', 500, 400, 18, 1, '1-9'),
    item('鋁框', '測試銀', 500, 20, 18, 1, '1-10'),
    item('線板-18mm', '鏡面白', 2400, 80, 18, 1, '1-11'), // 廠內自己做的不列
    edge(item('背板-8mm', '測試白', 709, 973, 8, 1, '1-12 內KD=2'), '2P', '2A'),
  ]);
  const last = rows.at(-1);
  assert.deepEqual([last.remark, last.edgeL, last.edgeW], ['1-12 內KD=2', '2P', '2A']);
  assert.equal(order.remarkOf(last), '1-12 內KD=2 長邊2P.短邊2A'); // 訂購單沒有長邊、短邊欄時接在備註後面
  assert.equal(order.remarkOf(last, { edgeL: 5, edgeW: 7 }), '1-12 內KD=2');
  assert.deepEqual(order.search(rows, '短邊2a'), [last]);
  assert.ok(rows.every((x) => !x.mark)); // 不是外訂的，備註有 KD 也不自動標黃
  assert.deepEqual(ordered(rows).map((x) => [x.name, x.group, x.known, order.remarkOf(x)]), [
    ['8mm玻璃', 'glass', true, '1-1 長邊二光.短邊二光'],
    ['5MM 灰玻璃', 'glass', true, '短邊二光'],
    ['5mm無銅鏡', 'glass', true, '1-3 KD'],
    ['活動層板', 'glass', true, '1-4'],
    ['鋁門+無銅鏡', 'alu', true, '1-5 左開 長邊二光'],
    ['鋁門 ＋灰玻', 'alu', true, '1-6'],
    ['門板-外訂', 'board', true, '1-7'],
    ['15mm玻璃', 'glass', false, '1-8'],
    ['木框門', 'glass', false, '1-9'],
    ['鋁框', 'alu', false, '1-10'],
  ]);
});

test('選字：每種名稱一個字，也可以找顏色和備註', () => {
  const { rows } = order.parseOrderSheet([...GRID, item('側 板', '測試黑', 100, 50, 18, 2, '2-1 kd')]);
  assert.deepEqual(order.wordList(rows).map((w) => [w.word, w.rows.map((r) => r.i)]), [
    ['側板', [0, 6]], // 空白不同也算同一種
    ['門板-外訂', [1]], ['抽頭-外訂', [2]], ['假門-外訂', [3]], ['側封 －外訂', [4]], ['層板-外訂', [5]],
  ]);
  const hit = (w) => order.search(rows, w).map((r) => r.i);
  assert.deepEqual(hit('ＫＤ'), [2, 6]); // 全形、大小寫都可以
  assert.deepEqual(hit('側'), [0, 4, 6]);
  assert.deepEqual(hit('測試白'), [0]);
  assert.deepEqual(hit(' '), []);
  assert.deepEqual(hit('沒有的字'), []);
});

test('附註：照標黃的料件寫片數和種類', () => {
  const items = ordered(order.parseOrderSheet(GRID).rows);
  assert.equal(order.markNote(items), '這兩片抽頭,請幫忙於外包裝上標註.或單獨包裝.因回廠還要加工.謝謝!');
  assert.match(order.markNote(items.map((x) => ({ ...x, mark: true }))), /^這11片門板、抽頭、假門、側封、層板,/);
  assert.equal(order.markNote(items.map((x) => ({ ...x, mark: false }))), '');
});

test('不是裁板料單就回傳 null', () => {
  assert.equal(order.parseOrderSheet([['a', 'b'], [1, 2]]), null);
  assert.equal(order.parseOrderSheet([]), null);
});

// --- 假的廠商空白格式：3 列空格、合併儲存格、列印範圍、日期格式 ---
const enc = (s) => new TextEncoder().encode(s);
const dec = (u) => new TextDecoder().decode(u);
const STRINGS = ['致：甲廠', '訂購日期:', ' 單號：', '高', '寬', '厚度', '片數', '備註', '共', '片', '交貨日期：', '舊資料'];
function makeForm({ dateStyle = 4, filled = false, noteColor = '<color theme="1"/>', noteItalic = '', noteSize = 18, noteRow = 11 } = {}) {
  const s = (ref, i, st = 0) => `<c r="${ref}" s="${st}" t="s"><v>${i}</v></c>`;
  const slot = (r) => `<row r="${r}" spans="2:8" ht="22" customHeight="1">${['B', 'C', 'D', 'E', 'F', 'G', 'H'].map((c) => (filled && c === 'B' ? s(`B${r}`, 11, 1) : `<c r="${c}${r}" s="${c === 'H' ? 2 : 1}"/>`)).join('')}</row>`;
  return {
    '[Content_Types].xml': enc('<Types><Override PartName="/xl/calcChain.xml" ContentType="x"/><Override PartName="/xl/styles.xml" ContentType="y"/></Types>'),
    'xl/workbook.xml': enc('<workbook><sheets><sheet name="工作表1" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">工作表1!$A$1:$I$12</definedName></definedNames></workbook>'),
    'xl/_rels/workbook.xml.rels': enc('<Relationships><Relationship Id="rId1" Type="a" Target="worksheets/sheet1.xml"/><Relationship Id="rId5" Type="b" Target="calcChain.xml"/></Relationships>'),
    'xl/calcChain.xml': enc('<calcChain><c r="G8" i="1"/></calcChain>'),
    'xl/sharedStrings.xml': enc(`<sst count="12" uniqueCount="12">${STRINGS.map((x) => `<si><t xml:space="preserve">${x}</t></si>`).join('')}</sst>`),
    'xl/styles.xml': enc(`<styleSheet><numFmts count="1"><numFmt numFmtId="176" formatCode="[$-404]e&quot;年&quot;m&quot;月&quot;d&quot;日&quot;;@"/></numFmts><fonts count="2" x14ac:knownFonts="1"><font><sz val="12"/><name val="甲字型"/></font><font><b/>${noteItalic}<sz val="${noteSize}"/>${noteColor}<name val="甲字型"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><cellXfs count="5"><xf numFmtId="0" fillId="0"/><xf numFmtId="0" fillId="0" borderId="5"><alignment horizontal="left"/></xf><xf numFmtId="0" fillId="0" borderId="6"/><xf numFmtId="0" fontId="1" fillId="0"/><xf numFmtId="176" fillId="0"/></cellXfs></styleSheet>`),
    'xl/worksheets/sheet1.xml': enc(
      `<worksheet><dimension ref="B1:H12"/><sheetData><row r="1">${s('B1', 0)}</row><row r="2">${s('F2', 1)}<c r="G2"/><c r="H2" s="${dateStyle}"/></row><row r="3">${s('B3', 2)}<c r="C3"/></row>` +
        `<row r="4">${s('D4', 3)}${s('E4', 4)}${s('F4', 5)}${s('G4', 6)}${s('H4', 7)}</row>${slot(5)}${slot(6)}${slot(7)}` +
        `<row r="8">${s('F8', 8)}<c r="G8" s="1"><f>SUM(G5:G7)</f><v>0</v></c>${s('H8', 9)}</row><row r="9" ht="8"/><row r="10">${s('H10', 10)}</row>${noteRow === 11 ? '<row r="11"><c r="C11" s="3"/></row>' : `<row r="${noteRow}" ht="25.5"><c r="B${noteRow}" s="3"/></row>`}</sheetData>` +
        '<mergeCells count="3"><mergeCell ref="B3:H3"/><mergeCell ref="F2:G2"/><mergeCell ref="B8:E8"/></mergeCells><pageMargins left="0.2"/></worksheet>'
    ),
  };
}

/** 讀回某一格：{ v, s, f } */
function cell(files, ref) {
  const xml = dec(files['xl/worksheets/sheet1.xml']);
  const m = new RegExp(`<c r="${ref}"([^>]*?)(?:/>|>(.*?)</c>)`).exec(xml);
  if (!m) return null;
  const v = (/<v>(.*?)<\/v>/.exec(m[2] || '') || [])[1];
  const strings = [...dec(files['xl/sharedStrings.xml']).matchAll(/<t [^>]*>(.*?)<\/t>/g)].map((x) => x[1]);
  return { v: / t="s"/.test(m[1]) ? strings[v] : v, s: (/ s="(\d+)"/.exec(m[1]) || [])[1], f: (/<f>(.*?)<\/f>/.exec(m[2] || '') || [])[1] };
}

/** 某一格實際用的樣式 */
function styleOf(files, ref) {
  const block = dec(files['xl/styles.xml']).match(/<cellXfs count="(\d+)">(.*?)<\/cellXfs>/);
  const xfs = [...block[2].matchAll(/<xf [^>]*?(?:\/>|>.*?<\/xf>)/g)].map((m) => m[0]);
  assert.equal(xfs.length, Number(block[1]));
  return xfs[cell(files, ref).s];
}

const ITEMS = ordered(order.parseOrderSheet(GRID).rows);
const DATA = { orderNo: '12A34', date: { y: 2026, m: 12, d: 22 }, note: '', items: ITEMS.slice(0, 2) };

test('訂購單：欄位填對位置，列數夠就不動版面', () => {
  const out = order.fillForm(makeForm(), DATA);
  assert.equal(cell(out, 'B3').v, ' 單號：12A34');
  assert.equal(cell(out, 'H2').v, '46378'); // 2026/12/22 的 Excel 日期序號
  assert.deepEqual(['B5', 'C5', 'D5', 'E5', 'F5', 'G5', 'H5'].map((r) => cell(out, r).v), ['門板-外訂', '測試灰(六面)', '796', '596', '18', '1', '1-1 左開 &lt;A&amp;B&gt;']);
  assert.equal(cell(out, 'H5').s, '2'); // 框線樣式留著
  assert.deepEqual(cell(out, 'G8'), { v: '3', s: '1', f: 'SUM(G5:G7)' });
  assert.equal(cell(out, 'B7').v, undefined);
  assert.ok(!out['xl/calcChain.xml']);
  assert.ok(!/calcChain/.test(dec(out['[Content_Types].xml']) + dec(out['xl/_rels/workbook.xml.rels'])));
  // 空的附註不會動到預留格
  assert.equal(cell(out, 'C11').v, undefined);
});

test('訂購單：料件比空格多就加列，加總、合併格、列印範圍一起往下移', () => {
  const src = makeForm();
  const before = dec(src['xl/worksheets/sheet1.xml']);
  const out = order.fillForm(src, { ...DATA, items: ITEMS, note: '這兩片請另外包' });
  assert.equal(dec(src['xl/worksheets/sheet1.xml']), before); // 原本的格式沒被改到
  const xml = dec(out['xl/worksheets/sheet1.xml']);
  assert.equal(cell(out, 'B9').v, '層板-外訂');
  assert.equal(cell(out, 'H9').s, '2');
  assert.match(xml, /<row r="9" spans="2:8" ht="22" customHeight="1">/);
  assert.deepEqual(cell(out, 'G10'), { v: '11', s: '1', f: 'SUM(G5:G9)' });
  assert.match(xml, /<mergeCell ref="B3:H3"\/><mergeCell ref="F2:G2"\/><mergeCell ref="B10:E10"\/><mergeCell ref="C13:H13"\/><\/mergeCells>/);
  assert.match(xml, /<mergeCells count="4">/);
  assert.match(dec(out['xl/workbook.xml']), /\$A\$1:\$I\$14</);
  assert.equal(cell(out, 'H12').v, '交貨日期：');
  // 附註：字型照預留格但改紅色斜體，合併到表格右緣並自動縮小
  assert.equal(cell(out, 'C13').v, '這兩片請另外包');
  assert.equal(styleOf(out, 'C13'), '<xf numFmtId="0" fontId="2" fillId="0" applyFont="1" applyAlignment="1"><alignment shrinkToFit="1"/></xf>');
  const nums = [...xml.matchAll(/<row r="(\d+)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(nums, [...new Set(nums)].sort((a, b) => a - b)); // 列號遞增不重複
});

test('訂購單：附註一律 14 級紅色粗斜體，字體名稱照原本的', () => {
  const fonts = (files) => dec(files['xl/styles.xml']).match(/<fonts .*?<\/fonts>/)[0];
  const red = '<font><b/><i/><sz val="14"/><color rgb="FFFF0000"/><name val="甲字型"/></font>';
  for (const opt of [{}, { noteColor: '' }, { noteColor: '<color rgb="FFFF0000"/>' }, { noteItalic: '<i/>' }, { noteColor: '<color rgb="FFFF0000"/>', noteItalic: '<i/>' }]) {
    const got = fonts(order.fillForm(makeForm(opt), { ...DATA, note: '這兩片請另外包' }));
    assert.match(got, /^<fonts count="3" x14ac:knownFonts="1">/);
    assert.ok(got.endsWith(`${red}</fonts>`), got);
  }
  // 原本就一樣的不重複加
  const src = makeForm({ noteColor: '<color rgb="FFFF0000"/>', noteItalic: '<i/>', noteSize: 14 });
  const out = order.fillForm(src, { ...DATA, note: '這兩片請另外包' });
  assert.equal(fonts(out), fonts(src));
  assert.match(styleOf(out, 'C11'), /fontId="1"/);
});

test('訂購單：從標黃的那一列畫箭頭指到附註', () => {
  const marked = [ITEMS[0], { ...ITEMS[1], mark: true }];
  const note = '這兩片請另外包';
  const SHEET = 'xl/worksheets/sheet1.xml';
  const RELS = 'xl/worksheets/_rels/sheet1.xml.rels';
  const spots = (xml) => [...xml.matchAll(/<xdr:col>(\d+)<\/xdr:col><xdr:colOff>\d+<\/xdr:colOff><xdr:row>(\d+)</g)].map((m) => [Number(m[1]), Number(m[2])]);

  const out = order.fillForm(makeForm(), { ...DATA, items: marked, note });
  assert.deepEqual(spots(dec(out['xl/drawings/drawing1.xml'])), [[1, 5], [2, 10]]); // B6 → C11
  assert.match(dec(out[RELS]), /Id="rId1" Type="[^"]*\/drawing" Target="\.\.\/drawings\/drawing1\.xml"/);
  assert.match(dec(out['[Content_Types].xml']), /drawing1\.xml/);
  assert.ok(!/calcChain/.test(dec(out['[Content_Types].xml'])));
  assert.match(dec(out[SHEET]), /<pageMargins left="0.2"\/><drawing [^>]*r:id="rId1"\/><\/worksheet>$/);

  // 加列以後，箭頭跟著附註往下
  const more = order.fillForm(makeForm(), { ...DATA, items: [...marked, ...ITEMS.slice(2)].map((x, i) => ({ ...x, mark: i < 2 })), note });
  assert.deepEqual(spots(dec(more['xl/drawings/drawing1.xml'])), [[1, 5], [2, 12]]);

  // 沒有標黃或沒有附註就不畫
  for (const d of [{ items: marked.map((x) => ({ ...x, mark: false })), note }, { items: marked, note: '' }]) {
    const none = order.fillForm(makeForm(), { ...DATA, ...d });
    assert.ok(!/<drawing/.test(dec(none[SHEET])) && !none['xl/drawings/drawing1.xml']);
  }

  // <drawing> 要排在 tableParts、extLst 前面；別的標籤裡面的 extLst 不算
  const src = makeForm();
  src[SHEET] = enc(dec(src[SHEET]).replace('</worksheet>', '<x><extLst/></x><tableParts/><extLst/></worksheet>'));
  assert.match(dec(order.fillForm(src, { ...DATA, items: marked, note })[SHEET]), /<\/x><drawing [^>]*\/><tableParts\/>/);

  // 格式裡本來就有圖（例如商標）：加在同一張圖層，原本的圖留著
  const logo = makeForm();
  logo[SHEET] = enc(dec(logo[SHEET]).replace('</worksheet>', '<drawing r:id="rId7"/></worksheet>'));
  logo[RELS] = enc('<Relationships><Relationship Id="rId7" Type="x/drawing" Target="../drawings/drawing3.xml"/></Relationships>');
  logo['xl/drawings/drawing3.xml'] = enc('<xdr:wsDr><xdr:pic><xdr:cNvPr id="4" name="商標"/></xdr:pic></xdr:wsDr>');
  const both = order.fillForm(logo, { ...DATA, items: marked, note });
  assert.match(dec(both['xl/drawings/drawing3.xml']), /name="商標".*<xdr:cNvPr id="5" name="附註箭頭"\/>.*<\/xdr:wsDr>$/);
  assert.equal([...dec(both[SHEET]).matchAll(/<drawing/g)].length, 1);
  assert.ok(!both['xl/drawings/drawing1.xml']);
});

test('訂購單：格式預留的附註格在別的地方，也放到「交貨日期」下一列', () => {
  const note = '這兩片請另外包';
  const out = order.fillForm(makeForm({ noteRow: 14 }), { ...DATA, note, items: [{ ...ITEMS[0], mark: true }] });
  const xml = dec(out['xl/worksheets/sheet1.xml']);
  assert.equal(cell(out, 'C11').v, note);
  assert.equal(cell(out, 'B14').v, undefined);
  assert.match(styleOf(out, 'C11'), /shrinkToFit="1"/);
  assert.match(xml, /<row(?=[^>]* r="11")(?=[^>]* ht="19.5")(?=[^>]* customHeight="1")[^>]*>/); // 列高放得下 14 級字
  assert.match(xml, /<mergeCell ref="C11:H11"\/>/);
  assert.match(dec(out['xl/drawings/drawing1.xml']), /<xdr:to><xdr:col>2<\/xdr:col><xdr:colOff>\d+<\/xdr:colOff><xdr:row>10</);

  // 下一列已經有別的字，就用預留的格子，不蓋掉原本的
  const src = makeForm({ noteRow: 14 });
  src['xl/worksheets/sheet1.xml'] = enc(dec(src['xl/worksheets/sheet1.xml']).replace('<row r="14"', '<row r="11"><c r="D11" t="s"><v>11</v></c></row>$&'));
  const kept = order.fillForm(src, { ...DATA, note });
  assert.equal(cell(kept, 'D11').v, '舊資料');
  assert.equal(cell(kept, 'B14').v, note);
});

test('訂購單：標黃的那一列換底色，框線和對齊不變', () => {
  const out = order.fillForm(makeForm(), { ...DATA, items: [ITEMS[0], { ...ITEMS[1], mark: true }] });
  assert.match(dec(out['xl/styles.xml']), /<fills count="3">/);
  assert.equal(cell(out, 'B5').s, '1');
  assert.equal(styleOf(out, 'B6'), '<xf numFmtId="0" fillId="2" borderId="5" applyFill="1"><alignment horizontal="left"/></xf>');
  assert.equal(styleOf(out, 'H6'), '<xf numFmtId="0" fillId="2" borderId="6" applyFill="1"/>');
});

test('訂購單：字比欄位寬就自動縮小，放得下的不動', () => {
  const SHEET = 'xl/worksheets/sheet1.xml';
  const src = makeForm();
  src[SHEET] = enc(dec(src[SHEET]).replace('<sheetData>', '<cols><col min="2" max="3" width="13" customWidth="1"/><col min="8" max="8" width="30" customWidth="1"/></cols><sheetData>'));
  const long = { ...ITEMS[0], color: 'A1183(測)很長的顏色名稱', remark: '1-1 這是一段很長很長很長的備註放不下 長邊2P.短邊2P' };
  const out = order.fillForm(src, { ...DATA, items: [long, { ...ITEMS[0], mark: true }, { ...long, mark: true }] });
  assert.doesNotMatch(styleOf(out, 'B5'), /shrink/); // 「門板-外訂」放得下
  assert.equal(styleOf(out, 'C5'), '<xf numFmtId="0" fillId="0" borderId="5" applyAlignment="1"><alignment horizontal="left" shrinkToFit="1"/></xf>');
  assert.match(styleOf(out, 'H5'), /borderId="6".*shrinkToFit="1"/);
  assert.match(styleOf(out, 'C7'), /fillId="2".*shrinkToFit="1"/); // 標黃的一樣會縮小
  assert.doesNotMatch(styleOf(out, 'H6'), /shrink/);
});

test('訂購單：日期格沒有設日期格式時，直接寫成民國年文字', () => {
  const out = order.fillForm(makeForm({ dateStyle: 0 }), DATA);
  assert.equal(cell(out, 'F2').v, '訂購日期: 115年12月22日');
  assert.equal(cell(out, 'H2').v, undefined);
});

test('臨時廠商：借用別家的格式，抬頭換掉、寫給原本那家的字拿掉', () => {
  const SHEET = 'xl/worksheets/sheet1.xml';
  // 甲廠的格式：有電話、傳真，表格下面印著寫給甲廠的話
  const src = makeForm();
  const text = (ref, v) => `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
  src[SHEET] = enc(dec(src[SHEET])
    .replace('<row r="2">', `<row r="2">${text('B2', 'T：02-111')}`)
    .replace('<row r="9" ht="8"/>', `<row r="9" ht="8">${text('E9', '幫忙鑽孔謝謝')}</row>`));
  const to = { name: '乙廠 <A&B>', tel: '', fax: '03-222' };
  const out = order.fillForm(src, { ...DATA, orderNo: '', to, items: ITEMS });
  assert.equal(cell(out, 'B1').v, '致：乙廠 &lt;A&amp;B&gt;');
  assert.equal(cell(out, 'B2').v, 'T：'); // 沒填就留空白，印出來再寫
  assert.equal(cell(out, 'B3').v, ' 單號：');
  assert.equal(cell(out, 'E11').v, undefined); // 加了兩列，還是有清掉
  assert.equal(cell(out, 'H12').v, '交貨日期：');
  assert.doesNotMatch(dec(out[SHEET]), /幫忙鑽孔|02-111/);
  assert.match(dec(order.fillForm(src, DATA)[SHEET]), /幫忙鑽孔/); // 原本那家的訂購單照舊
  // 有好幾份格式時挑最乾淨的
  assert.equal(order.plainest([src, makeForm()]), 1);
  assert.equal(order.plainest([makeForm(), src]), 0);
  assert.equal(order.plainest([]), -1);
});

test('才數小計：寫在「共 ○ 片」旁邊，用公式算', () => {
  assert.equal(order.cai([{ L: 300, W: 300, Q: 2 }, { L: 600, W: 150, Q: 3 }]), 5);
  const items = ITEMS.map((x) => ({ ...x }));
  const out = order.fillForm(makeForm(), { ...DATA, items, cai: true }); // 5 筆，加了兩列
  const got = cell(out, 'H10');
  assert.equal(got.v, `片　　才數小計 ${(items.reduce((n, x) => n + x.L * x.W * x.Q, 0) / 90000).toFixed(2)}`);
  assert.equal(got.f, '&quot;片　　才數小計 &quot;&amp;TEXT(SUMPRODUCT(D5:D9,E5:E9,G5:G9)/90000,&quot;0.00&quot;)');
  assert.match(dec(out['xl/worksheets/sheet1.xml']), /<c r="H10"[^>]* t="str">/);
  assert.equal(cell(order.fillForm(makeForm(), DATA), 'H8').v, '片'); // 沒要就不加
});

// --- 假的「抬頭空白、有長邊短邊材數欄」格式：B 名稱、C 顏色、D 高、E 長邊、F 寬、G 短邊、H 厚度、I 片數、J 備註、K 材數 ---
function makeWideForm() {
  const src = makeForm();
  const strings = ['From：自家公司', ' T：02-000', ' F：02-001', '訂購日期: 115年1月1日', '單號：', '高', '長邊', '寬', '短邊', '厚度', '片數', '備註', '材數', '共', '片', '交貨日期：'];
  const s = (ref, i) => `<c r="${ref}" s="1" t="s"><v>${i}</v></c>`;
  const slot = (r) => `<row r="${r}">${[...'BCDEFGHIJK'].map((c) => `<c r="${c}${r}" s="${c === 'K' ? 2 : 1}"/>`).join('')}</row>`;
  src['xl/sharedStrings.xml'] = enc(`<sst count="16" uniqueCount="16">${strings.map((x) => `<si><t xml:space="preserve">${x}</t></si>`).join('')}</sst>`);
  src['xl/workbook.xml'] = enc(dec(src['xl/workbook.xml']).replace('$I$12', '$L$12'));
  src['xl/worksheets/sheet1.xml'] = enc(
    `<worksheet><dimension ref="B1:K10"/><sheetData><row r="1"><c r="B1" s="1"/>${s('H1', 0)}</row><row r="2"><c r="B2" s="1"/>${s('J2', 1)}</row><row r="3"><c r="B3" s="1"/>${s('J3', 2)}${s('K3', 3)}</row><row r="4">${s('B4', 4)}</row>` +
      `<row r="5">${[...'DEFGHIJK'].map((c, i) => s(`${c}5`, 5 + i)).join('')}</row>${slot(6)}${slot(7)}${slot(8)}<row r="9">${s('H9', 13)}<c r="I9" s="1"><f>SUM(I6:I8)</f><v>0</v></c>${s('J9', 14)}<c r="K9" s="2"/></row><row r="10">${s('J10', 15)}</row></sheetData>` +
      '<mergeCells count="1"><mergeCell ref="B4:K4"/></mergeCells><pageMargins left="0.2"/><pageSetup paperSize="9" orientation="portrait"/></worksheet>'
  );
  return src;
}

test('有長邊、短邊、材數欄的格式：各填各的欄位，不寫在備註', () => {
  const SHEET = 'xl/worksheets/sheet1.xml';
  const items = [
    { name: '側板', color: '測試白', L: 600, edgeL: '2P', W: 300, edgeW: '1A', T: 18, Q: 2, remark: '1-1', mark: true },
    { name: '8mm玻璃', color: '8mm玻璃', L: 300, edgeL: '二光', W: 100, edgeW: '', T: 8, Q: 1, remark: '' },
  ];
  const data = { ...DATA, items, cai: true, to: { name: '', tel: '', fax: '' } };
  const out = order.fillForm(makeWideForm(), data);
  assert.deepEqual([...'BCDEFGHIJK'].map((c) => cell(out, `${c}6`).v), ['側板', '測試白', '600', '2P', '300', '1A', '18', '2', '1-1', '4']);
  assert.deepEqual(['E7', 'G7', 'J7'].map((r) => cell(out, r).v), ['二光', undefined, undefined]);
  assert.equal(cell(out, 'K6').f, 'IF(I6=&quot;&quot;,&quot;&quot;,D6*F6*I6/90000)');
  assert.deepEqual([cell(out, 'K8').f, cell(out, 'K8').v], ['IF(I8=&quot;&quot;,&quot;&quot;,D8*F8*I8/90000)', '']); // 空的列之後自己填也會算
  assert.equal(cell(out, 'K9').f, 'SUM(K6:K8)');
  assert.equal(Number(cell(out, 'K9').v).toFixed(2), '4.33');
  assert.equal(cell(out, 'J9').v, '片'); // 有材數欄，小計不用再寫在旁邊
  assert.equal(styleOf(out, 'K9'), '<xf numFmtId="2" fillId="0" borderId="6" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right"/></xf>'); // 兩位小數、靠右，框線留著
  assert.match(styleOf(out, 'K6'), /fillId="2"/); // 標黃一路到材數欄
  // 原本印在日期格裡的舊日期會換掉；抬頭沒填就照樣空著
  assert.equal(cell(out, 'K3').v, '訂購日期: 115年12月22日');
  assert.deepEqual(['B1', 'B2', 'B3'].map((r) => cell(out, r).v), [undefined, undefined, undefined]);
  assert.match(dec(out[SHEET]), /^<worksheet><sheetPr><pageSetUpPr fitToPage="1"\/><\/sheetPr><dimension.*<pageSetup paperSize="9" orientation="portrait" fitToHeight="0"\/><\/worksheet>$/);

  const named = order.fillForm(makeWideForm(), { ...data, to: { name: '乙廠', tel: '03-1', fax: '' }, items: [...items, ...items] }); // 加一列
  assert.deepEqual(['B1', 'B2', 'B3', 'H1', 'J2'].map((r) => cell(named, r).v), ['致：乙廠', 'T：03-1', undefined, 'From：自家公司', ' T：02-000']);
  assert.equal(cell(named, 'K10').f, 'SUM(K6:K9)');
  assert.equal(cell(named, 'K9').f, 'IF(I9=&quot;&quot;,&quot;&quot;,D9*F9*I9/90000)');

  const { vendor, cols } = order.readForm(makeWideForm());
  assert.deepEqual([vendor, cols.edgeL, cols.edgeW, cols.cai], ['', 5, 7, 11]);
  // 自己設過縮放的不改
  const scaled = makeWideForm();
  scaled[SHEET] = enc(dec(scaled[SHEET]).replace('<pageSetup ', '<pageSetup scale="80" '));
  assert.doesNotMatch(dec(order.fillForm(scaled, data)[SHEET]), /fitToPage/);
  // 這種格式也有自己的字，不會被當成別家的拿掉
  assert.equal(cell(out, 'J10').v, '交貨日期：');
});

test('別張工作表的舊資料會拿掉，空白的工作表留著', () => {
  const src = makeForm();
  const sheet = (n, rid) => `<sheet name="工作表${n}" sheetId="${n}" r:id="${rid}"/>`;
  const name = (id, ref) => `<definedName name="_xlnm.Print_Area" localSheetId="${id}">${ref}</definedName>`;
  // 順序：舊資料、訂購單、空白、另一張舊資料
  src['xl/workbook.xml'] = enc(`<workbook><bookViews><workbookView activeTab="3" xWindow="1"/></bookViews><sheets>${sheet(2, 'rId2')}${sheet(1, 'rId1')}${sheet(3, 'rId3')}${sheet(4, 'rId4')}</sheets><definedNames>${name(0, '工作表2!$A$1')}${name(1, '工作表1!$A$1:$I$12')}${name(2, '工作表3!$A$1')}</definedNames></workbook>`);
  src['xl/_rels/workbook.xml.rels'] = enc(`<Relationships>${[1, 2, 3, 4].map((n) => `<Relationship Id="rId${n}" Type="a" Target="worksheets/sheet${n}.xml"/>`).join('')}</Relationships>`);
  src['[Content_Types].xml'] = enc(`<Types>${[1, 2, 3, 4].map((n) => `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="s"/>`).join('')}</Types>`);
  const old = '<worksheet><sheetData><row r="1"><c r="A1"><v>886</v></c></row></sheetData></worksheet>';
  src['xl/worksheets/sheet2.xml'] = enc(old);
  src['xl/worksheets/sheet3.xml'] = enc('<worksheet><sheetData/></worksheet>');
  src['xl/worksheets/sheet4.xml'] = enc(old);
  assert.deepEqual(order.readForm(src).leftovers.map((x) => x.name), ['工作表2', '工作表4']);

  const out = order.fillForm(src, { ...DATA, items: ITEMS });
  const wb = dec(out['xl/workbook.xml']);
  assert.deepEqual([...wb.matchAll(/<sheet name="(.*?)"/g)].map((m) => m[1]), ['工作表1', '工作表3']);
  assert.match(wb, /<definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">工作表1!\$A\$1:\$I\$14<\/definedName><definedName name="_xlnm.Print_Area" localSheetId="1">工作表3!/);
  assert.match(wb, /<workbookView xWindow="1"\/>/);
  for (const k of ['xl/_rels/workbook.xml.rels', '[Content_Types].xml']) assert.deepEqual([...dec(out[k]).matchAll(/sheet(\d)\.xml/g)].map((m) => m[1]), ['1', '3'], k);
  assert.ok(!out['xl/worksheets/sheet2.xml'] && !out['xl/worksheets/sheet4.xml'] && out['xl/worksheets/sheet3.xml']);
  assert.equal(cell(out, 'B5').v, '門板-外訂');
  assert.ok(src['xl/worksheets/sheet2.xml']); // 記住的格式沒被改到
});

test('空白格式：已經有資料的、不相干的檔案會擋下來', () => {
  assert.equal(order.readForm(makeForm()).vendor, '甲廠');
  assert.throws(() => order.readForm(makeForm({ filled: true })), /已經有料件資料/);
  assert.throws(() => order.readForm({}), /不是廠商的訂購單格式/);
});

test('壓縮再解開內容一致', () => {
  const out = order.fillForm(makeForm(), DATA);
  assert.equal(cell(unzipSync(zipSync(out)), 'B3').v, ' 單號：12A34');
});

test('廠商名稱與檔名', () => {
  assert.equal(order.vendorName('甲廠--空白檔案格式 .xlsx', { vendor: '乙廠' }), '甲廠');
  assert.equal(order.vendorName('空白.xlsx', { vendor: '乙廠' }), '乙廠');
  const v = { vendor: '甲廠', date: { y: 2026, m: 1, d: 2 }, project: '幸福家園', orderNo: '12A34' };
  assert.equal(order.orderFileName(v), '甲廠20260102-幸福家園 12A34.xlsx');
  assert.equal(order.orderFileName({ ...v, project: '' }), '甲廠20260102-12A34.xlsx');
  assert.equal(order.orderFileName({ ...v, orderNo: 'A/1' }), '甲廠20260102-幸福家園 A_1.xlsx');
});
