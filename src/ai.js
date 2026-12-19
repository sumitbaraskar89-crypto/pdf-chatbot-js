import { embedCache } from "./store.js";

const API = "https://generativelanguage.googleapis.com/v1beta/models";
const KEY = process.env.GEMINI_API_KEY;
const RULE = "Reply only in English. Keep answers clear and direct. Avoid LaTeX $ symbols.";

async function callApi(path, body) {
  if (!KEY) throw new Error("GEMINI_API_KEY missing in .env");
  const res = await fetch(`${API}/${path}?key=${KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`API error (${res.status}): ${await res.text()}`);
  return res.json();
}

export async function embed(text) {
  const k = text.toLowerCase().trim();
  if (embedCache.has(k)) return embedCache.get(k);

  const data = await callApi("gemini-embedding-001:embedContent", {
    model: "models/gemini-embedding-001",
    content: { parts: [{ text }] }
  });
  const vec = data.embedding.values;
  if (embedCache.size >= 100) embedCache.delete(embedCache.keys().next().value);
  embedCache.set(k, vec);
  return vec;
}

export async function embedBatch(texts) {
  const data = await callApi("gemini-embedding-001:batchEmbedContents", {
    requests: texts.map((t) => ({
      model: "models/gemini-embedding-001",
      content: { parts: [{ text: t }] }
    }))
  });
  return data.embeddings.map((e) => e.values);
}

export async function streamGemini(prompt, onToken) {
  if (!KEY) throw new Error("GEMINI_API_KEY missing in .env");

  for (const model of ["gemini-3.5-flash-lite", "gemini-2.5-flash"]) {
    const res = await fetch(`${API}/${model}:streamGenerateContent?alt=sse&key=${KEY}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: RULE }] },
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.4, maxOutputTokens: 900 }
      })
    });
    if (!res.ok || !res.body) continue;

    const decoder = new TextDecoder();
    let buf = "", got = false;
    for await (const chunk of res.body) {
      buf += decoder.decode(chunk, { stream: true });
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const raw = line.slice(5).trim();
        if (!raw || raw === "[DONE]") continue;
        try {
          const text = JSON.parse(raw).candidates?.[0]?.content?.parts?.[0]?.text || "";
          if (text) { got = true; onToken(text); }
        } catch {}
      }
    }
    if (got) return;
  }
  throw new Error("Could not get a reply from Gemini.");
}
