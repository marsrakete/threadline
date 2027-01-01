"use strict";

const { test, expect } = require("@playwright/test");

test("standalone follower explorer loads public data, expands details and switches language", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const subject = "did:plc:subject", follower = "did:plc:follower";
  await page.route("https://public.api.bsky.app/xrpc/**", async (route) => {
    const url = new URL(route.request().url()), method = url.pathname.split("/").at(-1);
    if (method === "com.atproto.identity.resolveHandle") { return route.fulfill({ json: { did: subject } }); }
    if (method === "app.bsky.actor.searchActorsTypeahead") { return route.fulfill({ json: { actors: [{ did: subject, handle: "subject.test", displayName: "Subject" }, { did: follower, handle: "follower.test", displayName: "Follower" }] } }); }
    if (method === "app.bsky.actor.getProfile") { return route.fulfill({ json: { did: subject, handle: "subject.test", displayName: "Subject", followersCount: 1, createdAt: "2020-01-01T00:00:00Z" } }); }
    if (method === "app.bsky.graph.getFollowers") { return route.fulfill({ json: { subject: { followersCount: 1 }, followers: [{ did: follower, handle: "follower.test", displayName: "Follower", description: "Bird watcher", createdAt: "2022-01-01T00:00:00Z", followersCount: 8, followsCount: 4, postsCount: 12 }] } }); }
    if (method === "app.bsky.actor.getProfiles") { return route.fulfill({ json: { profiles: [{ did: follower, handle: "follower.test", followersCount: 18, followsCount: 9, postsCount: 24 }] } }); }
    if (method === "app.bsky.graph.getRelationships") { return route.fulfill({ json: { relationships: [{ did: follower, followedBy: `at://${follower}/app.bsky.graph.follow/3n62eeyniex2q`, following: `at://${subject}/app.bsky.graph.follow/3n62eeyniex2q` }] } }); }
    if (method === "app.bsky.feed.getAuthorFeed") { return route.fulfill({ json: { feed: [{ post: { author: { did: follower }, indexedAt: "2026-12-01T00:00:00Z", record: { createdAt: "2026-12-01T00:00:00Z" } } }] } }); }
    return route.fulfill({ json: {} });
  });
  await page.route("https://plc.directory/**", (route) => route.fulfill({ json: { service: [{ id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: "https://pds.example" }] } }));
  await page.route("https://pds.example/**", (route) => route.fulfill({ json: { uri: `at://${follower}/app.bsky.graph.follow/3n62eeyniex2q`, value: { createdAt: "2026-11-01T10:00:00Z" } } }));
  await page.addInitScript(({ subjectDid, followerDid }) => {
    localStorage.setItem("threadline.followerExplorer.cache.v1", JSON.stringify({
      version: 1, subjectDid, subjectHandle: "subject.test", expected: 1, complete: true, fetchedAt: new Date().toISOString(),
      followers: [{ did: followerDid, handle: "follower.test", displayName: "Follower", createdAt: "2022-01-01T00:00:00Z", followRecordUri: `at://${followerDid}/app.bsky.graph.follow/3n62eeyniex2q`, followAt: Date.parse("1971-09-06T14:07:00Z"), followAtSource: "tid", followDays: 1 }],
    }));
  }, { subjectDid: subject, followerDid: follower });

  await page.goto("/followers/");
  await expect(page.getByRole("heading", { name: "Follower Explorer" })).toBeVisible();
  const suggestionsResponse = page.waitForResponse((response) => response.url().includes("searchActorsTypeahead"));
  await page.getByLabel("Handle oder DID").fill("subject");
  await suggestionsResponse;
  await expect(page.locator("#handle-suggestions .account-suggestion")).toHaveCount(2);
  await page.locator("#handle-suggestions .account-suggestion").first().click();
  await expect(page.getByLabel("Handle oder DID")).toHaveValue("subject.test");
  await page.getByRole("button", { name: "Follower laden" }).click();
  await expect(page.locator("tbody tr.follower-row")).toHaveCount(1);
  await expect(page.getByText("follower.test", { exact: false }).first()).toBeVisible();
  await expect(page.locator("tbody tr.follower-row")).toContainText("1. Jan. 2027");
  await page.getByText("Account und Aktivität").click();
  await page.getByLabel("Mindestens Follower").fill("20");
  await expect(page.locator("tbody tr.follower-row")).toHaveCount(0);
  await page.getByLabel("Mindestens Follower").fill("10");
  await expect(page.locator("tbody tr.follower-row")).toHaveCount(1);
  await page.getByRole("button", { name: "Details öffnen" }).click();
  if (errors.length) { throw new Error(errors.join("\n")); }
  await expect(page.getByText("Follow-Record-URI")).toBeVisible();
  await expect(page.getByText("Im Follow-Record bestätigt")).toBeVisible();
  await expect(page.getByRole("button", { name: "Details schließen" })).toBeVisible();
  await expect(page.locator("tbody tr.details-row")).toContainText("1. Nov. 2026");
  await expect(page.locator("tbody tr.details-row")).toContainText("1. Dez. 2026");
  const detailItems = page.locator("tbody tr.details-row .detail-item");
  await expect(detailItems).toHaveCount(13);
  const desktopColumns = await page.locator("tbody tr.details-row dl").evaluate((list) => getComputedStyle(list).gridTemplateColumns.split(" ").length);
  expect(desktopColumns).toBe(3);
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileColumns = await page.locator("tbody tr.details-row dl").evaluate((list) => getComputedStyle(list).gridTemplateColumns.split(" ").length);
  expect(mobileColumns).toBe(1);
  await page.locator("#language-toggle").click();
  expect(await page.locator("html").getAttribute("lang")).toBe("en");
  expect(errors).toEqual([]);
});
