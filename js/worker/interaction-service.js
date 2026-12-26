/** Creates interaction gates, record deletion, likes and unlike workflows.
 * @param {object} options - Session/request/base, settings/rule/URI adapters, clock and messages.
 * @returns {object} Frozen gates/remove/like/unlike API.
 */
globalThis.createThreadlineInteractionService = function createThreadlineInteractionService(options) {
  for (const name of ["session", "request", "base", "settings", "rkey", "rules", "parseUri", "now"]) {
    if (typeof options?.[name] !== "function") { throw new TypeError("Interaction service requires " + name); }
  }
  const { session: ensureSession, request: bskyFetch, base: xrpcBaseForService, settings: normalizePostInteractionSettings,
    rkey: extractRecordKeyFromAtUri, rules: buildThreadGateAllowRules, parseUri: parseAtUriParts, now, messages } = options;
  /** Writes existing thread/post gates in sequence. @param {object} auth - Active account. @param {object} postRef - Created post. @param {object} settings - Interaction settings. @returns {Promise<object|null|undefined>} Latest rate-limit metadata. */
  async function applyPostInteractionGates(auth, postRef, settings) {
    const normalizedSettings = normalizePostInteractionSettings(settings);
    const recordKey = extractRecordKeyFromAtUri(postRef?.uri);
    if (!recordKey) {
      return;
    }

    const base = xrpcBaseForService(auth.pdsUrl || auth.service);
    const headers = {
      authorization: `Bearer ${auth.session.accessJwt}`,
    };
    const threadGateAllow = buildThreadGateAllowRules(normalizedSettings);
    let latestRateLimit = null;

    if (threadGateAllow !== null) {
      const result = await bskyFetch("com.atproto.repo.createRecord", {
        method: "POST",
        headers,
        ...auth.oauthRequest,
        base,
        returnMeta: true,
        body: JSON.stringify({
          repo: auth.session.did,
          collection: "app.bsky.feed.threadgate",
          rkey: recordKey,
          record: {
            $type: "app.bsky.feed.threadgate",
            createdAt: now(),
            post: postRef.uri,
            allow: threadGateAllow,
          },
        }),
      });
      latestRateLimit = result.meta?.rateLimit || latestRateLimit;
    }

    if (!normalizedSettings.quotePostsAllowed) {
      const result = await bskyFetch("com.atproto.repo.createRecord", {
        method: "POST",
        headers,
        ...auth.oauthRequest,
        base,
        returnMeta: true,
        body: JSON.stringify({
          repo: auth.session.did,
          collection: "app.bsky.feed.postgate",
          rkey: recordKey,
          record: {
            $type: "app.bsky.feed.postgate",
            createdAt: now(),
            post: postRef.uri,
            embeddingRules: [
              { $type: "app.bsky.feed.postgate#disableRule" },
            ],
          },
        }),
      });
      latestRateLimit = result.meta?.rateLimit || latestRateLimit;
    }

    return latestRateLimit;
  }

  /**
   * Deletes one AT Protocol record through `com.atproto.repo.deleteRecord`.
   * @param {object} auth - Active authenticated account.
   * @param {string} recordUri - Full AT URI of the record that should be removed.
   * @returns {Promise<void>} Resolves after the record was deleted.
   */
  async function deleteRepoRecord(auth, recordUri) {
    const parsed = parseAtUriParts(recordUri);
    if (!parsed) {
      throw new Error(messages.interactionUriInvalid);
    }

    await bskyFetch("com.atproto.repo.deleteRecord", {
      method: "POST",
      headers: {
        authorization: `Bearer ${auth.session.accessJwt}`,
      },
      ...auth.oauthRequest, base: xrpcBaseForService(auth.pdsUrl || auth.service),
      body: JSON.stringify({
        repo: parsed.repo,
        collection: parsed.collection,
        rkey: parsed.rkey,
      }),
    });
  }

  /**
   * Creates one like record for a post on behalf of the active account.
   * @param {object} payload - Request payload from the UI.
   * @param {string} payload.uri - AT URI of the liked post.
   * @param {string} payload.cid - CID of the liked post.
   * @returns {Promise<object>} Created like record reference.
   */
  async function likePost(payload = {}) {
    const postUri = String(payload.uri || "").trim();
    const postCid = String(payload.cid || "").trim();
    if (!postUri || !postCid) {
      throw new Error(messages.likeSubjectMissing);
    }

    const auth = await ensureSession();
    const result = await bskyFetch("com.atproto.repo.createRecord", {
      method: "POST",
      headers: {
        authorization: `Bearer ${auth.session.accessJwt}`,
      },
      ...auth.oauthRequest, base: xrpcBaseForService(auth.pdsUrl || auth.service),
      body: JSON.stringify({
        repo: auth.session.did,
        collection: "app.bsky.feed.like",
        record: {
          $type: "app.bsky.feed.like",
          createdAt: now(),
          subject: {
            uri: postUri,
            cid: postCid,
          },
        },
      }),
    });

    return {
      uri: String(result?.uri || "").trim(),
      cid: String(result?.cid || "").trim(),
    };
  }

  /**
   * Removes one existing like record for the active account.
   * @param {object} payload - Request payload from the UI.
   * @param {string} payload.likeUri - AT URI of the existing like record.
   * @returns {Promise<object>} Removed like record reference.
   */
  async function unlikePost(payload = {}) {
    const likeUri = String(payload.likeUri || "").trim();
    if (!likeUri) {
      throw new Error(messages.unlikeUriMissing);
    }

    const auth = await ensureSession();
    await deleteRepoRecord(auth, likeUri);
    return {
      uri: likeUri,
    };
  }

  /** Previews or applies an owner action against one repository revision.
   * @param {object} input - URI, CID, action, confirmed revision and optional rules.
   * @returns {Promise<object>} Preview or completed action.
   */
  async function manage(input) {
    const auth = await ensureSession();
    const repo = auth.session.did;
    const { uri, cid, action } = input;
    const key = parseAtUriParts(uri)?.rkey;
    const posts = "app.bsky.feed.post";
    if (!repo || !key || !cid || uri !== `at://${repo}/${posts}/${key}`) {
      throw new Error(messages.editPostNotOwned);
    }
    const base = xrpcBaseForService(auth.pdsUrl || auth.service);
    const { cid: revision } = await options.get("com.atproto.sync.getLatestCommit", { did: repo }, { base });
    if (!revision || (input.apply && input.revision !== revision)) {
      throw new Error(messages.editPostChangedElsewhere);
    }
    /** Reads an optional record. @param {string} collection - NSID. @param {string} rkey - Key.
     * @returns {Promise<object|null>} Current record or null. */
    async function read(collection, rkey) {
      try {
        return await options.get("com.atproto.repo.getRecord", { repo, collection, rkey }, { base });
      } catch (error) {
        if (error.details?.xrpcError === "RecordNotFound") { return null; }
        throw error;
      }
    }
    const post = await read(posts, key);
    if (post?.uri !== uri || post.cid !== cid || post.value?.$type !== posts) {
      throw new Error(messages.editPostChangedElsewhere);
    }
    const preview = { revision, texts: [post.value.text] };
    const writes = [];
    /** Queues a write. @param {string} op - Operation. @param {string} collection - NSID.
     * @param {string} rkey - Key. @param {object} [value] - Record. @returns {void} */
    function queue(op, collection, rkey, value) {
      writes.push({ $type: "com.atproto.repo.applyWrites#" + op, collection, rkey, value });
    }
    if (action === "pin") {
      const profile = await read("app.bsky.actor.profile", "self");
      let op = "create";
      if (profile) { op = "update"; }
      queue(op, "app.bsky.actor.profile", "self", { ...profile?.value, $type: "app.bsky.actor.profile", pinnedPost: { uri, cid } });
    } else if (action === "rules") {
      for (const kind of ["threadgate", "postgate"]) {
        const collection = "app.bsky.feed." + kind;
        const old = await read(collection, key);
        const value = { $type: collection, post: uri, createdAt: now(), ...old?.value };
        if (value.post !== uri) { throw new Error(messages.editPostChangedElsewhere); }
        if (kind === "threadgate") {
          const known = ["followerRule", "followingRule", "mentionRule"];
          preview.allow = null;
          if (Array.isArray(value.allow)) {
            preview.allow = value.allow.map(rule => rule.$type.split("#")[1]);
          }
          if (input.apply) {
            if (input.everyone) { delete value.allow; }
            else {
              value.allow = (value.allow || []).filter(rule => !known.includes(rule.$type.split("#")[1]));
              for (const name of known) {
                if (input.allow.includes(name)) { value.allow.push({ $type: collection + "#" + name }); }
              }
            }
          }
        } else {
          const disable = collection + "#disableRule";
          preview.quotes = !(value.embeddingRules || []).some(rule => rule.$type === disable);
          if (input.apply) {
            value.embeddingRules = (value.embeddingRules || []).filter(rule => rule.$type !== disable);
            if (!input.quotes) { value.embeddingRules.push({ $type: disable }); }
          }
        }
        let op = "create";
        if (old) { op = "update"; }
        if (old || value.allow || value.embeddingRules?.length) { queue(op, collection, key, value); }
      }
    } else if (action === "remove" || action === "thread") {
      queue("delete", posts, key);
      if (action === "thread") {
        if (post.value.reply) { throw new Error(messages.editPostNotOwned); }
        const children = new Map();
        let cursor;
        do {
          const page = await options.get("com.atproto.repo.listRecords", { repo, collection: posts, limit: 100, cursor }, { base });
          for (const row of page.records) {
            const reply = row.value?.reply;
            const child = parseAtUriParts(row.uri);
            if (reply?.root?.uri !== uri || !child || row.uri !== `at://${repo}/${posts}/${child.rkey}`) { continue; }
            const parent = reply.parent?.uri;
            if (!children.has(parent)) { children.set(parent, []); }
            children.get(parent).push(row);
          }
          cursor = page.cursor;
        } while (cursor);
        const included = new Set([uri]);
        for (const parent of included) {
          for (const row of children.get(parent) || []) {
            if (included.has(row.uri)) { continue; }
            included.add(row.uri);
            preview.texts.push(row.value.text);
            queue("delete", posts, parseAtUriParts(row.uri).rkey);
          }
        }
      }
    } else { throw new Error(messages.interactionUriInvalid); }
    if (!input.apply || !writes.length) { return preview; }
    await bskyFetch("com.atproto.repo.applyWrites", {
      method: "POST", base, headers: { authorization: `Bearer ${auth.session.accessJwt}` },
      ...auth.oauthRequest, body: JSON.stringify({ repo, swapCommit: revision, writes }),
    });
    const deletedUris = writes
      .filter(write => write.collection === posts && write.$type === "com.atproto.repo.applyWrites#delete")
      .map(write => `at://${repo}/${posts}/${write.rkey}`);
    return { done: true, deletedUris };
  }
  return Object.freeze({ manage, gates: applyPostInteractionGates, remove: deleteRepoRecord, like: likePost, unlike: unlikePost });
};
