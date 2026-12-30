/*
 * 外訂單核心邏輯（瀏覽器與 Node 共用）
 *  1. parseOrderSheet：從「裁板料單」Excel 的儲存格找出要跟廠商訂的料件（外訂、玻璃、鋁門）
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

  // 要跟廠商訂的三類，每家廠商只訂其中一類。words 是媽媽指定的字樣（外訂 2026-12-29，玻璃、鋁門 2026-12-30）；
  // 看起來是同一類但不是這些字樣的也會列出來，預設不勾。other 沒有預設字樣，料件由使用者自己選字挑
  const GROUPS = [
    { id: 'board', label: '外訂', ask: '外訂門板', words: ['抽頭-外訂', '門板-外訂', '假門-外訂', '側封-外訂'] },
    { id: 'glass', label: '玻璃', ask: '玻璃、鏡子', words: ['5mm玻璃', '8mm玻璃', '5mm灰玻', '8mm灰玻', '5mm黑玻', '8mm黑玻', '5mm無銅鏡'] },
    { id: 'alu', label: '鋁門', ask: '鋁門', words: ['鋁門+'] },
    { id: 'other', label: '自己選字', ask: '其他（自己選字）', words: [] },
  ];
  const wordsOf = (id) => GROUPS.find((g) => g.id === id).words;

  /** 比對用：全形轉半形、拿掉所有空白 */
  const norm = (v) => String(v == null ? '' : v).normalize('NFKC').replace(/\s+/g, '');
  const toNum = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));

  // ---------------------------------------------------------------------------
  // 1. 裁板料單
  // ---------------------------------------------------------------------------

  /** 這一筆要跟哪一類廠商訂：{ group, known }；廠內自己做的回傳 null */
  function classify(name, color) {
    const n = norm(name).toLowerCase();
    const c = norm(color).toLowerCase();
    if (n.includes('外訂')) return { group: 'board', known: wordsOf('board').some((w) => n.includes(w)) };
    // 鋁門要先判斷：它的顏色會寫「…(鋁)+5mm無銅鏡」，玻璃是跟著鋁門一起做的，不能再跟玻璃廠商訂一次
    if (/鋁門|鋁框/.test(n) || c.includes('(鋁)')) return { group: 'alu', known: wordsOf('alu').some((w) => n.includes(w)) };
    // 「15mm玻璃」不能當成「5mm玻璃」
    const hit = (text, w) => text.includes(w) && !/[\d.]/.test(text[text.indexOf(w) - 1] || '');
    if (wordsOf('glass').some((w) => hit(n, w) || c.startsWith(w))) return { group: 'glass', known: true };
    if (/\dmm.*[玻鏡]/.test(n) || /\dmm.*[玻鏡]/.test(c)) return { group: 'glass', known: false };
    return null;
  }

  /**
   * grid：工作表的二維陣列（一列一個陣列）
   * 回傳 { rows, total: { expected, actual } }；不是裁板料單就回傳 null
   * rows：料單上每一筆 [{ i, group, known, name, color, L, edgeL, W, edgeW, T, Q, remark, mark }]
   *   edgeL、edgeW = 長邊、短邊那兩欄寫的（封邊代碼 2P、玻璃的磨邊「二光」）
   *   group = 外訂／玻璃／鋁門（GROUPS 的 id），廠內自己做的是 null；known = 是不是指定的字樣；mark = 外訂的備註有 KD，要標黃色（媽媽 2026-12-29 確認）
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
    const cEdgeL = at('長邊');
    const cEdgeW = at('短邊');
    // 顏色、厚度這兩欄的標題是「文字47」「文字45」這種系統名稱，只能靠位置認
    const cColor = cName + 1 < cL ? cName + 1 : -1;
    const cT = cQ - 1 > cW ? cQ - 1 : -1;
    const cGroupT = at('厚');
    const cGroupColor = at('顏色');
    const cTotal = at('數量之總計2');

    const rows = [];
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
      const color = String(cell(cColor)).trim() || groupColor;
      const remark = String(cell(cRemark)).trim();
      const kind = classify(name, color);
      rows.push({
        i: rows.length,
        ...(kind || { group: null, known: false }),
        name,
        color,
        L: toNum(cell(cL)),
        edgeL: String(cell(cEdgeL)).trim(),
        W: toNum(cell(cW)),
        edgeW: String(cell(cEdgeW)).trim(),
        T: toNum(cell(cT)) != null ? toNum(cell(cT)) : groupT,
        Q,
        remark,
        // 只有外訂自動標；玻璃、鋁門、自己選字的由使用者自己標、自己寫附註（媽媽 2026-12-30 確認）
        mark: !!kind && kind.group === 'board' && /KD/i.test(norm(remark)),
      });
    }
    return { rows, total: { expected, actual } };
  }

  /** 備註＋長邊、短邊寫的；訂購單有「長邊」「短邊」欄的（cols）就寫在欄位裡，不接在備註後面 */
  function remarkOf(it, cols = {}) {
    const edge = [!cols.edgeL && it.edgeL && `長邊${it.edgeL}`, !cols.edgeW && it.edgeW && `短邊${it.edgeW}`].filter(Boolean).join('.');
    return [it.remark, edge].filter(Boolean).join(' ');
  }

  /** 選字用：料單上每一種名稱 → [{ word, rows }]，照料單順序 */
  function wordList(rows) {
    const map = new Map();
    for (const r of rows) {
      const key = norm(r.name);
      if (!map.has(key)) map.set(key, { word: r.name, rows: [] });
      map.get(key).rows.push(r);
    }
    return [...map.values()];
  }

  /** 選字用：名稱、顏色、備註裡有這個字的 */
  function search(rows, word) {
    const w = norm(word).toLowerCase();
    return w ? rows.filter((r) => [r.name, r.color, remarkOf(r)].some((v) => norm(v).toLowerCase().includes(w))) : [];
  }

  /** 才數，跟料單的才數小計同算法（js/core.js 的 CAI_MM2）：30cm × 30cm 算 1 才 */
  const CAI_MM2 = 90000;
  const cai = (items) => items.reduce((sum, it) => sum + it.L * it.W * it.Q, 0) / CAI_MM2;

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

  /** 每張工作表：[{ name, id（關聯編號）, path }] */
  function sheetList(files) {
    const wb = decode(files['xl/workbook.xml']);
    const rels = decode(files['xl/_rels/workbook.xml.rels']);
    const target = {};
    for (const m of rels.matchAll(/<Relationship\b([^>]*?)\/?>/g)) target[attr(m[1], 'Id')] = attr(m[1], 'Target');
    return [...wb.matchAll(/<sheet\b([^>]*?)\/?>/g)].map((m) => {
      const id = attr(m[1], 'r:id');
      const t = target[id] || '';
      return { name: attr(m[1], 'name'), id, path: t.startsWith('/') ? t.slice(1) : `xl/${t}` };
    });
  }

  /**
   * files：{ 路徑: Uint8Array }（.xlsx 解壓的結果）
   * 看不懂就丟出 Error，訊息直接給使用者看
   */
  function readForm(files) {
    if (!files['xl/workbook.xml'] || !files['xl/sharedStrings.xml']) throw new Error('這不是廠商的訂購單格式');
    const shared = parseShared(decode(files['xl/sharedStrings.xml']));
    const sheets = sheetList(files);
    for (let index = 0; index < sheets.length; index++) {
      const { path } = sheets[index];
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
      // 不一定有的欄位
      Object.assign(cols, { edgeL: colOf('長邊'), edgeW: colOf('短邊'), cai: colOf('材數') || colOf('才數') });
      cols.color = cols.L - 1;
      cols.name = cols.L - 2;
      if (cols.name < 1) throw new Error('「高」左邊要留兩欄放名稱和顏色');
      if (!cols.remark) throw new Error('找不到「備註」那一欄');

      const total = rows.find((r) => r.r > head.r && r.cells.some((x) => x.c === cols.Q && /<f\b[^>]*>\s*SUM\(/i.test(x.inner)));
      if (!total || total.r - head.r < 2) throw new Error('找不到最下面「共 ○ 片」的加總');
      const slots = rows.filter((r) => r.r > head.r && r.r < total.r);
      const itemCols = [cols.name, cols.color, cols.L, cols.edgeL, cols.W, cols.edgeW, cols.T, cols.Q, cols.remark];
      if (slots.some((r) => r.cells.some((x) => itemCols.includes(x.c) && text(x).trim()))) {
        throw new Error('裡面已經有料件資料了，請改選空白的格式');
      }

      const find = (re) => {
        for (const r of rows) for (const x of r.cells) if (re.test(norm(text(x)))) return { row: r.r, col: x.c, text: text(x) };
        return null;
      };
      const orderNo = find(/單號[:：]/);
      if (!orderNo) throw new Error('找不到「單號：」那一格');
      let title = find(/^(?:致|TO)[:：]/i);
      const vendor = title ? title.text.replace(/^\s*(?:致|TO)\s*[:：]\s*/i, '').trim() : '';
      // 抬頭整個空白的格式：廠商寫在「From：」同一列的最左邊，電話、傳真跟自己公司的同一列
      const from = !title && find(/^FROM[:：]/i);
      if (from) title = { row: from.row, col: cols.name, text: '' };
      // 換成臨時廠商時：電話、傳真在抬頭下面同一欄；表頭以外的其他字（例如「幫忙鑽孔」）是寫給原本那家的，要拿掉
      const under = (re) => {
        for (const r of rows) {
          if (!title || r.r <= title.row || r.r >= head.r) continue;
          const cell = r.cells.find((x) => (from || x.c === title.col) && re.test(norm(text(x))));
          if (cell) return { row: r.r, col: title.col, text: from ? '' : text(cell) };
        }
        return null;
      };
      const label = /^(?:致|TO|FROM|T|F|TEL|FAX|電話|傳真|訂購人|訂購日期|單號|交貨日期)[:：]/i;
      const extras = rows
        .filter((r) => r.r !== head.r && r.r !== total.r)
        .flatMap((r) => r.cells.filter((x) => norm(text(x)) && !label.test(norm(text(x)))).map((x) => ({ row: r.r, col: x.c })));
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
        to: { name: title, tel: under(/^(?:T|TEL|電話)[:：]/i), fax: under(/^(?:F|FAX|傳真)[:：]/i) },
        extras,
        // 別張工作表留著的資料（例如以前訂過的數量）不能跟著寄給廠商；空白的不管它
        leftovers: sheets.filter((x, i) => i !== index && files[x.path] && parseRows(decode(files[x.path])).some((r) => r.cells.some((c) => text(c).trim()))),
        vendor,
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

  /** 附註的字型：紅色粗斜體 14 級，字體名稱照原本的。標籤要照 粗體→斜體→大小→顏色→名稱 排，Excel 才不會說檔案有問題 */
  function noteFont(font) {
    const look = '<sz val="14"/><color rgb="FFFF0000"/>';
    const plain = font.replace(/<(?:b|i|sz|color)\b[^>]*\/>/g, '').replace(/^<font\b[^>]*>/, '$&<b/><i/>');
    return /<name\b/.test(plain) ? plain.replace(/<name\b/, `${look}$&`) : plain.replace(/<\/font>$/, `${look}$&`);
  }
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

  // --- 箭頭 ---
  const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const NS_XDR = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
  const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
  const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

  /** 從 from 畫到 to 的直線箭頭；座標是「第幾欄第幾列＋格子內位移」，欄列從 1 開始，位移單位 EMU */
  function arrowXml({ from, to }, id) {
    const pos = (tag, p) =>
      `<xdr:${tag}><xdr:col>${p.c - 1}</xdr:col><xdr:colOff>${p.x}</xdr:colOff><xdr:row>${p.r - 1}</xdr:row><xdr:rowOff>${p.y}</xdr:rowOff></xdr:${tag}>`;
    return (
      `<xdr:twoCellAnchor xmlns:xdr="${NS_XDR}" xmlns:a="${NS_A}">${pos('from', from)}${pos('to', to)}<xdr:cxnSp macro="">` +
      `<xdr:nvCxnSpPr><xdr:cNvPr id="${id}" name="附註箭頭"/><xdr:cNvCxnSpPr/></xdr:nvCxnSpPr>` +
      '<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></a:xfrm><a:prstGeom prst="straightConnector1"><a:avLst/></a:prstGeom>' +
      '<a:ln w="19050"><a:solidFill><a:srgbClr val="000000"/></a:solidFill><a:tailEnd type="triangle"/></a:ln></xdr:spPr>' +
      '</xdr:cxnSp><xdr:clientData/></xdr:twoCellAnchor>'
    );
  }

  /** <drawing> 在工作表裡有固定順序：排在這些前面，沒有就放最後 */
  function drawingIndex(sheet) {
    const later = /^(?:legacyDrawing|legacyDrawingHF|drawingHF|picture|oleObjects|controls|webPublishItems|tableParts|extLst|mc:AlternateContent)$/;
    const start = sheet.indexOf('</sheetData>') + '</sheetData>'.length;
    let depth = 0;
    for (const m of sheet.slice(start).matchAll(/<(\/?)([\w:]+)[^>]*?(\/?)>/g)) {
      if (!depth && (m[1] || later.test(m[2]))) return start + m.index;
      depth += m[1] ? -1 : m[3] ? 0 : 1;
    }
    return sheet.lastIndexOf('</worksheet>');
  }

  /** 把箭頭加進工作表（格式裡本來就有圖的話加在同一張圖層），直接改 out，回傳新的工作表 XML */
  function addArrow(out, sheetPath, sheet, arrow) {
    const relsPath = sheetPath.replace(/([^/]+)$/, '_rels/$1.rels');
    const rels = out[relsPath] ? decode(out[relsPath]) : `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;
    const list = [...rels.matchAll(/<Relationship\b([^>]*?)\/?>/g)].map((m) => ({ id: attr(m[1], 'Id'), target: attr(m[1], 'Target') }));

    const old = /<drawing\b([^>]*?)\/?>/.exec(sheet);
    if (old) {
      const rel = list.find((x) => x.id === attr(old[1], 'r:id'));
      const path = rel && (rel.target.startsWith('/') ? rel.target.slice(1) : `xl/${rel.target.replace(/^\.\.\//, '')}`);
      if (!path || !out[path]) return sheet;
      const xml = decode(out[path]);
      const id = Math.max(1, ...[...xml.matchAll(/<(?:\w+:)?cNvPr\b[^>]*?\sid="(\d+)"/g)].map((m) => Number(m[1]))) + 1;
      out[path] = encode(xml.replace(/<\/(?:\w+:)?wsDr>\s*$/, (end) => arrowXml(arrow, id) + end));
      return sheet;
    }

    let n = 1;
    while (out[`xl/drawings/drawing${n}.xml`]) n++;
    let r = 1;
    while (list.some((x) => x.id === `rId${r}`)) r++;
    out[`xl/drawings/drawing${n}.xml`] = encode(`${XML_HEAD}<xdr:wsDr xmlns:xdr="${NS_XDR}" xmlns:a="${NS_A}">${arrowXml(arrow, 2)}</xdr:wsDr>`);
    out[relsPath] = encode(rels.replace(/<\/Relationships>\s*$/, (end) => `<Relationship Id="rId${r}" Type="${NS_REL}/drawing" Target="../drawings/drawing${n}.xml"/>${end}`));
    out['[Content_Types].xml'] = encode(
      decode(out['[Content_Types].xml']).replace(/<\/Types>\s*$/, (end) => `<Override PartName="/xl/drawings/drawing${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>${end}`)
    );
    const at = drawingIndex(sheet);
    return `${sheet.slice(0, at)}<drawing xmlns:r="${NS_REL}" r:id="rId${r}"/>${sheet.slice(at)}`;
  }

  /** 多了材數欄會比一頁寬：沒有自己設縮放的，印的時候縮成一頁寬 */
  function fitWidth(sheet) {
    const setup = /<pageSetup\b([^>]*?)\/>/.exec(sheet);
    if (/<pageSetUpPr\b/.test(sheet) || !setup || attr(setup[1], 'scale')) return sheet;
    const fit = '<pageSetUpPr fitToPage="1"/>';
    const own = /<sheetPr\b([^>]*?)(\/>|>([\s\S]*?)<\/sheetPr>)/.exec(sheet);
    return (own
      ? sheet.replace(own[0], () => `<sheetPr${own[1]}>${own[3] || ''}${fit}</sheetPr>`)
      : sheet.replace(/<worksheet\b[^>]*>/, (open) => `${open}<sheetPr>${fit}</sheetPr>`)
    ).replace(setup[0], () => `<pageSetup${setAttr(setup[1], 'fitToHeight', 0)}/>`);
  }

  /** 拿掉別張工作表留著的舊資料（form.leftovers），直接改 out */
  function dropSheets(out, form) {
    if (!form.leftovers.length) return;
    const gone = form.leftovers.map((x) => x.id);
    let index = -1;
    const moved = {}; // 第幾張 → 拿掉後變第幾張
    let wb = decode(out['xl/workbook.xml']).replace(/<sheet\b([^>]*?)\/?>/g, (m, a) => {
      index++;
      if (gone.includes(attr(a, 'r:id'))) return '';
      moved[index] = Object.keys(moved).length;
      return m;
    });
    wb = wb
      .replace(/<definedName\b([^>]*)>[^<]*<\/definedName>/g, (m, a) => {
        const own = attr(a, 'localSheetId');
        if (own == null) return m;
        return own in moved ? m.replace(/localSheetId="\d+"/, `localSheetId="${moved[own]}"`) : '';
      })
      .replace(/\s(?:activeTab|firstSheet)="\d+"/g, '');
    out['xl/workbook.xml'] = encode(wb);
    out['xl/_rels/workbook.xml.rels'] = encode(
      decode(out['xl/_rels/workbook.xml.rels']).replace(/<Relationship\b([^>]*?)\/>/g, (m, a) => (gone.includes(attr(a, 'Id')) ? '' : m))
    );
    const parts = form.leftovers.map((x) => `/${x.path}`);
    out['[Content_Types].xml'] = encode(
      decode(out['[Content_Types].xml']).replace(/<Override\b([^>]*?)\/>/g, (m, a) => (parts.includes(attr(a, 'PartName')) ? '' : m))
    );
    for (const { path } of form.leftovers) {
      delete out[path];
      delete out[path.replace(/([^/]+)$/, '_rels/$1.rels')];
    }
  }

  /**
   * data: { orderNo, date: { y, m, d }, note, items: [{ name, color, L, edgeL, W, edgeW, T, Q, remark, mark }], to }
   *   cai：true 就在「共 ○ 片」旁邊加才數小計（格式有「材數」欄的不用，每一筆和小計都寫在那一欄）
   *   to：臨時廠商 { name, tel, fax }，把抬頭換成這家；沒有就照原本的格式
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

    // --- 樣式：從原本的樣式改出新的（標黃、附註紅色斜體和縮小字型） ---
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
    // 每一家的附註都長一樣（媽媽 2026-12-29 確認）
    const fonts = fontList(styles);
    const fontCount = fonts.length;
    const noteOf = (s) => {
      const font = fonts[Number(attr((/^<xf\b([^>]*)/.exec(xfs[Number(s || 0)] || '') || ['', ''])[1], 'fontId') || 0)];
      if (!font || noteFont(font) === font) return s;
      return derive(s, 'note', (xf) => {
        fonts.push(noteFont(font));
        return setXf(xf, [['fontId', fonts.length - 1], ['applyFont', 1]]);
      });
    };
    const setAlign = (xf, name, value) => {
      const inner = (/^<xf\b[^>]*[^/]>([\s\S]*)<\/xf>$/.exec(xf) || ['', ''])[1];
      const align = (/<alignment\b([^>]*?)\/>/.exec(inner) || ['', ''])[1].replace(/\swrapText="[^"]*"/, '');
      const open = setXf(/^<xf\b[^>]*>/.exec(xf)[0].replace(/\/>$/, '>'), [['applyAlignment', 1]]);
      return `${open}<alignment${setAttr(align, name, value)}/>${inner.replace(/<alignment\b[^>]*\/>/, '')}</xf>`;
    };
    const shrinkOf = (s) => derive(s, 'shrink', (xf) => setAlign(xf, 'shrinkToFit', 1));
    // 材數：兩位小數、靠右，小數點才會對齊
    const caiOf = (s) => derive(s, 'cai', (xf) => setAlign(setXf(xf, [['numFmtId', 2], ['applyNumberFormat', 1]]), 'horizontal', 'right'));

    // --- 料件 ---
    // 欄寬的單位是半形字；放不下的字會被隔壁那格切掉或多印一頁，所以讓那一格自動縮小
    const widths = [...decode(files[form.path]).matchAll(/<col\b([^>]*?)\/?>/g)].map((m) => ['min', 'max', 'width'].map((k) => Number(attr(m[1], k))));
    const fits = (c, value) => {
      const col = widths.find(([min, max]) => min <= c && c <= max);
      const length = [...value].reduce((n, ch) => n + (/[\u1100-\uff60]/.test(ch) ? 2 : 1), 0);
      return !col || length <= col[2];
    };
    const textCell = (r, c, value) => {
      const cell = cellAt(r, c);
      strCell(cell, value);
      if (!fits(c, value)) cell.s = shrinkOf(cell.s);
    };
    items.forEach((it, i) => {
      const r = headRow + 1 + i;
      textCell(r, cols.name, it.name);
      textCell(r, cols.color, it.color);
      numCell(cellAt(r, cols.L), it.L);
      numCell(cellAt(r, cols.W), it.W);
      numCell(cellAt(r, cols.T), it.T);
      numCell(cellAt(r, cols.Q), it.Q);
      if (cols.edgeL && it.edgeL) textCell(r, cols.edgeL, it.edgeL);
      if (cols.edgeW && it.edgeW) textCell(r, cols.edgeW, it.edgeW);
      const remark = remarkOf(it, cols);
      if (remark) textCell(r, cols.remark, remark);
      if (it.mark) for (let c = cols.name; c <= Math.max(cols.remark, cols.cai || 0); c++) cellAt(r, c).s = yellowOf(cellAt(r, c).s);
    });
    const Q = colName(cols.Q);
    cellAt(form.totalRow + added, cols.Q).inner =
      `<f>SUM(${Q}${headRow + 1}:${Q}${form.totalRow + added - 1})</f><v>${items.reduce((n, it) => n + it.Q, 0)}</v>`;

    // 才數寫成公式，之後在 Excel 裡改尺寸、片數會跟著變
    if (cols.cai) {
      // 空的列也放公式，之後自己多填幾筆也會算
      const end = form.totalRow + added;
      const calc = (cell, f, value) => {
        cell.t = value === '' ? 'str' : null;
        cell.inner = `<f>${escXml(f)}</f><v>${value}</v>`;
        cell.s = caiOf(cell.s);
      };
      for (let r = headRow + 1; r < end; r++) {
        const it = items[r - headRow - 1];
        const [l, w, q] = [cols.L, cols.W, cols.Q].map((c) => colName(c) + r);
        calc(cellAt(r, cols.cai), `IF(${q}="","",${l}*${w}*${q}/${CAI_MM2})`, it ? cai([it]) : '');
      }
      const c = colName(cols.cai);
      calc(cellAt(end, cols.cai), `SUM(${c}${headRow + 1}:${c}${end - 1})`, cai(items));
    } else if (data.cai) {
      const r = form.totalRow + added;
      const cell = cellAt(r, cols.remark);
      const label = `${cellText(cell, form.shared).trim()}　　才數小計 `;
      const range = (c) => `${colName(c)}${headRow + 1}:${colName(c)}${r - 1}`;
      cell.t = 'str';
      cell.inner =
        `<f>${escXml(`"${label}"&TEXT(SUMPRODUCT(${[cols.L, cols.W, cols.Q].map(range).join(',')})/${CAI_MM2},"0.00")`)}</f>` +
        `<v>${escXml(label + cai(items).toFixed(2))}</v>`;
    }

    // --- 單號、訂購日期 ---
    let sheet = decode(files[form.path]);
    const merges = [...sheet.matchAll(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)].map((m) => ({
      c1: colNum(m[1]), r1: Number(m[2]), c2: colNum(m[3]), r2: Number(m[4]),
    }));
    strCell(cellAt(shift(form.orderNo.row), form.orderNo.col), form.orderNo.text.replace(/([:：]\s*)[\s\S]*$/, (_, colon) => colon + data.orderNo));
    if (data.to) {
      // 抬頭本來就空白的格式不是借來的：上面的字都是自己的，廠商沒填就照樣空著
      if (form.vendor) for (const { row, col } of form.extras) numCell(cellAt(shift(row), col), null);
      for (const [key, label] of [['name', '致：'], ['tel', 'T：'], ['fax', 'F：']]) {
        const at = form.to[key];
        if (at && !at.text) {
          const cell = cellAt(shift(at.row), at.col);
          if (data.to[key] && !cell.inner) strCell(cell, label + data.to[key]);
        } else if (at) strCell(cellAt(shift(at.row), at.col), at.text.replace(/([:：])[\s\S]*$/, (_, colon) => colon + (data.to[key] || '')));
      }
    }
    if (form.date && data.date) {
      const { row, col } = form.date;
      const merged = merges.find((m) => m.r1 <= row && row <= m.r2 && m.c1 <= col && col <= m.c2);
      const next = byRow(shift(row)).cells.find((x) => x.c === (merged ? merged.c2 : col) + 1);
      if (next && isDateStyle(styles, xfs[Number(next.s || 0)])) numCell(next, dateSerial(data.date));
      else strCell(cellAt(shift(row), col), `${form.date.text.replace(/([:：])[\s\S]*$/, '$1')} ${data.date.y - 1911}年${data.date.m}月${data.date.d}日`);
    }

    // --- 附註：每一家都放在「交貨日期」的下一列、從顏色那一欄開始；那一列有別的東西才改用格式預留的格子 ---
    // 合併到表格右緣並自動縮小，才不會超出頁寬多印一張
    let noteMerge = '';
    let arrow = null;
    if (data.note) {
      const from = shift(Math.max(form.delivery ? form.delivery.row : 0, form.totalRow));
      const reserved = rows.filter((r) => r.r > from).flatMap((r) => r.cells.filter((x) => x.s && !x.inner).map((x) => ({ r: r.r, c: x.c })))[0];
      const merged = (r) => merges.some((m) => shift(m.r1) <= r && r <= shift(m.r2));
      const next = byRow(from + 1);
      const free = form.delivery && form.delivery.row > form.totalRow && !merged(from + 1) && !(next && next.cells.some((x) => x.inner));
      const at = free ? { r: from + 1, c: cols.color } : reserved || { r: Math.max(from, rows[rows.length - 1].r) + 1, c: cols.color };
      const look = reserved ? cellAt(reserved.r, reserved.c).s : cellAt(at.r, at.c).s;
      strCell(cellAt(at.r, at.c), data.note);
      cellAt(at.r, at.c).s = noteOf(look);
      // 合併的格子 Excel 不會自動調列高，太矮字會被切掉
      const row = byRow(at.r);
      if (!(Number(attr(row.attrs, 'ht')) >= 19.5)) row.attrs = setAttr(setAttr(row.attrs, 'ht', 19.5), 'customHeight', 1);
      const busy = merged(at.r) || row.cells.some((x) => x.c > at.c && x.inner);
      if (!busy && at.c < cols.remark && /<\/mergeCells>/.test(sheet)) {
        cellAt(at.r, at.c).s = shrinkOf(cellAt(at.r, at.c).s);
        noteMerge = `<mergeCell ref="${colName(at.c)}${at.r}:${colName(cols.remark)}${at.r}"/>`;
      }
      // 標黃的那一列畫箭頭指到附註；標黃好幾列時只從最下面那列畫，線才不會疊在一起
      const marked = items.map((it) => !!it.mark).lastIndexOf(true);
      if (marked >= 0) {
        const start = { c: cols.name, x: 771525, r: headRow + 1 + marked, y: 190500 };
        arrow = { from: start, to: at.c > cols.name ? { c: at.c, x: 190500, r: at.r, y: 0 } : { ...start, r: at.r, y: 0 } };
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
    if (cols.cai) sheet = fitWidth(sheet);
    if (arrow) sheet = addArrow(out, form.path, sheet, arrow);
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

    dropSheets(out, form);

    // 公式位置變了，計算順序檔拿掉，Excel 開檔會自己重建
    if (out['xl/calcChain.xml']) {
      delete out['xl/calcChain.xml'];
      out['[Content_Types].xml'] = encode(decode(out['[Content_Types].xml']).replace(/<Override\b[^>]*calcChain[^>]*\/>/, ''));
      out['xl/_rels/workbook.xml.rels'] = encode(decode(out['xl/_rels/workbook.xml.rels']).replace(/<Relationship\b[^>]*calcChain[^>]*\/>/, ''));
    }
    return out;
  }

  /** 臨時廠商借用哪一份格式：挑最乾淨的（寫給特定廠商的字最少），回傳第幾份；都不能用就 -1 */
  function plainest(list) {
    let best = -1;
    let least = Infinity;
    list.forEach((files, i) => {
      const form = readForm(files);
      const score = form.to.name ? form.extras.length : Infinity;
      if (score < least) [best, least] = [i, score];
    });
    return best;
  }

  /** 照媽媽的命名：甲廠20260102-案名 單號.xlsx */
  function orderFileName({ vendor, date, project, orderNo }) {
    const two = (n) => String(n).padStart(2, '0');
    const tail = [project, orderNo].map((s) => String(s || '').trim()).filter(Boolean).join(' ');
    const name = `${vendor}${date.y}${two(date.m)}${two(date.d)}${tail ? `-${tail}` : ''}`;
    return `${name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')}.xlsx`;
  }

  return { GROUPS, parseOrderSheet, wordList, search, remarkOf, cai, markNote, plainest, readForm, fillForm, vendorName, orderFileName, dateSerial };
});
