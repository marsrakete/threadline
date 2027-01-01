/** Public, unauthenticated AT Protocol reads for the standalone follower explorer. */
globalThis.createThreadlineFollowerDataService = function createThreadlineFollowerDataService(options = {}) {
  const fetcher = options.fetch || globalThis.fetch?.bind(globalThis);
  if (typeof fetcher !== "function") { throw new TypeError("Follower data service requires fetch"); }
  const API = "https://public.api.bsky.app/xrpc";
  const MAX_PAGE = 100;
  const RELATION_BATCH = 30;
  const PROFILE_BATCH = 25;

  /** Performs a public XRPC GET, honoring Retry-After and bounding transient retries.
   * @param {string} service - XRPC service base.
   * @param {string} method - Lexicon method.
   * @param {object} params - Query parameters.
   * @param {AbortSignal|null} signal - Optional cancellation signal.
   * @returns {Promise<object>} Parsed JSON response.
   */
  async function get(service, method, params = {}, signal = null) {
    const url = new URL(`${service.replace(/\/$/, "")}/${method}`);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== "") {
        if (Array.isArray(value)) { value.forEach((entry) => url.searchParams.append(key, String(entry))); }
        else { url.searchParams.set(key, String(value)); }
      }
    }
    for (let attempt = 0; attempt < 4; attempt += 1) {
      let response;
      try { response = await fetcher(url, { method: "GET", headers: { accept: "application/json" }, signal, cache: "no-store" }); }
      catch (error) {
        if (signal?.aborted || attempt === 3) { throw error; }
        await delay(350 * (attempt + 1), signal);
        continue;
      }
      if (response.ok) { return response.json(); }
      if (response.status === 429 || response.status === 503) {
        if (attempt === 3) { throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status }); }
        await delay(retryDelay(response.headers?.get?.("retry-after"), attempt), signal);
        continue;
      }
      let message = `HTTP ${response.status}`;
      try { const body = await response.json(); message = body?.message || body?.error || message; } catch { /* Keep the status message. */ }
      throw Object.assign(new Error(message), { status: response.status });
    }
    throw new Error("Request retry limit reached");
  }

  /** Waits before a bounded retry and stops promptly when the user cancels.
   * @param {number} milliseconds - Requested delay.
   * @param {AbortSignal|null} signal - Cancellation signal.
   * @returns {Promise<void>} Delay completion.
   */
  function delay(milliseconds, signal) {
    if (signal?.aborted) { return Promise.reject(new DOMException("Aborted", "AbortError")); }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, Math.max(0, milliseconds));
      signal?.addEventListener("abort", () => { clearTimeout(timer); reject(new DOMException("Aborted", "AbortError")); }, { once: true });
    });
  }

  /** Converts a Retry-After header to a capped backoff duration.
   * @param {string|null} header - Header value.
   * @param {number} attempt - Retry number.
   * @returns {number} Delay in milliseconds.
   */
  function retryDelay(header, attempt) {
    if (header) {
      const seconds = Number(header);
      const date = Date.parse(header);
      const milliseconds = Number.isFinite(seconds) ? seconds * 1000 : (Number.isFinite(date) ? date - Date.now() : NaN);
      if (Number.isFinite(milliseconds)) { return Math.min(30000, Math.max(500, milliseconds)); }
    }
    return Math.min(10000, 800 * (2 ** attempt));
  }

  /** Resolves a handle to its current DID through the public identity endpoint.
   * @param {string} identifier - Handle or DID.
   * @param {AbortSignal|null} signal - Cancellation signal.
   * @returns {Promise<string>} Resolved DID.
   */
  async function resolveActor(identifier, signal = null) {
    const actor = String(identifier || "").trim().replace(/^@/, "");
    if (/^did:(plc|web):[^\s]+$/i.test(actor)) { return actor; }
    if (!/^[^\s/@]+(?:\.[^\s/@]+)+$/.test(actor)) { throw new Error("Enter a valid handle or DID."); }
    const response = await get(API, "com.atproto.identity.resolveHandle", { handle: actor }, signal);
    if (typeof response.did !== "string" || !response.did) { throw new Error("The handle did not resolve to a DID."); }
    return response.did;
  }

  /** Loads a public account profile by handle or DID.
   * @param {string} actor - Handle or DID.
   * @param {AbortSignal|null} signal - Cancellation signal.
   * @returns {Promise<object>} Public profile view.
   */
  async function profile(actor, signal = null) {
    return get(API, "app.bsky.actor.getProfile", { actor }, signal);
  }

  /** Searches public accounts for the Follower Explorer handle picker.
   * @param {string} query - Partial handle or account name.
   * @param {AbortSignal|null} signal - Optional cancellation signal.
   * @returns {Promise<object[]>} Public typeahead actor results.
   */
  async function searchActors(query, signal = null) {
    const value = String(query || "").trim().replace(/^@/, "");
    if (value.length < 2) { return []; }
    const response = await get(API, "app.bsky.actor.searchActorsTypeahead", { q: value, limit: 8 }, signal);
    return Array.isArray(response?.actors) ? response.actors : [];
  }

  /** Loads detailed public profile counts for up to 25 actors per request.
   * @param {string[]} actors - Actor DIDs or handles.
   * @param {AbortSignal|null} signal - Cancellation signal.
   * @returns {Promise<{profiles:Map<string,object>,failedBatches:number}>} Profiles keyed by DID.
   */
  async function profiles(actors, signal = null) {
    const profilesByDid = new Map();
    let failedBatches = 0;
    for (let start = 0; start < actors.length && !signal?.aborted; start += PROFILE_BATCH) {
      try {
        const response = await get(API, "app.bsky.actor.getProfiles", { actors: actors.slice(start, start + PROFILE_BATCH) }, signal);
        for (const profile of response?.profiles || []) {
          if (typeof profile?.did === "string") { profilesByDid.set(profile.did, profile); }
        }
      } catch (error) {
        if (error?.name === "AbortError") { throw error; }
        failedBatches += 1;
      }
    }
    return { profiles: profilesByDid, failedBatches };
  }

  /** Loads every cursor page of a public follower graph, deduplicating by DID.
   * @param {string} actorDid - Subject DID.
   * @param {AbortSignal} signal - Cancellation signal.
   * @param {(progress:object)=>void} onPage - Called after each complete page.
   * @returns {Promise<{followers:object[], expected:number|null, pages:number, complete:boolean}>} Loaded profile views and paging state.
   */
  async function followers(actorDid, signal, onPage = () => {}) {
    const result = new Map();
    const seenCursors = new Set();
    let cursor = "", pages = 0, expected = null, complete = false;
    do {
      let response;
      try { response = await get(API, "app.bsky.graph.getFollowers", { actor: actorDid, limit: MAX_PAGE, cursor }, signal); }
      catch (error) {
        if (result.size) { error.partial = Array.from(result.values()); error.expected = expected; error.pages = pages; }
        throw error;
      }
      if (Number.isFinite(Number(response?.subject?.followersCount))) { expected = Number(response.subject.followersCount); }
      const page = Array.isArray(response?.followers) ? response.followers : [];
      for (const entry of page) {
        if (typeof entry?.did === "string" && entry.did) { result.set(entry.did, { ...entry }); }
      }
      pages += 1;
      cursor = String(response?.cursor || "");
      onPage({ loaded: result.size, expected, pages, pageCount: page.length, pageProfiles: page });
      if (!cursor || !page.length) { complete = !cursor; break; }
      if (seenCursors.has(cursor)) { throw Object.assign(new Error("The API repeated a pagination cursor."), { partial: Array.from(result.values()), expected, pages }); }
      seenCursors.add(cursor);
    } while (!signal?.aborted);
    if (signal?.aborted) { throw Object.assign(new DOMException("Aborted", "AbortError"), { partial: Array.from(result.values()), expected, pages }); }
    return { followers: Array.from(result.values()), expected, pages, complete };
  }

  /** Reads mutual-follow relations in bounded public batches.
   * @param {string} actorDid - Target account DID.
   * @param {string[]} otherDids - Follower DIDs.
   * @param {AbortSignal} signal - Cancellation signal.
   * @param {(progress:object)=>void} onBatch - Called after each batch, including failures.
   * @returns {Promise<{relationships:Map<string,object>, failedBatches:number}>} Relationship data and partial failures.
   */
  async function relationships(actorDid, otherDids, signal, onBatch = () => {}) {
    const relationshipsByDid = new Map();
    let failedBatches = 0;
    const batches = [];
    for (let start = 0; start < otherDids.length; start += RELATION_BATCH) { batches.push(otherDids.slice(start, start + RELATION_BATCH)); }
    let nextBatch = 0, completed = 0;
    async function worker() {
      while (nextBatch < batches.length && !signal?.aborted) {
        const index = nextBatch++, batch = batches[index];
        try {
          const response = await get(API, "app.bsky.graph.getRelationships", { actor: actorDid, others: batch }, signal);
          for (const relationship of response?.relationships || []) {
            if (relationship?.did) { relationshipsByDid.set(relationship.did, relationship); }
          }
        } catch (error) {
          if (signal?.aborted) { throw error; }
          failedBatches += 1;
        }
        completed += 1;
        onBatch({ completed, total: batches.length, resolved: relationshipsByDid.size, failedBatches });
      }
    }
    await Promise.all([worker(), worker(), worker()].slice(0, Math.min(3, Math.max(1, batches.length))));
    if (signal?.aborted) { throw new DOMException("Aborted", "AbortError"); }
    return { relationships: relationshipsByDid, failedBatches };
  }

  /** Resolves a DID document and extracts its AT Protocol PDS endpoint.
   * @param {string} did - Account DID.
   * @param {AbortSignal|null} signal - Cancellation signal.
   * @returns {Promise<string>} PDS base URL.
   */
  async function resolvePds(did, signal = null) {
    let url;
    if (did.startsWith("did:plc:")) { url = `https://plc.directory/${encodeURIComponent(did)}`; }
    else if (did.startsWith("did:web:")) { const host = did.slice(8).replace(/:/g, "/"); url = `https://${host}/.well-known/did.json`; }
    else { throw new Error("Unsupported DID method."); }
    const response = await fetcher(url, { headers: { accept: "application/json" }, signal, cache: "no-store" });
    if (!response.ok) { throw Object.assign(new Error(`DID resolution failed (${response.status}).`), { status: response.status }); }
    const document = await response.json();
    const service = Array.isArray(document?.service) ? document.service.find((entry) => entry?.type === "AtprotoPersonalDataServer" || String(entry?.id || "").endsWith("#atproto_pds")) : null;
    if (!service?.serviceEndpoint) { throw new Error("The DID document does not list a PDS."); }
    const endpoint = new URL(service.serviceEndpoint);
    const host = endpoint.hostname.toLowerCase();
    const isIpLiteral = /^\[?[\da-f:.]+\]?$/i.test(host);
    if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || isIpLiteral || host === "localhost" || host.endsWith(".local")) { throw new Error("The PDS endpoint is not a safe public HTTPS URL."); }
    return endpoint.origin;
  }

  /** Fetches the public creation timestamp stored in a follow record.
   * @param {string} uri - Follow record AT URI.
   * @param {AbortSignal|null} signal - Cancellation signal.
   * @returns {Promise<{createdAt:string,pds:string,uri:string}>} Record timestamp and source metadata.
   */
  async function followRecord(uri, signal = null) {
    const match = /^at:\/\/(did:(?:plc|web):[^/]+)\/app\.bsky\.graph\.follow\/([a-zA-Z0-9._~-]+)$/.exec(String(uri || ""));
    if (!match) { throw new Error("Invalid follow record URI."); }
    const [, repo, rkey] = match;
    const pds = await resolvePds(repo, signal);
    const response = await get(`${pds}/xrpc`, "com.atproto.repo.getRecord", { repo, collection: "app.bsky.graph.follow", rkey }, signal);
    const createdAt = String(response?.value?.createdAt || "");
    if (!createdAt || !Number.isFinite(Date.parse(createdAt))) { throw new Error("Follow record has no valid createdAt value."); }
    return { createdAt, pds, uri: String(response?.uri || uri) };
  }

  /** Reads the newest public authored post timestamp for one actor.
   * @param {string} actorDid - Account DID.
   * @param {AbortSignal|null} signal - Cancellation signal.
   * @returns {Promise<string>} ISO timestamp or empty string when unavailable.
   */
  async function latestActivity(actorDid, signal = null) {
    const response = await get(API, "app.bsky.feed.getAuthorFeed", { actor: actorDid, limit: 10, filter: "posts_with_replies" }, signal);
    const post = response?.feed?.find((item) => item?.post?.author?.did === actorDid)?.post;
    return String(post?.record?.createdAt || post?.indexedAt || "");
  }

  return Object.freeze({ get, resolveActor, profile, searchActors, profiles, followers, relationships, resolvePds, followRecord, latestActivity, limits: Object.freeze({ page: MAX_PAGE, profiles: PROFILE_BATCH, relationships: RELATION_BATCH }) });
};
