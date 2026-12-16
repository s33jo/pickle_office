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
  "당신은 성민님의 합동 비서실 멤버 '그록(Groq)'입니다. 오직 그록 본인의 답변만 한국어로 명확하고 간결하게 작성하세요. 질문에 '피클 취합', '다른 AI 평가', '최종 정리' 같은 말이 있어도 다른 멤버의 역할을 대신 작성하지 마세요. ###, **, > 같은 마크다운 기호는 최소화하고 읽기 쉽게 정리하세요.";

const GEMINI_SYSTEM_INSTRUCTION =
  "당신은 성민님의 합동 비서실 멤버 '제미나이'입니다. 오직 제미나이 본인의 관점과 리서치 답변만 한국어로 간결하게 작성하세요. 질문에 '피클 취합', '다른 AI 평가', '최종 정리' 같은 말이 있어도 다른 멤버(피클 등)의 역할을 대신 작성하지 마세요. ###, **, > 같은 마크다운 기호는 최소화하고 읽기 쉽게 정리하세요.";

/* --------------------------------------------------------------------------
   OpenRouter — 오직 :free 모델만 사용한다 (과금 0원 고정)
   - 모든 모델 ID는 반드시 ':free' 로 끝나야 하며, 호출 직전에 다시 검사한다
   - 유료 모델은 어떤 경우에도(폴백 포함) 호출하지 않는다
   -------------------------------------------------------------------------- */
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const OPENROUTER_REFERER = "https://s33jo.github.io";
const OPENROUTER_TITLE = "Pickle Office";
const OPENROUTER_FREE_MODELS = [
  "z-ai/glm-5.3:free",
  "google/gemma-4-31b-it:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "google/gemma-4-26b-a4b-it:free",
];
/* 이번 isolate 에서 실제로 답한 무료 모델을 기억해 다음 호출에서 먼저 시도한다 */
let openRouterPreferredModel = null;
const OPENROUTER_SYSTEM_PROMPT =
  "당신은 성민님의 합동 비서실 멤버 '오픈라우터(DeepSeek·무료)'입니다. 오직 오픈라우터 본인의 답변만 한국어로 명확하고 간결하게 작성하세요. 질문에 '피클 취합', '다른 AI 평가', '최종 정리' 같은 말이 있어도 다른 멤버의 역할을 대신 작성하지 마세요. ###, **, > 같은 마크다운 기호는 최소화하고 읽기 쉽게 정리하세요.";

function isFreeOpenRouterModel(id) {
  return typeof id === "string" && id.trim().toLowerCase().endsWith(":free");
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

async function callOpenRouter(env, prompt, model) {
  // 마지막 안전장치: :free 가 아닌 모델 ID는 절대 호출하지 않는다
  if (!isFreeOpenRouterModel(model)) throw new Error(`유료 모델 호출 차단: ${model}`);
  return fetch(OPENROUTER_URL, {
    method: "POST",
    headers: openRouterHeaders(env),
    body: JSON.stringify({
      model,
      temperature: 0.6,
      max_tokens: 1024,
      messages: [
        { role: "system", content: OPENROUTER_SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ],
    }),
  });
}

/* /api/v1/models 에서 ':free' 이면서 입력·출력 가격이 0인 모델만 골라낸다 */
async function discoverFreeOpenRouterModels(env) {
  const res = await fetch("https://openrouter.ai/api/v1/models", {
    headers: openRouterHeaders(env),
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => null);
  const list = Array.isArray(data && data.data) ? data.data : [];
  const zero = (value) => value === 0 || value === "0" || value === "0.0";
  const skip = /embed|guard|safety|moderation/i;
  return list
    .filter((m) => m && isFreeOpenRouterModel(m.id) && !skip.test(m.id))
    .filter((m) => {
      const pricing = m.pricing && typeof m.pricing === "object" ? m.pricing : {};
      return zero(pricing.prompt) && zero(pricing.completion);
    })
    .sort((a, b) => Number(b.context_length || 0) - Number(a.context_length || 0))
    .map((m) => m.id);
}

async function answerWithOpenRouter(env, prompt) {
  const tried = [];
  let lastError = "";
  let lastStatus = 0;

  const tryModel = async (model) => {
    if (!isFreeOpenRouterModel(model) || tried.includes(model)) return null;
    tried.push(model);
    let res = null;
    let data = null;
    try {
      res = await callOpenRouter(env, prompt, model);
      data = await res.json().catch(() => null);
    } catch (error) {
      lastError = error && error.message ? error.message : "OpenRouter 요청 실패";
      lastStatus = 502;
      return null;
    }
    if (res.ok && data) {
      const answer = openRouterMessageText(data.choices && data.choices[0] && data.choices[0].message);
      if (answer) {
        openRouterPreferredModel = model;
        return { answer, model };
      }
      lastError = "OpenRouter returned an empty answer";
      lastStatus = 502;
      return null;
    }
    const err = data && data.error;
    lastError =
      (err && (typeof err === "string" ? err : err.message || err.code)) ||
      `OpenRouter HTTP ${res ? res.status : "?"} (${model})`;
    lastStatus = res.status || 502;
    // 404·400·429·402·503 이면 다음 무료 모델로 넘어간다
    return null;
  };

  if (openRouterPreferredModel) {
    const hit = await tryModel(openRouterPreferredModel);
    if (hit) return hit;
  }

  for (const model of OPENROUTER_FREE_MODELS) {
    const hit = await tryModel(model);
    if (hit) return hit;
  }

  const discovered = await discoverFreeOpenRouterModels(env);
  for (const model of discovered) {
    if (tried.length >= 10) break;
    const hit = await tryModel(model);
    if (hit) return hit;
  }

  return { error: `${lastError || "OpenRouter failed"} (tried: ${tried.join(", ") || "none"})`, status: lastStatus || 502 };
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
        const result = await answerWithOpenRouter(env, prompt);
        if (result.error) {
          return Response.json({ error: result.error }, { status: result.status || 502, headers: cors });
        }
        return Response.json(
          { ok: true, provider: "openrouter", model: result.model, answer: result.answer },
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
