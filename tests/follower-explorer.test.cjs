"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const projectRoot = path.resolve(__dirname, "..");
/** Loads one browser global module into an isolated fixture context.
 * @param {string[]} files - Project-relative JavaScript files.
 * @param {object} [globals] - Additional fixture globals.
 * @returns {object} VM global context.
 */
function loadModules(files, globals = {}) {
  const context = vm.createContext({ URL, URLSearchParams, setTimeout, clearTimeout, DOMException, AbortController, ...globals });
  for (const file of files) { vm.runInContext(fs.readFileSync(path.join(projectRoot, file), "utf8"), context, { filename: file }); }
  return context;
}

test("TID decoding, elapsed duration and sort keep missing timestamps last", () => {
  const { ThreadlineFollowerModel: model } = loadModules(["followers/follower-model.js"]);
  const time = model.timestampFromTid("3n62eeyniex2q");
  assert.equal(new Date(time).toISOString(), "2027-01-01T14:02:08.098Z");
  assert.equal(model.timestampFromTid("not-a-tid"), null);
  assert.equal(model.timestampFromTid("z123456789012"), null);
  assert.equal(model.elapsedDays(time, time + 4 * 86400000), 4);
  const ordered = model.sortFollowers([{ did: "unknown" }, { did: "old", followDays: 42 }, { did: "new", followDays: 3 }], "followDays", "desc");
  assert.deepEqual(Array.from(ordered, (entry) => entry.did), ["old", "new", "unknown"]);
});

test("combined filters preserve unknown relationship states and search descriptions", () => {
  const { ThreadlineFollowerModel: model } = loadModules(["followers/follower-model.js"]);
  const rows = [{ did: "a", handle: "alice.test", displayName: "Alice", mutual: true, followDays: 100 }, { did: "b", handle: "bob.test", description: "Bird observer", mutual: false, followDays: 30 }, { did: "c", handle: "case.test", mutual: null, followDays: 5 }];
  assert.deepEqual(Array.from(model.filterFollowers(rows, { query: "bird", relation: "oneway" }), (entry) => entry.did), ["b"]);
  assert.deepEqual(Array.from(model.filterFollowers(rows, { relation: "oneway" }), (entry) => entry.did), ["b"]);
});

test("CSV export quotes fields and neutralizes spreadsheet formulas", () => {
  const { ThreadlineFollowerModel: model } = loadModules(["followers/follower-model.js"]);
  const csv = model.toCsv([{ handle: "=IMPORTXML(A1)", displayName: "Say \"hi\"" }], [{ key: "handle", label: "Handle" }, { key: "displayName", label: "Name" }]);
  assert.equal(csv, '"Handle","Name"\r\n"\'=IMPORTXML(A1)","Say ""hi"""');
});

test("summary includes mean, median, mutual count and timestamp coverage", () => {
  const { ThreadlineFollowerModel: model } = loadModules(["followers/follower-model.js"]);
  const summary = model.summarize([{ followAt: 1, followDays: 2, mutual: true }, { followAt: 2, followDays: 8, mutual: false }, { followAt: null, followDays: null, mutual: null }]);
  assert.equal(summary.loaded, 3); assert.equal(summary.mutual, 1); assert.equal(summary.coverage, 2 / 3); assert.equal(summary.meanDays, 5); assert.equal(summary.medianDays, 5);
});

test("public follower service paginates, deduplicates, resolves records and honors Retry-After", async () => {
  const calls = [], queue = [
    new Response(JSON.stringify({ followers: [{ did: "did:plc:one", handle: "one.test" }], subject: { followersCount: 2 }, cursor: "next" })),
    new Response(JSON.stringify({ followers: [{ did: "did:plc:one", handle: "one.test" }, { did: "did:plc:two", handle: "two.test" }] })),
    new Response(JSON.stringify({ relationships: [{ did: "did:plc:one", following: "at://did:plc:subject/app.bsky.graph.follow/back", followedBy: "at://did:plc:one/app.bsky.graph.follow/record" }] })),
    new Response(JSON.stringify({ service: [{ type: "AtprotoPersonalDataServer", serviceEndpoint: "https://pds.example" }] })),
    new Response(JSON.stringify({ value: { createdAt: "2026-11-01T10:00:00Z" }, uri: "at://did:plc:one/app.bsky.graph.follow/record" })),
    new Response("rate limited", { status: 429, headers: { "retry-after": "0" } }),
    new Response(JSON.stringify({ did: "resolved" })),
  ];
  const { createThreadlineFollowerDataService } = loadModules(["followers/follower-data-service.js"], {
    setTimeout: (callback) => { queueMicrotask(callback); return 1; }, clearTimeout: () => {},
    fetch: async (url) => { calls.push(new URL(url)); const response = queue.shift(); if (!response) { throw new Error("fixture exhausted"); } return response; },
  });
  const service = createThreadlineFollowerDataService(), controller = new AbortController(), pages = [];
  const result = await service.followers("subject", controller.signal, (progress) => pages.push(progress.loaded));
  assert.deepEqual(Array.from(result.followers, (entry) => entry.did), ["did:plc:one", "did:plc:two"]); assert.deepEqual(pages, [1, 2]); assert.equal(result.complete, true); assert.equal(result.expected, 2);
  const relationships = await service.relationships("did:plc:subject", ["did:plc:one"], controller.signal);
  assert.equal(relationships.relationships.get("did:plc:one").followedBy, "at://did:plc:one/app.bsky.graph.follow/record");
  const record = await service.followRecord("at://did:plc:one/app.bsky.graph.follow/record", controller.signal);
  assert.equal(record.createdAt, "2026-11-01T10:00:00Z"); assert.equal(record.pds, "https://pds.example");
  assert.equal((await service.resolveActor("someone.test", controller.signal)), "resolved");
  assert.equal(calls[0].searchParams.get("limit"), "100"); assert.equal(calls[1].searchParams.get("cursor"), "next");
  assert.equal(calls.at(-1).pathname.endsWith("resolveHandle"), true);
});

test("follower pagination returns loaded pages when a later request fails", async () => {
  let count = 0;
  const { createThreadlineFollowerDataService } = loadModules(["followers/follower-data-service.js"], { setTimeout: (callback) => { queueMicrotask(callback); return 1; }, clearTimeout: () => {}, fetch: async () => { count += 1; if (count === 1) { return new Response(JSON.stringify({ followers: [{ did: "one" }], cursor: "next" })); } throw new Error("offline"); } });
  const service = createThreadlineFollowerDataService();
  await assert.rejects(service.followers("subject", new AbortController().signal), (error) => { assert.equal(error.message, "offline"); assert.deepEqual(Array.from(error.partial, (entry) => entry.did), ["one"]); return true; });
});

test("detailed profile counts load in API-sized batches", async () => {
  const calls = [];
  const { createThreadlineFollowerDataService } = loadModules(["followers/follower-data-service.js"], {
    fetch: async (url) => {
      const request = new URL(url);
      const actors = request.searchParams.getAll("actors");
      calls.push(actors);
      return new Response(JSON.stringify({ profiles: actors.map((did) => ({ did, followersCount: 123, followsCount: 45, postsCount: 67 })) }));
    },
  });
  const actors = Array.from({ length: 26 }, (_, index) => `did:plc:${index}`);
  const result = await createThreadlineFollowerDataService().profiles(actors);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].length, 25);
  assert.equal(calls[1].length, 1);
  assert.equal(result.profiles.get("did:plc:0").followersCount, 123);
  assert.equal(result.profiles.size, 26);
});

test("latest activity includes the actor's public replies and skips other authors", async () => {
  let requestUrl;
  const { createThreadlineFollowerDataService } = loadModules(["followers/follower-data-service.js"], {
    fetch: async (url) => {
      requestUrl = new URL(url);
      return new Response(JSON.stringify({ feed: [
        { post: { author: { did: "did:plc:other" }, record: { createdAt: "2026-12-02T00:00:00Z" } } },
        { post: { author: { did: "did:plc:actor" }, record: { createdAt: "2026-12-01T00:00:00Z" } } },
      ] }));
    },
  });
  const activityAt = await createThreadlineFollowerDataService().latestActivity("did:plc:actor");
  assert.equal(activityAt, "2026-12-01T00:00:00Z");
  assert.equal(requestUrl.searchParams.get("filter"), "posts_with_replies");
});

test("account suggestions debounce and select the highlighted actor from the keyboard", async () => {
  let scheduled, searches = 0;
  const attributes = new Map(), rendered = [];
  const input = { value: "@mar", setAttribute: (key, value) => attributes.set(key, value), removeAttribute: (key) => attributes.delete(key), focus: () => { input.focused = true; } };
  const { createFollowerAccountSearchController } = loadModules(["followers/follower-account-search.js"]);
  const controller = createFollowerAccountSearchController({
    input, delayMs: 200, setTimeout: (callback) => { scheduled = callback; return 1; }, clearTimeout: () => {},
    search: async (query) => { searches += 1; assert.equal(query, "mar"); return [{ did: "did:plc:one", handle: "mark.test", displayName: "Mark" }]; },
    render: (actors, activeIndex, select) => { rendered.push({ actors, activeIndex, select }); },
  });
  controller.onInput();
  assert.equal(searches, 0);
  await scheduled();
  assert.equal(searches, 1);
  assert.equal(attributes.get("aria-expanded"), "true");
  const event = { key: "ArrowDown", preventDefault: () => { event.prevented = true; } };
  controller.onKeydown(event);
  assert.equal(event.prevented, true);
  assert.equal(attributes.get("aria-activedescendant"), "follower-account-option-0");
  const enterEvent = { key: "Enter", preventDefault: () => { enterEvent.prevented = true; } };
  controller.onKeydown(enterEvent);
  assert.equal(enterEvent.prevented, true);
  assert.equal(input.value, "mark.test");
  assert.equal(input.focused, true);
  assert.equal(attributes.get("aria-expanded"), "false");
});

test("public actor typeahead trims an at-sign and skips queries shorter than two characters", async () => {
  const calls = [];
  const { createThreadlineFollowerDataService } = loadModules(["followers/follower-data-service.js"], {
    fetch: async (url) => { calls.push(new URL(url)); return new Response(JSON.stringify({ actors: [{ did: "did:plc:one", handle: "one.test" }] })); },
  });
  const service = createThreadlineFollowerDataService();
  assert.deepEqual(Array.from(await service.searchActors("@")), []);
  const actors = await service.searchActors("@one");
  assert.equal(actors[0].handle, "one.test");
  assert.equal(calls[0].pathname.endsWith("searchActorsTypeahead"), true);
  assert.equal(calls[0].searchParams.get("q"), "one");
  assert.equal(calls[0].searchParams.get("limit"), "8");
});
