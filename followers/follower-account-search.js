/** Debounced, cancellable account suggestions for the Follower Explorer lookup field. */
globalThis.createFollowerAccountSearchController = function createFollowerAccountSearchController(options) {
  if (!options?.input || typeof options.search !== "function" || typeof options.render !== "function") {
    throw new TypeError("Follower account search requires input, search and render dependencies.");
  }
  const setTimer = options.setTimeout || globalThis.setTimeout.bind(globalThis);
  const clearTimer = options.clearTimeout || globalThis.clearTimeout.bind(globalThis);
  let timer = 0;
  let request = null;
  let token = 0;
  let actors = [];
  let activeIndex = -1;

  /** Hides current suggestions and invalidates outstanding searches.
   * @returns {void} No return value.
   */
  function close() {
    token += 1;
    clearTimer(timer);
    timer = 0;
    request?.abort();
    request = null;
    actors = [];
    activeIndex = -1;
    options.input.setAttribute("aria-expanded", "false");
    options.input.removeAttribute("aria-activedescendant");
    options.render([], -1, select);
  }

  /** Selects a suggestion and places its handle in the lookup field.
   * @param {object} actor - Public actor suggestion.
   * @returns {void} No return value.
   */
  function select(actor) {
    const value = String(actor?.handle || actor?.did || "");
    if (!value) { return; }
    close();
    options.input.value = value;
    options.input.focus();
  }

  /** Starts a debounced typeahead request for the current field value.
   * @returns {void} No return value.
   */
  function onInput() {
    const query = String(options.input.value || "").trim().replace(/^@/, "");
    clearTimer(timer);
    request?.abort();
    request = null;
    const current = ++token;
    actors = [];
    activeIndex = -1;
    options.input.removeAttribute("aria-activedescendant");
    options.render([], -1, select);
    if (query.length < 2) {
      options.input.setAttribute("aria-expanded", "false");
      return;
    }
    timer = setTimer(async () => {
      timer = 0;
      const controller = new AbortController();
      request = controller;
      try {
        const matches = await options.search(query, controller.signal);
        if (current !== token || controller.signal.aborted) { return; }
        actors = Array.isArray(matches) ? matches.slice(0, 8) : [];
        activeIndex = -1;
        options.input.setAttribute("aria-expanded", String(actors.length > 0));
        options.render(actors, activeIndex, select);
      } catch (error) {
        if (current === token && error?.name !== "AbortError") {
          actors = [];
          activeIndex = -1;
          options.input.setAttribute("aria-expanded", "false");
          options.render([], -1, select);
        }
      } finally {
        if (request === controller) { request = null; }
      }
    }, options.delayMs ?? 250);
  }

  /** Moves through suggestions or selects/closes them from the keyboard.
   * @param {KeyboardEvent} event - Keyboard event from the lookup field.
   * @returns {void} No return value.
   */
  function onKeydown(event) {
    if (event.key === "Escape") {
      if (actors.length || timer) { event.preventDefault(); close(); }
      return;
    }
    if (!actors.length || !["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) { return; }
    if (event.key === "Enter") {
      if (activeIndex >= 0) { event.preventDefault(); select(actors[activeIndex]); }
      return;
    }
    event.preventDefault();
    const direction = event.key === "ArrowDown" ? 1 : -1;
    activeIndex = (activeIndex + direction + actors.length) % actors.length;
    options.input.setAttribute("aria-activedescendant", `follower-account-option-${activeIndex}`);
    options.render(actors, activeIndex, select);
  }

  return Object.freeze({ close, onInput, onKeydown, select });
};
