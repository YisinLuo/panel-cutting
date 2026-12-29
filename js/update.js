/*
 * 網頁自動更新：GitHub Pages 會讓瀏覽器沿用舊網頁最多 10 分鐘，分頁一直開著更不會更新。
 * 重新抓一次網頁，看 ?v=N 有沒有比現在的新：
 *  - 剛打開、還沒開始用：直接換成新版
 *  - 已經在用：只在上方顯示按鈕，不會把做到一半的資料弄不見
 */
(function () {
  'use strict';

  const versionIn = (text) => Number((/update\.js\?v=(\d+)/.exec(text) || [])[1] || 0);
  const current = versionIn(document.currentScript.src);
  const bar = document.getElementById('updateBar');
  const RELOADED_KEY = 'panelCutting.reloadedFor';
  document.getElementById('version').textContent = `版本 ${current}`;

  let inUse = false;
  for (const type of ['change', 'drop', 'input']) document.addEventListener(type, () => (inUse = true), true);

  /** 同一版只自動重新整理一次，免得伺服器還沒更新完時一直重整 */
  function firstTimeFor(version) {
    try {
      if (window.sessionStorage.getItem(RELOADED_KEY) === String(version)) return false;
      window.sessionStorage.setItem(RELOADED_KEY, String(version));
      return true;
    } catch (e) {
      return false;
    }
  }

  let checking = false;
  async function check(opening) {
    if (checking || !bar.hidden) return;
    checking = true;
    try {
      const res = await fetch(window.location.pathname, { cache: 'reload' });
      const latest = res.ok ? versionIn(await res.text()) : 0;
      if (latest > current) {
        if (opening && !inUse && firstTimeFor(latest)) window.location.reload();
        else bar.hidden = false;
      }
    } catch (e) {
      // 沒有網路時照用現在這一版
    } finally {
      checking = false;
    }
  }

  document.getElementById('updateNow').addEventListener('click', () => window.location.reload());
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) check(false);
  });
  window.setInterval(() => {
    if (!document.hidden) check(false);
  }, 5 * 60 * 1000);
  check(true);
})();
