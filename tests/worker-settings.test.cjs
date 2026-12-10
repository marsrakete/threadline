"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm");
const {archiveModelsFixture,plain}=require("./worker-archive-models-fixtures.cjs");
/** Creates actual setting models and deterministic storage workflows. @returns {object} Factories, models, service, storage and traces. */
function fixture(){const f=archiveModelsFixture(),calls=[],data={auth:{activeDid:"",accounts:[]},values:{},fail:""};
 const modelOptions={site:vm.runInContext("normalizeStandardSiteMetadata",f.context),now:()=>"2026-11-08T00:00:00.000Z"},modelFactory=f.context.createThreadlineSettingsModels,models=modelFactory(modelOptions);
 const options=vm.runInContext("({imageSegments:normalizeSegmentImages,imageMetadata:normalizeSegmentImageMetadata,tags:normalizeHashtagEntries,selectedTags:normalizeSelectedHashtagEntries,languages:normalizePostLanguageTags,interaction:normalizePostInteractionSettings,analysis:normalizeStoredAnalysisState,avatarAssets:normalizeAccountAvatarAssets,publicMeta:getAccountPublicMeta,webBase:resolvePostWebBase})",f.context);
 Object.assign(options,{readAuth:async()=>data.auth,readAvatars:async()=>({assets:[]}),read:async key=>{calls.push(["read",key]);return data.values[key]??null;},write:async(key,value)=>{calls.push(["write",key,value]);if(data.fail===key)throw Error("write "+key);data.values[key]=value;return value;},hydrate:async images=>{calls.push(["hydrate",images]);return images||[];},storeImages:async images=>{calls.push(["storeImages",images]);return options.imageSegments(images);},pruneImages:async()=>calls.push(["prune"]),models,defaultService:"https://bsky.social",draftKey:"draft",settingsKey:"settings",localeKey:"locale"});
 const factory=f.context.createThreadlineSettingsService;return {factory,service:factory(options),options,models,modelFactory,modelOptions,data,calls};}
test("settings factories validate adapter contracts and freeze APIs",()=>{const f=fixture();assert.throws(()=>f.modelFactory(),/require/);for(const key of ["site","now"])assert.throws(()=>f.modelFactory({...f.modelOptions,[key]:null}),/require/);for(const key of Object.keys(f.options).filter(k=>typeof f.options[k]==="function"))assert.throws(()=>f.factory({...f.options,[key]:null}),/requires/);for(const key of Object.keys(f.models))assert.throws(()=>f.factory({...f.options,models:{...f.models,[key]:null}}),/requires model/);assert.equal(Object.isFrozen(f.models),true);assert.equal(Object.isFrozen(f.service),true);});
test("card/proxy/provider/usage models retain field limits, URL rules and clock fallback",()=>{const m=fixture().models;assert.equal(m.card({url:"ftp://x"}),null);const result=m.card({url:" https://example.test ",title:"x".repeat(301),description:"x".repeat(1001)});assert.equal(result.title.length,300);assert.equal(result.description.length,1000);assert.equal(result.createdAt,"2026-11-08T00:00:00.000Z");assert.deepEqual(plain(m.cards([null,{url:"https://x"}] )).map(v=>v?.url||null),[null,"https://x"]);assert.deepEqual(plain(m.proxy({endpoint:" ftp://bad ",secret:" secret "})),{endpoint:"",secret:"secret"});assert.equal(m.provider("proxy"),"proxy");assert.equal(m.provider("microlink"),"microlink");assert.equal(m.provider("bad"),"none");assert.deepEqual(plain(m.usage({date:" today ",count:-3})),{date:"today",count:0});});
test("search/override models retain references, row limit and empty/null distinctions",()=>{const m=fixture().models,prefs={},item={post:{uri:"x"}},result=m.search({preferences:prefs,items:[null,...Array(55).fill(item)],cursor:" next "});assert.equal(result.preferences,prefs);assert.equal(result.items[0],item);assert.equal(result.items.length,50);assert.equal(result.cursor,"next");assert.equal(m.search({preferences:{},items:[]}),null);assert.notEqual(m.search({preferences:{},cursor:"next"}),null);assert.deepEqual(plain(m.overrides(["  "," keep ",4])),[" keep ","4"]);assert.equal(m.overrides(null),null);});
test("history/reply/explorer models preserve sorting, deduplication and flags",()=>{const m=fixture().models;const history=m.history([{url:" x ",createdAt:"2026-01-01"},{url:"x",createdAt:"2026-01-01"},{url:"y",createdAt:"2026-02-01",threadCount:0}]);assert.equal(history.length,2);assert.equal(history[0].url,"y");assert.equal(history[0].threadCount,1);assert.equal(m.reply(null),null);assert.equal(m.reply({mode:"bad",sourceUrl:3,extra:true}).mode,"post");assert.deepEqual(plain(m.explorer({actor:" @@own.test ",accountMode:" all "})),{actor:"own.test",accountMode:"all"});assert.deepEqual(plain(m.explorer(null)),{actor:"",accountMode:"posts"});assert.equal(m.resize("fit"),"fit");assert.equal(m.resize("bad"),"off");assert.equal(m.expert(1),false);assert.equal(m.expert(true),true);});
test("load retains legacy draft/locale fallbacks and image source precedence",async()=>{const f=fixture();f.data.values={draft:"legacy text",locale:"de",settings:{segmentImages:[],segmentLinkCards:[],desktopLayoutVersion:null,postLanguages:"de-DE"}};const result=await f.service.load({browserLocale:"en"});assert.equal(result.draft,"legacy text");assert.equal(result.locale,"de");assert.equal(result.desktopLayoutVersion,0);assert.deepEqual(plain(result.postLanguages),["de"]);assert.equal(result.authenticated,false);assert.equal(f.calls.find(c=>c[0]==="hydrate")[1],f.data.values.settings.segmentImages);});
test("draft save stores image metadata then prunes after write",async()=>{const f=fixture();const image={id:"one",dataUrl:"data:image/png;base64,AA=="};await f.service.draft({draft:"text",segmentImages:[[image]],segmentOverrides:["keep"],replyTarget:{mode:"thread",sourceUrl:"url"}});assert.deepEqual(f.calls.map(c=>c[0]),["storeImages","write","prune"]);assert.equal(f.data.values.draft.segmentImages[0][0].dataUrl,undefined);assert.equal(f.data.values.draft.replyTarget.mode,"thread");});
test("draft storage round-trips source and manual section link ranges", async () => {
  const f = fixture();
  const inlineLinks = {
    source: [{ start: 0, end: 4, url: "https://example.test/source" }],
    sections: [[{ start: 0, end: 4, url: "https://example.test/section" }]],
  };
  await f.service.draft({ draft: "open", segmentOverrides: ["read"], inlineLinks });
  assert.deepEqual(plain((await f.service.load()).inlineLinks), inlineLinks);
  await f.service.draft({ draft: "" });
  assert.equal((await f.service.load()).inlineLinks, null);
});

test("unreadable encrypted accounts do not block loading drafts and settings", async () => {
  const f = fixture();
  f.data.values = {
    draft: { sourceText: "saved draft" },
    settings: { themeMode: "dark", threadExplorerFavorites: [{ uri: "at://saved-post" }] },
  };
  for (const code of ["AUTH_STORAGE_DECRYPT_FAILED", "AUTH_STORAGE_ENCRYPTION_UNAVAILABLE"]) {
    const error = Object.assign(new Error("Unreadable accounts"), { details: { code } });
    const service = f.factory({ ...f.options, readAuth: async () => { throw error; } });
    const result = await service.load();
    assert.equal(result.accountStorageUnreadable, true);
    assert.equal(result.authenticated, false);
    assert.equal(result.accounts.length, 0);
    assert.equal(result.draft, "saved draft");
    assert.equal(result.themeMode, "dark");
    assert.deepEqual(plain(result.threadExplorerFavorites), f.data.values.settings.threadExplorerFavorites);
    assert.equal(f.calls.some(([operation]) => operation === "write"), false);
  }
  assert.equal((await f.service.load()).accountStorageUnreadable, false);

  const error = new Error("Unexpected database error");
  const service = f.factory({ ...f.options, readAuth: async () => { throw error; } });
  await assert.rejects(service.load(), error);
});
test("settings save preserves per-field patch/reset rules and legacy language values",async()=>{const f=fixture();f.data.values.settings={themeMode:"dark",compactMode:true,tipsVisible:false,altTextRequired:false,sidebarCollapsedDesktop:true,appendThreadIntro:true,postLanguages:"de-DE",desktopLayoutVersion:4,unknown:"retained"};await f.service.settings({compactMode:false,desktopLayoutVersion:null});const saved=f.data.values.settings;assert.equal(saved.themeMode,"dark");assert.equal(saved.compactMode,true);assert.equal(saved.tipsVisible,false);assert.equal(saved.altTextRequired,true);assert.equal(saved.sidebarCollapsedDesktop,false);assert.equal(saved.appendThreadIntro,false);assert.equal(saved.desktopLayoutVersion,0);assert.deepEqual(plain(saved.postLanguages),["de"]);assert.equal(saved.unknown,"retained");assert.deepEqual(f.calls.filter(c=>c[0]==="write").map(c=>c[1]),["settings","locale"]);assert.equal(f.calls.at(-1)[0],"prune");});
test("settings preserve metadata when no image payload is supplied",async()=>{const f=fixture();f.data.values.settings={segmentImages:[[{id:"stored"}]],savedSearches:[{id:"search"}],archivePreferences:{scope:"all"}};await f.service.settings({tipsVisible:null});assert.equal(f.calls.some(c=>c[0]==="storeImages"),false);assert.equal(f.data.values.settings.segmentImages[0][0].id,"stored");assert.equal(f.data.values.settings.tipsVisible,null);assert.equal(f.data.values.settings.savedSearches[0].id,"search");});
test("storage failure retains write ordering and skips prune",async()=>{for(const failure of ["draft","settings","locale"]){const f=fixture();f.data.fail=failure;await assert.rejects(failure==="draft"?f.service.draft({}):f.service.settings({}),/write/);assert.equal(f.calls.some(c=>c[0]==="prune"),false);}});


test("counter preference persists false and true, survives unrelated settings writes and defaults to enabled", async () => {
  const f = fixture();
  assert.equal((await f.service.load()).useCounters, true);
  for (const useCounters of [false, true]) {
    await f.service.settings({ useCounters });
    assert.equal(f.data.values.settings.useCounters, useCounters);
    await f.service.settings({ themeMode: "dark" });
    assert.equal((await f.service.load()).useCounters, useCounters);
    assert.equal(f.data.values.settings.useCounters, useCounters);
  }
  f.data.values.settings = {};
  await f.service.settings({ themeMode: "light" });
  assert.equal(f.data.values.settings.useCounters, true);
});
