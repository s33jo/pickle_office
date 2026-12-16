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
        },
        { headers: cors }
      );
    }

    if (request.method !== "POST") {
      return Response.json({ error: "Method Not Allowed" }, { status: 405, headers: cors });
    }

    try {
      const { prompt } = await request.json();
      if (!prompt || typeof prompt !== "string") {
        return Response.json({ error: "prompt required" }, { status: 400, headers: cors });
      }
      if (!env.GEMINI_API_KEY) {
        return Response.json({ error: "GEMINI_API_KEY secret is not configured" }, { status: 500, headers: cors });
      }

      const callGemini = async (useSearch) => {
        const payload = {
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
      let data = await res.json();
      if (!res.ok) {
        // Fallback without google_search if grounding is unsupported or fails
        res = await callGemini(false);
        data = await res.json();
      }
      if (!res.ok) {
        return Response.json(
          { error: data?.error?.message || `Gemini HTTP ${res.status}` },
          { status: res.status, headers: cors }
        );
      }

      const answer =
        data?.candidates?.[0]?.content?.parts
          ?.filter((part) => !part.thought)
          .map((part) => part.text || "")
          .join("")
          .trim() || "";

      return Response.json({ ok: true, answer }, { headers: cors });
    } catch (err) {
      return Response.json({ error: err?.message || "Unexpected error" }, { status: 500, headers: cors });
    }
  },
};
