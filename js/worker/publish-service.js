/** Creates sequential thread publishing with explicit auth, record/media/facet and interaction adapters.
 * @param {object} options - Session, normalization, facets/upload/gates/request/base/frontend, Blob constructor, clock and limits.
 * @returns {object} Frozen publish API.
 */
globalThis.createThreadlinePublishService = function createThreadlinePublishService(options) {
  for (const name of ["session", "languages", "interaction", "card", "facets", "upload", "gates", "request", "get", "parseUri", "base", "webBase", "blob", "now"]) {
    if (typeof options?.[name] !== "function") { throw new TypeError("Publish service requires " + name); }
  }
  if (!Number.isInteger(options.maxImages) || options.maxImages < 1) { throw new TypeError("Publish service requires positive maxImages"); }
  const { session: ensureSession, languages: normalizePostLanguageTags, interaction: normalizePostInteractionSettings,
    card: normalizeLinkCard, facets: buildRichTextFacets, upload: uploadBlob, gates: applyPostInteractionGates,
    request: bskyFetch, get: bskyGet, parseUri: parseAtUriParts,
    base: xrpcBaseForService, webBase: resolvePostWebBase, blob: Blob, now,
    maxImages: MAX_IMAGES_PER_SEGMENT, defaultService: DEFAULT_LOGIN_SERVICE, messages } = options;
  let resolvePostRepoDid = async () => "";
  if (typeof options.resolveRepo === "function") {
    resolvePostRepoDid = options.resolveRepo;
  }
  /** Formats progress copy with literal placeholder values. @param {string} key - Message key. @param {object} values - Placeholders. @returns {string} Message. */
  function text(key, values) { return messages[key].replace(/\{(\w+)\}/g, (match, name) => String(values[name])); }
  /** Publishes segments sequentially with uploads, facets, reply chaining and existing partial-error semantics. @param {object} input - Segments, languages, gates and reply target. @param {Function} notifyProgress - Observer. @returns {Promise<object>} Ordered post URI/CID/createdAt references and rate-limit metadata. */
  async function publishThread({ segments, langs, postInteraction, replyTarget } = {}, notifyProgress = () => {}) {
    if (!Array.isArray(segments) || segments.length === 0) {
      throw new Error(messages.publishSegmentsMissing);
    }

    const auth = await ensureSession();
    const normalizedLangs = normalizePostLanguageTags(langs);
    const normalizedPostInteraction = normalizePostInteractionSettings(postInteraction);
    let normalizedReplyTarget = null;
    if (replyTarget && typeof replyTarget === "object") {
      normalizedReplyTarget = {
        replyRoot: { uri: String(replyTarget.replyRoot?.uri || "").trim(), cid: String(replyTarget.replyRoot?.cid || "").trim() },
        replyParent: { uri: String(replyTarget.replyParent?.uri || "").trim(), cid: String(replyTarget.replyParent?.cid || "").trim() },
      };
    }
    const resolveCache = new Map();
    const posts = [];
    let latestRateLimit = null;
    let root = null;
    if (normalizedReplyTarget?.replyRoot?.uri && normalizedReplyTarget?.replyRoot?.cid) { root = normalizedReplyTarget.replyRoot; }
    let parent = null;
    if (normalizedReplyTarget?.replyParent?.uri && normalizedReplyTarget?.replyParent?.cid) { parent = normalizedReplyTarget.replyParent; }

    notifyProgress({ message: messages.publishStarted });

    try {
      for (const [segmentIndex, segment] of segments.entries()) {
        notifyProgress({ message: text("publishSegment", { index: segmentIndex + 1, total: segments.length }) });
        let segmentText = segment.text;
        if (typeof segment === "string") { segmentText = segment; }
        const record = {
          $type: "app.bsky.feed.post",
          text: segmentText,
          createdAt: now(),
        };
        if (normalizedLangs.length > 0) {
          record.langs = normalizedLangs;
        }
        const richTextResult = await buildRichTextFacets(record.text, auth, resolveCache, segment?.inlineLinks);
        if (Array.isArray(richTextResult.unresolvedHandles) && richTextResult.unresolvedHandles.length > 0) {
          const unresolvedLabel = richTextResult.unresolvedHandles
            .map((handle) => `@${handle}`)
            .join(", ");
          throw new Error(text("publishMentionMissing", { handles: unresolvedLabel }));
        }
        if (richTextResult.facets) {
          record.facets = richTextResult.facets;
        }

        let images = [];
        if (Array.isArray(segment?.images)) { images = segment.images.slice(0, MAX_IMAGES_PER_SEGMENT); }
        const externalCard = normalizeLinkCard(segment?.externalCard);
        if (externalCard && images.length > 0) {
          throw new Error(messages.publishCardImagesConflict);
        }
        if (externalCard) {
          const external = {
            uri: externalCard.url,
            title: String(externalCard.title || externalCard.url).slice(0, 300),
            description: String(externalCard.description || "").slice(0, 1000),
          };
          if (segment.externalCard?.thumb instanceof Blob) {
            notifyProgress({ message: text("publishCardUpload", { index: segmentIndex + 1 }) });
            external.thumb = await uploadBlob(auth, segment.externalCard.thumb);
          }
          record.embed = {
            $type: "app.bsky.embed.external",
            external,
          };
        } else if (images.length > 0) {
          const embeddedImages = [];
          for (const [imageIndex, image] of images.entries()) {
            notifyProgress({ message: text("publishImageUpload", { image: imageIndex + 1, total: images.length, index: segmentIndex + 1 }) });
            const blobRef = await uploadBlob(auth, image.blob);
            let aspectRatio;
            if (image.width && image.height) { aspectRatio = { width: image.width, height: image.height }; }
            embeddedImages.push({
              alt: String(image.alt || "").slice(0, 2000),
              image: blobRef,
              aspectRatio,
            });
          }

          if (images.length <= 4) {
            record.embed = { $type: "app.bsky.embed.images", images: embeddedImages };
          } else {
            record.embed = { $type: "app.bsky.embed.gallery", items: embeddedImages.map((image) => ({ $type: "app.bsky.embed.gallery#image", ...image })) };
          }

        }

        if (root && parent) {
          record.reply = {
            root,
            parent,
          };
        }

        const createdResult = await bskyFetch("com.atproto.repo.createRecord", {
          method: "POST",
          headers: {
            authorization: `Bearer ${auth.session.accessJwt}`,
          },
          ...auth.oauthRequest, base: xrpcBaseForService(auth.pdsUrl || auth.service),
          returnMeta: true,
          body: JSON.stringify({
            repo: auth.session.did,
            collection: "app.bsky.feed.post",
            record,
          }),
        });
        latestRateLimit = createdResult.meta?.rateLimit || latestRateLimit;
        const created = createdResult.data || {};

        const ref = {
          uri: created.uri,
          cid: created.cid,
          createdAt: record.createdAt,
        };

        notifyProgress({ message: text("publishGates", { index: segmentIndex + 1, total: segments.length }) });
        latestRateLimit = await applyPostInteractionGates(auth, ref, normalizedPostInteraction) || latestRateLimit;

        if (!root) {
          root = ref;
        }

        parent = ref;
        posts.push(ref);
      }
    } catch (error) {
      if (posts.length > 0) {
        const partialError = new Error(error?.message || messages.publishPartial);
        partialError.details = {
          code: "PARTIAL_PUBLISH",
          postedCount: posts.length,
          totalCount: segments.length,
          rateLimit: error?.details?.rateLimit || latestRateLimit || null,
          retryAfterMs: error?.details?.retryAfterMs || 0,
          status: error?.details?.status || 0,
        };
        throw partialError;
      }

      throw error;
    }

    return {
      posts,
      handle: auth.session.handle,
      service: auth.service || DEFAULT_LOGIN_SERVICE,
      webApp: auth.webApp || resolvePostWebBase(auth.service),
      rateLimit: latestRateLimit,
    };
  }
  /** Loads an owned post's current text and image ALT values after checking edit eligibility.
   * @param {object} payload - Published section URI and expected current CID.
   * @returns {Promise<object>} Editable post snapshot and eligibility metadata.
   */
  async function loadPublishedPostForEdit(payload = {}) {
    const snapshot = await getEditablePostSnapshot(payload);
    return {
      uri: snapshot.uri,
      cid: snapshot.cid,
      createdAt: String(snapshot.record.createdAt || ""),
      text: String(snapshot.record.text || ""),
      inlineLinks: extractInlineLinks(String(snapshot.record.text || ""), snapshot.record.facets),
      imageAltTexts: readImageAltTexts(snapshot.record.embed),
    };
  }

  /** Updates only the selected post record while preserving its URI, creation time, reply and media references.
   * @param {object} payload - URI/CID, replacement text, optional inline links and image ALT values.
   * @returns {Promise<object>} Updated URI, CID and unchanged creation time.
   */
  async function editPublishedPost(payload = {}) {
    const snapshot = await getEditablePostSnapshot(payload);
    const textValue = String(payload.text ?? "");
    const graphemeCount = countEditedPostGraphemes(textValue);
    const byteCount = new TextEncoder().encode(textValue).length;
    if (graphemeCount > 300 || byteCount > 3000) {
      throw new Error(messages.editTextTooLong);
    }
    const richText = await buildRichTextFacets(textValue, snapshot.auth, new Map(), payload.inlineLinks || []);
    if (richText.unresolvedHandles.length > 0) {
      throw new Error(text("editMentionMissing", { handles: richText.unresolvedHandles.map((handle) => `@${handle}`).join(", ") }));
    }

    const record = { ...snapshot.record, text: textValue };
    if (richText.facets?.length) {
      record.facets = richText.facets;
    } else {
      delete record.facets;
    }
    if (Array.isArray(payload.imageAltTexts) && payload.imageAltTexts.length > 0) {
      record.embed = applyImageAltTexts(snapshot.record.embed, payload.imageAltTexts);
    }

    let createdResult = null;
    try {
      createdResult = await bskyFetch("com.atproto.repo.putRecord", {
        method: "POST",
        headers: { authorization: `Bearer ${snapshot.auth.session.accessJwt}` },
        ...snapshot.auth.oauthRequest,
        base: xrpcBaseForService(snapshot.auth.pdsUrl || snapshot.auth.service),
        returnMeta: true,
        body: JSON.stringify({
          repo: snapshot.ownerDid,
          collection: "app.bsky.feed.post",
          rkey: snapshot.rkey,
          record,
          swapRecord: snapshot.cid,
        }),
      });
    } catch (error) {
      const status = Number(error?.details?.status || error?.status || 0);
      if (status === 403 && snapshot.auth.oauthRequest) {
        throw new Error(messages.editOAuthReconnect);
      }
      throw error;
    }
    const updated = createdResult.data || {};
    if (updated.uri !== snapshot.uri || !String(updated.cid || "").trim()) {
      throw new Error(messages.editUnexpectedUpdateResult);
    }
    return {
      uri: updated.uri,
      cid: String(updated.cid).trim(),
      previousCid: snapshot.cid,
      text: record.text,
      facets: record.facets || [],
      imageAltTexts: readImageAltTexts(record.embed),
      createdAt: String(record.createdAt || ""),
      editedAt: now(),
    };
  }

  /** Loads and validates the owned record, local edit marker and five-minute window before editing.
   * @param {object} payload - Published section URI/CID and locally stored edit status.
   * @returns {Promise<object>} Authenticated current record, URI, CID and record key.
   */
  async function getEditablePostSnapshot(payload = {}) {
    const uri = String(payload.uri || "").trim();
    const expectedCid = String(payload.cid || "").trim();
    const editedAt = String(payload.editedAt || "").trim();
    if (editedAt) {
      throw new Error(messages.editPostAlreadyUsed);
    }
    const parsed = parseAtUriParts(uri);
    if (!parsed || parsed.collection !== "app.bsky.feed.post" || !expectedCid) {
      throw new Error(messages.editPostReferenceMissing);
    }
    const auth = await ensureSession();
    const activeDids = new Set([auth.did, auth.session?.did].map((did) => String(did || "").trim()).filter(Boolean));
    const activeHandles = new Set([auth.handle, auth.session?.handle]
      .map((handle) => String(handle || "").trim().toLowerCase()).filter(Boolean));
    let postRepo = String(parsed.repo || parsed.did || "").trim();
    if (!postRepo) {
      throw new Error(messages.editPostReferenceMissing);
    }
    let postOwnerDid = postRepo;
    if (!postOwnerDid.startsWith("did:")) {
      if (activeHandles.has(postOwnerDid.toLowerCase())) {
        postOwnerDid = String(auth.did || auth.session?.did || "").trim();
      } else {
        postOwnerDid = String(await resolvePostRepoDid(postOwnerDid, auth) || "").trim();
      }
    }
    if (!activeDids.has(postOwnerDid)) {
      throw new Error(messages.editPostNotOwned);
    }
    const requestOptions = {
      base: xrpcBaseForService(auth.pdsUrl || auth.service),
    };
    const current = await bskyGet("com.atproto.repo.getRecord", {
      repo: postRepo,
      collection: parsed.collection,
      rkey: parsed.rkey,
    }, requestOptions);
    const record = current?.value;
    const cid = String(current?.cid || "").trim();
    if (current?.uri !== uri || !cid || cid !== expectedCid || record?.$type !== "app.bsky.feed.post") {
      throw new Error(messages.editPostChangedElsewhere);
    }
    if (record.updatedAt && typeof record.originalText === "string") {
      throw new Error(messages.editPostAlreadyUsed);
    }
    const createdTimestamp = Date.parse(String(record.createdAt || ""));
    const currentTimestamp = Date.parse(now());
    if (!Number.isFinite(createdTimestamp) || !Number.isFinite(currentTimestamp) || currentTimestamp < createdTimestamp ||
        currentTimestamp - createdTimestamp > 5 * 60 * 1000) {
      throw new Error(messages.editPostWindowExpired);
    }
    return { auth, ownerDid: postOwnerDid, uri, cid, rkey: parsed.rkey, record };
  }

  /** Returns image ALT values from standard image or gallery records.
   * @param {object|null} embed - Raw post embed record.
   * @returns {string[]} Ordered existing image ALT values.
   */
  function readImageAltTexts(embed) {
    const type = String(embed?.$type || "");
    if (type === "app.bsky.embed.recordWithMedia") {
      return readImageAltTexts(embed.media);
    }
    let images = [];
    if (type === "app.bsky.embed.images") {
      images = Array.isArray(embed.images) ? embed.images : [];
    } else if (type === "app.bsky.embed.gallery") {
      images = Array.isArray(embed.items) ? embed.items : [];
    }
    return images.map((image) => String(image?.alt || ""));
  }

  /** Extracts explicit rich-text link ranges for an editable published post.
   * @param {string} textValue - Record text paired with facet byte offsets.
   * @param {Array<object>} facets - Existing rich-text facets.
   * @returns {Array<object>} UTF-16 link ranges and their target URLs.
   */
  function extractInlineLinks(textValue, facets) {
    const links = [];
    for (const facet of Array.isArray(facets) ? facets : []) {
      const feature = (Array.isArray(facet.features) ? facet.features : []).find((item) => item?.$type === "app.bsky.richtext.facet#link");
      if (!feature?.uri) {
        continue;
      }
      const start = utf8OffsetToUtf16Index(textValue, Number(facet.index?.byteStart));
      const end = utf8OffsetToUtf16Index(textValue, Number(facet.index?.byteEnd));
      if (start < 0 || end <= start) {
        continue;
      }
      links.push({ start, end, url: String(feature.uri) });
    }
    return links;
  }

  /** Converts one UTF-8 byte offset into a UTF-16 string index.
   * @param {string} value - Source text.
   * @param {number} targetByteOffset - Byte offset from an ATProto facet.
   * @returns {number} Matching UTF-16 index, or -1 when the offset is invalid.
   */
  function utf8OffsetToUtf16Index(value, targetByteOffset) {
    if (!Number.isInteger(targetByteOffset) || targetByteOffset < 0) {
      return -1;
    }
    const encoder = new TextEncoder();
    let byteOffset = 0;
    let stringIndex = 0;
    if (targetByteOffset === 0) {
      return 0;
    }
    for (const character of value) {
      byteOffset += encoder.encode(character).length;
      stringIndex += character.length;
      if (byteOffset === targetByteOffset) {
        return stringIndex;
      }
      if (byteOffset > targetByteOffset) {
        return -1;
      }
    }
    return -1;
  }

  /** Applies ALT text updates without changing image blobs, order or aspect ratios.
   * @param {object|null} embed - Existing raw image or gallery embed.
   * @param {string[]} altTexts - Replacement ALT text by image order.
   * @returns {object} Updated embed record.
   */
  function applyImageAltTexts(embed, altTexts) {
    const type = String(embed?.$type || "");
    if (type === "app.bsky.embed.recordWithMedia") {
      return { ...embed, media: applyImageAltTexts(embed.media, altTexts) };
    }
    let collection = "";
    if (type === "app.bsky.embed.images") {
      collection = "images";
    } else if (type === "app.bsky.embed.gallery") {
      collection = "items";
    } else {
      throw new Error(messages.editAltTextUnsupported);
    }
    if (!Array.isArray(embed[collection]) || embed[collection].length !== altTexts.length) {
      throw new Error(messages.editAltTextMismatch);
    }
    const images = embed[collection].map((image, index) => ({
      ...image,
      alt: String(altTexts[index] || "").slice(0, 2000),
    }));
    return { ...embed, [collection]: images };
  }

  /** Counts Unicode grapheme clusters for a Bluesky post edit.
   * @param {string} value - Edited post text.
   * @returns {number} Grapheme count.
   */
  function countEditedPostGraphemes(value) {
    if (typeof Intl.Segmenter === "function") {
      return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(value)].length;
    }
    return Array.from(value).length;
  }

  return Object.freeze({ publish: publishThread, loadForEdit: loadPublishedPostForEdit, edit: editPublishedPost });
};
