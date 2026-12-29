/*
 * 外訂單核心邏輯（瀏覽器與 Node 共用）
 *  1. parseOrderSheet：從「裁板料單」Excel 的儲存格找出外訂的料件
 *  2. readForm：看懂廠商的空白訂購單（.xlsx 解壓後的檔案）
 *  3. fillForm：把料件填進空白訂購單，列數不夠就加列
 *
 * 訂購單直接改 .xlsx 裡的 XML，不經過 Excel 函式庫重寫，字型、框線、列印設定才會跟原檔一樣。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelOrder = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // 媽媽指定的四種（2026-12-29）。其他名稱裡有「外訂」的會列出來，但預設不勾
  const KINDS = ['抽頭-外訂', '門板-外訂', '假門-外訂', '側封-外訂'];

  /** 比對用：全形轉半形、拿掉所有空白 */
  const norm = (v) => String(v == null ? '' : v).normalize('NFKC').replace(/\s+/g, '');
  const toNum = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));

  // ---------------------------------------------------------------------------
  // 1. 裁板料單
  // ---------------------------------------------------------------------------

  /**
   * grid：工作表的二維陣列（一列一個陣列）
   * 回傳 { items, total: { expected, actual } }；不是裁板料單就回傳 null
   * items: [{ name, color, L, W, T, Q, remark, known, mark }]
   *   known = 是不是指定的四種；mark = 備註有 KD，要標黃色（媽媽 2026-12-29 確認）
   */
  function parseOrderSheet(grid) {
    const h = grid.findIndex((r) => {
      const c = r.map(norm);
      return c.some((v) => /件名稱$/.test(v)) && c.includes('長') && c.includes('寬') && c.includes('數量');
    });
    if (h < 0) return null;

    const head = grid[h].map(norm);
    const at = (label) => head.indexOf(label);
    const cName = head.findIndex((v) => /件名稱$/.test(v));
    const cL = at('長');
    const cW = at('寬');
    const cQ = at('數量');
    const cRemark = at('備註');
    // 顏色、厚度這兩欄的標題是「文字47」「文字45」這種系統名稱，只能靠位置認
    const cColor = cName + 1 < cL ? cName + 1 : -1;
    const cT = cQ - 1 > cW ? cQ - 1 : -1;
    const cGroupT = at('厚');
    const cGroupColor = at('顏色');
    const cTotal = at('數量之總計2');

    const items = [];
    let groupT = null;
    let groupColor = '';
    let expected = null;
    let actual = 0;
    for (const r of grid.slice(h + 1)) {
      const cell = (c) => (c < 0 || r[c] == null ? '' : r[c]);
      if (expected == null) expected = toNum(cell(cTotal));
      const name = String(cell(cName)).trim();
      if (!name) {
        if (toNum(cell(cGroupT)) != null) groupT = toNum(cell(cGroupT));
        if (String(cell(cGroupColor)).trim()) groupColor = String(cell(cGroupColor)).trim();
        continue;
      }
      const Q = toNum(cell(cQ)) || 0;
      actual += Q;
      const key = norm(name);
      if (!key.includes('外訂')) continue;
      items.push({
        name,
        color: String(cell(cColor)).trim() || groupColor,
        L: toNum(cell(cL)),
        W: toNum(cell(cW)),
        T: toNum(cell(cT)) != null ? toNum(cell(cT)) : groupT,
        Q,
        remark: String(cell(cRemark)).trim(),
        known: KINDS.some((k) => key.includes(k)),
        mark: /KD/i.test(norm(cell(cRemark))),
      });
    }
    return { items, total: { expected, actual } };
  }

  /** 標黃色的料件要請廠商另外包裝；片數、種類照標黃的那幾筆寫，沒有就空白 */
  function markNote(items) {
    const list = items.filter((it) => it.mark);
    const n = list.reduce((sum, it) => sum + it.Q, 0);
    if (!n) return '';
    const count = ['', '一', '兩', '三', '四', '五', '六', '七', '八', '九', '十'][n] || n;
    const kinds = [...new Set(list.map((it) => it.name.normalize('NFKC').replace(/[\s-]*外訂.*$/, '')))].join('、');
    return `這${count}片${kinds},請幫忙於外包裝上標註.或單獨包裝.因回廠還要加工.謝謝!`;
  }

  // ---------------------------------------------------------------------------
  // 2. 空白訂購單
  // ---------------------------------------------------------------------------
  const decode = (u8) => new TextDecoder('utf-8').decode(u8);
  const encode = (s) => new TextEncoder().encode(s);
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  const unesc = (s) =>
    s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, hex, dec, name) =>
      hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : ENT[name] || m
    );
  const escXml = (s) =>
    String(s)
      // XML 不接受的控制字元
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
      .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const attr = (attrs, name) => {
    const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs);
    return m ? unesc(m[1]) : null;
  };
  const setAttr = (attrs, name, value) => {
    const re = new RegExp(`(^|\\s)${name}="[^"]*"`);
    return re.test(attrs) ? attrs.replace(re, (_, sp) => `${sp}${name}="${value}"`) : `${attrs} ${name}="${value}"`;
  };

  function colNum(letters) {
    let n = 0;
    for (const ch of letters) n = n * 26 + ch.charCodeAt(0) - 64;
    return n;
  }
  function colName(n) {
    let s = '';
    for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
  }

  function parseShared(xml) {
    return [...xml.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) =>
      [...(m[1] || '').replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)]
        .map((t) => unesc(t[1] || ''))
        .join('')
    );
  }

  /** <sheetData> → [{ r, attrs, cells: [{ c, s, attrs, inner }] }] */
  function parseRows(sheetXml) {
    const data = /<sheetData>([\s\S]*?)<\/sheetData>/.exec(sheetXml);
    if (!data) return [];
    return [...data[1].matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)].map((m) => ({
      r: Number(attr(m[1], 'r')),
      attrs: m[1],
      cells: [...(m[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((c) => ({
        c: colNum(/^[A-Z]+/.exec(attr(c[1], 'r'))[0]),
        s: attr(c[1], 's'),
        t: attr(c[1], 't'),
        inner: c[2] || '',
      })),
    }));
  }

  function cellText(cell, shared) {
    if (!cell || !cell.inner) return '';
    if (cell.t === 'inlineStr') return parseShared(`<si>${cell.inner}</si>`)[0];
    const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(cell.inner);
    if (!v) return '';
    return cell.t === 's' ? shared[Number(v[1])] || '' : unesc(v[1]);
  }

  function sheetPaths(files) {
    const wb = decode(files['xl/workbook.xml']);
    const rels = decode(files['xl/_rels/workbook.xml.rels']);
    const target = {};
    for (const m of rels.matchAll(/<Relationship\b([^>]*?)\/?>/g)) target[attr(m[1], 'Id')] = attr(m[1], 'Target');
    return [...wb.matchAll(/<sheet\b([^>]*?)\/?>/g)].map((m) => {
      const t = target[attr(m[1], 'r:id')] || '';
      return t.startsWith('/') ? t.slice(1) : `xl/${t}`;
    });
  }

  /**
   * files：{ 路徑: Uint8Array }（.xlsx 解壓的結果）
   * 看不懂就丟出 Error，訊息直接給使用者看
   */
  function readForm(files) {
    if (!files['xl/workbook.xml'] || !files['xl/sharedStrings.xml']) throw new Error('這不是廠商的訂購單格式');
    const shared = parseShared(decode(files['xl/sharedStrings.xml']));
    const paths = sheetPaths(files);
    for (let index = 0; index < paths.length; index++) {
      const path = paths[index];
      if (!files[path]) continue;
      const rows = parseRows(decode(files[path]));
      const text = (cell) => cellText(cell, shared);
      const head = rows.find((r) => {
        const c = r.cells.map((x) => norm(text(x)));
        return ['高', '寬', '厚度', '片數'].every((label) => c.includes(label));
      });
      if (!head) continue;

      const colOf = (label) => (head.cells.find((x) => norm(text(x)) === label) || {}).c;
      const cols = { L: colOf('高'), W: colOf('寬'), T: colOf('厚度'), Q: colOf('片數'), remark: colOf('備註') };
      cols.color = cols.L - 1;
      cols.name = cols.L - 2;
      if (cols.name < 1) throw new Error('「高」左邊要留兩欄放名稱和顏色');
      if (!cols.remark) throw new Error('找不到「備註」那一欄');

      const total = rows.find((r) => r.r > head.r && r.cells.some((x) => x.c === cols.Q && /<f\b[^>]*>\s*SUM\(/i.test(x.inner)));
      if (!total || total.r - head.r < 2) throw new Error('找不到最下面「共 ○ 片」的加總');
      const slots = rows.filter((r) => r.r > head.r && r.r < total.r);
      const itemCols = [cols.name, cols.color, cols.L, cols.W, cols.T, cols.Q, cols.remark];
      if (slots.some((r) => r.cells.some((x) => itemCols.includes(x.c) && text(x).trim()))) {
        throw new Error('裡面已經有料件資料了，請改選空白的格式');
      }

      const find = (re) => {
        for (const r of rows) for (const x of r.cells) if (re.test(norm(text(x)))) return { row: r.r, col: x.c, text: text(x) };
        return null;
      };
      const orderNo = find(/單號[:：]/);
      if (!orderNo) throw new Error('找不到「單號：」那一格');
      const title = find(/^(?:致|TO)[:：]/i);
      return {
        index,
        path,
        rows,
        shared,
        cols,
        headRow: head.r,
        totalRow: total.r,
        slotCount: total.r - head.r - 1,
        orderNo,
        date: find(/^訂購日期/),
        delivery: find(/^交貨日期/),
        vendor: title ? title.text.replace(/^\s*(?:致|TO)\s*[:：]\s*/i, '').trim() : '',
      };
    }
    throw new Error('裡面找不到「高、寬、厚度、片數」的表格');
  }

  /** 檔名「甲廠--空白檔案格式.xlsx」→ 甲廠；沒有這種寫法就用表頭「致：○○」 */
  function vendorName(fileName, form) {
    const base = String(fileName || '').replace(/\.xlsx$/i, '').trim();
    const m = /^(.+?)\s*--/.exec(base);
    return (m && m[1].trim()) || (form && form.vendor) || base;
  }

  // ---------------------------------------------------------------------------
  // 3. 填寫
  // ---------------------------------------------------------------------------
  /** { y, m, d } → Excel 日期序號 */
  const dateSerial = (d) => Math.round((Date.UTC(d.y, d.m - 1, d.d) - Date.UTC(1899, 11, 30)) / 86400000);

  function styleList(stylesXml) {
    const block = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml);
    return block ? [...block[1].matchAll(/<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g)].map((m) => m[0]) : [];
  }

  const RED = '<color rgb="FFFF0000"/>';
  function fontList(stylesXml) {
    const block = /<fonts\b[^>]*>([\s\S]*?)<\/fonts>/.exec(stylesXml);
    return block ? [...block[1].matchAll(/<font\b[^>]*?(?:\/>|>[\s\S]*?<\/font>)/g)].map((m) => m[0]) : [];
  }

  function isDateStyle(stylesXml, xf) {
    const id = Number((/numFmtId="(\d+)"/.exec(xf || '') || [])[1] || 0);
    if ((id >= 14 && id <= 17) || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)) return true;
    const m = [...stylesXml.matchAll(/<numFmt\b([^>]*?)\/>/g)].find((x) => Number(attr(x[1], 'numFmtId')) === id);
    return !!m && /[ymde]/i.test(attr(m[1], 'formatCode').replace(/"[^"]*"|\[[^\]]*\]/g, ''));
  }

  /**
   * data: { orderNo, date: { y, m, d }, note, items: [{ name, color, L, W, T, Q, remark, mark }] }
   * 回傳新的 files（不會改到傳入的）
   */
  function fillForm(files, data) {
    const form = readForm(files);
    const { cols, headRow } = form;
    const rows = form.rows;
    const items = data.items;
    const added = Math.max(0, items.length - form.slotCount);
    const shift = (r) => (r >= form.totalRow ? r + added : r);
    const out = { ...files };

    // --- 共用字串 ---
    const newStrings = [];
    const strCell = (cell, value) => {
      cell.t = 's';
      cell.inner = `<v>${form.shared.length + newStrings.length}</v>`;
      newStrings.push(String(value));
    };
    const numCell = (cell, value) => {
      cell.t = null;
      cell.inner = value == null ? '' : `<v>${value}</v>`;
    };

    // --- 列：不夠就照最後一列的樣子加 ---
    const byRow = (r) => rows.find((x) => x.r === r);
    const clone = (row, r) => ({ r, attrs: row.attrs, cells: row.cells.map((x) => ({ ...x })) });
    for (let r = headRow + 1; r < form.totalRow; r++) {
      if (!byRow(r)) rows.push(clone(rows.find((x) => x.r > headRow && x.r < form.totalRow) || { attrs: '', cells: [] }, r));
    }
    rows.sort((a, b) => a.r - b.r);
    const lastSlot = byRow(form.totalRow - 1);
    const extra = [];
    for (let i = 0; i < added; i++) extra.push(clone(lastSlot, form.totalRow + i));
    for (const row of rows) row.r = shift(row.r);
    rows.push(...extra);
    rows.sort((a, b) => a.r - b.r);

    const cellAt = (r, c) => {
      let row = byRow(r);
      if (!row) {
        row = { r, attrs: '', cells: [] };
        rows.push(row);
        rows.sort((a, b) => a.r - b.r);
      }
      let cell = row.cells.find((x) => x.c === c);
      if (!cell) {
        cell = { c, s: null, t: null, inner: '' };
        row.cells.push(cell);
        row.cells.sort((a, b) => a.c - b.c);
      }
      return cell;
    };

    // --- 樣式：從原本的樣式改出新的（標黃、附註紅字和縮小字型） ---
    let styles = files['xl/styles.xml'] ? decode(files['xl/styles.xml']) : '';
    const xfs = styleList(styles);
    const xfCount = xfs.length;
    const derived = new Map();
    const fillId = (styles.match(/<fills\b[^>]*>([\s\S]*?)<\/fills>/) || ['', ''])[1].split(/<fill>|<fill\s/).length - 1;
    const derive = (s, kind, change) => {
      const base = Number(s || 0);
      if (!xfs[base]) return s;
      const key = `${kind}|${base}`;
      if (!derived.has(key)) {
        derived.set(key, xfs.length);
        xfs.push(change(xfs[base]));
      }
      return String(derived.get(key));
    };
    const setXf = (xf, pairs) =>
      xf.replace(/^<xf\b([^>]*?)(\/?)>/, (_, a, end) => `<xf${pairs.reduce((acc, [k, v]) => setAttr(acc, k, v), a)}${end}>`);
    const yellowOf = (s) => derive(s, 'yellow', (xf) => setXf(xf, [['fillId', fillId], ['applyFill', 1]]));
    // 附註一律紅字（媽媽 2026-12-29 確認），字型、大小照廠商原本的
    const fonts = fontList(styles);
    const fontCount = fonts.length;
    const redOf = (s) => {
      const font = fonts[Number(attr((/^<xf\b([^>]*)/.exec(xfs[Number(s || 0)] || '') || ['', ''])[1], 'fontId') || 0)];
      if (!font || font.includes(RED)) return s;
      return derive(s, 'red', (xf) => {
        const plain = font.replace(/<color\b[^>]*\/>/, '');
        // 顏色要排在字型大小後面、名稱前面，Excel 才不會說檔案有問題
        fonts.push(/<name\b/.test(plain) ? plain.replace(/<name\b/, `${RED}$&`) : plain.replace(/<\/font>$/, `${RED}$&`));
        return setXf(xf, [['fontId', fonts.length - 1], ['applyFont', 1]]);
      });
    };
    const shrinkOf = (s) =>
      derive(s, 'shrink', (xf) => {
        const inner = (/^<xf\b[^>]*[^/]>([\s\S]*)<\/xf>$/.exec(xf) || ['', ''])[1];
        const align = (/<alignment\b([^>]*?)\/>/.exec(inner) || ['', ''])[1].replace(/\swrapText="[^"]*"/, '');
        const open = setXf(/^<xf\b[^>]*>/.exec(xf)[0].replace(/\/>$/, '>'), [['applyAlignment', 1]]);
        return `${open}<alignment${setAttr(align, 'shrinkToFit', 1)}/>${inner.replace(/<alignment\b[^>]*\/>/, '')}</xf>`;
      });

    // --- 料件 ---
    items.forEach((it, i) => {
      const r = headRow + 1 + i;
      strCell(cellAt(r, cols.name), it.name);
      strCell(cellAt(r, cols.color), it.color);
      numCell(cellAt(r, cols.L), it.L);
      numCell(cellAt(r, cols.W), it.W);
      numCell(cellAt(r, cols.T), it.T);
      numCell(cellAt(r, cols.Q), it.Q);
      if (it.remark) strCell(cellAt(r, cols.remark), it.remark);
      if (it.mark) for (let c = cols.name; c <= cols.remark; c++) cellAt(r, c).s = yellowOf(cellAt(r, c).s);
    });
    const Q = colName(cols.Q);
    cellAt(form.totalRow + added, cols.Q).inner =
      `<f>SUM(${Q}${headRow + 1}:${Q}${form.totalRow + added - 1})</f><v>${items.reduce((n, it) => n + it.Q, 0)}</v>`;

    // --- 單號、訂購日期 ---
    let sheet = decode(files[form.path]);
    const merges = [...sheet.matchAll(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)].map((m) => ({
      c1: colNum(m[1]), r1: Number(m[2]), c2: colNum(m[3]), r2: Number(m[4]),
    }));
    strCell(cellAt(shift(form.orderNo.row), form.orderNo.col), form.orderNo.text.replace(/([:：]\s*)[\s\S]*$/, (_, colon) => colon + data.orderNo));
    if (form.date && data.date) {
      const { row, col } = form.date;
      const merged = merges.find((m) => m.r1 <= row && row <= m.r2 && m.c1 <= col && col <= m.c2);
      const next = byRow(shift(row)).cells.find((x) => x.c === (merged ? merged.c2 : col) + 1);
      if (next && isDateStyle(styles, xfs[Number(next.s || 0)])) numCell(next, dateSerial(data.date));
      else strCell(cellAt(shift(row), col), `${form.date.text.trimEnd()} ${data.date.y - 1911}年${data.date.m}月${data.date.d}日`);
    }

    // --- 附註：填在「交貨日期」下面預留的格子；合併到表格右緣並自動縮小，才不會超出頁寬多印一張 ---
    let noteMerge = '';
    if (data.note) {
      const from = shift(form.delivery ? form.delivery.row : form.totalRow);
      const reserved = rows.filter((r) => r.r > from).flatMap((r) => r.cells.filter((x) => x.s && !x.inner).map((x) => ({ r: r.r, c: x.c })))[0];
      const at = reserved || { r: Math.max(from, rows[rows.length - 1].r) + 1, c: cols.color };
      strCell(cellAt(at.r, at.c), data.note);
      cellAt(at.r, at.c).s = redOf(cellAt(at.r, at.c).s);
      const busy = merges.some((m) => shift(m.r1) <= at.r && at.r <= shift(m.r2)) || byRow(at.r).cells.some((x) => x.c > at.c && x.inner);
      if (!busy && at.c < cols.remark && /<\/mergeCells>/.test(sheet)) {
        cellAt(at.r, at.c).s = shrinkOf(cellAt(at.r, at.c).s);
        noteMerge = `<mergeCell ref="${colName(at.c)}${at.r}:${colName(cols.remark)}${at.r}"/>`;
      }
    }

    // --- 寫回工作表 ---
    const cellXml = (r, x) =>
      `<c r="${colName(x.c)}${r}"${x.s != null ? ` s="${x.s}"` : ''}${x.t && x.inner ? ` t="${x.t}"` : ''}${x.inner ? `>${x.inner}</c>` : '/>'}`;
    const rowXml = (row) => {
      const attrs = setAttr(row.attrs, 'r', row.r);
      return `<row${attrs.startsWith(' ') ? '' : ' '}${attrs}>${row.cells.map((x) => cellXml(row.r, x)).join('')}</row>`;
    };
    const shiftRefs = (s) => s.replace(/(\$?[A-Z]{1,3}\$?)(\d+)/g, (_, c, r) => c + shift(Number(r)));
    sheet = sheet.replace(/<sheetData>[\s\S]*?<\/sheetData>/, () => `<sheetData>${rows.map(rowXml).join('')}</sheetData>`);
    if (added) {
      sheet = sheet
        .replace(/(<dimension ref=")([^"]*)"/, (_, a, ref) => `${a}${shiftRefs(ref)}"`)
        .replace(/(<mergeCell ref=")([^"]*)"/g, (_, a, ref) => `${a}${shiftRefs(ref)}"`)
        .replace(/<sortState\b[^>]*?(?:\/>|>[\s\S]*?<\/sortState>)/, '');
      // 列印範圍跟著加長
      out['xl/workbook.xml'] = encode(
        decode(files['xl/workbook.xml']).replace(/(<definedName\b[^>]*>)([^<]*)(<\/definedName>)/g, (m, open, ref, close) => {
          const own = attr(open.slice(12, -1), 'localSheetId') === String(form.index);
          if (!own) return m;
          return open + ref.replace(/(\$[A-Z]{1,3}\$)(\d+)/g, (_, c, r) => c + shift(Number(r))) + close;
        })
      );
    }
    if (noteMerge) {
      sheet = sheet.replace(/<mergeCells\b[^>]*>([\s\S]*?)<\/mergeCells>/, (_, inner) => `<mergeCells count="${merges.length + 1}">${inner}${noteMerge}</mergeCells>`);
    }
    out[form.path] = encode(sheet);

    // --- 寫回字串、樣式 ---
    out['xl/sharedStrings.xml'] = encode(
      decode(files['xl/sharedStrings.xml'])
        .replace(/<sst\b([^>]*)>/, (_, a) => {
          const count = Number(attr(a, 'count') || form.shared.length) + newStrings.length;
          return `<sst${setAttr(setAttr(a, 'count', count), 'uniqueCount', form.shared.length + newStrings.length)}>`;
        })
        .replace(/<\/sst>\s*$/, () => `${newStrings.map((s) => `<si><t xml:space="preserve">${escXml(s)}</t></si>`).join('')}</sst>`)
    );
    if (derived.size) {
      styles = styles
        .replace(/<fonts\b([^>]*)>([\s\S]*?)<\/fonts>/, (_, a, inner) => `<fonts${setAttr(a, 'count', fonts.length)}>${inner}${fonts.slice(fontCount).join('')}</fonts>`)
        .replace(/<fills\b[^>]*>([\s\S]*?)<\/fills>/, (_, inner) =>
          `<fills count="${fillId + 1}">${inner}<fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/><bgColor indexed="64"/></patternFill></fill></fills>`
        )
        .replace(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/, (_, inner) => `<cellXfs count="${xfs.length}">${inner}${xfs.slice(xfCount).join('')}</cellXfs>`);
      out['xl/styles.xml'] = encode(styles);
    }

    // 公式位置變了，計算順序檔拿掉，Excel 開檔會自己重建
    if (out['xl/calcChain.xml']) {
      delete out['xl/calcChain.xml'];
      out['[Content_Types].xml'] = encode(decode(files['[Content_Types].xml']).replace(/<Override\b[^>]*calcChain[^>]*\/>/, ''));
      out['xl/_rels/workbook.xml.rels'] = encode(decode(files['xl/_rels/workbook.xml.rels']).replace(/<Relationship\b[^>]*calcChain[^>]*\/>/, ''));
    }
    return out;
  }

  /** 照媽媽的命名：甲廠20260102-案名 單號.xlsx */
  function orderFileName({ vendor, date, project, orderNo }) {
    const two = (n) => String(n).padStart(2, '0');
    const tail = [project, orderNo].map((s) => String(s || '').trim()).filter(Boolean).join(' ');
    const name = `${vendor}${date.y}${two(date.m)}${two(date.d)}${tail ? `-${tail}` : ''}`;
    return `${name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')}.xlsx`;
  }

  return { KINDS, parseOrderSheet, markNote, readForm, fillForm, vendorName, orderFileName, dateSerial };
});
