// Pure tool schemas and request-body builders for @articul8/bivia-mcp.
// Kept dependency-free so unit tests can validate every schema and payload builder
// directly without requiring MCP transport or live API credentials.

/**
 * Request defaults for decision endpoints (/boolean, /choice, /score, /set, /decide, /ds).
 * Omits `domain` when unset (never sends `domain: null`) and does not force `think: false`.
 */
export function withDefaults(body) {
  const out = { mode: "fast", allow_abstain: true, ...body };
  if (out.domain == null) delete out.domain;
  return out;
}

/** Request defaults for /span (forces mode:"fast", strips `think`, `allow_abstain`, and null `domain`). */
export function withSpanDefaults(body) {
  const out = { ...body, mode: "fast" };
  if (out.domain == null) delete out.domain;
  delete out.think;
  delete out.allow_abstain;
  return out;
}

/** Build a clean unified POST /ground payload (no `state`, no `think`, no `domain: null`). */
export function buildGroundBody(a) {
  const body = {
    question: a.question ?? "",
  };
  if (a.image) body.images = [a.image];
  if (a.video) body.video = a.video;
  if (a.domain != null) body.domain = a.domain;
  if (a.mode !== undefined) body.mode = a.mode;
  if (a.min_region_patches !== undefined) body.min_region_patches = a.min_region_patches;
  if (a.kind !== undefined) body.kind = a.kind;
  if (a.coarse_step !== undefined) body.coarse_step = a.coarse_step;
  if (a.fine_resolution !== undefined) body.fine_resolution = a.fine_resolution;
  if (a.boxes_on_hits !== undefined) body.boxes_on_hits = a.boxes_on_hits;
  if (a.max_probes !== undefined) body.max_probes = a.max_probes;
  if (a.allow_abstain !== undefined) body.allow_abstain = a.allow_abstain;
  return body;
}

/** Build a POST /ds payload (preserves server default `kind` when omitted, optional `options` & `state`). */
export function buildDsBody(a) {
  const body = {
    question: a.question,
    signals: a.signals,
  };
  if (a.state !== undefined) body.state = a.state;
  if (a.options !== undefined) body.options = a.options;
  if (a.kind !== undefined) body.kind = a.kind;
  return withDefaults(body);
}

/** Build a POST /decide payload (`outcomes` optional for auto-detection). */
export function buildDecideBody(a) {
  const body = {
    state: a.state ?? "",
    question: a.question,
  };
  if (a.outcomes !== undefined) body.outcomes = a.outcomes;
  return withDefaults(body);
}

/** Build a POST /score payload (`buckets` 2..26, default 11). */
export function buildScoreBody(a) {
  const body = {
    state: a.state ?? "",
    question: a.question,
    buckets: a.buckets ?? 11,
  };
  if (a.range) body.range = a.range;
  return withDefaults(body);
}

/** Build a POST /extract payload (no decision defaults like `mode`/`think`/`allow_abstain`). */
export function buildExtractBody(a) {
  const body = {};
  if (a.state !== undefined) body.state = a.state;
  if (a.documents !== undefined) body.documents = a.documents;
  if (Array.isArray(a.fields) && a.fields.length > 0) body.fields = a.fields;
  else if (a.question !== undefined) body.question = a.question;
  return body;
}

/** Build a POST /audio/attribute payload (strictly `{ attr, audio }`). */
export function buildAudioAttributeBody(a) {
  return {
    attr: a.attr,
    audio: Array.isArray(a.audio) ? a.audio : [a.audio],
  };
}

// ---------------------------------------------------------------------------
// Shared JSON-schema fragments.
// ---------------------------------------------------------------------------
const STATE = {
  type: "string",
  description:
    "The situation/context as plain text (NOTE: a plain string). Optional for most endpoints.",
};

const QUESTION = {
  type: "string",
  description: "The question to decide. Required.",
};

const MEDIA_REF = {
  type: "object",
  properties: {
    url: { type: "string", description: "Media URL." },
    b64: { type: "string", description: "Base64-encoded media bytes." },
    mime: { type: "string", description: 'MIME type, e.g. "image/png" or "video/mp4".' },
  },
};

/**
 * Build the decision / evidence / extraction / audio tool definitions.
 * `callBivia(fn)` executes an authenticated SDK call; `createError(msg, code)` creates a ToolError.
 */
export function createDecisionTools({ callBivia, createError }) {
  return [
    {
      name: "bivia_boolean",
      description:
        "Ask Bivia a yes/no question and get a calibrated true/false with confidence. Use for binary decisions.",
      inputSchema: {
        type: "object",
        properties: { state: STATE, question: QUESTION },
        required: ["question"],
      },
      run: (a) =>
        callBivia((c) =>
          c.decisions.boolean(withDefaults({ state: a.state ?? "", question: a.question }))
        ),
    },
    {
      name: "bivia_choice",
      description:
        "Pick the single best option from a list of choices, with a calibrated distribution over all of them. Also drives optimization loops (choices = candidate actions).",
      inputSchema: {
        type: "object",
        properties: {
          state: STATE,
          question: QUESTION,
          choices: {
            type: "array",
            items: { type: "string" },
            minItems: 2,
            maxItems: 26,
            description: "The candidate options to choose from (2-26). Required.",
          },
        },
        required: ["question", "choices"],
      },
      run: (a) =>
        callBivia((c) =>
          c.decisions.choice(
            withDefaults({ state: a.state ?? "", question: a.question, choices: a.choices })
          )
        ),
    },
    {
      name: "bivia_score",
      description:
        "Rate something on a numeric range (e.g. 0-10). Returns the chosen score and a per-bucket distribution.",
      inputSchema: {
        type: "object",
        properties: {
          state: STATE,
          question: QUESTION,
          range: {
            type: "array",
            items: { type: "number" },
            minItems: 2,
            maxItems: 2,
            description: "[min, max] of the scoring range. Optional (defaults apply).",
          },
          buckets: {
            type: "integer",
            minimum: 2,
            maximum: 26,
            description: "Number of score buckets (2-26, default 11).",
          },
        },
        required: ["question"],
      },
      run: (a) =>
        callBivia((c) => c.decisions.score(buildScoreBody(a))),
    },
    {
      name: "bivia_set",
      description:
        "Pick the valid SUBSET of options (zero, one, or many may apply). Returns the chosen set and a distribution.",
      inputSchema: {
        type: "object",
        properties: {
          state: STATE,
          question: QUESTION,
          options: {
            type: "array",
            items: { type: "string" },
            description: "The candidate options; any valid subset may be selected. Required.",
          },
        },
        required: ["question", "options"],
      },
      run: (a) =>
        callBivia((c) =>
          c.decisions.multiSelect(
            withDefaults({ state: a.state ?? "", question: a.question, options: a.options })
          )
        ),
    },
    {
      name: "bivia_span",
      description:
        "Localize the text evidence that answers the question. Returns verbatim quotes with character offsets into `state`. `state` is required here.",
      inputSchema: {
        type: "object",
        properties: {
          state: {
            type: "string",
            description: "The text to find evidence in. REQUIRED for span.",
          },
          question: QUESTION,
        },
        required: ["state", "question"],
      },
      run: (a) =>
        callBivia((c) =>
          c.decisions.span(withSpanDefaults({ state: a.state, question: a.question }))
        ),
    },
    {
      name: "bivia_decide",
      description:
        "Generic typed decision that auto-detects the decision type, or picks across arbitrary outcomes when `outcomes` is provided.",
      inputSchema: {
        type: "object",
        properties: {
          state: STATE,
          question: QUESTION,
          outcomes: {
            type: "array",
            items: { type: "string" },
            minItems: 2,
            maxItems: 26,
            description:
              "Optional candidate outcomes to decide among (2-26). Omit to auto-detect decision type.",
          },
        },
        required: ["question"],
      },
      run: (a) =>
        callBivia((c) => c.decisions.create(buildDecideBody(a))),
    },
    {
      name: "bivia_ground",
      description:
        "Visual grounding: locate regions in an image (normalized [0,1000] bounding boxes) or events/objects in a video clip (timestamps and optional boxes) via unified POST /ground.",
      inputSchema: {
        type: "object",
        properties: {
          question: {
            type: "string",
            description:
              "What to locate (e.g. 'the invoice total' or 'the red square'). Optional; leave empty to detect regions broadly.",
          },
          image: {
            ...MEDIA_REF,
            description: "One image, by URL or base64.",
          },
          video: {
            ...MEDIA_REF,
            properties: {
              ...MEDIA_REF.properties,
              max_edge: {
                type: "integer",
                minimum: 64,
                maximum: 1792,
                description:
                  "Downscale frame long edge to this size before processing (64-1792, default 896).",
              },
            },
            description:
              "One video clip, by URL or base64, for temporal video grounding.",
          },
          mode: {
            type: "string",
            enum: ["fast", "deep"],
            description:
              'Image mode: "fast" returns the single best match, "deep" returns every match.',
          },
          min_region_patches: {
            type: "integer",
            minimum: 1,
            description: "Deep image mode only: ignore regions smaller than this many patches (>= 1).",
          },
          kind: {
            type: "string",
            enum: ["object", "event"],
            description: 'Video only: "object" or "event" (default "object").',
          },
          coarse_step: {
            type: "number",
            exclusiveMinimum: 0,
            description: "Video only: seconds between coarse presence probes (default 5.0).",
          },
          fine_resolution: {
            type: "number",
            exclusiveMinimum: 0,
            description: "Video only: seconds; precision of the onset search (default 0.5).",
          },
          boxes_on_hits: {
            type: "boolean",
            description: "Video only: also return bounding boxes on each hit's peak frame (default true).",
          },
          max_probes: {
            type: "integer",
            minimum: 1,
            description: "Video only: maximum frames to examine (default 200).",
          },
        },
      },
      run: (a) => {
        if (!a.image && !a.video) {
          throw createError(
            "bivia_ground requires either `image` or `video`.",
            "invalid_arguments"
          );
        }
        if (a.image && a.video) {
          throw createError(
            "bivia_ground accepts either `image` or `video`, not both.",
            "invalid_arguments"
          );
        }
        return callBivia((c) => c.grounding.image(buildGroundBody(a)));
      },
    },
    {
      name: "bivia_ds",
      description:
        "Data-science / signal decision and analysis over numeric time-series (`set`, `choice`, `boolean`, `insights`, or `when`).",
      inputSchema: {
        type: "object",
        properties: {
          state: STATE,
          question: QUESTION,
          signals: {
            type: "array",
            description:
              'Signals: [{ name, data: number[] | number[][] | base64, fs?, channels?, dtype?:"float32" }]. Required.',
            items: { type: "object" },
          },
          options: {
            type: "array",
            items: { type: "string" },
            description:
              "Candidate methods/answers. Required for `choice`/`set`; omit for `boolean`, `insights`, or `when`.",
          },
          kind: {
            type: "string",
            enum: ["set", "choice", "boolean", "insights", "when"],
            description:
              'Decision or analysis mode: "set", "choice", "boolean", "insights", or "when". Omit to let the API default/infer from question and options.',
          },
        },
        required: ["question", "signals"],
      },
      run: (a) =>
        callBivia((c) => c.data.decide(buildDsBody(a))),
    },
    {
      name: "bivia_extract",
      description:
        "Extract exact verbatim field value(s) from text or documents with character offsets. Provide either `question` (single field) or `fields` (multiple fields).",
      inputSchema: {
        type: "object",
        properties: {
          state: STATE,
          documents: {
            type: "array",
            description:
              "Optional documents to extract from (PDF, DOCX, PPTX, XLSX, TXT, CSV, JSON, HTML, code).",
            items: {
              type: "object",
              properties: {
                url: { type: "string", description: "Document URL." },
                b64: { type: "string", description: "Base64-encoded document bytes." },
                mime: { type: "string", description: 'MIME type, e.g. "application/pdf".' },
                filename: { type: "string", description: "Optional filename hint." },
              },
            },
          },
          question: {
            type: "string",
            description:
              'Single field name to extract (e.g. "termination notice period"). Provide either `question` or `fields`.',
          },
          fields: {
            type: "array",
            items: { type: "string" },
            minItems: 1,
            description:
              "Multiple field names to extract in one call. Provide either `question` or `fields`.",
          },
        },
      },
      run: (a) => {
        const hasFields = Array.isArray(a.fields) && a.fields.length > 0;
        if (!a.question && !hasFields) {
          throw createError(
            "bivia_extract requires either `question` (single field) or `fields` (non-empty array).",
            "invalid_arguments"
          );
        }
        const body = buildExtractBody(a);
        return callBivia((c) =>
          hasFields ? c.extract.extractMany(body) : c.extract.extract(body)
        );
      },
    },
    {
      name: "bivia_audio_attribute",
      description:
        "Classify speaker emotion, recording condition, or background sound events of a single WAV audio clip.",
      inputSchema: {
        type: "object",
        properties: {
          attr: {
            type: "string",
            enum: ["emotion", "condition", "sound_event"],
            description:
              "Attribute to classify: emotion (speaker tone), condition (recording quality), or sound_event (background sounds). Required.",
          },
          audio: {
            type: "object",
            description: "One WAV audio clip, by URL or base64. Required.",
            properties: {
              url: { type: "string", description: "Audio clip URL." },
              b64: { type: "string", description: "Base64-encoded WAV audio bytes." },
              mime: { type: "string", description: 'MIME type, e.g. "audio/wav".' },
            },
          },
        },
        required: ["attr", "audio"],
      },
      run: (a) => {
        const body = buildAudioAttributeBody(a);
        return callBivia((c) =>
          c.audio && typeof c.audio.attribute === "function"
            ? c.audio.attribute(body)
            : c.post("/audio/attribute", body)
        );
      },
    },
  ];
}
