function buildCors(origin) {
  const allowed =
    origin === "https://s33jo.github.io" ||
    (origin && origin.startsWith("http://localhost:")) ||
    (origin && origin.startsWith("http://127.0.0.1:"));
  return {
    "Access-Control-Allow-Origin": allowed ? origin : "https://s33jo.github.io",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODELS = [
  "openai/gpt-oss-120b",
  "qwen/qwen3.8-27b",
  "openai/gpt-oss-20b",
  "llama-3.3-70b-versatile",
];
const GROQ_SYSTEM_PROMPT =
  "당신은 성민님의 미전실(미래전략기획실) 멤버 '그록(Groq)'입니다. 오직 그록 본인의 답변만 한국어로 명확하고 간결하게 작성하세요. 질문에 '피클 취합', '다른 AI 평가', '최종 정리' 같은 말이 있어도 다른 멤버의 역할을 대신 작성하지 마세요. ###, **, > 같은 마크다운 기호는 최소화하고 읽기 쉽게 정리하세요.";

const GEMINI_SYSTEM_INSTRUCTION =
  "당신은 성민님의 미전실(미래전략기획실) 멤버 '제미나이'입니다. 오직 제미나이 본인의 관점과 리서치 답변만 한국어로 간결하게 작성하세요. 질문에 '피클 취합', '다른 AI 평가', '최종 정리' 같은 말이 있어도 다른 멤버(피클 등)의 역할을 대신 작성하지 마세요. ###, **, > 같은 마크다운 기호는 최소화하고 읽기 쉽게 정리하세요.";

/* --------------------------------------------------------------------------
   OpenRouter — 오직 :free 모델만 사용한다 (과금 0원 고정)
   - 모든 모델 ID는 반드시 ':free' 로 끝나야 하며, 호출 직전에 다시 검사한다
   - 유료 모델은 어떤 경우에도(폴백 포함) 호출하지 않는다
   -------------------------------------------------------------------------- */
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const OPENROUTER_REFERER = "https://s33jo.github.io";
const OPENROUTER_TITLE = "Pickle Office";
/* 품질이 괜찮은 모델을 앞에 두되, 답한 적 있는 모델의 실제 응답 시간에 따라 스스로 순서를 바꾼다 */
const OPENROUTER_FREE_MODELS = [
  "z-ai/glm-5.3:free",
  "nvidia/nemotron-3.5-lightning:free",
  "google/gemma-4-26b-a4b-it:free",
  "google/gemma-4-31b-it:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "recursive/flint-v1.1:free",
  "nvidia/nemotron-3.5-super-vl:free",
  "liquid/lfm-3-1.7b:free", // 1.7B — 품질이 낮아 맨 마지막
];
/* 한 모델이 오래 붙잡지 않게: 시도당 35초, 한 번의 요청 전체 75초 */
const OPENROUTER_ATTEMPT_TIMEOUT_MS = 35_000;
const OPENROUTER_TOTAL_BUDGET_MS = 75_000;
const OPENROUTER_MAX_TOKENS = 1_200;

/* 이번 isolate 에서 실제로 답한 무료 모델을 기억해 다음 호출에서 먼저 시도한다 */
let openRouterPreferredModel = null;
/* 모델별 성공·실패·응답 시간을 이번 isolate 안에서만 기억해 순서를 스스로 조정한다 */
const openRouterHealth = new Map();
/* /models 에서 찾은 무료 모델 목록 (isolate 당 한 번만 조회) */
let openRouterDiscovered = null;

const OPENROUTER_SYSTEM_PROMPT =
  "당신은 성민님의 미전실(미래전략기획실) 멤버 '오픈라우터(무료 멀티모델)'입니다. 오직 오픈라우터 본인의 답변만 한국어로 명확하고 간결하게 작성하세요. 질문에 '피클 취합', '다른 AI 평가', '최종 정리' 같은 말이 있어도 다른 멤버의 역할을 대신 작성하지 마세요. ###, **, > 같은 마크다운 기호는 최소화하고, 답변은 핵심 위주로 800자 안팎으로 정리하세요.";

function isFreeOpenRouterModel(id) {
  return typeof id === "string" && id.trim().toLowerCase().endsWith(":free");
}

function noteOpenRouterResult(model, ok, ms) {
  const prev = openRouterHealth.get(model) || { ok: 0, fail: 0, totalMs: 0 };
  if (ok) {
    prev.ok += 1;
    prev.totalMs += ms;
  } else {
    prev.fail += 1;
  }
  openRouterHealth.set(model, prev);
}

/* 잘 답한 모델 → 아직 안 써 본 모델 → 방금 실패한 모델 순으로 정렬한다 */
function rankOpenRouterModels(list) {
  return list
    .map((model, index) => {
      const health = openRouterHealth.get(model);
      if (!health) return { model, tier: 1, score: 12_000 + index };
      if (health.ok > 0) return { model, tier: 0, score: health.totalMs / health.ok };
      return { model, tier: 2, score: 60_000 + index };
    })
    .sort((a, b) => a.tier - b.tier || a.score - b.score)
    .map((item) => item.model);
}

function openRouterHeaders(env) {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
    "HTTP-Referer": OPENROUTER_REFERER,
    "X-Title": OPENROUTER_TITLE,
  };
}

function openRouterMessageText(message) {
  if (!message || typeof message !== "object") return "";
  const content = message.content;
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part.text === "string" ? part.text : ""))
      .join("")
      .trim();
  }
  return "";
}

async function callOpenRouter(env, prompt, model, timeoutMs) {
  // 마지막 안전장치: :free 가 아닌 모델 ID는 절대 호출하지 않는다
  if (!isFreeOpenRouterModel(model)) throw new Error(`유료 모델 호출 차단: ${model}`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(2_000, timeoutMs || OPENROUTER_ATTEMPT_TIMEOUT_MS));
  try {
    const res = await fetch(OPENROUTER_URL, {
      method: "POST",
      headers: openRouterHeaders(env),
      signal: controller.signal,
      body: JSON.stringify({
        model,
        temperature: 0.6,
        max_tokens: OPENROUTER_MAX_TOKENS,
        // 추론 모델이 본문 없이 생각만 하다 끝나는 일을 줄인다(지원 모델만 반영됨)
        reasoning: { effort: "low", exclude: true },
        messages: [
          { role: "system", content: OPENROUTER_SYSTEM_PROMPT },
          { role: "user", content: prompt },
        ],
      }),
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

/* /api/v1/models 에서 ':free' 이면서 입력·출력 가격이 0인 모델만 골라낸다 (isolate 당 한 번) */
async function discoverFreeOpenRouterModels(env) {
  if (openRouterDiscovered) return openRouterDiscovered;
  const res = await fetch("https://openrouter.ai/api/v1/models", {
    headers: openRouterHeaders(env),
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => null);
  const list = Array.isArray(data && data.data) ? data.data : [];
  const zero = (value) => value === 0 || value === "0" || value === "0.0";
  const skip = /embed|guard|safety|moderation|toolcall/i;
  openRouterDiscovered = list
    .filter((m) => m && isFreeOpenRouterModel(m.id) && !m.id.startsWith("~") && !skip.test(m.id))
    .filter((m) => {
      const pricing = m.pricing && typeof m.pricing === "object" ? m.pricing : {};
      return zero(pricing.prompt) && zero(pricing.completion);
    })
    .sort((a, b) => Number(b.context_length || 0) - Number(a.context_length || 0))
    .map((m) => m.id);
  return openRouterDiscovered;
}

function openRouterFailureSummary(attempts) {
  const parts = attempts.slice(0, 4).map((item) => {
    const name = item.model.replace(/:free$/, "").split("/").pop();
    return `${name}: ${item.error}`;
  });
  return parts.join(" / ");
}

async function answerWithOpenRouter(env, prompt, options) {
  const opts = options && typeof options === "object" ? options : {};
  const deadline = Date.now() + OPENROUTER_TOTAL_BUDGET_MS;
  const attempts = [];
  const tried = new Set();
  let lastError = "";
  let lastStatus = 0;

  const attempt = async (model) => {
    if (!isFreeOpenRouterModel(model) || tried.has(model)) return null;
    tried.add(model);
    const budget = deadline - Date.now();
    if (budget < 4_000) {
      attempts.push({ model, status: 0, ms: 0, error: "시간 예산 초과로 건너뜀" });
      return null;
    }
    const timeoutMs = Math.min(OPENROUTER_ATTEMPT_TIMEOUT_MS, budget);
    const startedAt = Date.now();
    let result = null;
    try {
      result = await callOpenRouter(env, prompt, model, timeoutMs);
    } catch (error) {
      const ms = Date.now() - startedAt;
      const timedOut = error && (error.name === "AbortError" || /abort/i.test(String(error.message)));
      const message = timedOut ? `응답 시간 초과(${Math.round(timeoutMs / 1000)}초)` : error && error.message ? error.message : "요청 실패";
      attempts.push({ model, status: 0, ms, error: message });
      noteOpenRouterResult(model, false, ms);
      lastError = message;
      lastStatus = 504;
      return null;
    }
    const ms = Date.now() - startedAt;
    const data = result.data;
    if (!data) {
      attempts.push({ model, status: result.status, ms, error: "본문을 읽지 못했어요(시간 초과일 수 있어요)" });
      noteOpenRouterResult(model, false, ms);
      lastError = "본문을 읽지 못했어요";
      lastStatus = 504;
      return null;
    }
    if (result.ok && data) {
      const message = data.choices && data.choices[0] && data.choices[0].message;
      const answer = openRouterMessageText(message);
      if (answer) {
        if (ms <= 12_000) openRouterPreferredModel = model; // 빠른 모델만 다음에도 먼저
        noteOpenRouterResult(model, true, ms);
        attempts.push({ model, status: result.status, ms, ok: true });
        return { answer, model, attempts };
      }
      const reasoningOnly = Boolean(message && typeof message.reasoning === "string" && message.reasoning.trim());
      const message2 = reasoningOnly ? "추론만 하고 본문이 비었어요" : "빈 답변";
      attempts.push({ model, status: result.status, ms, error: message2 });
      noteOpenRouterResult(model, false, ms);
      lastError = `OpenRouter ${message2}`;
      lastStatus = 502;
      return null;
    }
    const err = data && data.error;
    const detail =
      (err && (typeof err === "string" ? err : err.message || err.code)) || `HTTP ${result.status}`;
    attempts.push({ model, status: result.status, ms, error: detail });
    noteOpenRouterResult(model, false, ms);
    lastError = `${detail} (${model})`;
    lastStatus = result.status || 502;
    return null;
  };

  const queue = [];
  const enqueue = (model) => {
    if (isFreeOpenRouterModel(model) && !queue.includes(model)) queue.push(model);
  };
  if (typeof opts.model === "string") enqueue(opts.model);
  if (openRouterPreferredModel) enqueue(openRouterPreferredModel);
  rankOpenRouterModels(OPENROUTER_FREE_MODELS).forEach(enqueue);

  for (const model of queue) {
    const hit = await attempt(model);
    if (hit) return hit;
    if (tried.size >= 8 || Date.now() > deadline - 4_000) break;
  }

  // 위 목록이 모두 실패했을 때만, OpenRouter 가 알려 주는 무료 모델을 마저 시도한다
  if (tried.size < 8 && Date.now() < deadline - 6_000) {
    const discovered = await discoverFreeOpenRouterModels(env);
    for (const model of rankOpenRouterModels(discovered)) {
      if (tried.has(model)) continue;
      const hit = await attempt(model);
      if (hit) return hit;
      if (tried.size >= 8 || Date.now() > deadline - 4_000) break;
    }
  }

  // 모두 429(무료 한도)였다면 429 로 돌려 앱이 안내 문구를 보여 줄 수 있게 한다
  const allRateLimited = attempts.length > 0 && attempts.every((item) => item.status === 429);
  const status = allRateLimited ? 429 : lastStatus || 502;
  const summary = openRouterFailureSummary(attempts) || lastError || "OpenRouter failed";
  return {
    error: allRateLimited
      ? `오픈라우터 무료 모델이 모두 한도에 걸렸어요 (tried: ${attempts.length})`
      : `모든 무료 모델이 답하지 못했어요 · ${summary}`,
    status,
    attempts,
  };
}

async function callGroq(env, prompt, model) {
  return fetch(GROQ_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.6,
      max_tokens: 1024,
      messages: [
        { role: "system", content: GROQ_SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ],
    }),
  });
}

async function discoverGroqModels(env) {
  const res = await fetch("https://api.groq.com/openai/v1/models", {
    headers: { Authorization: `Bearer ${env.GROQ_API_KEY}` },
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => null);
  const list = Array.isArray(data && data.data) ? data.data : [];
  const skip = /whisper|orpheus|safeguard|guard|tts|embed|vision|prompt-guard/i;
  return list
    .filter((m) => m && typeof m.id === "string" && !skip.test(m.id))
    .map((m) => m.id);
}

async function answerWithGroq(env, prompt) {
  let res = null;
  let data = null;
  const tried = [];
  for (const model of GROQ_MODELS) {
    tried.push(model);
    res = await callGroq(env, prompt, model);
    data = await res.json().catch(() => null);
    if (res.ok || (res.status !== 404 && res.status !== 429 && res.status !== 400)) break;
  }
  if (res && !res.ok && (res.status === 404 || res.status === 400)) {
    const discovered = await discoverGroqModels(env);
    for (const model of discovered) {
      if (tried.includes(model)) continue;
      tried.push(model);
      res = await callGroq(env, prompt, model);
      data = await res.json().catch(() => null);
      if (res.ok) break;
      if (tried.length >= 10) break;
    }
  }
  if (!res.ok) {
    const message =
      (data && data.error && (data.error.message || data.error.code)) || `Groq HTTP ${res.status}`;
    return { error: `${message} (tried: ${tried.join(", ")})`, status: res.status };
  }
  const answer =
    (data &&
      data.choices &&
      data.choices[0] &&
      data.choices[0].message &&
      typeof data.choices[0].message.content === "string" &&
      data.choices[0].message.content.trim()) ||
    "";
  if (!answer) return { error: "Groq returned an empty answer", status: 502 };
  return { answer };
}

async function answerWithGemini(env, prompt) {
  const callGemini = async (useSearch) => {
    const payload = {
      systemInstruction: { parts: [{ text: GEMINI_SYSTEM_INSTRUCTION }] },
      contents: [{ parts: [{ text: prompt }] }],
    };
    if (useSearch) {
      payload.tools = [{ google_search: {} }];
    }
    return fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": env.GEMINI_API_KEY,
        },
        body: JSON.stringify(payload),
      }
    );
  };

  let res = await callGemini(true);
  let data = await res.json().catch(() => null);
  if (!res.ok) {
    // Fallback without google_search if grounding is unsupported or fails
    res = await callGemini(false);
    data = await res.json().catch(() => null);
  }
  if (!res.ok) {
    return {
      error: (data && data.error && data.error.message) || `Gemini HTTP ${res.status}`,
      status: res.status,
    };
  }

  const answer =
    (data &&
      data.candidates &&
      data.candidates[0] &&
      data.candidates[0].content &&
      Array.isArray(data.candidates[0].content.parts) &&
      data.candidates[0].content.parts
        .filter((part) => !part.thought)
        .map((part) => part.text || "")
        .join("")
        .trim()) ||
    "";
  if (!answer) return { error: "Gemini returned an empty answer", status: 502 };
  return { answer };
}

export default {
  async fetch(request, env) {
    const cors = buildCors(request.headers.get("Origin") || "");

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    if (request.method === "GET") {
      return Response.json(
        {
          ok: true,
          service: "pickle-ai-relay",
          geminiConfigured: Boolean(env.GEMINI_API_KEY),
          groqConfigured: Boolean(env.GROQ_API_KEY),
          openrouterConfigured: Boolean(env.OPENROUTER_API_KEY),
          providers: ["gemini", "groq", "openrouter"],
          openrouterModels: OPENROUTER_FREE_MODELS,
        },
        { headers: cors }
      );
    }

    if (request.method !== "POST") {
      return Response.json({ error: "Method Not Allowed" }, { status: 405, headers: cors });
    }

    try {
      const body = await request.json();
      const prompt = body && body.prompt;
      const provider =
        body && typeof body.provider === "string" && body.provider.trim()
          ? body.provider.trim().toLowerCase()
          : "gemini";

      if (!prompt || typeof prompt !== "string") {
        return Response.json({ error: "prompt required" }, { status: 400, headers: cors });
      }

      if (provider === "openrouter") {
        if (!env.OPENROUTER_API_KEY) {
          return Response.json(
            { error: "OPENROUTER_API_KEY secret is not configured" },
            { status: 500, headers: cors }
          );
        }
        const debug = Boolean(body && body.debug === true);
        const result = await answerWithOpenRouter(env, prompt, {
          model: body && typeof body.model === "string" ? body.model : null,
        });
        if (result.error) {
          return Response.json(
            { error: result.error, attempts: debug ? result.attempts : undefined },
            { status: result.status || 502, headers: cors }
          );
        }
        return Response.json(
          {
            ok: true,
            provider: "openrouter",
            model: result.model,
            answer: result.answer,
            attempts: debug ? result.attempts : undefined,
          },
          { headers: cors }
        );
      }

      if (provider === "groq") {
        if (!env.GROQ_API_KEY) {
          return Response.json(
            { error: "GROQ_API_KEY secret is not configured" },
            { status: 500, headers: cors }
          );
        }
        const result = await answerWithGroq(env, prompt);
        if (result.error) {
          return Response.json({ error: result.error }, { status: result.status || 502, headers: cors });
        }
        return Response.json({ ok: true, provider: "groq", answer: result.answer }, { headers: cors });
      }

      if (provider !== "gemini") {
        return Response.json(
          { error: `Unknown provider: ${provider}` },
          { status: 400, headers: cors }
        );
      }

      if (!env.GEMINI_API_KEY) {
        return Response.json(
          { error: "GEMINI_API_KEY secret is not configured" },
          { status: 500, headers: cors }
        );
      }

      const result = await answerWithGemini(env, prompt);
      if (result.error) {
        return Response.json({ error: result.error }, { status: result.status || 502, headers: cors });
      }
      return Response.json({ ok: true, provider: "gemini", answer: result.answer }, { headers: cors });
    } catch (err) {
      return Response.json({ error: err && err.message ? err.message : "Unexpected error" }, { status: 500, headers: cors });
    }
  },
};
