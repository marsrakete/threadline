/** Browser controller for the standalone follower explorer page. */
(() => {
  "use strict";
  const service = globalThis.createThreadlineFollowerDataService();
  const model = globalThis.ThreadlineFollowerModel;
  const strings = globalThis.ThreadlineFollowerText;
  const CACHE_KEY = "threadline.followerExplorer.cache.v1";
  const CACHE_MAX_AGE = 12 * 60 * 60 * 1000;
  const PAGE_SIZE = 100;
  const state = {
    language: localStorage.getItem("threadline.language") === "en" ? "en" : "de",
    theme: localStorage.getItem("threadline.followerExplorer.theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"),
    controller: null, profile: null, followers: [], expected: null, complete: false, failedRelationshipBatches: 0,
    sortKey: "followDays", sortDirection: "desc", page: 0, expandedDid: "", details: new Map(),
    cacheSavedAt: null,
  };
  const el = (id) => document.getElementById(id);
  const controls = {
    form: el("lookup-form"), handle: el("handle-input"), suggestions: el("handle-suggestions"), load: el("load-button"), panel: el("run-panel"), runTitle: el("run-title"), runCount: el("run-count"), progress: el("run-progress"), runDetail: el("run-detail"), cancel: el("cancel-button"),
    overview: el("overview"), subjectName: el("subject-name"), subjectHandle: el("subject-handle"), subjectLink: el("subject-link"), stats: el("stats-strip"), integrity: el("integrity-note"), charts: el("charts"),
    body: el("table-body"), head: el("table-head"), empty: el("empty-state"), summary: el("table-summary"), pageStatus: el("page-status"), previous: el("previous-page"), next: el("next-page"),
    relation: el("relation-filter"), search: el("search-input"), followFrom: el("follow-from"), followTo: el("follow-to"), minFollow: el("min-follow-days"), minAccount: el("min-account-days"), minFollowers: el("min-followers"), minPosts: el("min-posts"), activeDays: el("active-days"), pds: el("pds-filter"), columns: el("column-options"),
    exportAll: el("export-all-csv"), exportFiltered: el("export-filter-csv"), exportJson: el("export-json"), refresh: el("refresh-button"), cacheClear: el("cache-clear-button"), language: el("language-toggle"), theme: el("theme-toggle"),
  };
  const columns = [
    { key: "displayName", label: "columnName", default: true }, { key: "handle", label: "columnHandle", default: true }, { key: "relation", label: "columnRelation", default: true },
    { key: "followAt", label: "columnFollowAt", default: true }, { key: "followDays", label: "columnDuration", default: true }, { key: "createdAt", label: "columnCreated", default: false },
    { key: "followersCount", label: "columnFollowers", default: false }, { key: "postsCount", label: "columnPosts", default: false }, { key: "ratio", label: "columnRatio", default: false },
    { key: "activityAt", label: "columnActivity", default: false }, { key: "pds", label: "columnPds", default: false },
  ];
  const visibleColumns = new Set(columns.filter((column) => column.default).map((column) => column.key));

  /** Renders safe, keyboard-selectable account suggestions.
   * @param {object[]} actors - Public actor results.
   * @param {number} activeIndex - Keyboard-highlighted result index.
   * @param {(actor:object)=>void} select - Selection callback.
   * @returns {void} No return value.
   */
  function renderAccountSuggestions(actors, activeIndex, select) {
    controls.suggestions.replaceChildren();
    controls.suggestions.hidden = actors.length === 0;
    controls.suggestions.setAttribute("aria-label", t("accountSuggestionsLabel"));
    actors.forEach((actor, index) => {
      const option = document.createElement("button");
      option.type = "button";
      option.className = "account-suggestion";
      option.id = `follower-account-option-${index}`;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", String(index === activeIndex));
      const avatar = document.createElement("img");
      avatar.className = "account-suggestion-avatar";
      avatar.alt = "";
      avatar.loading = "lazy";
      avatar.referrerPolicy = "no-referrer";
      if (actor.avatar) { avatar.src = actor.avatar; } else { avatar.hidden = true; }
      const identity = document.createElement("span");
      identity.className = "account-suggestion-identity";
      const name = document.createElement("strong");
      name.textContent = actor.displayName || actor.handle || actor.did || "";
      const handle = document.createElement("span");
      handle.textContent = actor.handle ? `@${actor.handle}` : String(actor.did || "");
      identity.append(name, handle);
      option.append(avatar, identity);
      option.addEventListener("pointerdown", (event) => event.preventDefault());
      option.addEventListener("click", () => select(actor));
      controls.suggestions.append(option);
    });
  }

  const accountSearch = globalThis.createFollowerAccountSearchController({
    input: controls.handle,
    search: (query, signal) => service.searchActors(query, signal),
    render: renderAccountSuggestions,
  });

  /** Returns the current language copy.
   * @param {string} key - Translation key.
   * @param {object} [values] - Optional placeholder values.
   * @returns {string} Localized copy.
   */
  function t(key, values = {}) {
    const template = strings[state.language][key] || strings.de[key] || key;
    return template.replace(/\{(\w+)\}/g, (match, name) => Object.hasOwn(values, name) ? String(values[name]) : match);
  }

  /** Sets text for all translation-tagged elements.
   * @returns {void} No return value.
   */
  function applyTranslations() {
    document.documentElement.lang = state.language;
    document.querySelectorAll("[data-i18n]").forEach((node) => { node.textContent = t(node.dataset.i18n); });
    controls.suggestions.setAttribute("aria-label", t("accountSuggestionsLabel"));
    controls.language.textContent = state.language === "de" ? "EN" : "DE";
    controls.theme.textContent = t("theme");
    render();
  }

  /** Reads the one saved cache envelope from browser-local storage.
   * @returns {object|null} Cache envelope or null when missing/unreadable.
   */
  function readCache() {
    try { return JSON.parse(localStorage.getItem(CACHE_KEY) || "null"); } catch { return null; }
  }

  /** Saves the loaded follower collection and retrieval metadata locally.
   * @returns {void} No return value.
   */
  function saveCache() {
    if (!state.profile) { return; }
    const cache = { version: 1, subjectDid: state.profile.did, subjectHandle: state.profile.handle, expected: state.expected, complete: state.complete, fetchedAt: state.cacheSavedAt || new Date().toISOString(), followers: state.followers };
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); state.cacheSavedAt = cache.fetchedAt; } catch { setProgress("failed", 0, "Local storage is full; this run is still usable."); }
  }

  /** Creates an abort controller for a new public data run.
   * @returns {AbortController} Current run controller.
   */
  function beginRun() {
    state.controller?.abort();
    state.controller = new AbortController();
    controls.panel.hidden = false;
    controls.cancel.disabled = false;
    return state.controller;
  }

  /** Updates the visible run phase and progress value.
   * @param {string} key - Translation key for status.
   * @param {number} percent - Progress percentage.
   * @param {string} detail - Additional status.
   * @param {string} [count] - Count display.
   * @returns {void} No return value.
   */
  function setProgress(key, percent, detail, count = "") {
    controls.runTitle.textContent = t(key);
    controls.progress.value = percent;
    controls.runDetail.textContent = detail;
    controls.runCount.textContent = count;
  }

  /** Normalizes profile view fields into one explorer row.
   * @param {object} profile - Public follower profile.
   * @returns {object} Display and export row.
   */
  function normalizeFollower(profile) {
    const old = state.followers.find((entry) => entry.did === profile.did) || {};
    const createdAt = String(profile.createdAt || old.createdAt || "");
    return {
      ...old, did: profile.did, handle: String(profile.handle || old.handle || ""), displayName: String(profile.displayName || ""), description: String(profile.description || ""),
      avatar: String(profile.avatar || ""), createdAt, followersCount: Number.isFinite(profile.followersCount) ? profile.followersCount : null,
      followsCount: Number.isFinite(profile.followsCount) ? profile.followsCount : null, postsCount: Number.isFinite(profile.postsCount) ? profile.postsCount : null,
      ratio: Number.isFinite(profile.followersCount) && Number.isFinite(profile.followsCount) && profile.followsCount > 0 ? profile.followersCount / profile.followsCount : null,
      profileUrl: `https://bsky.app/profile/${encodeURIComponent(profile.handle || profile.did)}`,
    };
  }

  /** Refreshes detailed public counts for the currently loaded rows.
   * @param {AbortSignal} signal - Cancellation signal.
   * @returns {Promise<void>} Resolves after all available profile batches finish.
   */
  async function hydrateProfileCounts(signal) {
    setProgress("loadingProfile", 76, t("profileCountsLoading"), String(state.followers.length));
    const result = await service.profiles(state.followers.map((entry) => entry.did), signal);
    state.followers = state.followers.map((follower) => {
      const detailed = result.profiles.get(follower.did);
      return detailed ? normalizeFollower({ ...follower, ...detailed }) : follower;
    });
    render(); saveCache();
  }

  /** Converts one edge relationship into explicit incoming/outgoing follow state.
   * @param {object} follower - Follower row.
   * @param {object|undefined} relationship - Public relationship view.
   * @returns {object} Row including relation URI, mutual state and derived follow time.
   */
  function applyRelationship(follower, relationship) {
    if (!relationship) { follower.mutual = null; follower.relationKnown = false; return follower; }
    follower.relationKnown = true;
    follower.followRecordUri = typeof relationship.followedBy === "string" ? relationship.followedBy : "";
    follower.targetFollowRecordUri = typeof relationship.following === "string" ? relationship.following : "";
    follower.mutual = Boolean(follower.targetFollowRecordUri);
    const rkey = follower.followRecordUri.split("/").at(-1);
    const timestamp = model.timestampFromTid(rkey);
    if (timestamp != null && !follower.followRecordCreatedAt) {
      follower.followAt = timestamp;
      follower.followAtSource = "tid";
      follower.followDays = model.elapsedDays(timestamp);
    }
    if (follower.followRecordCreatedAt) {
      follower.followAt = Date.parse(follower.followRecordCreatedAt);
      follower.followAtSource = "record";
      follower.followDays = model.elapsedDays(follower.followAt);
    }
    return follower;
  }

  /** Reads cached followers into the current view when the cache is recent and matches the actor.
   * @param {string} actorDid - Current subject DID.
   * @returns {boolean} Whether a usable cache was loaded.
   */
  function applyFreshCache(actorDid) {
    const cache = readCache();
    const age = cache?.fetchedAt ? Date.now() - Date.parse(cache.fetchedAt) : Infinity;
    if (cache?.subjectDid !== actorDid || !Array.isArray(cache.followers) || age < 0 || age > CACHE_MAX_AGE) { return false; }
    state.followers = cache.followers;
    state.expected = Number.isFinite(cache.expected) ? cache.expected : state.profile?.followersCount ?? null;
    state.complete = Boolean(cache.complete);
    state.cacheSavedAt = cache.fetchedAt;
    for (const follower of state.followers) {
      if (follower.followRecordCreatedAt) { continue; }
      const timestamp = model.timestampFromTid(String(follower.followRecordUri || "").split("/").at(-1));
      if (timestamp != null) {
        follower.followAt = timestamp;
        follower.followAtSource = "tid";
        follower.followDays = model.elapsedDays(timestamp);
      }
    }
    state.page = 0;
    render();
    setProgress("cached", 100, `${t("cacheSavedAt")}: ${formatDate(cache.fetchedAt)}${cache.complete ? ` · ${t("footerPages")}` : ` · ${t("pagesPartial")}`}`, `${cache.followers.length}`);
    return true;
  }

  /** Loads subject profile, every follower page and follower relationships.
   * @param {string} identifier - Handle or DID.
   * @param {boolean} force - Bypass the recent cache.
   * @returns {Promise<void>} Completes when data is ready or a partial error is shown.
   */
  async function load(identifier, force = false) {
    const input = String(identifier || "").trim();
    if (!input) { controls.handle.focus(); return; }
    const controller = beginRun();
    const signal = controller.signal;
    state.details.clear(); state.expandedDid = ""; state.cacheSavedAt = null;
    controls.load.disabled = true;
    state.followers = []; state.profile = null; state.expected = null; state.complete = false; state.page = 0;
    setProgress("loadingProfile", 5, input);
    try {
      const actorDid = await service.resolveActor(input, signal);
      const profile = await service.profile(actorDid, signal);
      if (!profile?.did) { throw new Error(t("profileNotFound")); }
      state.profile = profile; controls.handle.value = profile.handle || actorDid;
      controls.overview.hidden = false;
      if (!force && applyFreshCache(actorDid)) { await hydrateProfileCounts(signal); return; }
      state.cacheSavedAt = new Date().toISOString();
      state.expected = Number.isFinite(profile.followersCount) ? profile.followersCount : null;
      const result = await service.followers(actorDid, signal, (progress) => {
        state.expected = progress.expected ?? state.expected;
        state.followers = Array.from(new Map([...state.followers, ...(progress.pageProfiles || [])].map((entry) => [entry.did, normalizeFollower(entry)])).values());
        setProgress("loadingFollowers", progress.expected ? Math.min(75, 8 + Math.round((progress.loaded / progress.expected) * 62)) : 8, `${progress.pages} pages · ${progress.loaded}${progress.expected == null ? "" : ` / ${progress.expected}`}`, String(progress.loaded));
        render();
      });
      state.followers = result.followers.map(normalizeFollower);
      state.expected = result.expected ?? state.expected;
      state.complete = result.complete;
      render(); saveCache();
      await hydrateProfileCounts(signal);
      setProgress("loadingRelations", 80, `${state.followers.length} · ${t("loadedCount")}`, String(state.followers.length));
      const relationResult = await service.relationships(actorDid, state.followers.map((entry) => entry.did), signal, (progress) => {
        const ratio = progress.total ? progress.completed / progress.total : 1;
        setProgress("loadingRelations", 80 + Math.round(15 * ratio), `${progress.completed} / ${progress.total}`, `${progress.resolved} / ${state.followers.length}`);
        render();
      });
      state.followers.forEach((follower) => applyRelationship(follower, relationResult.relationships.get(follower.did)));
      state.failedRelationshipBatches = relationResult.failedBatches;
      saveCache(); render();
      setProgress("done", 100, result.complete ? t("footerPages") : t("pagesPartial"), `${state.followers.length}${state.expected == null ? "" : ` / ${state.expected}`}`);
    } catch (error) {
      const partial = Array.isArray(error?.partial) ? error.partial.map(normalizeFollower) : state.followers;
      if (partial.length) { state.followers = partial; state.complete = false; render(); saveCache(); }
      const cancelled = error?.name === "AbortError" || signal.aborted;
      setProgress(cancelled ? "cancelDone" : (partial.length ? "partial" : "failed"), partial.length ? 100 : 0, cancelled ? t("cancelDone") : (error?.message || t("networkFailure")), String(partial.length));
    } finally {
      controls.load.disabled = false; controls.cancel.disabled = true; state.controller = null;
    }
  }

  /** Formats a timestamp without inventing a value for unknown data.
   * @param {string|number|null} value - Date or epoch timestamp.
   * @param {boolean} [dateOnly] - Whether to omit the time.
   * @returns {string} Localized timestamp or translated unknown label.
   */
  function formatDate(value, dateOnly = false) {
    if (value == null || value === "") { return t("unknown"); }
    const date = typeof value === "number" ? new Date(value) : new Date(value);
    if (!Number.isFinite(date.getTime())) { return t("unknown"); }
    return new Intl.DateTimeFormat(state.language, { timeZone: "UTC", year: "numeric", month: "short", day: "numeric", ...(dateOnly ? {} : { hour: "2-digit", minute: "2-digit", timeZoneName: "short" }) }).format(date);
  }

  /** Formats a nullable numeric value with locale grouping.
   * @param {number|null} value - Numeric value.
   * @returns {string} Localized number or translated unknown label.
   */
  function formatNumber(value) { return Number.isFinite(value) ? new Intl.NumberFormat(state.language, { maximumFractionDigits: 2 }).format(value) : t("unknown"); }

  /** Builds the active combination of filter controls.
   * @returns {object} Filter configuration.
   */
  function currentFilters() {
    return { query: controls.search.value, relation: controls.relation.value, followFrom: controls.followFrom.value, followTo: controls.followTo.value, minFollowDays: controls.minFollow.value, minAccountDays: controls.minAccount.value, minFollowers: controls.minFollowers.value, minPosts: controls.minPosts.value, activeDays: controls.activeDays.value, pds: controls.pds.value };
  }

  /** Returns the full sorted set after all active filters.
   * @returns {object[]} Filtered follower rows.
   */
  function filteredRows() { return model.sortFollowers(model.filterFollowers(state.followers, currentFilters()), state.sortKey, state.sortDirection); }

  /** Creates a text-only element for safe display.
   * @param {string} tag - HTML tag.
   * @param {string} text - Plain text.
   * @param {string} [className] - Optional class.
   * @returns {HTMLElement} Constructed element.
   */
  function textNode(tag, text, className = "") { const node = document.createElement(tag); node.textContent = text; if (className) { node.className = className; } return node; }

  /** Returns a localized relationship label.
   * @param {object} follower - Follower row.
   * @returns {string} Relationship label.
   */
  function relationLabel(follower) { return follower.mutual === true ? t("mutualLabel") : follower.mutual === false ? t("oneWayLabel") : t("relationUnknown"); }

  /** Returns the cell value for one visible table column.
   * @param {object} follower - Follower row.
   * @param {string} key - Column key.
   * @returns {string} Safe display text.
   */
  function cellValue(follower, key) {
    if (key === "relation") { return relationLabel(follower); }
    if (key === "followAt") { return follower.followAt == null ? t("unknown") : `${formatDate(follower.followAt)}${follower.followAtSource === "tid" ? " *" : ""}`; }
    if (key === "followDays") { return formatNumber(follower.followDays); }
    if (key === "createdAt") { return formatDate(follower.createdAt, true); }
    if (key === "activityAt") { return formatDate(follower.activityAt, true); }
    if (key === "ratio") { return follower.ratio == null ? t("unknown") : formatNumber(follower.ratio); }
    if (key === "followersCount" || key === "followsCount" || key === "postsCount") { return formatNumber(follower[key]); }
    if (key === "pds") { return follower.pds || t("unknown"); }
    return String(follower[key] || t("unknown"));
  }

  /** Creates column visibility checkboxes once and stores the user's choices in this page.
   * @returns {void} No return value.
   */
  function buildColumnOptions() {
    controls.columns.replaceChildren();
    for (const column of columns) {
      const label = document.createElement("label"), input = document.createElement("input");
      input.type = "checkbox"; input.checked = visibleColumns.has(column.key); input.dataset.column = column.key;
      input.addEventListener("change", () => { input.checked ? visibleColumns.add(column.key) : visibleColumns.delete(column.key); renderTable(); });
      label.append(input, document.createTextNode(t(column.label))); controls.columns.append(label);
    }
  }

  /** Draws the follower table and one optional expanded details row.
   * @param {object[]} rows - Filtered and sorted data.
   * @returns {void} No return value.
   */
  function renderTable(rows = filteredRows()) {
    controls.head.replaceChildren(); controls.body.replaceChildren();
    const activeColumns = columns.filter((column) => visibleColumns.has(column.key));
    activeColumns.forEach((column) => {
      const header = document.createElement("th"), button = document.createElement("button");
      header.scope = "col"; button.type = "button"; button.className = "sort-button"; button.textContent = `${t(column.label)}${state.sortKey === column.key ? (state.sortDirection === "asc" ? " ↑" : " ↓") : ""}`;
      button.setAttribute("aria-label", `${t("sort")} ${t(column.label)}`);
      button.addEventListener("click", () => { if (state.sortKey === column.key) { state.sortDirection = state.sortDirection === "asc" ? "desc" : "asc"; } else { state.sortKey = column.key; state.sortDirection = "asc"; } state.page = 0; renderTable(); });
      header.append(button); controls.head.append(header);
    });
    const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    state.page = Math.min(state.page, pages - 1);
    const pageRows = rows.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE);
    const fragment = document.createDocumentFragment();
    for (const follower of pageRows) {
      const row = document.createElement("tr");
      row.className = "follower-row"; row.dataset.did = follower.did;
      for (const column of activeColumns) {
        const cell = document.createElement("td");
        if (column.key === "displayName") {
          const identity = document.createElement("div"); identity.className = "identity-cell";
          const avatar = document.createElement("img"); avatar.className = "avatar"; avatar.loading = "lazy"; avatar.alt = ""; avatar.referrerPolicy = "no-referrer"; avatar.src = safeAvatar(follower.avatar);
          avatar.addEventListener("error", () => { avatar.hidden = true; });
          const copy = document.createElement("span"); copy.className = "identity-copy"; copy.append(textNode("strong", follower.displayName || follower.handle || t("unknown")), textNode("small", `@${follower.handle || t("unknown")}`));
          identity.append(avatar, copy); cell.append(identity);
        } else if (column.key === "handle") {
          const link = document.createElement("a"); link.href = follower.profileUrl; link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = follower.handle ? `@${follower.handle}` : t("unknown"); cell.append(link);
        } else { cell.textContent = cellValue(follower, column.key); }
        row.append(cell);
      }
      const detailCell = document.createElement("td"), detailButton = document.createElement("button");
      detailCell.className = "detail-cell"; detailButton.className = "icon-button"; detailButton.type = "button"; detailButton.textContent = state.expandedDid === follower.did ? "−" : "+"; detailButton.setAttribute("aria-label", state.expandedDid === follower.did ? t("closeDetails") : t("openDetails"));
      detailButton.addEventListener("click", () => toggleDetails(follower)); detailCell.append(detailButton); row.append(detailCell); fragment.append(row);
      if (state.expandedDid === follower.did) {
        const detailsRow = document.createElement("tr"), detailsCell = document.createElement("td"), details = document.createElement("section");
        detailsRow.className = "details-row"; detailsCell.colSpan = activeColumns.length + 1; details.append(renderDetails(follower)); detailsCell.append(details); detailsRow.append(detailsCell); fragment.append(detailsRow);
      }
    }
    controls.body.append(fragment);
    controls.empty.hidden = pageRows.length > 0;
    if (!pageRows.length) { controls.empty.textContent = state.followers.length ? t("noRows") : t("emptyList"); }
    controls.pageStatus.textContent = rows.length ? t("page", { page: state.page + 1, pages }) : "—";
    controls.previous.disabled = state.page <= 0; controls.next.disabled = state.page >= pages - 1;
    controls.summary.textContent = t("loadedRows", { count: state.followers.length, filtered: rows.length, mutual: state.followers.filter((entry) => entry.mutual === true).length });
    const hasData = state.followers.length > 0;
    controls.exportAll.disabled = !hasData; controls.exportFiltered.disabled = !hasData; controls.exportJson.disabled = !hasData; controls.refresh.disabled = !state.profile || Boolean(state.controller);
  }

  /** Returns a safe HTTPS avatar URI.
   * @param {string} uri - Remote avatar URL.
   * @returns {string} Safe image URL or empty string.
   */
  function safeAvatar(uri) { try { const url = new URL(uri); return url.protocol === "https:" && url.hostname === "cdn.bsky.app" ? url.href : ""; } catch { return ""; } }

  /** Builds a detail list using text nodes and safe profile links.
   * @param {object} follower - Current row.
   * @returns {DocumentFragment} Rendered details content.
   */
  function renderDetails(follower) {
    const fragment = document.createDocumentFragment(), details = state.details.get(follower.did) || {};
    const heading = textNode("h3", follower.displayName || follower.handle || t("unknown")); fragment.append(heading);
    const list = document.createElement("dl");
    const entries = [["profile", `@${follower.handle || t("unknown")}`], ["accountSince", formatDate(follower.createdAt)], ["followersCount", formatNumber(follower.followersCount)], ["followSince", follower.followAt == null ? t("unknown") : `${formatDate(follower.followAt)} · ${follower.followAtSource === "record" ? t("recordConfirmed") : t("tidDerived")}`], ["followDuration", follower.followDays == null ? t("unknown") : `${formatNumber(follower.followDays)} d`], ["followsCount", formatNumber(follower.followsCount)], ["ratio", follower.ratio == null ? t("unknown") : formatNumber(follower.ratio)], ["postsCount", formatNumber(follower.postsCount)], ["latestActivity", details.activityLoading ? t("recentLoading") : formatDate(follower.activityAt)], ["description", follower.description || t("unknown")], ["did", follower.did], ["followRecord", follower.followRecordUri || t("unknown")], ["pds", details.pdsLoading ? t("pdsLoading") : (follower.pds || t("unknown"))]];
    for (const [label, value] of entries) {
      const item = document.createElement("div"), term = document.createElement("dt"), description = document.createElement("dd");
      item.className = ["detail-item", ["description", "followRecord", "pds"].includes(label) ? "detail-item-wide" : ""].filter(Boolean).join(" ");
      term.textContent = t(label); description.textContent = value;
      if (label === "profile") { const link = document.createElement("a"); link.href = follower.profileUrl; link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = value; description.replaceChildren(link); }
      item.append(term, description); list.append(item);
    }
    fragment.append(list);
    if (details.error) { fragment.append(textNode("p", details.error, "warning-note")); }
    else if (!details.loaded) { fragment.append(textNode("p", t("detailUnavailable"), "warning-note")); }
    return fragment;
  }

  /** Expands one follower and lazily retrieves PDS, follow record date and last authored post.
   * @param {object} follower - Selected follower.
   * @returns {Promise<void>} Detail requests finish or report partial failure.
   */
  async function toggleDetails(follower) {
    if (state.expandedDid === follower.did) { state.expandedDid = ""; renderTable(); return; }
    state.expandedDid = follower.did;
    let details = state.details.get(follower.did);
    if (details?.loaded) { renderTable(); return; }
    details = { pdsLoading: true, activityLoading: true, loaded: false };
    state.details.set(follower.did, details); renderTable();
    const controller = new AbortController();
    try {
      const jobs = [service.resolvePds(follower.did, controller.signal).then((pds) => { follower.pds = pds; follower.pdsResolved = true; details.pdsLoading = false; }).catch(() => { follower.pdsResolved = true; details.pdsLoading = false; })];
      if (follower.followRecordUri && follower.followAtSource !== "record") {
        jobs.push(service.followRecord(follower.followRecordUri, controller.signal).then((record) => { follower.followRecordCreatedAt = record.createdAt; follower.followAt = Date.parse(record.createdAt); follower.followAtSource = "record"; follower.followDays = model.elapsedDays(follower.followAt); follower.pds = record.pds; }).catch(() => {}));
      }
      jobs.push(service.latestActivity(follower.did, controller.signal).then((activityAt) => { follower.activityAt = activityAt || ""; }).catch(() => {}));
      await Promise.all(jobs);
      details.activityLoading = false; details.loaded = true;
    } catch (error) { details.error = error?.message || t("detailUnavailable"); }
    state.details.set(follower.did, details); saveCache(); render();
  }

  /** Loads activity and hosting data lazily when those filters are first used.
   * @returns {Promise<void>} Completes the bounded-concurrency filter hydration.
   */
  async function hydrateFilterData() {
    const needsActivity = Boolean(controls.activeDays.value);
    const needsPds = Boolean(controls.pds.value);
    if ((!needsActivity && !needsPds) || !state.followers.length) { return; }
    const pending = state.followers.filter((follower) => (needsActivity && follower.activityAt === undefined) || (needsPds && !follower.pdsResolved));
    if (!pending.length) { return; }
    const controller = beginRun();
    let next = 0, completed = 0;
    async function worker() {
      while (next < pending.length && !controller.signal.aborted) {
        const follower = pending[next++];
        await Promise.all([
          needsActivity && follower.activityAt === undefined ? service.latestActivity(follower.did, controller.signal).then((value) => { follower.activityAt = value || ""; }).catch(() => { follower.activityAt = ""; }) : Promise.resolve(),
          needsPds && !follower.pdsResolved ? service.resolvePds(follower.did, controller.signal).then((value) => { follower.pds = value; follower.pdsResolved = true; }).catch(() => { follower.pds = ""; follower.pdsResolved = true; }) : Promise.resolve(),
        ]);
        completed += 1;
        setProgress("loadingRelations", Math.round((completed / pending.length) * 100), `${completed} / ${pending.length}`, String(completed));
        if (completed % 10 === 0 || completed === pending.length) { renderTable(); }
      }
    }
    try { await Promise.all([worker(), worker(), worker()]); saveCache(); }
    finally { controls.cancel.disabled = true; state.controller = null; render(); }
  }

  /** Renders summary metrics and compact derived charts.
   * @returns {void} No return value.
   */
  function renderOverview() {
    if (!state.profile) { controls.overview.hidden = true; return; }
    controls.overview.hidden = false;
    controls.subjectName.textContent = state.profile.displayName || state.profile.handle || state.profile.did;
    controls.subjectHandle.textContent = `@${state.profile.handle || state.profile.did}`;
    controls.subjectLink.href = `https://bsky.app/profile/${encodeURIComponent(state.profile.handle || state.profile.did)}`;
    const summary = model.summarize(state.followers);
    const stats = [["followCount", formatNumber(state.expected)], ["loadedCount", formatNumber(summary.loaded)], ["mutualCount", formatNumber(summary.mutual)], ["average", summary.meanDays == null ? t("unknown") : `${formatNumber(summary.meanDays)} d`], ["median", summary.medianDays == null ? t("unknown") : `${formatNumber(summary.medianDays)} d`], ["coverage", `${formatNumber(summary.coverage * 100)}%`]];
    controls.stats.replaceChildren(...stats.map(([label, value]) => { const item = document.createElement("div"); item.className = "stat-line"; item.append(textNode("span", t(label)), textNode("strong", value)); return item; }));
    controls.integrity.textContent = `${t("oldest")}: ${summary.oldestAt == null ? t("unknown") : formatDate(summary.oldestAt)} · ${t("newest")}: ${summary.newestAt == null ? t("unknown") : formatDate(summary.newestAt)}${state.failedRelationshipBatches ? ` · ${t("relationshipPartial")}` : ""}`;
    renderCharts();
  }

  /** Creates small accessible distribution charts from current loaded rows.
   * @returns {void} No return value.
   */
  function renderCharts() {
    const data = state.followers;
    const months = new Map(), durations = [0, 0, 0, 0, 0], ages = [0, 0, 0, 0, 0];
    for (const follower of data) {
      if (follower.followAt != null) { const date = new Date(follower.followAt); const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`; months.set(key, (months.get(key) || 0) + 1); }
      if (follower.followDays != null) { const bucket = follower.followDays < 30 ? 0 : follower.followDays < 90 ? 1 : follower.followDays < 365 ? 2 : follower.followDays < 730 ? 3 : 4; durations[bucket] += 1; }
      const age = model.elapsedDays(follower.createdAt); if (age != null) { ages[age < 90 ? 0 : age < 365 ? 1 : age < 730 ? 2 : age < 1825 ? 3 : 4] += 1; }
    }
    const monthly = [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-18);
    const cumulative = []; let sum = 0; monthly.forEach(([month, count]) => { sum += count; cumulative.push([month, sum]); });
    const relation = [data.filter((entry) => entry.mutual === true).length, data.filter((entry) => entry.mutual === false).length, data.filter((entry) => entry.mutual == null).length];
    controls.charts.replaceChildren(chart(t("monthly"), monthly, true), chart(t("cumulative"), cumulative, true), chart(t("durationDistribution"), durations.map((count, index) => [["<30d", "30–89d", "90–364d", "1–2y", ">2y"][index], count]), false), chart(t("relationshipDistribution"), [[t("mutualLabel"), relation[0]], [t("oneWayLabel"), relation[1]], [t("relationUnknown"), relation[2]]], false), chart(t("accountAge"), ages.map((count, index) => [["<90d", "90–364d", "1–2y", "2–5y", ">5y"][index], count]), false));
    controls.charts.append(textNode("p", t("historicalWarning"), "chart-warning"));
  }

  /** Creates a compact labeled horizontal bar chart with DOM nodes.
   * @param {string} title - Chart title.
   * @param {Array<[string,number]>} values - Labels and values.
   * @param {boolean} chronological - Whether to label the chart as chronological.
   * @returns {HTMLElement} Chart panel.
   */
  function chart(title, values, chronological) {
    const panel = document.createElement("section"), heading = document.createElement("h3"), list = document.createElement("div");
    panel.className = "chart-panel"; heading.textContent = title; list.className = "chart-bars"; panel.append(heading, list);
    const max = Math.max(1, ...values.map((entry) => entry[1]));
    values.forEach(([label, value]) => {
      const line = document.createElement("div"), rowLabel = textNode("span", label), track = document.createElement("span"), fill = document.createElement("span"), count = textNode("b", formatNumber(value));
      line.className = "chart-bar-row"; track.className = "chart-track"; fill.className = "chart-fill"; fill.style.width = `${Math.max(value ? 2 : 0, (value / max) * 100)}%`; track.append(fill); line.append(rowLabel, track, count); list.append(line);
    });
    if (chronological) { const note = textNode("p", t("historicalWarning"), "sr-only"); panel.append(note); }
    return panel;
  }

  /** Renders main summary and current page of rows.
   * @returns {void} No return value.
   */
  function render() { renderOverview(); renderTable(); }

  /** Triggers a browser download from a safe text Blob.
   * @param {string} content - File text.
   * @param {string} filename - Download filename.
   * @param {string} type - MIME type.
   * @returns {void} No return value.
   */
  function download(content, filename, type) {
    const url = URL.createObjectURL(new Blob(["\ufeff", content], { type })), anchor = document.createElement("a");
    anchor.href = url; anchor.download = filename; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /** Builds export columns with current labels and optional localized column names.
   * @returns {Array<{key:string,label:string}>} CSV/JSON field list.
   */
  function exportColumns() { return columns.map((column) => ({ key: column.key, label: t(column.label) })); }

  /** Starts lazy hydration required by expensive filters, then re-renders matching rows.
   * @returns {Promise<void>} No return value.
   */
  async function updateFilter() { state.page = 0; renderTable(); if (controls.activeDays.value || controls.pds.value) { await hydrateFilterData(); } render(); }

  controls.handle.addEventListener("input", () => accountSearch.onInput());
  controls.handle.addEventListener("keydown", (event) => accountSearch.onKeydown(event));
  controls.handle.addEventListener("blur", () => accountSearch.close());
  controls.form.addEventListener("submit", (event) => { event.preventDefault(); accountSearch.close(); void load(controls.handle.value); });
  controls.cancel.addEventListener("click", () => state.controller?.abort());
  controls.refresh.addEventListener("click", () => { if (state.profile) { void load(state.profile.did, true); } });
  controls.cacheClear.addEventListener("click", () => { localStorage.removeItem(CACHE_KEY); state.cacheSavedAt = null; setProgress("done", 0, t("cacheCleared")); });
  el("reset-filters").addEventListener("click", () => { document.querySelectorAll(".filter-panel input").forEach((input) => { if (input.type === "checkbox") { input.checked = true; } else { input.value = ""; } }); visibleColumns.clear(); columns.filter((column) => column.default).forEach((column) => visibleColumns.add(column.key)); controls.relation.value = "all"; buildColumnOptions(); state.page = 0; renderTable(); });
  [controls.search, controls.relation, controls.followFrom, controls.followTo, controls.minFollow, controls.minAccount, controls.minFollowers, controls.minPosts].forEach((input) => input.addEventListener("input", () => { state.page = 0; renderTable(); }));
  [controls.activeDays, controls.pds].forEach((input) => input.addEventListener("change", () => { void updateFilter(); }));
  controls.previous.addEventListener("click", () => { state.page = Math.max(0, state.page - 1); renderTable(); });
  controls.next.addEventListener("click", () => { state.page += 1; renderTable(); });
  controls.language.addEventListener("click", () => { state.language = state.language === "de" ? "en" : "de"; localStorage.setItem("threadline.language", state.language); buildColumnOptions(); applyTranslations(); });
  controls.theme.addEventListener("click", () => { state.theme = state.theme === "dark" ? "light" : "dark"; document.body.classList.toggle("theme-dark", state.theme === "dark"); document.body.classList.toggle("theme-light", state.theme === "light"); localStorage.setItem("threadline.followerExplorer.theme", state.theme); });
  controls.exportAll.addEventListener("click", () => { if (!state.followers.length) { return; } download(model.toCsv(state.followers, exportColumns()), `${state.profile.handle}-followers-all.csv`, "text/csv;charset=utf-8"); });
  controls.exportFiltered.addEventListener("click", () => { const rows = filteredRows(); if (!rows.length) { return; } download(model.toCsv(rows, exportColumns()), `${state.profile.handle}-followers-filtered.csv`, "text/csv;charset=utf-8"); });
  controls.exportJson.addEventListener("click", () => {
    if (!state.followers.length) { return; }
    const output = { exportLabel: t("exportLabel"), exportedAt: new Date().toISOString(), subject: { did: state.profile.did, handle: state.profile.handle }, retrieval: { endpoint: "https://public.api.bsky.app/xrpc/app.bsky.graph.getFollowers", fetchedAt: state.cacheSavedAt, expectedFollowerCount: state.expected, loadedFollowerCount: state.followers.length, complete: state.complete, relationshipFailedBatches: state.failedRelationshipBatches, timezone: "UTC", followTimestampSources: { record: "Follow record value.createdAt", tid: "TID record-key timestamp estimate" } }, followers: state.followers };
    download(JSON.stringify(output, null, 2), `${state.profile.handle}-followers.json`, "application/json;charset=utf-8");
  });
  document.body.classList.toggle("theme-dark", state.theme === "dark"); document.body.classList.toggle("theme-light", state.theme === "light");
  buildColumnOptions(); applyTranslations();
})();
