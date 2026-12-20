'use strict';
/**
 * 通用弹窗：输入框 / 多行文本 / 分享码复制，替代原生 prompt（Electron 不支持 window.prompt）
 * 依赖 index.html 里的 #dlgBackdrop / #dlg 骨架
 */
window.SkyDialog = (() => {
  const $ = (id) => document.getElementById(id);
  let backdrop = null;
  let dlg = null;
  let cur = null;

  function init() {
    if (dlg) return;
    backdrop = $('dlgBackdrop');
    dlg = $('dlg');
    if (!dlg) return;
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop) close(null);
    });
    document.addEventListener(
      'keydown',
      (e) => {
        if (!cur) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          close(null);
          return;
        }
        if (e.key === 'Enter' && !e.isComposing) {
          const tag = String((e.target && e.target.tagName) || '').toLowerCase();
          if (tag === 'textarea') return;
          const primary = dlg.querySelector('.dlg-btn.is-primary');
          if (primary) {
            e.preventDefault();
            e.stopPropagation();
            primary.click();
          }
        }
      },
      true
    );
  }

  function close(result) {
    if (!cur) return;
    const c = cur;
    cur = null;
    if (dlg) dlg.innerHTML = '';
    if (backdrop) backdrop.classList.add('is-hidden');
    c.resolve(result);
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  async function copyFromTextarea(ta) {
    const text = ta ? ta.value : '';
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      try {
        if (ta) {
          ta.focus();
          ta.select();
        }
        return document.execCommand('copy');
      } catch (_) {
        return false;
      }
    }
  }

  /**
   * @param {{title:string, message?:string, fields?:Array<{id:string,placeholder?:string,value?:string,type?:string,max?:number,min?:number}>, textarea?:{value?:string,placeholder?:string,rows?:number,readonly?:boolean}, buttons?:Array<{label:string,value?:any,kind?:'primary'|'normal'|'copy'}>, html?:string}} opts
   * @returns {Promise<{button:any, values:Object, text:string}|null>}
   */
  function open(opts) {
    init();
    if (!dlg) return Promise.resolve(null);
    if (cur) close(null);
    const o = opts || {};
    const fields = o.fields || [];
    const buttons = o.buttons || [
      { label: '取消', value: null, kind: 'normal' },
      { label: '确定', value: 'ok', kind: 'primary' },
    ];
    dlg.innerHTML = [
      `<header class="dlg-head"><h3 id="dlgTitle">${esc(o.title || '')}</h3><button class="icon-btn" id="dlgX" aria-label="关闭"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></header>`,
      '<div class="dlg-body">',
      o.message ? `<p class="dlg-msg">${esc(o.message)}</p>` : '',
      fields
        .map((f) => {
          if (f.type === 'select') {
            const opts = (f.options || [])
              .map((o) => `<option value="${esc(o.value)}"${String(o.value) === String(f.value == null ? '' : f.value) ? ' selected' : ''}>${esc(o.label)}</option>`)
              .join('');
            return `<select class="dlg-input dlg-select" id="dlgF_${esc(f.id)}">${opts}</select>`;
          }
          return `<input class="dlg-input" id="dlgF_${esc(f.id)}" type="${esc(f.type || 'text')}" placeholder="${esc(f.placeholder || '')}" value="${esc(f.value || '')}" ${f.max != null ? `maxlength="${f.max}"` : ''} ${f.min != null ? `min="${f.min}"` : ''} autocomplete="off" spellcheck="false" />`;
        })
        .join(''),
      o.textarea
        ? `<textarea class="dlg-textarea" id="dlgTa" rows="${o.textarea.rows || 5}" placeholder="${esc(o.textarea.placeholder || '')}" ${o.textarea.readonly ? 'readonly' : ''} spellcheck="false">${esc(o.textarea.value || '')}</textarea>`
        : '',
      o.html || '',
      '</div>',
      `<footer class="dlg-actions">${buttons
        .map((b, i) => `<button class="dlg-btn${b.kind === 'primary' ? ' is-primary' : ''}" data-i="${i}">${esc(b.label)}</button>`)
        .join('')}</footer>`,
    ].join('');
    backdrop.classList.remove('is-hidden');

    const finish = (buttonValue) => {
      const values = {};
      for (const f of fields) {
        const n = $('dlgF_' + f.id);
        values[f.id] = n ? n.value : '';
      }
      const ta = $('dlgTa');
      const text = ta ? ta.value : '';
      close({ button: buttonValue, values, text });
    };
    const x = $('dlgX');
    if (x) x.addEventListener('click', () => close(null));
    dlg.querySelectorAll('.dlg-btn').forEach((btn, i) => {
      btn.addEventListener('click', async () => {
        const b = buttons[i];
        if (b.kind === 'copy') {
          const ta = $('dlgTa');
          const ok = await copyFromTextarea(ta);
          const old = btn.textContent;
          btn.textContent = ok ? '已复制' : '复制失败，请手动 Ctrl+C';
          setTimeout(() => {
            btn.textContent = old;
          }, 1500);
          if (ta) ta.focus();
          return;
        }
        finish(b.value === undefined ? b.label : b.value);
      });
    });
    const firstInput = dlg.querySelector('input.dlg-input, textarea:not([readonly])');
    if (firstInput) setTimeout(() => firstInput.focus(), 30);
    return new Promise((resolve) => {
      cur = { resolve };
    });
  }

  async function ask({ title, message, placeholder, value, okText }) {
    const r = await open({
      title,
      message,
      fields: [{ id: 'text', placeholder: placeholder || '', value: value || '' }],
      buttons: [
        { label: '取消', value: null },
        { label: okText || '确定', value: 'ok', kind: 'primary' },
      ],
    });
    if (!r || r.button !== 'ok') return null;
    return String(r.values.text || '').trim();
  }

  async function showCode({ title, code, tip }) {
    await open({
      title,
      message: tip || '把下面的分享码复制发给对方，在曲库右键「导入分享码…」或编辑器「导入 → 导入分享码…」粘贴即可还原曲谱',
      textarea: { value: code, readonly: true, rows: 5 },
      buttons: [
        { label: '关闭', value: null },
        { label: '复制分享码', value: 'copy', kind: 'copy' },
      ],
    });
  }

  async function askShareCode() {
    const r = await open({
      title: '导入分享码',
      message: '粘贴好友发来的 SKY1: 开头的分享码',
      textarea: { value: '', placeholder: 'SKY1:...', rows: 4 },
      buttons: [
        { label: '取消', value: null },
        { label: '解析并打开', value: 'ok', kind: 'primary' },
      ],
    });
    if (!r || r.button !== 'ok') return null;
    return String(r.text || '').trim();
  }

  return { open, ask, showCode, askShareCode, close: () => close(null) };
})();