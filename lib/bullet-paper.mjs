/**
 * bullet-paper.mjs — the résumé on screen as the sheets it prints on.
 *
 * bullet-versions.mjs shows a tailored résumé while its bullets are being
 * worded. A wording choice is also a layout choice: one more line can push a
 * role onto a second page. So the page shows the document the PDF step prints,
 * at the paper's own size, broken into pages where the printer breaks it.
 *
 * How the breaks are found without printing: the document flows through a CSS
 * multi-column box whose columns are exactly one page's content box (sheet
 * minus `--page-margin`). The browser fragments columns with the engine it
 * fragments printed pages with, so `break-inside`, `break-after` and the
 * widow and orphan rules of the template apply unchanged, and each column is
 * one sheet. tests/bullet-paper-browser.test.mjs holds this to the PDF: every
 * bullet lands on the same page in both.
 *
 * What has to match the PDF step (generate-pdf.mjs renderInPage) for that to
 * hold, and where it is done here:
 *   - the theme tokens of config/profile.yml and local fonts   printReady()
 *   - `@media print` rules apply, `@media screen` rules do not  printCss()
 *   - the sheet and its margin                                  the page script
 *
 * Text clean-up that generate-pdf.mjs does for ATS (long dashes to hyphens) is
 * not applied: the page shows the bead's own text, which is what gets edited.
 *
 * Hats: @cursorless/lib-embed allocates the hats and builds each hat element;
 * this file only places them. They sit in a layer above the text, positioned
 * from the measured box of each character, so turning hats on moves no word
 * and no page break. lib-embed's own renderLine() rewrites a line as one box
 * per character, which drops bold runs and kerning and can re-wrap a line.
 */

import { DEFAULT_PAGE_FORMAT, PAGE_HEIGHTS, PAGE_WIDTHS } from './page-format.mjs';

/** The lines a reader can select: the summary and every experience bullet. */
export const LINE_SELECTOR = '[data-ref="summary"], li[data-ref^="experience["]';

/**
 * A stylesheet as the printer reads it: `@media print` blocks are unwrapped,
 * blocks for `screen` only are dropped, everything else is kept.
 */
export function printCss(source) {
  // Comments go first: the templates' own comments mention "@media print" in prose.
  const css = source.replace(/\/\*[\s\S]*?\*\//g, '');
  let out = '';
  let pos = 0;
  for (;;) {
    const at = css.indexOf('@media', pos);
    if (at < 0) return out + css.slice(pos);
    const open = css.indexOf('{', at);
    if (open < 0) return out + css.slice(pos);
    let depth = 1;
    let end = open + 1;
    while (depth > 0 && end < css.length) {
      if (css[end] === '{') depth += 1;
      else if (css[end] === '}') depth -= 1;
      end += 1;
    }
    const query = css.slice(at + 6, open).toLowerCase();
    const print = /\bprint\b/.test(query) && !/\bnot\s+print\b/.test(query);
    const screenOnly = /\bscreen\b/.test(query) && !/\bnot\s+screen\b/.test(query) && !print;
    out += css.slice(pos, at);
    if (print) out += printCss(css.slice(open + 1, end - 1));
    else if (!screenOnly) out += css.slice(at, end);
    pos = end;
  }
}

/**
 * The same per-document steps generate-pdf.mjs runs before it prints: theme
 * tokens, the `@page` rule and inlined local fonts.
 */
export async function printReady(html, { format, country } = {}) {
  const [{ injectPrintPageCss, inlineLocalFonts }, { injectThemeStyle, readStyleTokens }] = await Promise.all([
    import('../generate-pdf.mjs'),
    import('../theme-style.mjs'),
  ]);
  return inlineLocalFonts(injectPrintPageCss(injectThemeStyle(html, readStyleTokens()), format, country));
}

const paperCss = (format) => `
<style id="bv-paper">
  html { background: #6f737a; }
  body { margin: 0 !important; padding: 24px !important; background: transparent !important; width: max-content; }
  #bv-stage { position: relative; --bv-pw: ${PAGE_WIDTHS[format]}; --bv-ph: ${PAGE_HEIGHTS[format]}; }
  #bv-bg { position: absolute; inset: 0; pointer-events: none; }
  .bv-sheet { position: absolute; top: 0; background: #fff; box-shadow: 0 1px 6px rgba(0, 0, 0, .4); }
  .bv-cap { position: absolute; font: 12px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #f2f2f2; text-align: center; }
  #bv-sheets { position: relative; box-sizing: content-box; column-fill: auto; }
  ${LINE_SELECTOR} { cursor: pointer; }
  [data-ref].bv-sel { outline: 1.5px solid #2f6fed; outline-offset: 2px; background: rgba(47, 111, 237, .08); }
  [data-ref].bv-dim { opacity: .25; }
  [data-status="CONFIRMED"] { --bv-mark: #1a7f37; } [data-status="STALE"] { --bv-mark: #b26a00; }
  [data-status="UNCONFIRMED"] { --bv-mark: #c00000; } [data-status="UNMAPPED"] { --bv-mark: #9aa0a6; }
  /* Out of flow, in the left margin: a mark must not move a line. */
  body:not(.bv-nomarks) li[data-ref^="experience["]::before, body:not(.bv-nomarks) [data-ref="summary"]::before {
    content: ''; position: absolute; left: -24px; top: .5em; width: 6px; height: 6px; border-radius: 50%; background: var(--bv-mark, transparent); }
  body:not(.bv-nomarks) [data-ref="summary"]::before { left: -12px; }
  body:not(.bv-nomarks) [data-ref][data-bv-flag]::before { outline: 2px solid #c00000; outline-offset: 2px; }
  #bv-hats { position: absolute; left: 0; top: 0; pointer-events: none; }
  .bv-hat { position: absolute; height: 0; line-height: 0; }
  .bv-hat .cl-hat { position: absolute; margin: 0; }
</style>`;

/**
 * Runs inside the paper document. Lays the sheets out, places hats, and
 * answers the page around it (window.parent.BV) when there is one; opened on
 * its own, /paper is a plain print preview.
 */
function paperScript(cfg) {
  const GAP = 24;
  const PAD = 24;
  const stage = document.getElementById('bv-stage');
  const bg = document.getElementById('bv-bg');
  const sheets = document.getElementById('bv-sheets');
  const shell = () => { try { return window.parent !== window && window.parent.BV ? window.parent.BV : null; } catch { return null; } };
  const lineEls = () => [...document.querySelectorAll(cfg.lines)];
  let E = null;
  let D = null;
  let hatsOn = cfg.embed && localStorage.bvHats !== 'off';
  let hatSeq = 0;
  let marks = {};
  let dim = false;
  let selected = null;
  let size = { w: 0, h: 0, pages: 1 };

  function measure() {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;visibility:hidden;width:var(--bv-pw);height:var(--bv-ph);margin:var(--page-margin,0.6in)';
    stage.append(probe);
    const cs = getComputedStyle(probe);
    const px = (v) => parseFloat(v) || 0;
    const m = { pw: px(cs.width), ph: px(cs.height), t: px(cs.marginTop), r: px(cs.marginRight), b: px(cs.marginBottom), l: px(cs.marginLeft) };
    probe.remove();
    return m;
  }

  function layout() {
    const m = measure();
    const colW = m.pw - m.l - m.r;
    const gap = m.l + m.r + GAP;
    sheets.style.padding = `${m.t}px ${m.r}px ${m.b}px ${m.l}px`;
    sheets.style.height = `${m.ph - m.t - m.b}px`;
    sheets.style.width = `${colW}px`;
    sheets.style.columnWidth = `${colW}px`;
    sheets.style.columnGap = `${gap}px`;
    // Columns past the first overflow to the right; scrollWidth ends at the last one's edge.
    const pages = Math.max(1, Math.round((sheets.scrollWidth - m.l + gap) / (colW + gap)));
    bg.textContent = '';
    for (let k = 0; k < pages; k += 1) {
      const sheet = document.createElement('div');
      sheet.className = 'bv-sheet';
      sheet.style.cssText = `left:${k * (m.pw + GAP)}px;width:${m.pw}px;height:${m.ph}px`;
      const cap = document.createElement('div');
      cap.className = 'bv-cap';
      cap.style.cssText = `left:${k * (m.pw + GAP)}px;width:${m.pw}px;top:${m.ph + 8}px`;
      cap.textContent = `Page ${k + 1} of ${pages}`;
      bg.append(sheet, cap);
    }
    stage.style.width = `${pages * m.pw + (pages - 1) * GAP}px`;
    stage.style.height = `${m.ph + 24}px`;
    document.body.dataset.pages = String(pages);
    // Stated, not read back from the document: an iframe's scroll size never shrinks below its own viewport.
    size = { w: pages * m.pw + (pages - 1) * GAP + 2 * PAD, h: m.ph + 24 + 2 * PAD, pages, sheet: { w: m.pw, h: m.ph } };
  }

  /** A line's text as Cursorless reads it (white space collapsed) and where each character sits in the DOM. */
  function chars(el) {
    const at = [];
    let text = '';
    let space = true;
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement.closest('.lv-chip, .lv-tog') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      for (let i = 0; i < n.data.length; i += 1) {
        const blank = /\s/.test(n.data[i]);
        if (blank && space) continue;
        text += blank ? ' ' : n.data[i];
        at.push([n, i]);
        space = blank;
      }
    }
    if (text.endsWith(' ')) { text = text.slice(0, -1); at.pop(); }
    return { text, at };
  }

  function hatLayer() {
    let layer = document.getElementById('bv-hats');
    if (!layer) { layer = document.createElement('div'); layer.id = 'bv-hats'; document.body.append(layer); }
    return layer;
  }

  async function drawHats() {
    const layer = hatLayer();
    const seq = ++hatSeq;
    if (!hatsOn || !E) { layer.textContent = ''; return; }
    const els = lineEls();
    const rows = els.map(chars);
    const session = await E.createSession(rows.map((r) => r.text).join('\n'));
    if (seq !== hatSeq) return;
    const byLine = E.hatsByLine(session.state().hats);
    const range = document.createRange();
    const made = [];
    rows.forEach((row, i) => {
      const fontSize = getComputedStyle(els[i]).fontSize;
      for (const [c, style] of byLine.get(i) || []) {
        const pos = row.at[c];
        if (!pos) continue;
        range.setStart(pos[0], pos[1]);
        range.setEnd(pos[0], pos[1] + 1);
        const box = range.getClientRects()[0];
        if (!box) continue;
        const anchor = document.createElement('span');
        anchor.className = 'bv-hat';
        anchor.dataset.line = els[i].dataset.ref;
        anchor.dataset.char = row.text[c];
        anchor.style.cssText = `left:${box.left + window.scrollX}px;top:${box.top + window.scrollY}px;width:${box.width}px;font-size:${fontSize}`;
        anchor.append(D.hatElement(document, style));
        made.push(anchor);
      }
    });
    layer.replaceChildren(...made);
  }

  function applyMarks() {
    for (const el of lineEls()) {
      const m = marks[el.dataset.ref] || {};
      el.classList.toggle('bv-sel', el.dataset.ref === selected);
      el.classList.toggle('bv-dim', dim && m.about === false);
      el.toggleAttribute('data-bv-flag', !!m.flagged);
    }
  }

  function refresh() {
    // Hidden (its pane is not the one on show), the document has no boxes to measure; the page asks again when it shows the pane.
    if (!sheets.getClientRects().length) return;
    layout();
    applyMarks();
    drawHats();
    shell()?.paperChanged(size);
  }

  window.BVPaper = {
    refresh,
    size: () => size,
    hats: () => hatsOn && !!E,
    setHats(on) { hatsOn = !!on; drawHats(); },
    setMarks(next, opts = {}) { marks = next || {}; dim = !!opts.dim; document.body.classList.toggle('bv-nomarks', opts.show === false); applyMarks(); },
    select(ref) { selected = ref; applyMarks(); },
    rectOf(ref) { const el = lineEls().find((x) => x.dataset.ref === ref); if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left + window.scrollX, top: r.top + window.scrollY, width: r.width, height: r.height }; },
    pollNow() { document.body.dispatchEvent(new Event('bvnow')); },
    /**
     * The tagged texts at least half inside `box` (the part of this document
     * the page around it has on show), in document order, each with the sheet
     * it is on. A text split over two sheets is measured piece by piece.
     */
    visible(box) {
      const out = [];
      for (const el of document.querySelectorAll('[data-ref]')) {
        const ref = el.dataset.ref;
        if (!ref) continue;
        // A job's tag is an empty marker inside its heading; the heading is what is read.
        const pieces = [...(ref.endsWith('#frame') ? el.parentElement : el).getClientRects()].filter((r) => r.width > 0 && r.height > 0);
        let all = 0;
        let inside = 0;
        for (const r of pieces) {
          const left = r.left + window.scrollX;
          const top = r.top + window.scrollY;
          all += r.width * r.height;
          inside += Math.max(0, Math.min(left + r.width, box.right) - Math.max(left, box.left)) * Math.max(0, Math.min(top + r.height, box.bottom) - Math.max(top, box.top));
        }
        if (all > 0 && inside * 2 >= all) out.push({ ref, page: Math.floor(Math.max(0, pieces[0].left + window.scrollX - PAD) / (size.sheet.w + GAP)) + 1 });
      }
      return out;
    },
    /** The text highlighted in the paper, and the tagged text it starts in. */
    marked() {
      const sel = window.getSelection();
      const text = sel && !sel.isCollapsed ? sel.toString().replace(/\s+/g, ' ').trim() : '';
      if (!text) return null;
      const from = sel.anchorNode?.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
      return { ref: from?.closest('[data-ref]:not([data-ref=""])')?.dataset.ref ?? null, text };
    },
  };

  document.addEventListener('click', (e) => {
    const el = e.target.closest ? e.target.closest(cfg.lines) : null;
    if (el) shell()?.pick(el.dataset.ref);
    shell()?.looked?.();
  });
  document.addEventListener('selectionchange', () => shell()?.looked?.());
  document.body.addEventListener('htmx:afterRequest', (e) => {
    if (e.detail?.xhr?.status !== 200) return;
    // Swapped elements are new ones: the selected line gets its outline back at once, not a moment later.
    applyMarks();
    // They are in place when the poll request ends; measure after they settle.
    setTimeout(refresh, 40);
  });
  document.fonts?.ready.then(refresh);
  refresh();
  if (cfg.embed) {
    Promise.all([import('/vendor/lib-embed/index.js'), import('/vendor/lib-embed/dom.js')]).then(([e, d]) => {
      E = e;
      D = d;
      const style = document.createElement('style');
      style.textContent = E.hatCss();
      document.head.append(style);
      refresh();
    }).catch((err) => console.warn(`hats: ${err.message}`));
  }
}

/**
 * Wrap a built résumé document (lavish-live's renderLive html, or any
 * build-cv-html.mjs output) as sheets.
 *
 *   format  'letter' | 'a4': the sheet
 *   live    false strips the htmx poller, for a static copy
 *   embed   true loads lib-embed from /vendor/lib-embed for hats
 */
export function paperDoc(html, { format = DEFAULT_PAGE_FORMAT, live = true, embed = false } = {}) {
  if (!PAGE_WIDTHS[format]) throw new Error(`unknown page format ${format}`);
  let out = html.replace(/<style([^>]*)>([\s\S]*?)<\/style>/gi, (m, attrs, css) => `<style${attrs}>${printCss(css)}</style>`);
  if (!live) {
    out = out
      .replace(/<script src="htmx\.min\.js"><\/script>/, '')
      .replace(/<meta name="htmx-config"[^>]*>/, '')
      .replace(/<div id="lv-poll"[^>]*><\/div>/, '');
  }
  const cfg = JSON.stringify({ lines: LINE_SELECTOR, embed: !!embed && live }).replace(/</g, '\\u003c');
  return out
    .replace(/<\/head>/i, () => `${paperCss(format)}\n</head>`)
    .replace(/<body([^>]*)>/i, (m, attrs) => `<body${attrs}><div id="bv-stage"><div id="bv-bg"></div><div id="bv-sheets">`)
    .replace(/<\/body>/i, () => `</div></div><script>(${paperScript.toString()})(${cfg});</script></body>`);
}
