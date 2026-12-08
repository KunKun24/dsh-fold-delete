window.__ModuleLoader__.load({
  id: 'dsh-fold-delete',
  factory: (require) => {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback, useRef } = React;

    const NS = 'dsh-fold-delete';
    const STORAGE_KEY = 'dsh-fold-delete';
    const VERSION = '1.4.0';
    const REPO = 'KunKun24/dsh-fold-delete';

    function compareVersions(a, b) {
      const pa = String(a || '').replace(/^v/, '').split('.').map((x) => Number(x) || 0);
      const pb = String(b || '').replace(/^v/, '').split('.').map((x) => Number(x) || 0);
      for (let i = 0; i < 3; i += 1) {
        const d = (pa[i] || 0) - (pb[i] || 0);
        if (d) return d > 0 ? 1 : -1;
      }
      return 0;
    }

    /** 面板打开时比对 GitHub 最新 Release；失败静默，不阻塞渲染。 */
    function checkUpdate(onNewer) {
      const key = 'dsh-update:' + REPO;
      try {
        const cached = JSON.parse(window.localStorage.getItem(key) || 'null');
        if (cached && Date.now() - cached.at < 6 * 3600 * 1000) {
          if (cached.latest && compareVersions(cached.latest, VERSION) > 0) onNewer(cached.latest);
          return;
        }
      } catch (error) { /* ignore */ }
      fetch('https://api.github.com/repos/' + REPO + '/releases/latest', {
        headers: { accept: 'application/vnd.github+json' },
      }).then((r) => (r.ok ? r.json() : null)).then((d) => {
        const tag = String((d && d.tag_name) || '').replace(/^v/, '');
        if (!tag) return;
        try { window.localStorage.setItem(key, JSON.stringify({ at: Date.now(), latest: tag })); } catch (e) {}
        if (compareVersions(tag, VERSION) > 0) onNewer(tag);
      }).catch(() => { /* silent */ });
    }
    const MIN_COUNT = 5;
    const MAX_COUNT = 200;
    const DEFAULT_COUNT = 20;

    const MUTED = 'var(--dsw-alias-label-secondary, #8b93a7)';
    const LINE = 'var(--dsw-alias-border-l, rgba(128,128,128,.22))';
    const BRAND = 'var(--dsw-alias-brand-primary, #4d6bfe)';
    const DANGER = 'var(--dsw-alias-state-error-primary, #ff5c5c)';
    const DANGER_HOVER = 'color-mix(in srgb, var(--dsw-alias-state-error-primary, #ff5c5c) 12%, transparent)';
    const LABEL_TERTIARY = 'var(--dsw-alias-label-tertiary, #8b93a7)';
    const LABEL_PRIMARY = 'var(--dsw-alias-label-primary, #1a2332)';

    /* ------------------------------------------------------------------ *
     * settings store (localStorage: dsh-fold-delete)
     * ------------------------------------------------------------------ */

    function clampCount(value) {
      const n = Math.round(Number(value));
      if (!Number.isFinite(n)) return DEFAULT_COUNT;
      return Math.min(MAX_COUNT, Math.max(MIN_COUNT, n));
    }

    function readSettings() {
      let raw = null;
      try {
        raw = window.localStorage.getItem(STORAGE_KEY);
      } catch (error) {
        raw = null;
      }
      let value = {};
      if (raw) {
        try {
          value = JSON.parse(raw) || {};
        } catch (error) {
          value = {};
        }
      }
      return {
        foldEnabled: value.foldEnabled !== false,
        foldCount: value.foldCount === undefined ? DEFAULT_COUNT : clampCount(value.foldCount),
        autoTier: value.autoTier === true,
      };
    }

    let settings = readSettings();
    const listeners = new Set();

    function persist() {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
      } catch (error) {
        /* private mode / quota — keep the in-memory value */
      }
    }

    function updateSettings(patch) {
      settings = Object.assign({}, settings, patch);
      persist();
      listeners.forEach((fn) => {
        try {
          fn(settings);
        } catch (error) {
          /* ignore a broken subscriber */
        }
      });
      scheduleApply();
    }

    /* ------------------------------------------------------------------ *
     * shared plumbing
     * ------------------------------------------------------------------ */

    /* 按对话长度分档：短对话不折、长对话多留几条，避免 20 条在千条会话里显得突兀。 */
    function tierCount(total) {
      if (total < 60) return Math.max(1, total);
      if (total < 200) return 30;
      if (total < 600) return 60;
      return 100;
    }

    const STYLE_ID = 'dsh-fold-delete-style';
    const FOLD_ATTR = 'data-dsh-fold-delete';
    const FLOW_SELECTOR = '[data-slot="conversation.chat.flow"]';

    function ensureStyle() {
      if (document.getElementById(STYLE_ID) !== null) return;
      const el = document.createElement('style');
      el.id = STYLE_ID;
      /* Hiding only ever touches an attribute we own: React never renders it,
         and no node is inserted, moved or removed. */
      el.textContent = '[' + FOLD_ATTR + ']{display:none!important}';
      document.head.appendChild(el);
    }

    let rafId = 0;
    function scheduleApply() {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        applyFold();
      });
    }

    /* ------------------------------------------------------------------ *
     * feature 2 — fold older messages
     * ------------------------------------------------------------------ */

    /* Extra messages revealed by the floating control, on top of foldCount. */
    let revealed = 0;
    let revealedSession = null;

    /*
     * A row counts toward N when it is a real transcript message.
     * Reasoning never counts: `turn-process` rows carry the thinking block,
     * and data-chat-group-part="reasoning" marks reasoning rows that live
     * outside one. Turn tails are footers and step-process group seats
     * (data-chat-group-key) are collapsed tool groups, so neither of them
     * eats the budget either.
     */
    function isMessageRow(row) {
      if (!(row instanceof HTMLElement)) return false;
      const kind = row.getAttribute('data-chat-flow-kind');
      if (kind === null) return false;
      if (kind === 'turn-process') return false;
      if (kind === 'turn-tail') return false;
      if (kind === 'turn-max-tokens') return false;
      if (row.getAttribute('data-chat-group-part') === 'reasoning') return false;
      if (row.hasAttribute('data-chat-group-key')) return false;
      if (row.hasAttribute('hidden')) return false;
      if (row.childElementCount === 0) return false;
      return true;
    }

    function sessionKeyOf(flow) {
      const host = flow.closest('[data-conversation-session]');
      if (host === null) return '';
      return host.getAttribute('data-conversation-session') || '';
    }

    let hiddenTotal = 0;
    let messageTotal = 0;
    let hasFlow = false;

    function applyFold() {
      const flows = document.querySelectorAll(FLOW_SELECTOR);
      hiddenTotal = 0;
      messageTotal = 0;
      hasFlow = false;

      if (flows.length > 0) {
        const key = sessionKeyOf(flows[0]);
        if (key !== revealedSession) {
          revealedSession = key;
          revealed = 0;
        }
      }

      for (const flow of flows) {
        if (!(flow instanceof HTMLElement)) continue;
        hasFlow = true;

        const scroller = flow.closest('[data-conversation-scroll]');
        const atBottom =
          scroller === null
            ? false
            : scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;

        const rows = Array.from(flow.children);
        const countable = rows.filter(isMessageRow);
        if (countable.length > messageTotal) messageTotal = countable.length;

        const base = settings.autoTier ? tierCount(countable.length) : settings.foldCount;
        const budget = base + revealed;
        let boundary = -1;
        if (settings.foldEnabled && countable.length > budget) {
          const anchor = countable[countable.length - budget];
          boundary = rows.indexOf(anchor);
        }

        for (let index = 0; index < rows.length; index += 1) {
          const row = rows[index];
          const hide = boundary > 0 && index < boundary;
          const marked = row.hasAttribute(FOLD_ATTR);
          if (hide) {
            if (!marked) row.setAttribute(FOLD_ATTR, '');
            hiddenTotal += 1;
          } else if (marked) {
            row.removeAttribute(FOLD_ATTR);
          }
        }

        if (atBottom && scroller !== null) scroller.scrollTop = scroller.scrollHeight;
      }

      renderPill();
    }

    /* ------------------------------------------------------------------ *
     * floating "expand older" control (plain DOM, never inside React's tree)
     * ------------------------------------------------------------------ */

    let pill = null;
    let pillSignature = '';

    function ensurePill() {
      if (pill !== null && pill.isConnected) return pill;
      pill = document.createElement('div');
      pill.id = 'dsh-fold-delete-pill';
      pill.setAttribute('data-dsh-fold-delete', 'pill');
      pill.style.cssText = [
        'display:none',
        'justify-content:center',
        'align-items:center',
        'margin:12px auto 4px',
        'user-select:none',
      ].join(';');
      /* Never steal focus from the composer. */
      pill.addEventListener('mousedown', (event) => event.preventDefault());
      return pill;
    }

    function pillButton(label, title, onClick) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      if (title) button.title = title;
      button.style.cssText = [
        'border:0',
        'border-radius:999px',
        'padding:4px 10px',
        'font-size:12px',
        'line-height:1.3',
        'cursor:pointer',
        'font-family:inherit',
        'color:var(--dsw-alias-text-primary, #e7e9ee)',
        'background:rgba(128,128,128,.18)',
      ].join(';');
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        onClick();
      });
      return button;
    }

    function buildPillContent(hidden) {
      const el = ensurePill();
      el.textContent = '';

      const text = document.createElement('span');
      text.textContent = hidden > 0 ? '更早的 ' + hidden + ' 条已折叠' : '已展开全部较早消息';
      el.appendChild(text);

      if (hidden > 0) {
        const base = settings.autoTier ? tierCount(messageTotal) : settings.foldCount;
        const batch = Math.max(1, base);
        el.appendChild(
          pillButton('展开 ' + batch + ' 条', '再多显示 ' + batch + ' 条更早的消息', () => {
            revealed += settings.foldCount;
            applyFold();
          }),
        );
        el.appendChild(
          pillButton('跳到最新', '直接滚到对话末尾', () => {
            try {
              const root = document.querySelector('[data-message-scroll], main');
              if (root) root.scrollTop = root.scrollHeight;
              const composer = document.querySelector('textarea, [contenteditable="true"]');
              if (composer && composer.focus) composer.focus({ preventScroll: true });
            } catch (error) { /* ignore */ }
          }),
        );
        el.appendChild(
          pillButton('全部展开', '显示本对话所有已加载的消息', () => {
            revealed = Math.max(messageTotal, revealed) + 1;
            applyFold();
          }),
        );
      } else if (revealed > 0) {
        el.appendChild(
          pillButton('收起', '重新只显示最近 ' + settings.foldCount + ' 条', () => {
            revealed = 0;
            applyFold();
          }),
        );
      }
    }

    /* 把展开控件内联到消息流顶部，避免浮动遮挡内容。 */
    function positionPill() {
      if (pill === null || pill.style.display === 'none') return;
      const flow = document.querySelector('[data-slot="conversation.chat.flow"]');
      if (flow === null) return;
      if (pill.parentElement === flow && flow.firstElementChild === pill) return;
      try {
        flow.insertBefore(pill, flow.firstChild);
      } catch (error) {}
    }

    function renderPill() {
      const active = hasFlow && settings.foldEnabled && (hiddenTotal > 0 || revealed > 0);
      if (!active) {
        if (pill !== null) pill.style.display = 'none';
        return;
      }
      const el = ensurePill();
      const signature = hiddenTotal + ':' + revealed + ':' + settings.foldCount;
      if (signature !== pillSignature) {
        pillSignature = signature;
        buildPillContent(hiddenTotal);
      }
      el.style.display = 'flex';
      positionPill();
    }


    /* ------------------------------------------------------------------ *
     * 删除会话（来自 dsh-session-tools）
     * ------------------------------------------------------------------ */

    /* 配色全部走 DSH 主题 token：主题切换（浅色 / 深色 / 跟随系统）时自动跟着变，
       不再写死两套色板。fallback 只是 token 缺失时的兜底。 */
    function theme() {
      return {
        card: 'var(--dsw-alias-bg-layer-2, #ffffff)',
        text: 'var(--dsw-alias-label-primary, #1a2332)',
        muted: 'var(--dsw-alias-label-secondary, #5b6678)',
        line: 'var(--dsw-alias-border-l, rgba(16,24,40,.12))',
        mask: 'var(--dsw-alias-bg-mask-1, rgba(0,0,0,.32))',
        blur: 'var(--dsw-mask-blur, blur(2px))',
        shadow: 'var(--dsw-elevation-prominent, 0 18px 48px rgba(16,24,40,.18))',
        radius: 'var(--dsw-radius-lg, 14px)',
      };
    }

    const dialogListeners = new Set();
    let dialog = null;
    let toastText = '';
    let toastTimer = null;
    const toastListeners = new Set();

    function openDialog(next) {
      dialog = next;
      dialogListeners.forEach((fn) => fn(dialog));
    }
    function toast(text) {
      toastText = text;
      toastListeners.forEach((fn) => fn(toastText));
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        toastText = '';
        toastListeners.forEach((fn) => fn(''));
      }, 2600);
    }

    function sessionIdOf(props) {
      return (
        (props && props.sessionId) ||
        (props && props.id) ||
        (props && props.session && props.session.id) ||
        ''
      );
    }


    const itemStyle = {
      display: 'flex', alignItems: 'center', gap: 8, width: '100%',
      minHeight: 34, padding: '6px 8px', borderRadius: 8, border: 0,
      background: 'transparent', color: 'inherit', cursor: 'pointer',
      fontSize: 13, lineHeight: '20px', textAlign: 'left', font: 'inherit',
    };
    const dangerStyle = { ...itemStyle, color: DANGER };

    function icon(paths, size) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round',
        style: { flex: 'none', opacity: 0.9 },
      }, paths.map((d, i) => h('path', { key: i, d })));
    }

    function ExportItem(props) {
      const [, setMenuOpen] = props.useMenuOpenState();
      const id = sessionIdOf(props);
      return h('button', {
        type: 'button', role: 'menuitem', className: 'item', style: itemStyle,
        onMouseEnter: (e) => { e.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.12))'; },
        onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
        onClick: () => {
          setMenuOpen(false);
          void downloadMarkdown(id, props.displayTitle);
        },
      },
        icon(['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M7 10l5 5 5-5', 'M12 15V3'], 14),
        h('span', null, '导出对话（Markdown）')
      );
    }

    function DeleteItem(props) {
      const [, setMenuOpen] = props.useMenuOpenState();
      const id = sessionIdOf(props);
      return h('button', {
        type: 'button', role: 'menuitem', style: dangerStyle,
        onMouseEnter: (e) => { e.currentTarget.style.background = DANGER_HOVER; },
        onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
        onClick: () => {
          setMenuOpen(false);
          openDialog({ id, title: props.displayTitle || id });
        },
      },
        icon(['M3 6h18', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2', 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6'], 14),
        h('span', null, '删除会话')
      );
    }

    /* 新版侧边栏没有 ⋮ 菜单，行尾（hover 时）直接给一个删除按钮。
       props 由 sidebar.workspaces.session.row.action 的 owner share 提供：{ sessionId, displayTitle }。 */
    function RowDeleteButton(props) {
      const id = sessionIdOf(props);
      if (!id) return null;
      /* 与官方 Rows.module.css `.iconButton` 完全一致：24×24、margin -4、14px 图标、
         hover 只做 tertiary → primary 的文字色过渡（无红字、无背景色），
         focus-visible 用 -2px 的内缩焦点环。 */
      const base = {
        flex: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        width: 24, height: 24, margin: -4, padding: 0, border: 0, boxSizing: 'border-box',
        borderRadius: 'var(--dsw-radius-xs, 6px)', background: 'transparent',
        color: LABEL_TERTIARY, cursor: 'pointer', outlineOffset: '-2px',
      };
      return h('button', {
        type: 'button',
        title: '删除会话',
        'aria-label': '删除会话',
        style: base,
        onMouseEnter: (e) => {
          e.currentTarget.style.color = LABEL_PRIMARY;
        },
        onMouseLeave: (e) => {
          e.currentTarget.style.color = LABEL_TERTIARY;
        },
        onClick: (e) => {
          e.stopPropagation();
          e.preventDefault();
          openDialog({ id, title: props.displayTitle || id });
        },
      }, icon(['M3 6h18', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2', 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6', 'M10 11v6', 'M14 11v6'], 14));
    }


    function Dialog() {
      const [target, setTarget] = useState(dialog);
      const [ack, setAck] = useState(false);
      const [busy, setBusy] = useState(false);

      useEffect(() => {
        const fn = (next) => {
          setTarget(next);
          setAck(false);
          setBusy(false);
        };
        dialogListeners.add(fn);
        return () => dialogListeners.delete(fn);
      }, []);

      if (!target) return null;

      const close = () => openDialog(null);

      const confirm = async () => {
        if (!ack || busy) return;
        setBusy(true);
        try {
          const r = await fetch('/api/fold-delete/delete', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: target.id, confirm: true }),
          });
          const d = await r.json().catch(() => ({}));
          if (r.ok && d.ok) {
            toast('会话已删除');
            close();
          } else {
            toast(d.error || '删除失败');
            setBusy(false);
          }
        } catch (e) {
          toast('删除失败');
          setBusy(false);
        }
      };

      const th = theme();
      const stop = (e) => e.stopPropagation();

      return h('div', {
        style: {
          position: 'fixed', inset: 0, zIndex: 2147483001,
          background: th.mask, backdropFilter: th.blur, WebkitBackdropFilter: th.blur,
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
        },
        onClick: close,
      },
        h('div', {
          onClick: stop,
          style: {
            width: '100%', maxWidth: 420, borderRadius: th.radius, padding: '22px 22px 18px',
            background: th.card,
            border: '1px solid ' + th.line, color: th.text,
            boxShadow: th.shadow,
            fontFamily: 'inherit',
          },
        },
          h('div', { style: { fontSize: 16.5, fontWeight: 600, marginBottom: 10, color: DANGER, letterSpacing: '.2px' } }, '删除会话'),
          h('div', { style: { fontSize: 13, lineHeight: 1.75, color: th.muted, marginBottom: 16 } },
            '将永久删除「' + (target.title || target.id) + '」的全部内容，包括消息、思考过程与附件记录。',
            h('br'),
            h('strong', { style: { color: DANGER } }, '此操作不可恢复，无法撤销。')
          ),
          h('label', {
            style: { display: 'flex', alignItems: 'flex-start', gap: 9, fontSize: 13, cursor: 'pointer', lineHeight: 1.6 },
          },
            h('input', {
              type: 'checkbox', checked: ack,
              onChange: (e) => setAck(e.target.checked),
              style: { marginTop: 2, width: 16, height: 16, accentColor: DANGER, cursor: 'pointer' },
            }),
            h('span', null, '我已了解，确认永久删除')
          ),
          h('div', { style: { display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 20 } },
            h('button', {
              type: 'button', onClick: close,
              style: {
                height: 34, padding: '0 16px', borderRadius: 'var(--dsw-radius-sm, 8px)', cursor: 'pointer',
                border: '1px solid ' + th.line, background: 'transparent', color: th.text, fontSize: 13,
                fontFamily: 'inherit',
              },
            }, '取消'),
            h('button', {
              type: 'button', onClick: confirm, disabled: !ack || busy,
              style: {
                height: 34, padding: '0 16px', borderRadius: 'var(--dsw-radius-sm, 8px)', border: 0, fontSize: 13,
                cursor: ack && !busy ? 'pointer' : 'not-allowed',
                background: DANGER, color: '#fff', fontWeight: 500,
                fontFamily: 'inherit',
                opacity: ack && !busy ? 1 : 0.45,
              },
            }, busy ? '删除中…' : '确认删除')
          )
        )
      );
    }

    function Toaster() {
      const [text, setText] = useState('');
      useEffect(() => {
        const fn = (t) => setText(t);
        toastListeners.add(fn);
        return () => toastListeners.delete(fn);
      }, []);
      if (!text) return null;
      return h('div', {
        style: {
          position: 'fixed', left: '50%', bottom: 28, transform: 'translateX(-50%)',
          padding: '10px 18px', borderRadius: 10, fontSize: 13, zIndex: 2147483002,
          background: theme().card, color: theme().text,
          border: '1px solid ' + theme().line, boxShadow: theme().shadow,
        },
      }, text);
    }

    /* ------------------------------------------------------------------ *
     * runtime wiring
     * ------------------------------------------------------------------ */

    let started = false;

    function startRuntime() {
      if (started) return;
      started = true;
      ensureStyle();

      window.addEventListener('resize', positionPill);
      window.addEventListener('scroll', positionPill, true);

      let applyTimer = null;
      const observer = new MutationObserver(() => {
        if (document.hidden) return;
        if (applyTimer !== null) return;
        applyTimer = setTimeout(() => {
          applyTimer = null;
          scheduleApply();
        }, 250);
      });
      observer.observe(document.body, { childList: true, subtree: true });

      scheduleApply();
    }

    /* ------------------------------------------------------------------ *
     * panel UI
     * ------------------------------------------------------------------ */

    function Icon({ size = 16 }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        },
        h('line', { key: 'l1', x1: 4, y1: 7, x2: 20, y2: 7 }),
        h('circle', { key: 'c1', cx: 9, cy: 7, r: 2.2, fill: 'currentColor', stroke: 'none' }),
        h('line', { key: 'l2', x1: 4, y1: 12, x2: 20, y2: 12 }),
        h('circle', { key: 'c2', cx: 15, cy: 12, r: 2.2, fill: 'currentColor', stroke: 'none' }),
        h('line', { key: 'l3', x1: 4, y1: 17, x2: 20, y2: 17 }),
        h('circle', { key: 'c3', cx: 7, cy: 17, r: 2.2, fill: 'currentColor', stroke: 'none' }),
      );
    }

    function Switch({ checked, onChange }) {
      return h(
        'button',
        {
          type: 'button',
          role: 'switch',
          'aria-checked': checked,
          onClick: () => onChange(!checked),
          style: {
            width: 46,
            height: 26,
            borderRadius: 13,
            border: 0,
            flex: 'none',
            cursor: 'pointer',
            padding: 0,
            background: checked ? BRAND : 'rgba(128,128,128,.35)',
            position: 'relative',
            transition: 'background .18s',
          },
        },
        h('span', {
          style: {
            position: 'absolute',
            top: 3,
            left: checked ? 23 : 3,
            width: 20,
            height: 20,
            borderRadius: '50%',
            background: '#fff',
            transition: 'left .18s',
            boxShadow: '0 1px 3px rgba(0,0,0,.3)',
          },
        }),
      );
    }

    function fmtBytes(bytes) {
      const n = Number(bytes) || 0;
      if (n < 1024) return n + ' B';
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
      if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
      return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
    }

    const smallButton = {
      fontSize: 12.5,
      padding: '5px 12px',
      borderRadius: 8,
      border: '1px solid ' + LINE,
      background: 'transparent',
      color: 'inherit',
      cursor: 'pointer',
    };

    function Row({ title, desc, checked, onChange, children }) {
      return h(
        'div',
        {
          style: {
            border: '1px solid ' + LINE,
            borderRadius: 12,
            padding: '14px 16px',
            marginBottom: 12,
            background: 'var(--dsw-alias-bg-secondary, transparent)',
          },
        },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 14 } },
          h(
            'div',
            { style: { flex: 1, minWidth: 0 } },
            h('div', { style: { fontSize: 14, fontWeight: 500 } }, title),
            desc
              ? h(
                  'div',
                  { style: { fontSize: 12, color: MUTED, marginTop: 3, lineHeight: 1.5 } },
                  desc,
                )
              : null,
          ),
          h(Switch, { checked: checked, onChange: onChange }),
        ),
        checked && children ? h('div', { style: { marginTop: 12 } }, children) : null,
      );
    }

    const inputStyle = {
      width: 96,
      boxSizing: 'border-box',
      padding: '8px 10px',
      fontSize: 13,
      borderRadius: 9,
      border: '1px solid ' + LINE,
      background: 'var(--dsw-alias-bg-primary, rgba(0,0,0,.15))',
      color: 'inherit',
      fontFamily: 'inherit',
      outline: 'none',
    };

    /** 「觉得好用点个 Star」：所有插件设置页统一的仓库入口。 */
    function RepoInvite() {
      return h('div', {
        style: {
          marginTop: 18, paddingTop: 14, borderTop: '1px solid ' + LINE,
          display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
          fontSize: 12.5, color: MUTED,
        },
      },
        h('span', { style: { color: '#f5a623' } }, '\u2605'),
        h('span', null, '觉得好用的话，点个 Star 吧'),
        h('a', {
          href: 'https://github.com/KunKun24/dsh-fold-delete',
          target: '_blank',
          rel: 'noopener noreferrer',
          style: { color: BRAND, textDecoration: 'none' },
        }, 'GitHub 仓库')
      );
    }

    function UpdateBadge() {
      const [latest, setLatest] = useState('');
      useEffect(() => { checkUpdate(setLatest); }, []);
      if (!latest) return null;
      return h('a', {
        href: 'https://github.com/' + REPO + '/releases/latest',
        target: '_blank',
        rel: 'noopener noreferrer',
        style: {
          display: 'inline-block', marginTop: 8, fontSize: 11.5, padding: '2px 8px',
          borderRadius: 999, textDecoration: 'none', color: '#1a7f37',
          background: 'rgba(46,160,67,.12)', border: '1px solid rgba(46,160,67,.3)',
        },
      }, 'v' + latest + ' 可用');
    }

    function Panel() {
      const [view, setView] = useState(() => Object.assign({}, settings));
      const [countText, setCountText] = useState(String(settings.foldCount));
      const [notice, setNotice] = useState('');
      const [purgeDays, setPurgeDays] = useState(30);
      const [purgeInfo, setPurgeInfo] = useState(null);
      const [purgeBusy, setPurgeBusy] = useState(false);
      const [purgeMsg, setPurgeMsg] = useState('');
      const timer = useRef(null);

      useEffect(() => {
        const fn = (next) => {
          setView(Object.assign({}, next));
          setCountText(String(next.foldCount));
        };
        listeners.add(fn);
        return () => {
          listeners.delete(fn);
        };
      }, []);

      useEffect(
        () => () => {
          if (timer.current !== null) clearTimeout(timer.current);
        },
        [],
      );

      const flash = useCallback((text) => {
        setNotice(text);
        if (timer.current !== null) clearTimeout(timer.current);
        timer.current = setTimeout(() => setNotice(''), 1600);
      }, []);

      const commitCount = useCallback(() => {
        const raw = String(countText).trim();
        const parsed = Number(raw);
        if (raw === '' || !Number.isFinite(parsed)) {
          setCountText(String(settings.foldCount));
          return;
        }
        const next = clampCount(parsed);
        setCountText(String(next));
        if (next !== settings.foldCount) {
          updateSettings({ foldCount: next });
          flash('已保存：折叠 ' + next + ' 条');
        }
      }, [countText, flash]);

      const callPurge = useCallback(async (payload) => {
        const r = await fetch('/api/fold-delete/purge', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.ok) throw new Error(d.error || '请求失败');
        return d;
      }, []);

      const scanPurge = useCallback(async () => {
        setPurgeBusy(true);
        setPurgeMsg('');
        try {
          const d = await callPurge({ days: purgeDays, dryRun: true });
          setPurgeInfo(d);
        } catch (e) {
          setPurgeInfo(null);
          setPurgeMsg(String(e && e.message ? e.message : e));
        }
        setPurgeBusy(false);
      }, [callPurge, purgeDays]);

      const runPurge = useCallback(async () => {
        if (!purgeInfo || purgeInfo.total === 0) return;
        setPurgeBusy(true);
        try {
          const d = await callPurge({ days: purgeDays, dryRun: false, confirm: true });
          setPurgeInfo(null);
          setPurgeMsg(
            '已删除 ' + d.count + ' 个会话（' + fmtBytes(d.bytes) + '）' +
              (d.failed ? '，失败 ' + d.failed + ' 个' : ''),
          );
        } catch (e) {
          setPurgeMsg(String(e && e.message ? e.message : e));
        }
        setPurgeBusy(false);
      }, [callPurge, purgeDays, purgeInfo]);

      return h(
        'div',
        { style: { padding: '20px 22px', maxWidth: 760, margin: '0 auto' } },

        h(
          'div',
          { style: { marginBottom: 18 } },
          h('div', { style: { fontSize: 17, fontWeight: 600, marginBottom: 4 } }, '界面设置'),
          h(
            'div',
            { style: { fontSize: 12.5, color: MUTED, lineHeight: 1.6 } },
            '这些设置只影响你自己的浏览器，不会影响其他成员。',
          ),
          h(UpdateBadge, null),
        ),

        h(
          Row,
          {
            title: '折叠较早消息',
            desc: '打开对话时只显示最近的若干条消息，更早的收起来；思考过程不计入条数。',
            checked: view.foldEnabled,
            onChange: (value) => updateSettings({ foldEnabled: value }),
          },
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
            h('span', { style: { fontSize: 13 } }, '显示最近'),
            h('input', {
              type: 'number',
              min: MIN_COUNT,
              max: MAX_COUNT,
              step: 1,
              inputMode: 'numeric',
              value: countText,
              'aria-label': '折叠条数',
              style: inputStyle,
              onChange: (event) => setCountText(event.target.value),
              onBlur: commitCount,
              onKeyDown: (event) => {
                event.stopPropagation();
                if (event.key === 'Enter') {
                  event.preventDefault();
                  commitCount();
                  event.currentTarget.blur();
                }
              },
            }),
            h('span', { style: { fontSize: 13, color: MUTED } }, '条消息（5–200）'),
          ),
          h(
            'div',
            { style: { marginTop: 12, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
            h(
              'div',
              { style: { flex: 1, minWidth: 220 } },
              h('div', { style: { fontSize: 13 } }, '按对话长度自动定条数'),
              h(
                'div',
                { style: { fontSize: 12, color: MUTED, marginTop: 2, lineHeight: 1.5 } },
                '短对话（<60 条）全部显示，长对话保留 30 / 60 / 100 条；关掉则用上面填的固定值。',
              ),
            ),
            h(Switch, {
              checked: view.autoTier,
              ariaLabel: '按对话长度自动定条数',
              onChange: (value) => updateSettings({ autoTier: value }),
            }),
          ),
          h(
            'div',
            { style: { marginTop: 10, fontSize: 12, color: MUTED, lineHeight: 1.6 } },
            '折叠后，对话顶部会出现一个浮动的「展开」按钮，点一次多显示一批；也可以点「全部展开」。',
          ),
        ),

        h(
          'div',
          {
            style: {
              border: '1px solid ' + LINE,
              borderRadius: 12,
              padding: '14px 16px',
              marginBottom: 12,
            },
          },
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
            h(
              'div',
              { style: { flex: 1, minWidth: 220 } },
              h('div', { style: { fontSize: 14, fontWeight: 500 } }, '批量清理'),
              h(
                'div',
                { style: { fontSize: 12, color: MUTED, marginTop: 3, lineHeight: 1.5 } },
                '扫描本机上「超过 N 天没有动过」的会话，确认后一次性删除；正在使用的会话不会被选中。删除不可恢复。',
              ),
            ),
            h('input', {
              type: 'number',
              min: 1,
              max: 3650,
              step: 1,
              inputMode: 'numeric',
              value: purgeDays,
              'aria-label': '清理天数',
              style: Object.assign({}, inputStyle, { width: 84 }),
              onChange: (event) => {
                const next = Math.max(1, Math.min(3650, Number(event.target.value) || 30));
                setPurgeDays(next);
                setPurgeInfo(null);
              },
            }),
            h('span', { style: { fontSize: 12, color: MUTED } }, '天前'),
            h(
              'button',
              {
                type: 'button',
                disabled: purgeBusy,
                onClick: scanPurge,
                style: smallButton,
              },
              purgeBusy ? '扫描中…' : '扫描',
            ),
          ),
          purgeInfo
            ? h(
                'div',
                { style: { marginTop: 10, fontSize: 12.5, color: MUTED, lineHeight: 1.7 } },
                purgeInfo.total === 0
                  ? '没有符合条件的会话（' + purgeDays + ' 天内动过的都保留）。'
                  : '找到 ' + purgeInfo.total + ' 个会话，共 ' + fmtBytes(purgeInfo.bytes) + '：' +
                    purgeInfo.items
                      .slice(0, 5)
                      .map((it) => it.id.slice(0, 8) + '（' + it.ageDays + ' 天' + (it.live ? '，运行中' : '') + '）')
                      .join('、') +
                    (purgeInfo.total > 5 ? ' 等' : ''),
                purgeInfo.total > 0
                  ? h(
                      'div',
                      { style: { marginTop: 8, display: 'flex', gap: 8 } },
                      h(
                        'button',
                        {
                          type: 'button',
                          disabled: purgeBusy,
                          onClick: runPurge,
                          style: Object.assign({}, smallButton, {
                            borderColor: 'rgba(207,34,46,.4)',
                            color: '#c92a2a',
                          }),
                        },
                        purgeBusy ? '删除中…' : '确认删除这 ' + purgeInfo.total + ' 个',
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          onClick: () => setPurgeInfo(null),
                          style: smallButton,
                        },
                        '取消',
                      ),
                    )
                  : null,
              )
            : null,
          purgeMsg ? h('div', { style: { marginTop: 8, fontSize: 12, color: MUTED } }, purgeMsg) : null,
        ),

        h(
          'div',
          {
            style: {
              marginTop: 16,
              padding: '12px 14px',
              borderRadius: 10,
              border: '1px dashed ' + LINE,
              fontSize: 12.5,
              lineHeight: 1.7,
              color: MUTED,
            },
          },
          h('div', { style: { fontWeight: 600, color: 'inherit', marginBottom: 6 } }, '说明'),
          '设置保存在本机浏览器（localStorage），刷新或重启后保持。' +
            '折叠只隐藏 DOM 上我们自己加的属性，不删除任何消息；' +
            '删除会话不可恢复，操作前需要勾选确认。',
        ),

        h(RepoInvite, { key: 'repo' }),

        notice ? h('div', { style: { marginTop: 10, fontSize: 12, color: MUTED } }, notice) : null,
      );
    }

    /* ------------------------------------------------------------------ *
     * plugin entry
     * ------------------------------------------------------------------ */

    /* 某个插槽在当前 DSH 版本里不存在时，inject 可能直接抛错；
       这里吞掉，让插件在其它版本上仍能注册剩下的插槽。 */
    function safeInject(ctx, name, factory) {
      try {
        ctx.slots.inject(name, factory);
      } catch (e) {
        try {
          console.warn('[dsh-fold-delete] slot unavailable:', name, e && e.message);
        } catch (_) {}
      }
    }

    function apply(ctx) {
      startRuntime();

      safeInject(ctx, 'sidebar.panellist', () =>
        ctx.slots.register(
          { name: 'sidebar.panellist', id: NS, order: 16, locale: NS, label: () => '对话设置' },
          Icon,
        ),
      );
      safeInject(ctx, 'main', () =>
        ctx.slots.register({ name: 'main', key: NS, locale: NS }, Panel),
      );

      /* 旧版：右键菜单里的一行（0.2.2 及更早的 ⋮ 菜单） */
      safeInject(ctx, 'sidebar.workspaces.session.menu.item', () =>
        ctx.slots.register(
          { name: 'sidebar.workspaces.session.menu.item', id: 'fold-delete-session', order: 510 },
          DeleteItem,
        ),
      );

      /* 新版：会话行 hover 时行尾的图标按钮（0.2.3+ 没有了 ⋮ 菜单） */
      safeInject(ctx, 'sidebar.workspaces.session.row.action', () =>
        ctx.slots.register(
          { name: 'sidebar.workspaces.session.row.action', id: 'fold-delete-row', order: 510 },
          RowDeleteButton,
        ),
      );

      safeInject(ctx, 'shell.overlay', () =>
        ctx.slots.register({ name: 'shell.overlay', id: 'fold-delete-dialog' }, () =>
          h(React.Fragment, null, h(Dialog), h(Toaster)),
        ),
      );
    }

    return { apply, inject: ['slots'] };
  },
});
