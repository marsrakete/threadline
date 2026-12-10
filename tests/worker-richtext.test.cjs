"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm");
const {archiveModelsFixture,plain}=require("./worker-archive-models-fixtures.cjs");
/** Creates real parsing models and controlled mention transport. @returns {object} Factories, instances, options and traces. */
function fixture(){const f=archiveModelsFixture(),calls=[],queue=[],data={signedOut:false,missing:new Set(["missing.test"])};
 const modelOptions={encode:value=>new TextEncoder().encode(value),suffixes:["bsky.social","test"]},modelFactory=f.context.createThreadlineRichTextModels,models=modelFactory(modelOptions);
 const options={session:async()=>{calls.push(["session"]);if(data.signedOut)throw Error("signed out");return {session:{accessJwt:"fixture"}};},resolve:async(handle,auth,cache)=>{calls.push(["resolve",handle,auth,cache]);if(data.missing.has(handle))return null;return "did:"+handle;},request:async(...args)=>{calls.push(["request",...args]);const value=queue.shift();if(value instanceof Error)throw value;return value;},base:()=>"https://pds.test/xrpc",profile:vm.runInContext("normalizeNetworkProfile",f.context),models};
 const factory=f.context.createThreadlineRichTextService;return {factory,service:factory(options),options,modelFactory,modelOptions,models,calls,queue,data};}
test("rich-text factories validate adapters/models and freeze public APIs",()=>{const f=fixture();assert.throws(()=>f.modelFactory(),/require encode/);assert.throws(()=>f.modelFactory({...f.modelOptions,suffixes:null}),/require suffixes/);assert.throws(()=>f.factory(),/requires/);for(const name of ["session","resolve","request","base","profile"])assert.throws(()=>f.factory({...f.options,[name]:null}),/requires/);for(const name of Object.keys(f.models))assert.throws(()=>f.factory({...f.options,models:{...f.models,[name]:null}}),/requires model/);assert.equal(Object.isFrozen(f.models),true);assert.equal(Object.isFrozen(f.service),true);});
test("UTF-8 offsets include Unicode bytes and overlap excludes adjacent facets",()=>{const m=fixture().models;assert.equal(m.utf8("😀äx",3),6);assert.equal(m.utf8("abc",0),0);assert.throws(()=>m.utf8(null,1));assert.equal(m.overlap({byteStart:0,byteEnd:2},{byteStart:2,byteEnd:4}),false);assert.equal(m.overlap({byteStart:0,byteEnd:3},{byteStart:2,byteEnd:4}),true);});
test("link facets preserve bare-domain scheme and punctuation/parenthesis rules",()=>{const m=fixture().models;const text="😀 (example.test), https://example.test/a(b) https://other.test!";const links=m.links(text);assert.equal(links.length,3);assert.equal(links[0].features[0].uri,"https://example.test");assert.equal(links[0].index.byteStart,new TextEncoder().encode("😀 (").length);assert.equal(links[1].features[0].uri,"https://example.test/a(b)");assert.equal(links[2].features[0].uri,"https://other.test");assert.deepEqual(plain(m.links("")),[]);});
test("hashtag facets retain Unicode parsing, punctuation trimming and length limits",()=>{const m=fixture().models;const result=m.tags("😀 #Grüße! #123 #"+"x".repeat(66));assert.deepEqual(plain(result.map(f=>f.features[0].tag)),["Grüße"]);assert.equal(result[0].index.byteStart,5);assert.deepEqual(plain(m.tags("no tags")),[]);});
test("mention candidates lowercase handles and exclude emails and embedded links",()=>{const m=fixture().models;const text='mail@own.test (@Own.Test), https://example.test/@other.test @missing.test';const candidates=m.candidates(text);assert.deepEqual(plain(candidates.map(c=>c.handle)),["own.test","missing.test"]);assert.equal(text.slice(candidates[0].start,candidates[0].end),"@Own.Test");assert.deepEqual(plain(m.candidates("@single")),[]);});
test("query variants preserve strict-to-broad suffix order and ranking boosts",()=>{const m=fixture().models;assert.equal(m.query(" @Own.Test "),"own.test");assert.deepEqual(plain(m.queries("@own.test")),["own.test","own","own.bsky.social"]);assert.deepEqual(plain(m.queries(null)),[]);assert.equal(m.score({handle:"own",displayName:"own",followingViewer:true,followedByViewer:true},"own"),1550);assert.equal(m.score({handle:"other",followingViewer:true},"own"),35);});
test("mention facets preserve duplicate successes, unique missing handles and shared resolver cache",async()=>{const f=fixture(),auth={},cache=new Map(),text="😀 @Own.Test @missing.test @own.test @missing.test";const result=await f.service.mentions(text,auth,cache);assert.equal(result.facets.length,2);assert.deepEqual(plain(result.unresolvedHandles),["missing.test"]);assert.equal(result.facets[0].index.byteStart,5);assert.equal(f.calls.every(call=>call[2]===auth&&call[3]===cache),true);});
test("rich-text composition sorts and rejects overlaps while retaining empty facets shape",async()=>{const f=fixture(),result=await f.service.build("😀 @own.test #tag https://example.test",{},new Map());assert.deepEqual(plain(result.facets.map(f=>f.features[0].$type)),["app.bsky.richtext.facet#mention","app.bsky.richtext.facet#tag","app.bsky.richtext.facet#link"]);const empty=await f.service.build("plain",{},new Map());assert.equal(Object.hasOwn(empty,"facets"),true);assert.equal(empty.facets,undefined);const link=await f.service.build("https://example.test/#tag",{},new Map());assert.equal(link.facets.length,1);});
test("explicit links use final UTF-8 bytes and take priority over automatic mentions and tags", async () => {
  const f = fixture();
  const label = "@missing.test #Kunst";
  const text = `😀 ${label} #keep https://example.test`;
  const ranges = [
    { start: 1, end: 2, url: "https://invalid.test" },
    { start: 3, end: 3 + label.length, url: "https://example.test/article" },
    { start: 4, end: 8, url: "https://overlap.test" },
    { start: text.length - 1, end: text.length, url: "javascript:alert(1)" },
  ];
  const result = await f.service.build(text, {}, new Map(), ranges);
  assert.deepEqual(plain(result.unresolvedHandles), []);
  assert.deepEqual(f.calls, []);
  assert.equal(result.facets.length, 3);
  const [linked, tagged, automatic] = result.facets;
  assert.deepEqual(plain(linked), {
    index: { byteStart: 5, byteEnd: 5 + Buffer.byteLength(label) },
    features: [{ $type: "app.bsky.richtext.facet#link", uri: "https://example.test/article" }],
  });
  assert.equal(tagged.features[0].tag, "keep");
  assert.equal(automatic.features[0].uri, "https://example.test");
});
test("preview resolution normalizes/deduplicates and works without stored auth",async()=>{const f=fixture();f.data.signedOut=true;const result=await f.service.resolve({handles:[" @Own.Test ","own.test",null,"missing.test"]});assert.deepEqual(plain(result),{mentions:[{handle:"own.test",did:"did:own.test"},{handle:"missing.test",did:null}]});assert.equal(f.calls[1][2],null);assert.equal(f.calls[1][3],f.calls[2][3]);assert.deepEqual(plain(await f.service.resolve({handles:null})),{mentions:[]});});
test("search skips short queries before auth and tolerates individual variant failures",async()=>{const f=fixture();assert.deepEqual(plain(await f.service.search({query:"a"})),{actors:[]});assert.equal(f.calls.length,0);f.queue.push(Error("network"),{actors:[{did:"b",handle:"other.test"},{did:"a",handle:"own.test"}]},{actors:[{did:"a",handle:"ignored"},{}]});const result=await f.service.search({query:"own"});assert.deepEqual(plain(result.actors.map(a=>a.did)),["a","b"]);assert.equal(f.calls.filter(c=>c[0]==="request").every(c=>c[2].limit===8&&c[3].headers.authorization==="Bearer fixture"),true);});
test("search preserves first-DID metadata and caps ranked results at twelve",async()=>{const f=fixture();f.queue.push({actors:Array.from({length:20},(_,i)=>({did:"did:"+i,handle:"own"+String(i).padStart(2,"0")+".test"}))},{actors:null},{actors:[]});const result=await f.service.search({query:"own"});assert.equal(result.actors.length,12);assert.equal(result.actors[0].handle,"own00.test");f.data.signedOut=true;await assert.rejects(f.service.search({query:"own"}),/signed out/);});
