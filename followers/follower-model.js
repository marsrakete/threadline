/** Pure model helpers for the standalone follower explorer. */
globalThis.ThreadlineFollowerModel = (() => {
  const TID_ALPHABET = "234567abcdefghijklmnopqrstuvwxyz";
  const DAY_MS = 86400000;

  /** Decodes the timestamp portion of an ATProto TID key.
   * @param {string} rkey - Record key.
   * @returns {number|null} Unix timestamp in milliseconds, or null when the key is not a TID.
   */
  function timestampFromTid(rkey) {
    if (typeof rkey !== "string" || rkey.length !== 13) { return null; }
    if (TID_ALPHABET.indexOf(rkey[0]) > 15) { return null; }
    let value = 0n;
    for (const character of rkey) {
      const digit = TID_ALPHABET.indexOf(character);
      if (digit < 0) { return null; }
      value = (value << 5n) | BigInt(digit);
    }
    // TIDs pack 53 microsecond timestamp bits above a 10-bit clock ID.
    const timestampMicroseconds = value >> 10n;
    const milliseconds = Number(timestampMicroseconds / 1000n);
    return Number.isFinite(milliseconds) && milliseconds > 0 ? milliseconds : null;
  }

  /** Converts a parseable timestamp into whole elapsed days.
   * @param {string|number|null} value - Timestamp input.
   * @param {number} now - Reference time.
   * @returns {number|null} Non-negative elapsed days, or null for unknown input.
   */
  function elapsedDays(value, now = Date.now()) {
    const timestamp = typeof value === "number" ? value : Date.parse(String(value || ""));
    if (!Number.isFinite(timestamp) || timestamp <= 0) { return null; }
    return Math.max(0, Math.floor((now - timestamp) / DAY_MS));
  }

  /** Returns a comparable numeric value from a follower row.
   * @param {object} follower - Follower data.
   * @param {string} key - Column key.
   * @returns {number|null} Comparable value or null when unknown.
   */
  function sortValue(follower, key) {
    if (key === "followAt") { return follower.followAt || null; }
    if (key === "followDays") { return follower.followDays ?? null; }
    if (key === "createdAt") { const value = Date.parse(follower.createdAt || ""); return Number.isFinite(value) ? value : null; }
    if (key === "followersCount" || key === "followsCount" || key === "postsCount" || key === "ratio") { return follower[key] ?? null; }
    if (key === "activityAt") { const value = Date.parse(follower.activityAt || ""); return Number.isFinite(value) ? value : null; }
    return String(follower[key] || "").toLocaleLowerCase();
  }

  /** Applies a stable two-direction sort while keeping unknown values last.
   * @param {object[]} followers - Source rows.
   * @param {string} key - Column key.
   * @param {"asc"|"desc"} direction - Sort direction.
   * @returns {object[]} Sorted copy.
   */
  function sortFollowers(followers, key, direction = "asc") {
    const sign = direction === "desc" ? -1 : 1;
    return [...followers].sort((left, right) => {
      const a = sortValue(left, key), b = sortValue(right, key);
      if (a == null && b == null) { return String(left.did).localeCompare(String(right.did)); }
      if (a == null) { return 1; }
      if (b == null) { return -1; }
      if (typeof a === "string" || typeof b === "string") { return String(a).localeCompare(String(b), undefined, { numeric: true }) * sign; }
      return (a - b) * sign;
    });
  }

  /** Filters follower rows by text and optional UI criteria.
   * @param {object[]} followers - Source rows.
   * @param {object} filters - Combined filter values.
   * @param {number} now - Reference time.
   * @returns {object[]} Matching rows.
   */
  function filterFollowers(followers, filters = {}, now = Date.now()) {
    const query = String(filters.query || "").trim().toLocaleLowerCase();
    const number = (value) => value === "" || value == null ? null : Number(value);
    const followFrom = filters.followFrom ? Date.parse(`${filters.followFrom}T00:00:00`) : null;
    const followTo = filters.followTo ? Date.parse(`${filters.followTo}T23:59:59`) : null;
    const minFollow = number(filters.minFollowDays), minAccount = number(filters.minAccountDays), minFollowers = number(filters.minFollowers), minPosts = number(filters.minPosts), activeDays = number(filters.activeDays);
    return followers.filter((follower) => {
      if (query && ![follower.handle, follower.displayName, follower.description].some((value) => String(value || "").toLocaleLowerCase().includes(query))) { return false; }
      if (filters.relation === "mutual" && !follower.mutual) { return false; }
      if (filters.relation === "oneway" && follower.mutual !== false) { return false; }
      if (followFrom != null && (!follower.followAt || follower.followAt < followFrom)) { return false; }
      if (followTo != null && (!follower.followAt || follower.followAt > followTo)) { return false; }
      if (minFollow != null && (follower.followDays == null || follower.followDays < minFollow)) { return false; }
      const age = elapsedDays(follower.createdAt, now);
      if (minAccount != null && (age == null || age < minAccount)) { return false; }
      if (minFollowers != null && (follower.followersCount == null || follower.followersCount < minFollowers)) { return false; }
      if (minPosts != null && (follower.postsCount == null || follower.postsCount < minPosts)) { return false; }
      if (activeDays != null) {
        if (!follower.activityAt || now - Date.parse(follower.activityAt) > activeDays * DAY_MS) { return false; }
      }
      if (filters.pds && !String(follower.pds || "").toLocaleLowerCase().includes(String(filters.pds).toLocaleLowerCase())) { return false; }
      return true;
    });
  }

  /** Creates an RFC 4180 CSV string with spreadsheet formula injection neutralized.
   * @param {object[]} rows - Data rows.
   * @param {Array<{key:string,label:string}>} columns - Export columns.
   * @returns {string} UTF-8-ready CSV text.
   */
  function toCsv(rows, columns) {
    const cell = (value) => {
      let output = value == null ? "" : String(value);
      if (/^[\s\u0000-\u001f]*[=+@-]/.test(output)) { output = `'${output}`; }
      return `"${output.replace(/"/g, '""')}"`;
    };
    return [columns.map((column) => cell(column.label)).join(","), ...rows.map((row) => columns.map((column) => cell(row[column.key])).join(","))].join("\r\n");
  }

  /** Calculates summary statistics for available follow timestamps.
   * @param {object[]} followers - Follower rows.
   * @returns {object} Counts, mean/median and timestamp coverage.
   */
  function summarize(followers) {
    const known = followers.map((follower) => follower.followAt).filter(Number.isFinite).sort((a, b) => a - b);
    const durations = followers.map((follower) => follower.followDays).filter(Number.isFinite).sort((a, b) => a - b);
    const median = durations.length ? (durations.length % 2 ? durations[(durations.length - 1) / 2] : (durations[durations.length / 2 - 1] + durations[durations.length / 2]) / 2) : null;
    return {
      loaded: followers.length,
      mutual: followers.filter((follower) => follower.mutual === true).length,
      knownDates: known.length,
      coverage: followers.length ? known.length / followers.length : 0,
      meanDays: durations.length ? durations.reduce((sum, days) => sum + days, 0) / durations.length : null,
      medianDays: median,
      oldestAt: known[0] ?? null,
      newestAt: known.at(-1) ?? null,
    };
  }

  return Object.freeze({ timestampFromTid, elapsedDays, sortValue, sortFollowers, filterFollowers, toCsv, summarize });
})();
