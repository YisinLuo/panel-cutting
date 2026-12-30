/* 外訂單：畫面（分頁切換、讀裁板料單 Excel、產生廠商訂購單） */
(function () {
  'use strict';

  const order = window.PanelOrder;
  // 廠商的空白格式只存在這台電腦的瀏覽器：[{ vendor, fileName, b64, group, blank, edges }]
  // group＝這家訂什麼（order.GROUPS 的 id）；null＝還沒選；沒有這一項＝v13 以前加的，那時只有外訂
  // blank＝抬頭空白、不是哪一家專用的，料件自己選字、廠商自己填；edges＝有「長邊」「短邊」欄
  const FORMS_KEY = 'panelCutting.vendorForms.v1';
  const VENDOR_KEY = 'panelCutting.vendor.v1';
  const TAB_KEY = 'panelCutting.tab.v1';
  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const load = (key, fallback) => {
    try {
      return JSON.parse(window.localStorage.getItem(key)) || fallback;
    } catch (e) {
      return fallback;
    }
  };
  const save = (key, value) => {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  };

  const state = {
    forms: load(FORMS_KEY, []),
    vendor: load(VENDOR_KEY, ''),
    fileName: '',
    rows: [], // 料單上的每一筆（parseOrderSheet 的 rows）
    lists: {}, // 每一類要訂的清單：{ listKey: [料件＋use（要不要訂）、mark（標黃）] }
    chips: [], // 選字的按鈕，各自對到哪幾筆
    total: null,
    autoNote: '', // 上次自動帶的附註；和欄位內容不同就代表使用者改過
    notes: {}, // 切到別類時先收起來的附註：{ listKey: [欄位內容, autoNote] }
    made: new Set(), // 這張料單已經產生過訂購單的料件（第幾筆）
  };
  // 臨時廠商：沒有自己的格式，料件自己選字、抬頭自己填。有加抬頭空白的格式就用那份，沒有才借別家的
  const OTHER = '*';
  const OTHER_FORM = { vendor: OTHER, group: 'other', blank: true };
  const kinds = order.GROUPS.filter((g) => g.words.length);

  // ---------------------------------------------------------------------------
  // 廠商訂哪一類（外訂、玻璃、鋁門、自己選字）
  // ---------------------------------------------------------------------------
  const groupOf = (form) => (form.group === undefined ? 'board' : form.group);
  const labelOf = (id) => order.GROUPS.find((g) => g.id === id).label;
  const currentForm = () => (state.vendor === OTHER ? OTHER_FORM : state.forms.find((f) => f.vendor === state.vendor));
  const isOther = () => !!(currentForm() && currentForm().blank);
  /** 現在這家廠商的類別；還沒加廠商時先看外訂，還沒選類別是 null */
  const currentGroup = () => (currentForm() ? groupOf(currentForm()) : 'board');
  /** 同一類的廠商共用一份清單；自己選字的每家各一份，抬頭自己填的算同一家 */
  const listKey = () => (currentGroup() === 'other' ? `other:${isOther() ? OTHER : state.vendor}` : String(currentGroup()));
  /** 現在這家廠商的清單：一開始是它那一類的料件，之後可以用選字加減 */
  function shown() {
    const group = currentGroup();
    if (!group) return [];
    const key = listKey();
    if (!state.lists[key]) state.lists[key] = state.rows.filter((r) => r.group === group).map((r) => ({ ...r, use: r.known }));
    return state.lists[key];
  }

  /** 換廠商或改類別：料件清單跟著換，附註各類分開留 */
  function change(update) {
    const before = listKey();
    update();
    const after = listKey();
    if (before !== after) {
      state.notes[before] = [$('orderNote').value, state.autoNote];
      [$('orderNote').value, state.autoNote] = state.notes[after] || ['', ''];
      syncNote();
      $('makeStatus').className = 'status';
      $('wordInput').value = '';
      $('wordBox').open = currentGroup() === 'other';
    }
    if (!isOther()) save(VENDOR_KEY, state.vendor);
    renderForms();
    renderItems();
  }

  // ---------------------------------------------------------------------------
  // 分頁
  // ---------------------------------------------------------------------------
  function showTab(name) {
    for (const t of ['boards', 'order']) {
      $(`tab-${t}`).setAttribute('aria-selected', String(t === name));
      $(`panel-${t}`).hidden = t !== name;
    }
    save(TAB_KEY, name);
  }

  // ---------------------------------------------------------------------------
  // 讀檔
  // ---------------------------------------------------------------------------
  const scripts = {};
  /** Excel 元件比較大，用到才載入 */
  function loadScript(src) {
    if (!scripts[src]) {
      scripts[src] = new Promise((resolve, reject) => {
        const el = document.createElement('script');
        el.src = src;
        el.onload = resolve;
        el.onerror = () => {
          delete scripts[src];
          reject(new Error('Excel 元件沒有載入，請檢查網路後重新整理網頁'));
        };
        document.head.appendChild(el);
      });
    }
    return scripts[src];
  }

  const toB64 = (u8) => {
    let s = '';
    for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode(...u8.subarray(i, i + 8192));
    return btoa(s);
  };
  const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

  /** 讀檔的訊息在上面，產生訂購單的訊息在按鈕旁邊 */
  function setStatus(kind, html, id) {
    const el = $(id || 'orderStatus');
    el.className = `status show ${kind}`;
    el.innerHTML = html;
  }

  /** 料單和空白格式可以一起丟進來，看內容決定是哪一種 */
  async function handleFiles(fileList) {
    const files = [...(fileList || [])];
    if (!files.length) return;
    showTab('order');
    $('makeStatus').className = 'status';
    setStatus('info', '正在讀取…');
    const messages = [];
    let bad = false;
    try {
      await Promise.all([loadScript('vendor/sheetjs/xlsx.full.min.js'), loadScript('vendor/fflate/fflate.min.js')]);
      for (const file of files) {
        try {
          const text = readOne(file.name, new Uint8Array(await file.arrayBuffer()));
          if (text) messages.push(text);
        } catch (e) {
          bad = true;
          messages.push(`⚠「${esc(file.name)}」不能用：${esc(e.message || e)}`);
        }
      }
    } catch (e) {
      bad = true;
      messages.push(`⚠ ${esc(e.message || e)}`);
    }
    renderForms();
    renderItems();
    const all = [...messages, ...orderSummary()];
    const warn = bad || all.some((m) => m.startsWith('⚠'));
    setStatus(warn ? 'warn' : 'ok', all.join('<br>'));
  }

  function readOne(name, data) {
    if (!/\.xlsx?$/i.test(name)) throw new Error('請選 Excel 檔（.xls 或 .xlsx）');
    let wb;
    try {
      wb = window.XLSX.read(data, { type: 'array' });
    } catch (e) {
      throw new Error('檔案打不開，可能壞掉或有設密碼');
    }
    for (const sheet of wb.SheetNames) {
      const parsed = order.parseOrderSheet(window.XLSX.utils.sheet_to_json(wb.Sheets[sheet], { header: 1, raw: true, defval: '' }));
      if (parsed) {
        // 換另一張料單時，上一張的單號、案名不能留著
        if (state.fileName) {
          for (const id of ['orderNo', 'orderProject', 'orderNote']) $(id).value = '';
          state.autoNote = '';
          state.notes = {};
          state.made.clear();
        }
        state.fileName = name;
        state.total = parsed.total;
        state.rows = parsed.rows;
        state.lists = {};
        $('wordInput').value = '';
        syncNote();
        return '';
      }
    }
    if (!/\.xlsx$/i.test(name)) throw new Error('裡面找不到料件，請確認是「裁板料單」');
    let parts;
    try {
      parts = window.fflate.unzipSync(data);
    } catch (e) {
      throw new Error('檔案打不開，可能壞掉或有設密碼');
    }
    const form = order.readForm(parts);
    const vendor = order.vendorName(name, form);
    const old = state.forms.findIndex((f) => f.vendor === vendor);
    const blank = !form.vendor && !/--/.test(name);
    const entry = { vendor, fileName: name, b64: toB64(data), group: blank ? 'other' : (old >= 0 && state.forms[old].group) || null, blank, edges: !!(form.cols.edgeL && form.cols.edgeW) };
    change(() => {
      if (old >= 0) state.forms[old] = entry;
      else state.forms.push(entry);
      if (blank || !currentForm()) state.vendor = vendor;
    });
    const leftovers = form.leftovers.map((x) => `「${esc(x.name)}」`).join('');
    return save(FORMS_KEY, state.forms)
      ? `✓ 已記住「${esc(vendor)}」的格式，下次不用再選${blank ? '。② 已經換成它，料件自己選字、廠商自己填' : ''}${leftovers ? `（${leftovers}有別的資料，做訂購單時會拿掉）` : ''}`
      : `⚠「${esc(vendor)}」的格式這次可以用，但瀏覽器存不起來，下次要再選一次`;
  }

  // ---------------------------------------------------------------------------
  // 畫面
  // ---------------------------------------------------------------------------
  const caiText = (list) => order.cai(list).toFixed(2);
  const pieces = (list) => list.reduce((n, it) => n + it.Q, 0);

  function orderSummary() {
    if (!state.total) return [];
    const out = [];
    const { expected, actual } = state.total;
    if (expected != null && expected !== actual) out.push(`⚠ 料單寫 ${expected} 片，只讀到 ${actual} 片，請核對一下`);
    const found = kinds.map((g) => [g, state.rows.filter((it) => it.group === g.id && it.known)]).filter(([, list]) => list.length);
    if (found.length) {
      const all = expected === actual ? `（整張料單 ${actual} 片都讀到了）` : '';
      out.unshift(`✓ 找到${found.map(([g, list]) => `${g.label} ${list.length} 筆 ${pieces(list)} 片`).join('、')}${all}`);
    } else {
      out.unshift(`⚠ 這張料單沒有${kinds.map((g) => g.label).join('、')}的料件`);
    }
    for (const g of kinds) {
      const other = state.rows.filter((it) => it.group === g.id && !it.known);
      if (!other.length) continue;
      const names = [...new Set(other.map((it) => it.name))].map((n) => `「${esc(n)}」`).join('');
      out.push(`⚠ 另外有 ${other.length} 筆看起來也是${g.label}：${names}，先沒有打勾，要訂的話請自己勾`);
    }
    return out;
  }

  function renderForms() {
    const has = state.forms.length > 0;
    const blanks = state.forms.filter((f) => f.blank);
    const what = (f) => (f.blank ? '（自己選字、自己填廠商）' : groupOf(f) ? `（${labelOf(groupOf(f))}）` : '');
    $('vendorSelect').innerHTML = [...state.forms.filter((f) => !f.blank), ...(blanks.length ? blanks : [OTHER_FORM])]
      .map((f) => `<option value="${esc(f.vendor)}"${f.vendor === state.vendor ? ' selected' : ''}>${f === OTHER_FORM ? '其他廠商' : esc(f.vendor)}${what(f)}</option>`)
      .join('');
    $('otherFields').hidden = !isOther();
    $('groupAsk').innerHTML = state.forms
      .map((f, i) => (groupOf(f) ? '' : `<div class="first-time">「${esc(f.vendor)}」是訂什麼的？<div class="ask">${order.GROUPS.map((g) => `<button class="btn small secondary" type="button" data-form="${i}" data-group="${g.id}">${g.ask}</button>`).join('')}</div></div>`))
      .join('');
    $('vendorSelect').hidden = !has;
    $('vendorEmpty').hidden = has;
    $('formList').innerHTML = state.forms
      .map((f, i) => `<li>${esc(f.vendor)}<span class="summary-meta">（${esc(f.fileName)}）</span> ${f.blank ? '自己選字、自己填廠商' : `<label>訂 <select data-form="${i}">${groupOf(f) ? '' : '<option value="">還沒選</option>'}${order.GROUPS.map((g) => `<option value="${g.id}"${groupOf(f) === g.id ? ' selected' : ''}>${g.label}</option>`).join('')}</select></label>`} <button class="btn small secondary" type="button" data-remove="${i}">移除</button></li>`)
      .join('');
    $('formsBox').hidden = !has;
    renderFileName();
  }

  function renderItems() {
    const group = currentGroup();
    const list = shown();
    $('orderItems').hidden = !state.fileName || !group;
    if (!group) return;
    const label = labelOf(group);
    $('orderTitle').textContent = isOther() ? '自己選要訂的料件' : `${state.vendor ? `要跟「${state.vendor}」訂的料件` : '要訂的料件'}（${label}）`;
    $('orderNone').textContent = list.length ? '' : group === 'other' ? '還沒有選。按上面的字，料件就會出現在這裡' : `這張料單沒有${label}，不用跟這家訂`;
    $('orderTable').hidden = !list.length;
    const edges = !!(currentForm() && currentForm().edges);
    $('orderTable').classList.toggle('with-cai', group === 'other');
    $('orderTable').classList.toggle('with-edges', edges);
    $('noteHint').textContent = group === 'board' ? '（有標黃色的會自動帶，可以改，會印在訂購單最下面）' : '（要的話自己寫，會印在訂購單最下面）';
    $('orderBody').innerHTML = list
      .map(
        (it, i) => `<tr class="${it.use ? '' : 'off'}${it.mark ? ' mark' : ''}">
          <td><input type="checkbox" data-i="${i}" data-f="use"${it.use ? ' checked' : ''} aria-label="第 ${i + 1} 筆要訂"></td>
          <td>${esc(it.name)}</td><td>${esc(it.color)}</td>
          <td class="num">${esc(it.L)}</td><td class="edge">${esc(it.edgeL)}</td><td class="num">${esc(it.W)}</td><td class="edge">${esc(it.edgeW)}</td><td class="num">${esc(it.T)}</td><td class="num"><b>${it.Q}</b></td><td class="num cai">${caiText([it])}</td>
          <td class="remark">${esc(order.remarkOf(it, { edgeL: edges, edgeW: edges }))}</td>
          <td><input type="checkbox" data-i="${i}" data-f="mark"${it.mark ? ' checked' : ''} aria-label="第 ${i + 1} 筆標黃色"></td>
        </tr>`
      )
      .join('');
    renderWords();
    renderCount();
  }

  /** 選字：料單上每一種名稱一個按鈕；打字就只剩有那個字的，另外多一個「全部」 */
  function renderWords() {
    const q = $('wordInput').value.trim();
    const hits = order.search(state.rows, q);
    const words = order.wordList(state.rows).filter((w) => !q || order.search([{ name: w.word }], q).length);
    const chips = words.map((w) => [w.word, w.rows]);
    if (hits.length) chips.unshift([`有「${q}」的全部`, hits]);
    const now = new Set(shown().map((it) => it.i));
    state.chips = chips.map(([, rows]) => rows);
    $('wordList').innerHTML = chips
      .map(([word, rows], i) => `<button class="chip" type="button" data-chip="${i}" aria-pressed="${rows.every((r) => now.has(r.i))}">${esc(word)} <small>${rows.length} 筆</small></button>`)
      .join('');
    $('wordNone').textContent = q && !chips.length ? `料單上沒有「${q}」` : '';
  }

  /** 按一下加進清單，再按一下拿掉 */
  function toggleWord(rows) {
    const list = shown();
    const picked = new Set(rows.map((r) => r.i));
    const all = rows.every((r) => list.some((it) => it.i === r.i));
    const rest = list.filter((it) => !picked.has(it.i));
    const added = all ? [] : rows.map((r) => ({ ...(list.find((it) => it.i === r.i) || r), use: true }));
    state.lists[listKey()] = [...rest, ...added].sort((a, b) => a.i - b.i);
    syncNote();
    renderItems();
  }

  function renderCount() {
    const use = shown().filter((it) => it.use);
    const cai = currentGroup() === 'other' ? `，才數小計 ${caiText(use)}` : '';
    $('orderCount').textContent = shown().length ? `要訂 ${use.length} 筆，共 ${pieces(use)} 片${cai}` : '';
  }

  /** 外訂的附註跟著標黃的料件更新，使用者自己改過就不動；別類的附註都由使用者自己寫 */
  function syncNote() {
    if ($('orderNote').value !== state.autoNote) return;
    state.autoNote = currentGroup() === 'board' ? order.markNote(shown().filter((it) => it.use)) : '';
    $('orderNote').value = state.autoNote;
  }

  function inputs() {
    const [y, m, d] = $('orderDate').value.split('-').map(Number);
    const text = (id) => $(id).value.trim();
    return {
      vendor: isOther() ? text('otherName') : state.vendor,
      to: isOther() ? { name: text('otherName'), tel: text('otherTel'), fax: text('otherFax') } : null,
      orderNo: $('orderNo').value.trim(),
      project: $('orderProject').value.trim(),
      date: y ? { y, m, d } : null,
      note: $('orderNote').value.trim(),
    };
  }

  const fileName = (v) => order.orderFileName({ ...v, vendor: v.vendor || '訂購單' });
  function renderFileName() {
    const v = inputs();
    $('orderFileName').textContent = (v.vendor || isOther()) && v.date ? `檔名：${fileName(v)}` : '';
  }

  // ---------------------------------------------------------------------------
  // 產生
  // ---------------------------------------------------------------------------
  function missing(v, items) {
    if (!state.fileName) return ['請先選「裁板料單」Excel', 'orderDrop'];
    if (!state.forms.length) return ['請先加入廠商的空白格式', 'formDrop'];
    if (!currentGroup()) return [`請先選「${esc(v.vendor)}」是訂什麼的`, 'groupAsk'];
    if (!shown().length && currentGroup() === 'other') return ['還沒有選要訂的料件，請先按要訂的字', 'orderItems'];
    if (!shown().length) return [`這張料單沒有${labelOf(currentGroup())}，不用跟「${esc(v.vendor)}」訂`, 'vendorSelect'];
    if (!items.length) return ['沒有勾選要訂的料件', 'orderItems'];
    if (!v.orderNo && !isOther()) return ['請填單號', 'orderNo'];
    if (!v.date) return ['請填訂購日期', 'orderDate'];
    return null;
  }

  async function generate() {
    const v = inputs();
    const items = shown().filter((it) => it.use);
    const miss = missing(v, items);
    if (miss) {
      setStatus('warn', `⚠ ${miss[0]}`, 'makeStatus');
      const el = $(miss[1]);
      el.scrollIntoView({ block: 'center' });
      el.focus();
      return;
    }
    try {
      await loadScript('vendor/fflate/fflate.min.js');
      const open = (form) => window.fflate.unzipSync(fromB64(form.b64));
      let form = currentForm();
      if (form === OTHER_FORM) {
        form = state.forms[order.plainest(state.forms.map(open))];
        if (!form) throw new Error('記住的格式都沒有「致：」那一格，沒辦法換廠商');
      }
      const out = window.fflate.zipSync(order.fillForm(open(form), { ...v, items, cai: currentGroup() === 'other' }));
      const name = fileName(v);
      const url = URL.createObjectURL(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      for (const it of items) state.made.add(it.i);
      const rest = kinds.filter((g) => state.rows.some((r) => r.group === g.id && r.known) && !state.rows.some((r) => r.group === g.id && state.made.has(r.i)));
      const more = rest.length ? `<br>這張料單還有${rest.map((g) => g.label).join('、')}，要訂的話到上面換廠商，再按一次` : '';
      setStatus('ok', `✓ 已下載「${esc(name)}」：${items.length} 筆、${pieces(items)} 片${more}`, 'makeStatus');
    } catch (e) {
      console.error(e);
      setStatus('err', `產生不了訂購單：${esc(e.message || e)}`, 'makeStatus');
    }
  }

  // ---------------------------------------------------------------------------
  function init() {
    for (const t of ['boards', 'order']) $(`tab-${t}`).addEventListener('click', () => showTab(t));
    showTab(load(TAB_KEY, 'boards') === 'order' ? 'order' : 'boards');

    const now = new Date();
    const two = (n) => String(n).padStart(2, '0');
    $('orderDate').value = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;

    for (const id of ['orderFile', 'formFile']) {
      $(id).addEventListener('change', (e) => {
        const files = [...e.target.files];
        e.target.value = ''; // 同一個檔案可以再選一次
        handleFiles(files);
      });
    }
    $('vendorSelect').addEventListener('change', (e) => change(() => (state.vendor = e.target.value)));
    const setGroup = (i, group) =>
      change(() => {
        state.forms[i].group = group;
        state.vendor = state.forms[i].vendor; // 直接換到這家，看得到清單對不對
        save(FORMS_KEY, state.forms);
      });
    $('groupAsk').addEventListener('click', (e) => {
      if (e.target.dataset.group) setGroup(Number(e.target.dataset.form), e.target.dataset.group);
    });
    $('formList').addEventListener('change', (e) => {
      if (e.target.value) setGroup(Number(e.target.dataset.form), e.target.value);
    });
    for (const id of ['orderNo', 'orderProject', 'orderDate', 'otherName']) $(id).addEventListener('input', renderFileName);
    $('orderBody').addEventListener('change', (e) => {
      const { i, f } = e.target.dataset;
      if (!f) return;
      const it = shown()[Number(i)];
      it[f] = e.target.checked;
      const tr = e.target.closest('tr');
      tr.classList.toggle('off', !it.use);
      tr.classList.toggle('mark', it.mark);
      renderCount();
      syncNote();
    });
    $('formList').addEventListener('click', (e) => {
      const i = e.target.dataset.remove;
      if (i == null) return;
      const gone = state.forms[Number(i)];
      change(() => {
        state.forms.splice(Number(i), 1);
        if (state.vendor === gone.vendor) state.vendor = state.forms.length ? state.forms[0].vendor : '';
        save(FORMS_KEY, state.forms);
      });
      setStatus('info', `已移除「${esc(gone.vendor)}」的格式`);
    });
    $('wordInput').addEventListener('input', renderWords);
    $('wordList').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-chip]');
      if (chip) toggleWord(state.chips[Number(chip.dataset.chip)]);
    });
    $('makeOrder').addEventListener('click', generate);
    if (!currentForm()) state.vendor = state.forms.length ? state.forms[0].vendor : '';
    renderForms();
    renderItems();
  }

  init();
  window.OrderApp = { handleFiles, showTab };
})();
