import { test } from "node:test";
import assert from "node:assert/strict";
import { isAbstained, formatAnswer, formatDistribution } from "../format.js";

test("isAbstained detects status:'abstained' and abstain:true without false positives", () => {
  assert.equal(isAbstained({ type: "boolean", value: null, status: "abstained" }), true);
  assert.equal(isAbstained({ type: "choice", value: null, abstain: true }), true);
  assert.equal(isAbstained({ type: "attribute", value: null, status: "abstained", abstain: true }), true);

  // Must NOT falsely mark v1.1.0 responses that omit `value` or set `found: false` as abstained
  assert.equal(isAbstained({ type: "video_ground", kind: "object", duration_s: 12, hits: [] }), false);
  assert.equal(isAbstained({ type: "extract", values: { notice: { found: true, value: "60 days" } }, grounded: true }), false);
  assert.equal(isAbstained({ type: "extract", field: "notice", value: null, found: false, grounded: true }), false);
  assert.equal(isAbstained({ model: "dec-1", count: 1, results: [{ type: "boolean", value: true, status: "answered" }] }), false);
  assert.equal(isAbstained(null), false);
});

test("formatAnswer formats abstention with optional reason", () => {
  assert.equal(
    formatAnswer({ type: "boolean", value: null, status: "abstained", abstain_reason: "insufficient evidence" }),
    "unsure — the model declined (abstained) — insufficient evidence"
  );
  assert.equal(
    formatAnswer({ type: "choice", value: null, abstain: true }),
    "unsure — the model declined (abstained)"
  );
});

test("formatAnswer formats VideoGroundDecision object and event hits", () => {
  const objectRes = {
    type: "video_ground",
    kind: "object",
    duration_s: 15.0,
    scanned: 24,
    truncated: false,
    hits: [
      {
        start: 2.0,
        end: 6.5,
        peak_t: 4.0,
        confidence: 0.93,
        boxes: [{ label: "red alarm", box: [100, 200, 300, 400] }],
      },
    ],
  };
  const out = formatAnswer(objectRes);
  assert.match(out, /\[2\.0s-6\.5s\] \(peak 4\.0s\) \(confidence 0\.93\)/);
  assert.match(out, /red alarm \[100, 200, 300, 400\]/);
  assert.doesNotMatch(out, /abstained/i);

  const eventRes = {
    type: "video_ground",
    kind: "event",
    duration_s: 20.0,
    hits: [{ onset_t: 8.5, confidence: 0.88 }],
  };
  assert.equal(formatAnswer(eventRes), "• onset 8.5s (confidence 0.88)");

  assert.equal(
    formatAnswer({ type: "video_ground", kind: "object", duration_s: 10, hits: [] }),
    "no video hits found"
  );
});

test("formatAnswer formats LocalizationDecision without [object Object]", () => {
  const res = {
    type: "localization",
    status: "answered",
    summary: "Detected 2 events in temp",
    value: [
      {
        signal: "temp",
        kind: "spike",
        at: { index: 42, seconds: 4.2 },
        detail: "+3.8 sigma above baseline",
        confidence: 0.95,
      },
      {
        signal: "pressure",
        kind: "level_shift",
        at: { index: 100 },
        span: { start: { index: 95, seconds: 9.5 }, end: { index: 120, seconds: 12.0 } },
        detail: "sustained drop",
        confidence: 0.82,
      },
    ],
  };
  const out = formatAnswer(res);
  assert.doesNotMatch(out, /\[object Object\]/);
  assert.match(out, /Detected 2 events in temp/);
  assert.match(out, /\[temp\] spike @ 4\.20s \(idx 42\): \+3\.8 sigma above baseline \(confidence 0\.95\)/);
  assert.match(out, /\[pressure\] level_shift @ 9\.50s \(idx 95\)\.\.12\.00s \(idx 120\): sustained drop \(confidence 0\.82\)/);

  // Point event where span.start.index === span.end.index collapses to a single point
  const pointRes = {
    type: "localization",
    status: "answered",
    value: [
      {
        signal: "temp",
        kind: "spike",
        at: { index: 5, seconds: 0.5 },
        span: { start: { index: 5, seconds: 0.5 }, end: { index: 5, seconds: 0.5 } },
        detail: "unusual value",
        confidence: 0.8,
      },
    ],
  };
  const pointOut = formatAnswer(pointRes);
  assert.match(pointOut, /@ 0\.50s \(idx 5\): unusual value/);
  assert.doesNotMatch(pointOut, /\.\./);
});

test("formatAnswer handles null, undefined, and non-object inputs safely", () => {
  assert.equal(formatAnswer(null), "no response");
  assert.equal(formatAnswer(undefined), "no response");
  assert.equal(formatAnswer("raw"), "no response");
});

test("formatAnswer formats InsightsDecision with summary and structured insights", () => {
  const res = {
    type: "insights",
    status: "answered",
    summary: "Upward trend and one outlier detected.",
    value: ["Strong upward trend", "Outlier at sample 50"],
    insights: [
      {
        signal: "temp",
        category: "trend",
        finding: "Strong upward trend",
        confidence: 0.99,
        evidence: "Mann-Kendall tau=+0.95, p=0.000",
      },
      {
        category: "change_point",
        finding: "Mean shift at sample 50",
        confidence: 0.91,
        evidence: "CUSUM z=4.2",
      },
    ],
  };
  const out = formatAnswer(res);
  assert.match(out, /^Upward trend and one outlier detected\./);
  assert.match(out, /• \[temp\] \[trend\] Strong upward trend \(confidence 0\.99\) — Mann-Kendall tau=\+0\.95, p=0\.000/);
  assert.match(out, /• \[change_point\] Mean shift at sample 50 \(confidence 0\.91\) — CUSUM z=4\.2/);
});

test("formatAnswer and formatDistribution handle AudioAttributeDecision scores", () => {
  const res = {
    type: "attribute",
    attribute: "emotion",
    value: "frustrated",
    label: "frustrated",
    scores: { frustrated: 0.81, neutral: 0.14, happy: 0.05 },
    status: "answered",
  };
  assert.equal(formatAnswer(res), "emotion: frustrated (confidence 0.81)");
  const dist = formatDistribution(res);
  assert.match(dist, /frustrated: 81\.0%/);
  assert.match(dist, /neutral: 14\.0%/);
  assert.match(dist, /happy: 5\.0%/);
});

test("formatAnswer formats ExtractResult and ExtractFieldsResult", () => {
  const singleFound = {
    type: "extract",
    field: "termination notice period",
    value: "60 days written notice",
    start: 42,
    end: 64,
    confidence: 0.96,
    found: true,
    grounded: true,
    document: "msa.pdf",
  };
  assert.equal(
    formatAnswer(singleFound),
    'termination notice period: "60 days written notice" [42-64] (msa.pdf) (confidence 0.96)'
  );

  const singleNotFound = {
    type: "extract",
    field: "governing law",
    value: null,
    found: false,
    grounded: true,
  };
  assert.equal(formatAnswer(singleNotFound), "governing law: not found");

  const multi = {
    type: "extract",
    grounded: true,
    values: {
      "termination notice period": {
        type: "extract",
        field: "termination notice period",
        value: "60 days",
        start: 10,
        end: 17,
        confidence: 0.94,
        found: true,
        grounded: true,
      },
      "governing law": {
        type: "extract",
        field: "governing law",
        value: null,
        found: false,
        grounded: true,
      },
    },
  };
  const multiOut = formatAnswer(multi);
  assert.match(multiOut, /• termination notice period: "60 days" \[10-17\] \(confidence 0\.94\)/);
  assert.match(multiOut, /• governing law: not found/);
});

test("formatAnswer formats QuestionBatchResponse", () => {
  const batch = {
    model: "dec-1",
    count: 2,
    results: [
      { type: "boolean", value: true, probability: 0.97, status: "answered" },
      { type: "boolean", value: null, status: "abstained", abstain_reason: "ambiguous" },
    ],
    usage: { questions: 2, input_tokens: 100, billable_tokens: 1000 },
  };
  const out = formatAnswer(batch);
  assert.equal(
    out,
    "1. true (confidence 0.97)\n2. unsure — the model declined (abstained) — ambiguous"
  );
});

test("formatAnswer preserves existing span, ground, set, and scalar formatting", () => {
  assert.equal(
    formatAnswer({ type: "span", value: [{ text: "60 days", start: 10, end: 17, document: "a.pdf" }], status: "answered" }),
    '• "60 days" [10-17] (a.pdf)'
  );
  assert.equal(
    formatAnswer({ type: "ground", value: [{ label: "pump", box: [1, 2, 3, 4] }] }),
    "• pump: box [1, 2, 3, 4]"
  );
  assert.equal(
    formatAnswer({ type: "set", value: ["a", "b"], probability: 0.85, status: "answered" }),
    "a, b (confidence 0.85)"
  );
});
