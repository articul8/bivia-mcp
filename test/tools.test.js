import { test } from "node:test";
import assert from "node:assert/strict";
import {
  withDefaults,
  withSpanDefaults,
  buildGroundBody,
  buildDsBody,
  buildDecideBody,
  buildScoreBody,
  buildExtractBody,
  buildAudioAttributeBody,
  createDecisionTools,
} from "../tools.js";

test("withDefaults omits domain when unset and does not force think:false", () => {
  const b = withDefaults({ state: "hello", question: "yes?" });
  assert.equal("domain" in b, false);
  assert.equal("think" in b, false);
  assert.equal(b.mode, "fast");
  assert.equal(b.allow_abstain, true);

  const withNullDomain = withDefaults({ question: "yes?", domain: null });
  assert.equal("domain" in withNullDomain, false);

  const withDomain = withDefaults({ question: "yes?", domain: "finance", think: true });
  assert.equal(withDomain.domain, "finance");
  assert.equal(withDomain.think, true);
});

test("withSpanDefaults strips think, allow_abstain, null domain, and enforces mode:fast", () => {
  const b = withSpanDefaults({
    state: "abc",
    question: "where?",
    domain: null,
    think: true,
    allow_abstain: true,
    mode: "deep",
  });
  assert.equal("domain" in b, false);
  assert.equal("think" in b, false);
  assert.equal("allow_abstain" in b, false);
  assert.equal(b.mode, "fast");
});

test("tool schemas match v1.1.0 contract", () => {
  const tools = createDecisionTools({
    callBivia: async () => ({}),
    createError: (m, c) => Object.assign(new Error(m), { code: c }),
  });
  const byName = new Map(tools.map((t) => [t.name, t]));

  // 10 decision/evidence/extraction/audio tools
  assert.equal(tools.length, 10);
  for (const name of [
    "bivia_boolean",
    "bivia_choice",
    "bivia_score",
    "bivia_set",
    "bivia_span",
    "bivia_decide",
    "bivia_ground",
    "bivia_ds",
    "bivia_extract",
    "bivia_audio_attribute",
  ]) {
    assert.ok(byName.has(name), `missing tool ${name}`);
  }

  // bivia_ds: insights & when in kind enum, options optional, state supported
  const ds = byName.get("bivia_ds").inputSchema;
  assert.deepEqual(ds.properties.kind.enum, ["set", "choice", "boolean", "insights", "when"]);
  assert.equal(ds.required.includes("options"), false);
  assert.ok(ds.properties.state);

  // bivia_decide: outcomes optional with 2..26 bounds
  const decide = byName.get("bivia_decide").inputSchema;
  assert.deepEqual(decide.required, ["question"]);
  assert.equal(decide.properties.outcomes.minItems, 2);
  assert.equal(decide.properties.outcomes.maxItems, 26);

  // bivia_ground: optional video + image + question + mode + video params
  const ground = byName.get("bivia_ground").inputSchema;
  assert.equal(ground.required, undefined);
  for (const prop of [
    "question",
    "image",
    "video",
    "mode",
    "min_region_patches",
    "kind",
    "coarse_step",
    "fine_resolution",
    "boxes_on_hits",
    "max_probes",
  ]) {
    assert.ok(ground.properties[prop], `bivia_ground missing ${prop}`);
  }

  assert.ok(ground.properties.video.properties.max_edge, "bivia_ground.video missing max_edge");
  const score = byName.get("bivia_score").inputSchema;
  assert.equal(score.properties.buckets.minimum, 2);
  assert.equal(score.properties.buckets.maximum, 26);

  // bivia_choice: 2..26 bounds
  const choice = byName.get("bivia_choice").inputSchema;
  assert.equal(choice.properties.choices.minItems, 2);
  assert.equal(choice.properties.choices.maxItems, 26);

  // bivia_audio_attribute
  const audio = byName.get("bivia_audio_attribute").inputSchema;
  assert.deepEqual(audio.properties.attr.enum, ["emotion", "condition", "sound_event"]);
  assert.deepEqual(audio.required, ["attr", "audio"]);

  // bivia_extract
  const extract = byName.get("bivia_extract").inputSchema;
  assert.ok(extract.properties.question);
  assert.ok(extract.properties.fields);
  assert.ok(extract.properties.documents);
});

test("request builders produce clean v1.1.0 payloads", () => {
  // bivia_ds: does not override kind when omitted; omits options if not passed; accepts state
  const dsAuto = buildDsBody({ question: "When did it spike?", signals: [{ name: "s", data: [1, 2, 10] }], state: "pump A" });
  assert.equal("kind" in dsAuto, false);
  assert.equal("options" in dsAuto, false);
  assert.equal("domain" in dsAuto, false);
  assert.equal("think" in dsAuto, false);
  assert.equal(dsAuto.state, "pump A");

  const dsInsights = buildDsBody({ question: "Summarize", signals: [{ name: "s", data: [1, 2, 3] }], kind: "insights" });
  assert.equal(dsInsights.kind, "insights");

  // bivia_decide: omits outcomes when not provided
  const decideAuto = buildDecideBody({ question: "Is this urgent?", state: "server down" });
  assert.equal("outcomes" in decideAuto, false);
  assert.equal("domain" in decideAuto, false);

  // bivia_score: custom buckets + default 11
  assert.equal(buildScoreBody({ question: "Rate", buckets: 5 }).buckets, 5);
  assert.equal(buildScoreBody({ question: "Rate" }).buckets, 11);

  // bivia_ground: unified POST /ground with video and no state/think/domain:null
  const groundVideo = buildGroundBody({
    video: { url: "https://example.com/clip.mp4" },
    kind: "event",
    coarse_step: 2.0,
    fine_resolution: 0.25,
    boxes_on_hits: false,
    max_probes: 50,
  });
  assert.equal(groundVideo.question, "");
  assert.deepEqual(groundVideo.video, { url: "https://example.com/clip.mp4" });
  assert.equal("state" in groundVideo, false);
  assert.equal("think" in groundVideo, false);
  assert.equal("domain" in groundVideo, false);
  assert.equal(groundVideo.kind, "event");
  assert.equal(groundVideo.coarse_step, 2.0);
  assert.equal(groundVideo.fine_resolution, 0.25);
  assert.equal(groundVideo.boxes_on_hits, false);
  assert.equal(groundVideo.max_probes, 50);

  // bivia_extract: clean payload without mode/think/allow_abstain; empty fields falls back to question
  const ext = buildExtractBody({ state: "60 days notice", fields: ["notice"] });
  assert.deepEqual(ext, { state: "60 days notice", fields: ["notice"] });
  const extEmptyFields = buildExtractBody({ state: "60 days notice", question: "notice", fields: [] });
  assert.deepEqual(extEmptyFields, { state: "60 days notice", question: "notice" });

  // bivia_audio_attribute: wraps single audio clip in array
  const aud = buildAudioAttributeBody({ attr: "emotion", audio: { url: "https://example.com/a.wav" } });
  assert.deepEqual(aud, { attr: "emotion", audio: [{ url: "https://example.com/a.wav" }] });
});

test("tool handlers dispatch to SDK methods and fallback cleanly", async () => {
  const calls = [];
  const mockClientV11 = {
    grounding: { image: async (b) => { calls.push(["grounding.image", b]); return { type: "video_ground", hits: [] }; } },
    extract: {
      extract: async (b) => { calls.push(["extract.extract", b]); return { type: "extract", found: true, value: "x" }; },
      extractMany: async (b) => { calls.push(["extract.extractMany", b]); return { type: "extract", values: {} }; },
    },
    audio: {
      attribute: async (b) => { calls.push(["audio.attribute", b]); return { type: "attribute", label: "neutral", scores: {} }; },
    },
  };

  let activeClient = mockClientV11;
  const tools = createDecisionTools({
    callBivia: (fn) => fn(activeClient),
    createError: (m, c) => Object.assign(new Error(m), { code: c }),
  });
  const byName = new Map(tools.map((t) => [t.name, t]));

  await byName.get("bivia_ground").run({ video: { url: "https://example.com/v.mp4" } });
  await byName.get("bivia_extract").run({ state: "hi", question: "greeting" });
  await byName.get("bivia_extract").run({ state: "hi", fields: ["greeting"] });
  await byName.get("bivia_audio_attribute").run({ attr: "emotion", audio: { url: "https://example.com/a.wav" } });

  // Fallback to client.post when older SDK lacks client.audio.attribute
  activeClient = {
    post: async (path, b) => { calls.push(["post:" + path, b]); return { type: "attribute", label: "happy", scores: {} }; },
  };
  await byName.get("bivia_audio_attribute").run({ attr: "condition", audio: { url: "https://example.com/b.wav" } });

  assert.deepEqual(
    calls.map((c) => c[0]),
    ["grounding.image", "extract.extract", "extract.extractMany", "audio.attribute", "post:/audio/attribute"]
  );

  // Validation errors
  assert.throws(
    () => byName.get("bivia_ground").run({ question: "missing media" }),
    (err) => err.code === "invalid_arguments"
  );
  assert.throws(
    () =>
      byName.get("bivia_ground").run({
        image: { url: "https://example.com/a.jpg" },
        video: { url: "https://example.com/a.mp4" },
      }),
    (err) => err.code === "invalid_arguments"
  );
  assert.throws(
    () => byName.get("bivia_extract").run({ state: "only state" }),
    (err) => err.code === "invalid_arguments"
  );
});
