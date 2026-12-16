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
          providers: ["gemini", "groq"],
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
