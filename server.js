import path from "path";
import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import multer from "multer";
import fs from "fs";
import { createRequire } from "module";
 
dotenv.config();
const require = createRequire(import.meta.url);
const pdfParse = require("pdf-parse");
 const uploadDir = process.env.VERCEL
  ? "/tmp/uploads"
  : "uploads";

fs.mkdirSync(uploadDir, { recursive: true });
const app = express();
app.use(cors({ origin: "*" }));
app.use(express.json());
app.use(express.static("public"));
 const upload = multer({
  dest: uploadDir,
  limits: {
    fileSize: 10 * 1024 * 1024
  },
});
 
const GEMINI_KEY = process.env.GEMINI_API_KEY;
const GEMINI_API = "https://generativelanguage.googleapis.com/v1beta/models";
 
const ENGLISH_RULE =
  "Reply ONLY in English. Never use Hindi or Hinglish, even if the user, PDF or web results use it. Keep any [PDF], [AI] or [WEB] tag exactly as instructed.";
 
let vectorStore = [];
const queryEmbedCache = new Map();
 
function splitText(text, size = 850, overlap = 150) {
  const chunks = [];
  let i = 0;
  while (i < text.length) {
    chunks.push(text.slice(i, i + size));
    i += size - overlap;
  }
  return chunks;
}
 
function cosineSimilarity(a, b) {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
 
async function callGemini(prompt, onText) {
  if (!GEMINI_KEY) throw new Error("GEMINI_API_KEY is missing in .env");
 
  const models = ["gemini-3.5-flash-lite", "gemini-3.5-flash"];
 
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(`${GEMINI_API}/${model}:streamGenerateContent?alt=sse&key=${GEMINI_KEY}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: ENGLISH_RULE }] },
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.4,
            maxOutputTokens: 800,
          },
        }),
      });
 
      if (res.ok) {
        const decoder = new TextDecoder();
        let buffer = "", reply = "";
        for await (const chunk of res.body) {
          buffer += decoder.decode(chunk, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop();
          for (const line of lines) {
            if (!line.startsWith("data:")) continue;
            const parts = JSON.parse(line.slice(5)).candidates?.[0]?.content?.parts || [];
            const text = parts.map((p) => p.text || "").join("");
            if (text) {
              reply += text;
              onText(text);
            }
          }
        }
        if (!reply.trim()) throw new Error("Empty response from AI. Please try again.");
        return reply;
      }
 
      if (res.status === 429) {
        throw new Error("API quota is full (429). Try again after 1 minute.");
      }
 
      if (res.status === 503) {
        await new Promise((r) => setTimeout(r, 1200));
        continue;
      }
 
      throw new Error(`Gemini server error (${res.status}). Please try again.`);
    }
  }
 
  throw new Error("AI servers are busy (503). Please try again later.");
}
 
async function embedQuery(text) {
  const key = text.toLowerCase();
  if (queryEmbedCache.has(key)) return queryEmbedCache.get(key);
 
  const res = await fetch(`${GEMINI_API}/gemini-embedding-001:embedContent?key=${GEMINI_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "models/gemini-embedding-001",
      content: { parts: [{ text }] },
    }),
  });
 
  if (!res.ok) throw new Error(`Embedding Error (${res.status})`);
  const data = await res.json();
  const vector = data.embedding.values;
 
  if (queryEmbedCache.size > 100) queryEmbedCache.clear();
  queryEmbedCache.set(key, vector);
  return vector;
}
 
async function embedBatch(texts) {
  const vectors = [];
  for (let i = 0; i < texts.length; i += 50) {
    const batch = texts.slice(i, i + 50);
    const res = await fetch(`${GEMINI_API}/gemini-embedding-001:batchEmbedContents?key=${GEMINI_KEY}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requests: batch.map((text) => ({
          model: "models/gemini-embedding-001",
          content: { parts: [{ text }] },
        })),
      }),
    });
 
    if (!res.ok) throw new Error(`PDF Embedding Error (${res.status})`);
    const data = await res.json();
    vectors.push(...data.embeddings.map((e) => e.values));
  }
  return vectors;
}
 
async function searchWeb(query) {
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: process.env.TAVILY_API_KEY,
      query,
      search_depth: "basic",
      max_results: 3,
    }),
  });
 
  if (!response.ok) throw new Error("Web search failed");
  const data = await response.json();
  if (!data.results || data.results.length === 0) return "";
  return data.results.map((r) => `Title: ${r.title}\nContent: ${r.content}`).join("\n\n");
}
 
const isGreeting = (q) =>
  /^(hi+|hello+|hey+|hlo|namaste|thanks|thank you|ok+|okay|bye|kaise ho|kya haal)[!.,?\s]*$/i.test(q);
 
const isLiveWebQuery = (q) =>
  /\b(today|latest|current|news|weather|price|rate|score|live|stock|update|aaj|abhi|2026)\b/i.test(q);
 
app.post("/upload", upload.single("pdf"), async (req, res) => {
  const tempPath = req.file?.path;
  try {
    if (!req.file) {
      return res.status(400).json({ error: "No PDF file was uploaded." });
    }
 
    const dataBuffer = fs.readFileSync(tempPath);
    const pdfData = await pdfParse(dataBuffer);
 
    if (!pdfData.text || pdfData.text.trim().length === 0) {
      return res.status(400).json({
        error: "No text found in this PDF (it may be a scanned or image PDF).",
      });
    }
 
    const chunks = splitText(pdfData.text);
    const vectors = await embedBatch(chunks);
    vectorStore = chunks.map((text, i) => ({ text, embedding: vectors[i] }));
 
    res.json({ message: `PDF processed successfully! (${chunks.length} chunks created)` });
  } catch (error) {
    console.error("Upload Error:", error);
    res.status(500).json({ error: error.message });
  } finally {
    if (tempPath && fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
  }
});
 
app.post("/chat", async (req, res) => {
  // Send one JSON object per line while the answer is being generated
  const send = (data) => {
    if (!res.headersSent) res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
    res.write(JSON.stringify(data) + "\n");
  };
  const streamWeb = async (prompt) => {
    send({ source: "Web Search" });
    await callGemini(prompt, (token) => send({ token }));
    res.end();
  };
 
  try {
    const question = req.body.question?.trim();
    if (!question) return res.status(400).json({ error: "Question is empty." });
 
    // Chat memory: last 3 questions and answers sent by the frontend
    const items = Array.isArray(req.body.history) ? req.body.history.slice(-6) : [];
    const chatText = items
      .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${String(m.text).slice(0, 500)}`)
      .join("\n");
    const past = chatText ? `\nPrevious chat:\n${chatText}\n` : "";
    const lastQuestion = items.filter((m) => m.role === "user").at(-1)?.text || "";
 
    if (isLiveWebQuery(question) && !question.toLowerCase().includes("pdf")) {
      const webContext = await searchWeb(question);
      const webPrompt = `You are "AI BOT", a helpful conversational assistant.
Answer the user's question clearly and concisely in English using the live web results below.
 
Web Results:
${webContext}
 
${past}User: ${question}
Assistant:`;
 
      return await streamWeb(webPrompt);
    }
 
    let pdfContext = "";
    if (vectorStore.length > 0 && !isGreeting(question)) {
      const qVec = await embedQuery(`${lastQuestion} ${question}`);
      const topDocs = vectorStore
        .map((item) => ({ text: item.text, score: cosineSimilarity(qVec, item.embedding) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);
 
      if (topDocs[0].score > 0.44) {
        pdfContext = topDocs.map((d) => d.text).join("\n\n");
      }
    }
 
    const unifiedPrompt = `You are "AI BOT", a fast, friendly, and smart AI assistant.
Always reply in English.
${
  pdfContext
    ? `- If the PDF Context below answers the question, start your reply with exact tag [PDF] followed by the answer.\n- If the answer is NOT in the PDF Context, start with [AI] and answer from your general knowledge.`
    : `- Start your reply with exact tag [AI] followed by a helpful answer.`
}
- ONLY if real-time live internet data is strictly required (today's news, live prices, weather, recent events), reply ONLY with: [WEB] <search query>
${pdfContext ? `\nPDF Context:\n${pdfContext}\n` : ""}
${past}User: ${question}
Assistant:`;
 
    // Hold the first few characters until we know the tag: [PDF], [AI] or [WEB]
    let start = "";
    let mode = null;
    const begin = (source, token) => {
      mode = "answer";
      send({ source });
      send({ token });
    };
 
    const rawReply = await callGemini(unifiedPrompt, (token) => {
      if (mode === "answer") return send({ token });
      if (mode === "web") return;
 
      start += token;
      const text = start.trimStart();
      const tag = text.match(/^\[(PDF|AI)\]\s*/i);
      if (text.startsWith("[WEB]")) mode = "web";
      else if (tag) begin(tag[1].toUpperCase() === "PDF" ? "PDF" : "AI Era", text.slice(tag[0].length));
      else if (text.length >= 5) begin("AI Era", text);
    });
 
    if (mode === "web") {
      const searchQuery = rawReply.replace("[WEB]", "").trim() || question;
      const webContext = await searchWeb(searchQuery);
      const webPrompt = `You are "AI BOT". Answer concisely in English using these live web results:\n\n${webContext}\n\n${past}User: ${question}\nAssistant:`;
      return await streamWeb(webPrompt);
    }
 
    if (mode === null) begin("AI Era", start);
    res.end();
  } catch (error) {
    console.error("Chat Error:", error);
    if (!res.headersSent) return res.status(500).json({ error: error.message });
    send({ error: error.message });
    res.end();
  }
});export default app;

if (!process.env.VERCEL) {
  const PORT = process.env.PORT || 3000;

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`AI BOT running on http://localhost:${PORT}`);
  });
}