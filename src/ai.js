import dotenv from "dotenv";

dotenv.config();

const GEMINI_KEY = process.env.GEMINI_API_KEY;
const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models";

// Text ko chote chunks mein todne ke liye
export function chunkText(text, size = 1000, overlap = 200) {
  const chunks = [];
  let start = 0;

  while (start < text.length) {
    chunks.push(text.slice(start, start + size));
    start += size - overlap;
  }
  return chunks;
}

// Cosine similarity score
export function cosineSimilarity(a, b) {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

// Single question embedding
export async function getEmbedding(text) {
  const res = await fetch(`${GEMINI_URL}/gemini-embedding-001:embedContent?key=${GEMINI_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "models/gemini-embedding-001",
      content: { parts: [{ text }] },
    }),
  });

  if (!res.ok) throw new Error("Embedding failed");
  const data = await res.json();
  return data.embedding.values;
}

// PDF chunks batch embedding
export async function getBatchEmbeddings(texts) {
  const vectors = [];

  for (let i = 0; i < texts.length; i += 50) {
    const batch = texts.slice(i, i + 50);
    const res = await fetch(`${GEMINI_URL}/gemini-embedding-001:batchEmbedContents?key=${GEMINI_KEY}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requests: batch.map((text) => ({
          model: "models/gemini-embedding-001",
          content: { parts: [{ text }] },
        })),
      }),
    });

    if (!res.ok) throw new Error("PDF embedding failed");
    const data = await res.json();
    vectors.push(...data.embeddings.map((item) => item.values));
  }
  return vectors;
}

// Fast single-call Gemini response
export async function askGemini(prompt) {
  const res = await fetch(`${GEMINI_URL}/gemini-3.5-flash-lite:generateContent?key=${GEMINI_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.4 },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API Error: ${errText}`);
  }

  const data = await res.json();
  return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "";
}

// Live Web Search (Tavily)
export async function searchWeb(query) {
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: process.env.TAVILY_API_KEY,
      query,
      max_results: 3,
    }),
  });

  if (!res.ok) throw new Error("Web search failed");
  const data = await res.json();
  const results = data.results || [];

  return {
    text: results.map((r) => `${r.title}: ${r.content}`).join("\n\n"),
    links: results.map((r) => ({ title: r.title, url: r.url })),
  };
}