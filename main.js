'use strict';

/*
 * HTML Scroll Memory
 *
 * The Embed HTML plugin shows .html files inside an iframe, which loses its scroll position when:
 *   1. You switch tabs: Obsidian hides the tab with display:none, and the browser resets the
 *      iframe's scroll position to 0.
 *   2. You open another file in the same tab: the iframe is destroyed, and the page loads from
 *      scratch when you come back.
 * This plugin remembers the position per file path and scrolls back in both cases.
 *
 * It relies on four Embed HTML details. If an update breaks this plugin, check these first:
 *   - the view type of an HTML tab is "html-file-view"
 *   - the iframe is a direct child of view.contentEl and is loaded through srcdoc
 *   - view.contentEl has the class "embed-html-frame-host" while a page is shown
 *   - the setting that isolates HTML files is off; otherwise the iframe's scroll position is
 *     not accessible
 *
 * Only HTML files opened in their own tab are handled, not HTML embedded in a note with ![[...]].
 * Positions are kept in this device's local storage and are never written to the vault.
 */

const { Component, Plugin, debounce } = require('obsidian');

const HTML_VIEW_TYPE = 'html-file-view';
const FRAME_HOST_CLASS = 'embed-html-frame-host';
const BLOCK_SELECTOR = 'h1, h2, h3, h4, h5, h6, p, pre, table, figure';
const STORAGE_KEY = 'html-scroll-memory';
const SAVE_DELAY_MS = 300;

module.exports = class HtmlScrollMemoryPlugin extends Plugin {
  onload() {
    /** @type {Record<string, Position>} file path -> scroll position */
    this.positions = this.app.loadLocalStorage(STORAGE_KEY) ?? {};
    this.trackers = new Map();
    this.requestSave = debounce(() => this.save(), SAVE_DELAY_MS);

    const { workspace, vault } = this.app;
    const syncTrackers = () => this.syncTrackers();
    this.registerEvent(workspace.on('layout-change', syncTrackers));
    this.registerEvent(workspace.on('active-leaf-change', syncTrackers));
    workspace.onLayoutReady(syncTrackers);

    this.registerEvent(vault.on('rename', (file, oldPath) => this.movePosition(oldPath, file.path)));
    // Deletions are ignored on purpose: editors and git often update a file by deleting and
    // recreating it, and that should not lose the position.

    this.registerEvent(workspace.on('quit', () => this.save()));
  }

  onunload() {
    this.save();
  }

  /** Gives every open HTML tab a tracker and drops the trackers of closed tabs. */
  syncTrackers() {
    const openViews = new Set();
    for (const leaf of this.app.workspace.getLeavesOfType(HTML_VIEW_TYPE)) {
      if (!leaf.isDeferred) openViews.add(leaf.view);
    }
    for (const [view, tracker] of this.trackers) {
      if (openViews.has(view)) continue;
      this.removeChild(tracker);
      this.trackers.delete(view);
    }
    for (const view of openViews) {
      if (!this.trackers.has(view)) this.trackers.set(view, this.addChild(new ViewTracker(this, view)));
    }
  }

  getPosition(path) {
    return this.positions[path] ?? null;
  }

  setPosition(path, position) {
    if (position.top > 0) this.positions[path] = position;
    else delete this.positions[path];
    this.requestSave();
  }

  movePosition(oldPath, newPath) {
    if (!(oldPath in this.positions)) return;
    this.positions[newPath] = this.positions[oldPath];
    delete this.positions[oldPath];
    this.requestSave();
  }

  save() {
    this.app.saveLocalStorage(STORAGE_KEY, this.positions);
  }
};

/**
 * While the page height is unchanged, `top` is the most accurate way to restore. If the height
 * changed (text rewrapped after a sidebar was collapsed, or fonts and charts loaded late), the same
 * pixel offset lands on different content, so the position is restored relative to a block instead.
 *
 * @typedef {object} Position
 * @property {number} top scroll position in px
 * @property {number} height total page height in px when recorded
 * @property {number} block index in the BLOCK_SELECTOR results of the first block still visible, or -1
 * @property {number} ratio how far the viewport top is into that block, or 0 if it is above the block
 * @property {number} gap distance in px down to that block if the viewport top is above it, e.g. on a chart
 */

/** @returns {Position} */
function readPosition(scroller) {
  const position = { top: scroller.scrollTop, height: scroller.scrollHeight, block: -1, ratio: 0, gap: 0 };
  const blocks = scroller.ownerDocument.querySelectorAll(BLOCK_SELECTOR);
  for (let i = 0; i < blocks.length; i++) {
    const rect = blocks[i].getBoundingClientRect();
    if (rect.height === 0 || rect.bottom <= 0) continue;
    position.block = i;
    position.ratio = Math.max(0, -rect.top / rect.height);
    position.gap = Math.max(0, rect.top);
    break;
  }
  return position;
}

function applyPosition(scroller, position) {
  let { top } = position;
  if (scroller.scrollHeight !== position.height) {
    const block = scroller.ownerDocument.querySelectorAll(BLOCK_SELECTOR)[position.block];
    const rect = block?.getBoundingClientRect();
    if (rect?.height > 0) {
      top = scroller.scrollTop + rect.top + position.ratio * rect.height - position.gap;
    }
  }
  // Pages may set scroll-behavior: smooth, which would visibly scroll down from the top.
  scroller.scrollTo({ top, behavior: 'instant' });
}

/** Tracks one HTML tab. When the tab opens another file, the view stays but the iframe is replaced. */
class ViewTracker extends Component {
  constructor(plugin, view) {
    super();
    this.plugin = plugin;
    this.view = view;
    this.iframe = null;
    this.file = null;
    /** @type {Position | null} This tab's own position, so the same file open in two tabs stays independent. */
    this.position = null;
    this.isHidden = false;
    this.frameListeners = null;
    this.documentListeners = null;
  }

  onload() {
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.register(() => this.resizeObserver.disconnect());

    const childObserver = new MutationObserver(() => this.syncFrame());
    childObserver.observe(this.view.contentEl, { childList: true });
    this.register(() => childObserver.disconnect());

    this.register(() => this.detachFrame());
    this.syncFrame();
  }

  syncFrame() {
    const iframe = this.view.contentEl.querySelector(':scope > iframe');
    if (iframe === this.iframe) return;
    this.detachFrame();
    if (!iframe) return;

    this.iframe = iframe;
    // Keep the TFile rather than its path: file.path follows renames.
    this.file = this.view.file;
    this.isHidden = iframe.clientHeight === 0;
    this.frameListeners = new AbortController();
    iframe.addEventListener('load', () => this.handleLoad(), { signal: this.frameListeners.signal });
    this.resizeObserver.observe(iframe);

    // The page may have finished loading before tracking started, e.g. in a deferred tab or right
    // after this plugin was enabled.
    const doc = iframe.contentDocument;
    if (doc?.URL === 'about:srcdoc' && doc.readyState === 'complete') this.handleLoad();
  }

  detachFrame() {
    this.documentListeners?.abort();
    this.frameListeners?.abort();
    this.resizeObserver.disconnect();
    this.iframe = null;
    this.file = null;
  }

  getScroller() {
    const doc = this.iframe?.contentDocument;
    return doc ? doc.scrollingElement ?? doc.documentElement : null;
  }

  handleLoad() {
    const scroller = this.getScroller();
    if (!scroller || !this.file) return;

    // A page that is not at the top after loading was already scrolled by Embed HTML, which happens
    // when it reloads a modified file. Links such as [[file.html#heading]] must reach their heading.
    if (scroller.scrollTop > 0 || this.view.subpath) {
      this.position = readPosition(scroller);
    } else {
      this.position = this.plugin.getPosition(this.file.path);
      this.restore();
    }

    this.documentListeners?.abort();
    this.documentListeners = new AbortController();
    this.iframe.contentWindow.addEventListener('scroll', () => this.handleScroll(), {
      passive: true,
      signal: this.documentListeners.signal,
    });
  }

  handleScroll() {
    // Hiding a tab fires a scroll event at position 0, which is not the user scrolling.
    if (this.isHidden || this.iframe.clientHeight === 0) return;
    // When the file changes, Embed HTML removes this class first. The iframe then changes width just
    // before it disappears, which rewraps the text and scrolls it. Saving that would make the
    // position drift a little further on every reopen.
    if (!this.view.contentEl.hasClass(FRAME_HOST_CLASS)) return;

    this.position = readPosition(this.getScroller());
    this.plugin.setPosition(this.file.path, this.position);
  }

  handleResize() {
    const isHidden = this.iframe.clientHeight === 0;
    const isShownAgain = this.isHidden && !isHidden;
    if (isShownAgain) this.restore();
    this.isHidden = isHidden;
  }

  restore() {
    const scroller = this.getScroller();
    if (scroller && this.position) applyPosition(scroller, this.position);
  }
}
