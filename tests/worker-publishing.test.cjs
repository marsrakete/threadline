"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm");
const {archiveModelsFixture,plain}=require("./worker-archive-models-fixtures.cjs");
const {importProjectModule}=require("./module-test-helpers.cjs");
/** Creates publishing/interactions with real field models and controlled writes. @returns {object} Services, options, traces and failure controls. */
function fixture(){const f=archiveModelsFixture(),calls=[],progress=[],data={posts:0,failAt:0,failGate:false,unresolved:false};const auth={session:{did:"did:own",handle:"own.test",accessJwt:"fixture"},service:"https://bsky.social",pdsUrl:"https://pds.test"};
 const request=async(endpoint,settings)=>{const body=JSON.parse(settings.body);calls.push(["request",endpoint,settings,body]);if(body.collection==="app.bsky.feed.post"){data.posts++;if(data.posts===data.failAt){const error=Error("post failed");error.details={status:429,retryAfterMs:100,rateLimit:{remaining:0}};throw error;}}else if(data.failGate&&body.collection==="app.bsky.feed.threadgate")throw Error("gate failed");const ref={uri:`at://did:own/${body.collection}/${data.posts||1}`,cid:"cid"+(data.posts||1)};if(settings.returnMeta)return {data:ref,meta:{rateLimit:{remaining:100-data.posts}}};return ref;};
 const interactionOptions={session:async()=>{calls.push(["session"]);return auth;},request,base:vm.runInContext("xrpcBaseForService",f.context),settings:vm.runInContext("normalizePostInteractionSettings",f.context),rkey:vm.runInContext("extractRecordKeyFromAtUri",f.context),rules:vm.runInContext("buildThreadGateAllowRules",f.context),parseUri:vm.runInContext("parseAtUriParts",f.context),now:()=>"2026-11-08T00:00:00.000Z",messages:f.context.ThreadlineAdapterMessages};
 const interactionFactory=f.context.createThreadlineInteractionService,interactions=interactionFactory(interactionOptions);
 const options={parseUri:interactionOptions.parseUri,get:async()=>{throw Error("unexpected read");},session:interactionOptions.session,languages:vm.runInContext("normalizePostLanguageTags",f.context),interaction:interactionOptions.settings,card:vm.runInContext("normalizeLinkCard",f.context),facets:async(text,account,cache)=>{calls.push(["facets",text,account,cache]);return {facets:undefined,unresolvedHandles:data.unresolved?["missing.test"]:[]};},upload:async(account,blob)=>{calls.push(["upload",blob]);return {ref:{$link:"blobcid"}};},gates:(...args)=>interactions.gates(...args),request,base:interactionOptions.base,webBase:()=>"https://bsky.app",blob:Blob,now:interactionOptions.now,maxImages:10,defaultService:"https://bsky.social",messages:f.context.ThreadlineAdapterMessages};const factory=f.context.createThreadlinePublishService;
 return {factory,service:factory(options),options,interactionFactory,interactions,interactionOptions,calls,progress,data,auth,notify:value=>progress.push(value)};}
test("publishing/interaction factories validate adapters and limits",()=>{const f=fixture();for(const [factory,options]of [[f.factory,f.options],[f.interactionFactory,f.interactionOptions]]){assert.throws(()=>factory(),/require/);for(const key of Object.keys(options).filter(key=>typeof options[key]==="function"))assert.throws(()=>factory({...options,[key]:null}),/require/);}assert.throws(()=>f.factory({...f.options,maxImages:0}),/positive/);assert.equal(Object.isFrozen(f.service),true);assert.equal(Object.isFrozen(f.interactions),true);});
test("like and unlike retain validation order, PDS transport and record payload",async()=>{const f=fixture();await assert.rejects(f.interactions.like({uri:"post"}),/URI oder CID/);assert.equal(f.calls.length,0);const liked=await f.interactions.like({uri:" post ",cid:" cid "});const create=f.calls[1];assert.equal(create[2].base,"https://pds.test/xrpc");assert.equal(create[2].headers.authorization,"Bearer fixture");assert.deepEqual(create[3].record.subject,{uri:"post",cid:"cid"});assert.equal(create[3].record.createdAt,f.options.now());const result=await f.interactions.unlike({likeUri:liked.uri});assert.equal(result.uri,liked.uri);assert.equal(f.calls.at(-1)[1],"com.atproto.repo.deleteRecord");assert.equal(f.calls.at(-1)[3].collection,"app.bsky.feed.like");});
test("record delete and unlike reject missing/malformed URIs",async()=>{const f=fixture();await assert.rejects(f.interactions.unlike({}),/Unlike fehlt/);await assert.rejects(f.interactions.remove(f.auth,"bad"),/AT-URI/);assert.equal(f.calls.length,0);});
test("interaction gates preserve no-op modes, rule ordering and postgate rate metadata",async()=>{const f=fixture();assert.equal(await f.interactions.gates(f.auth,{uri:"invalid"},{}),undefined);assert.equal(await f.interactions.gates(f.auth,{uri:"at://did:own/app.bsky.feed.post/key"},{}),null);const result=await f.interactions.gates(f.auth,{uri:"at://did:own/app.bsky.feed.post/key"},{replyMode:"custom",allowFollowers:true,allowMentioned:true,quotePostsAllowed:false});const writes=f.calls.filter(c=>c[0]==="request");assert.deepEqual(writes.map(c=>c[3].collection),["app.bsky.feed.threadgate","app.bsky.feed.postgate"]);assert.equal(writes[0][3].rkey,"key");assert.deepEqual(writes[0][3].record.allow.map(rule=>rule.$type),["app.bsky.feed.threadgate#followerRule","app.bsky.feed.threadgate#mentionRule"]);assert.equal(result.remaining,100);});
test("publish chains posts, reuses resolution cache and carries language/rate metadata",async()=>{const f=fixture();const result=await f.service.publish({segments:["one",{text:"two"}],langs:["de-DE","en-US"]},f.notify);assert.equal(result.posts.length,2);assert.equal(result.rateLimit.remaining,98);assert.equal(result.webApp,"https://bsky.app");const writes=f.calls.filter(c=>c[0]==="request");assert.equal(writes[0][3].record.reply,undefined);assert.deepEqual(writes[1][3].record.reply,plain({root:result.posts[0],parent:result.posts[0]}));assert.deepEqual(plain(writes[0][3].record.langs),["de","en"]);const facets=f.calls.filter(c=>c[0]==="facets");assert.equal(facets[0][3],facets[1][3]);});
test("publish retains supplied reply refs and rejects missing segments before authentication",async()=>{const f=fixture();await assert.rejects(f.service.publish({segments:[]}),/keine Segmente/);assert.equal(f.calls.length,0);const reply={replyRoot:{uri:" root ",cid:" rootcid "},replyParent:{uri:" parent ",cid:" parentcid "}};await f.service.publish({segments:["one"],replyTarget:reply});assert.deepEqual(f.calls.find(c=>c[0]==="request")[3].record.reply,{root:{uri:"root",cid:"rootcid"},parent:{uri:"parent",cid:"parentcid"}});});
test("image publishing preserves upload order, aspect ratios and gallery threshold",async()=>{for(const count of [1,4,5,11]){const f=fixture(),blob=new Blob(["image"]);await f.service.publish({segments:[{text:"images",images:Array.from({length:count},(_,i)=>({blob,alt:"alt"+i,width:10,height:20}))}]});const record=f.calls.find(c=>c[0]==="request")[3].record;assert.equal(f.calls.filter(c=>c[0]==="upload").length,Math.min(count,10));assert.equal(record.embed.$type,count<=4?"app.bsky.embed.images":"app.bsky.embed.gallery");const images=record.embed.images||record.embed.items;assert.deepEqual(images[0].aspectRatio,{width:10,height:20});assert.equal(images.at(-1).alt,"alt"+(Math.min(count,10)-1));}});
test("link cards upload optional thumb and conflict with images before writes",async()=>{const f=fixture();await f.service.publish({segments:[{text:"card",externalCard:{url:"https://example.test",title:"card",thumb:new Blob(["thumb"])}}]});const record=f.calls.find(c=>c[0]==="request")[3].record;assert.equal(record.embed.$type,"app.bsky.embed.external");assert.equal(record.embed.external.thumb.ref.$link,"blobcid");const g=fixture();await assert.rejects(g.service.publish({segments:[{text:"bad",images:[{}],externalCard:{url:"https://example.test"}}]}),/Link-Card und Bilder/);assert.equal(g.calls.some(c=>c[0]==="request"),false);});

test("composer publishes the card metadata even when the preview image exists only as a URL", async () => {
  const { buildComposerPostingPayloads, prepareComposerPublishSegments } = await importProjectModule("js/composer/composer-publishing.js");
  const { normalizeComposerLinkCard } = await importProjectModule("js/composer/composer-link-cards.js");
  const { createComposerImageProcessing } = await importProjectModule("js/composer/composer-image-processing.js");
  const { dataUrlToFile } = await importProjectModule("js/shared/shared-images.js");
  const { prepareLinkCardThumbnail } = createComposerImageProcessing({});
  const card = { url: "https://example.test/article", title: "Open Graph title", description: "Open Graph description",
    imageUrl: "https://example.test/preview.png" };
  const segments = buildComposerPostingPayloads({ segments: ["First post", "Card belongs here"], cards: [null, card] }, normalizeComposerLinkCard);

  for (const canReadImage of [true, false]) {
    const f = fixture();
    const prepared = await prepareComposerPublishSegments(segments, {
      normalizeLinkCard: normalizeComposerLinkCard,
      prepareLinkCardThumbnail: (entry) => prepareLinkCardThumbnail(entry, {
        dataUrlToFile,
        fetchImage: async (url) => {
          assert.equal(url, card.imageUrl);
          if (!canReadImage) { throw new TypeError("Image host did not allow CORS"); }
          return { imageDataUrl: "data:image/png;base64,dGh1bWI=" };
        },
      }),
    });
    await f.service.publish({ segments: structuredClone(prepared) });
    const [first, second] = f.calls.filter(([kind]) => kind === "request").map((call) => call[3].record);
    assert.equal(first.embed, undefined);
    const external = { uri: card.url, title: card.title, description: card.description };
    if (canReadImage) {
      const upload = f.calls.find(([kind]) => kind === "upload");
      assert.equal(upload[1].type, "image/png");
      assert.equal(await upload[1].text(), "thumb");
      external.thumb = { ref: { $link: "blobcid" } };
    } else {
      assert.equal(f.calls.some(([kind]) => kind === "upload"), false);
    }
    assert.deepEqual(second.embed, { $type: "app.bsky.embed.external", external });
  }
});
test("publishing passes each explicit link to the rich-text builder and writes the returned facet", async () => {
  const f = fixture();
  const url = "https://example.test/article";
  const inlineLinks = [{ start: 3, end: 7, url }];
  const facet = { index: { byteStart: 5, byteEnd: 9 }, features: [{ $type: "app.bsky.richtext.facet#link", uri: url }] };
  const service = f.factory({ ...f.options, facets: async (text, auth, cache, ranges) => {
    if (text === "😀 Link") {
      assert.deepEqual(ranges, inlineLinks);
      return { facets: [facet] };
    }
    assert.equal(ranges, undefined);
    return { facets: undefined };
  } });
  await service.publish({ segments: [{ text: "First" }, { text: "😀 Link", inlineLinks }] });
  const records = f.calls.filter(([kind]) => kind === "request").map((call) => call[3].record);
  assert.equal(records[0].facets, undefined);
  assert.deepEqual(records[1].facets, [facet]);
});
test("unresolved mentions stop before uploads and writes",async()=>{const f=fixture();f.data.unresolved=true;await assert.rejects(f.service.publish({segments:["@missing.test"]}),/missing.test/);assert.equal(f.calls.some(c=>c[0]==="request"),false);});
test("partial publish retains completed-post counts, rate/error details and no rollback",async()=>{const f=fixture();f.data.failAt=2;await assert.rejects(f.service.publish({segments:["one","two","three"]}),error=>{assert.deepEqual(plain(error.details),{code:"PARTIAL_PUBLISH",postedCount:1,totalCount:3,rateLimit:{remaining:0},retryAfterMs:100,status:429});return true;});assert.equal(f.calls.some(c=>c[1]==="com.atproto.repo.deleteRecord"),false);const g=fixture();g.data.failAt=1;await assert.rejects(g.service.publish({segments:["one"]}),error=>error.details.code!=="PARTIAL_PUBLISH");});
test("gate failure retains existing completed-post accounting boundary",async()=>{const f=fixture();f.data.failGate=true;await assert.rejects(f.service.publish({segments:["one"],postInteraction:{replyMode:"nobody"}}),error=>error.message==="gate failed"&&!error.details);assert.equal(f.data.posts,1);});

test("owner menu deletes only confirmed connected own posts at the reviewed revision", async () => {
  const f = fixture();
  const prefix = "at://did:own/app.bsky.feed.post/";
  const uri = prefix + "root";
  const root = { uri, cid: "cid", value: { $type: "app.bsky.feed.post", text: "root" } };
  const writes = [];
  const service = f.interactionFactory({
    ...f.interactionOptions,
    async get(endpoint) {
      if (endpoint.endsWith("getLatestCommit")) { return { cid: "revision" }; }
      if (endpoint.endsWith("getRecord")) { return root; }
      return { records: [root, ...[uri, "at://did:other/app.bsky.feed.post/foreign"].map((parent, index) => ({
        uri: prefix + index, value: { text: String(index), reply: { root: { uri }, parent: { uri: parent } } },
      }))] };
    },
    async request(endpoint, options) {
      assert.equal(endpoint, "com.atproto.repo.applyWrites");
      writes.push(JSON.parse(options.body));
    },
  });
  const input = { action: "thread", uri, cid: root.cid };
  const preview = await service.manage(input);
  assert.deepEqual(plain(preview.texts), ["root", "0"]);
  await assert.rejects(service.manage({ ...input, apply: true, revision: "old" }), /geändert/);
  await assert.rejects(service.manage({ ...input, uri: uri.replace("did:own", "did:other") }), /Kontos/);
  assert.equal(writes.length, 0);
  const result = await service.manage({ ...input, apply: true, revision: preview.revision });
  assert.equal(writes[0].swapCommit, "revision");
  assert.deepEqual(writes[0].writes.map(row => row.rkey), ["root", "0"]);
  assert.deepEqual(plain(result.deletedUris), [uri, prefix + "0"]);
});
