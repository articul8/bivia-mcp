// Result formatting shared by the MCP tools. Turns a Bivia response envelope into short, honest text
// (never fabricates; surfaces abstention). The API itself is called through @articul8/bivia.

function confidence(res) {
  return typeof res.probability === "number"
    ? ` (confidence ${res.probability.toFixed(2)})`
    : "";
}

function fmtConfidence(val) {
  return typeof val === "number" ? ` (confidence ${val.toFixed(2)})` : "";
}

function fmtPoint(pt) {
  if (!pt || typeof pt !== "object") return "?";
  if (typeof pt.seconds === "number") {
    return typeof pt.index === "number"
      ? `${pt.seconds.toFixed(2)}s (idx ${pt.index})`
      : `${pt.seconds.toFixed(2)}s`;
  }
  return typeof pt.index === "number" ? `idx ${pt.index}` : "?";
}

function fmtVideoHit(h) {
  let time;
  if (typeof h.start === "number" && typeof h.end === "number") {
    time = `[${h.start.toFixed(1)}s-${h.end.toFixed(1)}s]`;
    if (typeof h.peak_t === "number") time += ` (peak ${h.peak_t.toFixed(1)}s)`;
  } else if (typeof h.onset_t === "number") {
    time = `onset ${h.onset_t.toFixed(1)}s`;
  } else if (typeof h.peak_t === "number") {
    time = `peak ${h.peak_t.toFixed(1)}s`;
  } else {
    time = "hit";
  }

  const confVal =
    typeof h.peak_p === "number"
      ? h.peak_p
      : typeof h.confidence === "number"
        ? h.confidence
        : null;
  const conf = fmtConfidence(confVal);

  let boxes = "";
  if (Array.isArray(h.boxes) && h.boxes.length > 0) {
    const parts = h.boxes.map(
      (b) => `${b.label || "region"} [${(b.box || []).join(", ")}]`
    );
    boxes = ` — boxes: ${parts.join("; ")}`;
  }

  return `• ${time}${conf}${boxes}`;
}

function fmtExtractValue(field, item) {
  const prefix = field ? `${field}: ` : "";
  if (!item || item.found === false || item.value == null) {
    return `${prefix}not found`;
  }
  const span =
    typeof item.start === "number" && typeof item.end === "number"
      ? ` [${item.start}-${item.end}]`
      : "";
  const doc = item.document ? ` (${item.document})` : "";
  const conf = fmtConfidence(item.confidence);
  return `${prefix}"${item.value}"${span}${doc}${conf}`;
}

/** True when the model explicitly declined (status:"abstained" or abstain:true). */
export function isAbstained(res) {
  if (!res || typeof res !== "object") return false;
  return res.status === "abstained" || res.abstain === true;
}

/** One-line (or short multi-line) human answer. */
export function formatAnswer(res) {
  if (!res || typeof res !== "object") return "no response";
  if (isAbstained(res)) {
    const reason = res.abstain_reason ? ` — ${res.abstain_reason}` : "";
    return `unsure — the model declined (abstained)${reason}`;
  }

  // QuestionBatchResponse (question: string[])
  if (Array.isArray(res.results)) {
    if (res.results.length === 0) return "no results";
    return res.results
      .map((item, i) => `${i + 1}. ${formatAnswer(item)}`)
      .join("\n");
  }

  const type = res.type;
  const v = res.value;

  if (type === "span") {
    if (!Array.isArray(v) || v.length === 0) return "no evidence span found";
    return v
      .map((s) => {
        const doc = s.document ? ` (${s.document})` : "";
        return `• "${s.text}" [${s.start}-${s.end}]${doc}`;
      })
      .join("\n");
  }

  if (type === "video_ground") {
    const hits = res.hits;
    if (!Array.isArray(hits) || hits.length === 0) return "no video hits found";
    return hits.map(fmtVideoHit).join("\n");
  }

  if (type === "ground") {
    if (!Array.isArray(v) || v.length === 0)
      return "no regions found (empty — check /capabilities if unexpected)";
    return v
      .map((r) => `• ${r.label}: box [${(r.box || []).join(", ")}]`)
      .join("\n");
  }

  if (type === "localization") {
    const lines = [];
    if (res.summary) lines.push(res.summary);
    if (Array.isArray(v) && v.length > 0) {
      for (const ev of v) {
        const loc =
          ev.span && ev.span.start && ev.span.end
            ? typeof ev.span.start.index === "number" && ev.span.start.index === ev.span.end.index
              ? fmtPoint(ev.span.start)
              : `${fmtPoint(ev.span.start)}..${fmtPoint(ev.span.end)}`
            : fmtPoint(ev.at);
        const detail = ev.detail ? `: ${ev.detail}` : "";
        const conf = fmtConfidence(ev.confidence);
        lines.push(
          `• [${ev.signal || "signal"}] ${ev.kind || "event"} @ ${loc}${detail}${conf}`
        );
      }
    }
    return lines.length > 0 ? lines.join("\n") : "no events localized";
  }

  if (type === "insights") {
    const lines = [];
    if (res.summary) lines.push(res.summary);
    if (Array.isArray(res.insights) && res.insights.length > 0) {
      for (const ins of res.insights) {
        const sig = ins.signal ? `[${ins.signal}] ` : "";
        const cat = ins.category ? `[${ins.category}] ` : "";
        const conf = fmtConfidence(ins.confidence);
        const evid = ins.evidence ? ` — ${ins.evidence}` : "";
        lines.push(`• ${sig}${cat}${ins.finding}${conf}${evid}`);
      }
    } else if (Array.isArray(v) && v.length > 0) {
      for (const s of v) lines.push(`• ${s}`);
    }
    return lines.length > 0 ? lines.join("\n") : "no insights found";
  }

  if (type === "attribute") {
    const label = res.label ?? v;
    const score =
      typeof res.probability === "number"
        ? res.probability
        : res.scores && label != null && typeof res.scores[label] === "number"
          ? res.scores[label]
          : null;
    const head = res.attribute ? `${res.attribute}: ${label}` : `${label}`;
    return `${head}${fmtConfidence(score)}`;
  }

  if (type === "extract") {
    // ExtractFieldsResult (multi-field `values` map)
    if (res.values && typeof res.values === "object" && !Array.isArray(res.values)) {
      const entries = Object.entries(res.values);
      if (entries.length === 0) return "no fields extracted";
      return entries
        .map(([field, item]) => `• ${fmtExtractValue(field, item)}`)
        .join("\n");
    }
    // ExtractResult (single field)
    return fmtExtractValue(res.field, res);
  }

  // set → array of chosen options; boolean/choice/score/decide/ds → scalar.
  if (Array.isArray(v)) return `${v.join(", ")}${confidence(res)}`;
  if (v == null) return "no value";
  return `${v}${confidence(res)}`;
}

/** The full calibrated distribution, as aligned percentage lines. */
export function formatDistribution(res) {
  if (!res) return "";
  const dist = res.distribution || res.levels || res.probabilities || res.scores;
  if (!dist || typeof dist !== "object") return "";
  const entries = Object.entries(dist).sort((a, b) => Number(b[1]) - Number(a[1]));
  if (entries.length === 0) return "";
  return entries
    .map(([k, val]) => `  ${k}: ${(Number(val) * 100).toFixed(1)}%`)
    .join("\n");
}
