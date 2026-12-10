/**
 * Validates an absolute link target for insertion and for restored drafts.
 * @param {string} value - Link target.
 * @returns {string} Normalized HTTP(S) URL or an empty string.
 */
export function normalizeComposerInlineLinkUrl(value) {
  const target = String(value || "").trim();
  if (!/^https?:\/\//i.test(target)) { return ""; }
  try {
    const url = new URL(target);
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) {
      return url.href;
    }
  } catch {
    // Incomplete URLs stay in the dialog until corrected.
  }
  return "";
}

/**
 * Validates link ranges against the UTF-16 offsets used by a textarea.
 * @param {string} text - Text the ranges refer to.
 * @param {Array<object>} links - Saved or edited ranges.
 * @returns {Array<object>} Sorted, non-overlapping link ranges.
 */
export function normalizeComposerInlineLinks(text, links) {
  if (!Array.isArray(links)) { return []; }
  const result = [];
  for (const link of links) {
    const start = link?.start;
    const end = link?.end;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > text.length) {
      continue;
    }
    if (!text.slice(start, end).trim() || /[\uDC00-\uDFFF]/u.test(text[start]) || /[\uDC00-\uDFFF]/u.test(text[end] || "")) {
      continue;
    }
    const url = normalizeComposerInlineLinkUrl(link.url);
    if (url) { result.push({ start, end, url }); }
  }
  result.sort((left, right) => left.start - right.start || left.end - right.end);
  const accepted = [];
  for (const link of result) {
    if (link.start >= (accepted.at(-1)?.end || 0)) { accepted.push(link); }
  }
  return accepted;
}

/**
 * Keeps links attached to their own text through one textarea edit.
 * @param {string} before - Text before the edit.
 * @param {string} after - Text after the edit.
 * @param {Array<object>} links - Link ranges before the edit.
 * @param {object|null} edit - Optional exact start, old end and new end.
 * @returns {Array<object>} Updated links.
 */
export function rebaseComposerInlineLinks(before, after, links, edit = null) {
  if (before === after) { return normalizeComposerInlineLinks(after, links); }
  let start = 0;
  let oldEnd = before.length;
  let newEnd = after.length;
  if (edit && edit.start >= 0 && edit.oldEnd >= edit.start && edit.newEnd >= edit.start
      && before.slice(0, edit.start) === after.slice(0, edit.start) && before.slice(edit.oldEnd) === after.slice(edit.newEnd)) {
    ({ start, oldEnd, newEnd } = edit);
  } else {
    while (start < oldEnd && start < newEnd && before[start] === after[start]) { start += 1; }
    while (oldEnd > start && newEnd > start && before[oldEnd - 1] === after[newEnd - 1]) {
      oldEnd -= 1;
      newEnd -= 1;
    }
  }
  const shift = newEnd - oldEnd;
  const ranges = [];
  for (const link of links) {
    if (link.end <= start) {
      ranges.push(link);
    } else if (link.start >= oldEnd) {
      ranges.push({ ...link, start: link.start + shift, end: link.end + shift });
    } else if (oldEnd <= link.end && start >= link.start && (start > link.start || oldEnd < link.end)) {
      ranges.push({ ...link, end: link.end + shift });
    }
  }
  return normalizeComposerInlineLinks(after, ranges);
}

/**
 * Maps source ranges to final segments by walking the splitter's undecorated text in order.
 * Whitespace and manual separators can disappear during splitting. They cannot change which
 * occurrence of a repeated label owns a link. A link spanning sections yields a range in each.
 * @param {string} composed - Source plus any first or last hashtag decoration.
 * @param {Array<object>} links - Source ranges shifted into the composed string.
 * @param {string[]} bodies - Undecorated sections from the splitter.
 * @param {number} prefixLength - Number of characters inserted above each body.
 * @param {string} manualMarker - Explicit section separator.
 * @returns {Array<Array<object>>} Link ranges in the decorated sections.
 */
export function projectComposerInlineLinks(composed, links, bodies, prefixLength, manualMarker) {
  if (!links.length) { return []; }
  const positions = [];
  for (let index = 0; index < composed.length; index += 1) {
    if (composed.startsWith(manualMarker, index)) {
      index += manualMarker.length - 1;
    } else if (!/\s/u.test(composed[index])) {
      positions.push(index);
    }
  }
  let position = 0;
  let rangeIndex = 0;
  const projected = [];
  for (const body of bodies) {
    const section = [];
    for (let index = 0; index < body.length; index += 1) {
      if (/\s/u.test(body[index])) { continue; }
      const sourceIndex = positions[position++];
      if (body[index] !== composed[sourceIndex]) { return []; }
      while (links[rangeIndex] && links[rangeIndex].end <= sourceIndex) { rangeIndex += 1; }
      const link = links[rangeIndex];
      if (!link || link.start > sourceIndex) { continue; }
      const start = index + prefixLength;
      const recent = section.at(-1);
      if (recent?.source === link) {
        recent.end = start + 1;
      } else {
        section.push({ start, end: start + 1, url: link.url, source: link });
      }
    }
    projected.push(section.map(({ start, end, url }) => ({ start, end, url })));
  }
  return projected;
}

/**
 * Draws inline link marks using the textarea's font, wrapping and scroll position.
 * @param {HTMLTextAreaElement} textarea - Native text editor.
 * @param {HTMLTemplateElement} template - Highlight mark.
 * @param {Function} openLink - Opens the editor for the clicked range.
 * @returns {object|null} Highlight rendering and layout operations.
 */
function createInlineLinkHighlight(textarea, template, openLink) {
  const viewport = textarea.parentElement?.querySelector(".composer-inline-highlight");
  const mirror = viewport?.firstElementChild;
  if (!mirror || !template) { return null; }
  const view = textarea.ownerDocument.defaultView;
  let marks = [];
  let pointerStart = null;

  /** @returns {void} Aligns the mirrored text with the native scroll position. */
  function syncScroll() {
    mirror.style.transform = `translate(${-textarea.scrollLeft}px, ${-textarea.scrollTop}px)`;
  }

  /** @returns {void} Matches the visible part and text metrics of the textarea. */
  function layout() {
    if (viewport.hidden || !textarea.isConnected) { return; }
    const style = view.getComputedStyle(textarea);
    viewport.style.top = `${textarea.clientTop}px`;
    viewport.style.left = `${textarea.clientLeft}px`;
    viewport.style.width = `${textarea.clientWidth}px`;
    viewport.style.height = `${textarea.clientHeight}px`;
    for (const property of ["padding", "fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight",
      "letterSpacing", "wordSpacing", "textAlign", "textIndent", "direction", "tabSize"]) {
      mirror.style[property] = style[property];
    }
    syncScroll();
  }

  /** @param {Array<object>} links - Validated ranges in textarea order. @returns {void} */
  function render(links) {
    mirror.replaceChildren();
    marks = [];
    viewport.hidden = links.length === 0;
    if (viewport.hidden) { return; }
    let offset = 0;
    for (const link of links) {
      const mark = template.content.firstElementChild.cloneNode(true);
      mark.textContent = textarea.value.slice(link.start, link.end);
      mirror.append(textarea.value.slice(offset, link.start), mark);
      marks.push({ link, mark });
      offset = link.end;
    }
    mirror.append(textarea.value.slice(offset), "\u200b");
    layout();
  }

  textarea.addEventListener("scroll", syncScroll, { passive: true });
  textarea.addEventListener("pointerdown", (event) => {
    pointerStart = { x: event.clientX, y: event.clientY };
  });
  textarea.addEventListener("pointercancel", () => { pointerStart = null; });
  textarea.addEventListener("click", (event) => {
    const start = pointerStart;
    pointerStart = null;
    if (!start || event.detail !== 1 || event.shiftKey || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) { return; }
    const clicked = marks.find(({ mark }) => Array.from(mark.getClientRects()).some((rect) =>
      event.clientX >= rect.left && event.clientX < rect.right && event.clientY >= rect.top && event.clientY < rect.bottom));
    if (clicked) { openLink(clicked.link); }
  });
  return { layout, render };
}

/**
 * Manages source and section links plus the shared link dialog.
 * @param {object} elements - Source textarea, dialog controls and link list template.
 * @param {object} options - Translation, save and split-marker dependencies.
 * @returns {object} Draft, rendering and editor wiring operations.
 */
export function createComposerInlineLinkController(elements, options) {
  const { dialog, form, label, url, remove, cancel, error, template, highlightTemplate } = elements;
  let sourceText = "";
  let sourceLinks = [];
  let sectionTexts = [];
  let sectionLinks = [];
  let pending = null;
  let sourceBinding = null;
  const highlightEditors = new WeakMap();
  const sectionEditors = [];
  let resizeObserver = null;
  if (typeof ResizeObserver === "function") {
    resizeObserver = new ResizeObserver((entries) => {
      for (const { target } of entries) { highlightEditors.get(target)?.layout(); }
    });
  }

  /** @param {string} text - Draft source text. @param {object} saved - Stored ranges. @param {string[]} overrides - Draft section text overrides. @returns {void} */
  function restore(text, saved, overrides = []) {
    sourceText = text;
    sourceLinks = normalizeComposerInlineLinks(text, saved?.source);
    sectionTexts = [];
    if (Array.isArray(overrides)) { sectionTexts = [...overrides]; }
    sectionLinks = sectionTexts.map((section, index) => normalizeComposerInlineLinks(section, saved?.sections?.[index]));
    sourceBinding?.render();
  }

  /** @param {boolean} locked - Whether manual sections are active. @returns {object} Draft link ranges. */
  function snapshot(locked) {
    return {
      source: sourceLinks,
      sections: sectionLinks.filter((_, index) => locked && sectionTexts[index]?.trim()),
    };
  }

  /** @param {string} text - Current source text. @param {object|null} edit - Optional exact replacement range. @returns {void} */
  function syncSource(text, edit = null) {
    sourceLinks = rebaseComposerInlineLinks(sourceText, text, sourceLinks, edit);
    sourceText = text;
    sourceBinding?.render();
  }

  /** @param {string} text - Current source text. @param {number} offset - Composed offset of raw source index zero. @returns {Array<object>} Composed ranges. */
  function forComposedText(text, offset) {
    syncSource(text);
    return sourceLinks.map((link) => ({ ...link, start: link.start + offset, end: link.end + offset }));
  }

  /** @param {string[]} texts - Displayed section texts. @param {Array<Array<object>>} generated - Links from the splitter. @param {boolean} preserve - Whether manual overrides apply. @returns {void} */
  function setSections(texts, generated, preserve) {
    for (const textarea of sectionEditors) { resizeObserver?.unobserve(textarea); }
    sectionEditors.length = 0;
    if (preserve) {
      const previous = sectionTexts.map((text, index) => ({ text, links: sectionLinks[index] || [] }))
        .filter((entry) => entry.text.trim());
      sectionLinks = texts.map((text, index) => {
        const entry = previous[index];
        if (entry) { return rebaseComposerInlineLinks(entry.text, text, entry.links); }
        return [];
      });
    } else {
      sectionLinks = texts.map((text, index) => normalizeComposerInlineLinks(text, generated[index]));
    }
    sectionTexts = [...texts];
  }

  /** @param {number} index - Section index. @returns {Array<object>} Section ranges. */
  function forSection(index) { return sectionLinks[index] || []; }

  /** @param {HTMLTextAreaElement} textarea - Active editor. @param {HTMLElement} button - Link action. @param {HTMLElement} list - Existing links. @param {number|null} index - Null for the source editor. @returns {void} */
  function bind(textarea, button, list, index = null) {
    if (!button || !list) { return; }
    const action = options.translate("composerInlineLinkAction");
    button.title = action;
    button.setAttribute("aria-label", action);
    const summary = list.closest(".segment-inline-link-summary");
    const heading = summary?.querySelector(".segment-inline-link-heading");
    if (heading) { heading.textContent = options.translate("composerInlineLinksInSection"); }
    const highlight = createInlineLinkHighlight(textarea, highlightTemplate, open);
    if (highlight) {
      highlightEditors.set(textarea, highlight);
      resizeObserver?.observe(textarea);
      if (index !== null) { sectionEditors.push(textarea); }
    }
    let beforeSelection = null;
    let toolbarSelection = null;
    /** @returns {Array<object>} Current ranges for this editor. */
    function getLinks() {
      if (index === null) { return sourceLinks; }
      return forSection(index);
    }
    /** @param {Array<object>} next - Updated ranges. @returns {void} */
    function store(next) {
      if (index === null) {
        sourceLinks = next;
        sourceText = textarea.value;
      } else {
        sectionLinks[index] = next;
        sectionTexts[index] = textarea.value;
      }
    }
    /** @returns {void} Applies the existing editor workflow after a dialog edit. */
    function commit() {
      render();
      if (index === null) {
        options.onSourceEdit();
      } else {
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
    /** @param {object|null} selected - Existing link when opened from its summary. @param {object|null} selection - Selection before toolbar focus moves. @returns {void} */
    function open(selected = null, selection = null) {
      if (textarea.readOnly || textarea.disabled) { return; }
      const start = selection?.start ?? textarea.selectionStart;
      const end = selection?.end ?? textarea.selectionEnd;
      const current = selected || getLinks().find((link) => start >= link.start && end <= link.end && start < link.end)
        || getLinks().find((link) => start === end && end === link.end);
      pending = { textarea, store, getLinks, current, start, end, commit };
      label.value = textarea.value.slice(current?.start ?? start, current?.end ?? end);
      url.value = current?.url || "";
      remove.hidden = !current;
      error.hidden = true;
      dialog.showModal();
      if (label.value) { url.focus(); } else { label.focus(); }
    }
    /** @returns {void} Renders inline highlights and accessible editing buttons. */
    function render() {
      const links = getLinks();
      highlight?.render(links);
      list.replaceChildren();
      for (const link of links) {
        const fragment = template.content.cloneNode(true);
        const item = fragment.querySelector("button");
        item.textContent = textarea.value.slice(link.start, link.end);
        item.title = link.url;
        item.disabled = textarea.disabled;
        item.addEventListener("click", () => open(link));
        list.append(fragment);
      }
      list.hidden = links.length === 0;
      if (summary) { summary.hidden = list.hidden; }
    }
    button.addEventListener("pointerdown", () => {
      toolbarSelection = { start: textarea.selectionStart, end: textarea.selectionEnd };
    });
    button.addEventListener("pointercancel", () => { toolbarSelection = null; });
    button.addEventListener("click", () => {
      open(null, toolbarSelection);
      toolbarSelection = null;
    });
    textarea.addEventListener("beforeinput", () => {
      beforeSelection = { start: textarea.selectionStart, end: textarea.selectionEnd };
    });
    textarea.addEventListener("input", () => {
      let before = sourceText;
      if (index !== null) { before = sectionTexts[index] || ""; }
      let edit = null;
      if (beforeSelection) {
        const newEnd = textarea.selectionStart;
        const start = Math.min(beforeSelection.start, newEnd);
        edit = { start, oldEnd: Math.max(beforeSelection.end, newEnd - (textarea.value.length - before.length)), newEnd };
      }
      beforeSelection = null;
      store(rebaseComposerInlineLinks(before, textarea.value, getLinks(), edit));
      render();
    }, true);
    if (index === null) { sourceBinding = { render }; }
    render();
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!pending) { return; }
    const nextLabel = label.value.trim();
    const nextUrl = normalizeComposerInlineLinkUrl(url.value);
    if (!nextLabel || nextLabel.includes(options.manualMarker) || !nextUrl) {
      let key = "composerInlineLinkInvalidUrl";
      if (!nextLabel || nextLabel.includes(options.manualMarker)) { key = "composerInlineLinkInvalidText"; }
      error.textContent = options.translate(key);
      error.hidden = false;
      return;
    }
    const { textarea, current, getLinks, store, commit } = pending;
    const start = current?.start ?? pending.start;
    const oldEnd = current?.end ?? pending.end;
    const before = textarea.value;
    textarea.setRangeText(nextLabel, start, oldEnd, "select");
    const newEnd = start + nextLabel.length;
    const retained = getLinks().filter((link) => link !== current && (link.end <= start || link.start >= oldEnd));
    const updated = rebaseComposerInlineLinks(before, textarea.value, retained, { start, oldEnd, newEnd });
    store(normalizeComposerInlineLinks(textarea.value, [...updated, { start, end: newEnd, url: nextUrl }]));
    dialog.close();
    textarea.focus();
    commit();
  });
  remove.addEventListener("click", () => {
    if (!pending?.current) { return; }
    const { textarea, current, store, getLinks, commit } = pending;
    store(getLinks().filter((link) => link !== current));
    dialog.close();
    textarea.focus();
    commit();
  });
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => { pending = null; });
  return { bind, restore, snapshot, syncSource, forComposedText, setSections, forSection };
}
