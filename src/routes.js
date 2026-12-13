import express from "express";
import multer from "multer";
import fs from "fs";
import { createRequire } from "module";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";

import { embedText, embedBatch, streamGemini, searchWeb } from "./ai.js";
import {
  addDocumentChunks,
  removeDocument,
  getDocuments,
  addMessage,
  getHistory,
  clearHistory,
  findRelevantChunks,
} from "./store.js";

const require = createRequire(import.meta.url);
const pdfParse = require("pdf-parse");

fs.mkdirSync("uploads", { recursive: true });

const router = express.Router();
const upload = multer({
  dest: "uploads/",
  limits: { fileSize: 10 * 1024 * 1024 },
});

const getSessionId = (req) => req.headers["x-session-id"] || "default-session";

const isGreeting = (text) =>
  /^(hi+|hello+|hey+|hlo|namaste|thanks|thank you|ok+|okay|bye)[!.,?\s]*$/i.test(text);

const needsLiveSearch = (text) =>
  /\b(today|latest|current|news|weather|price|rate|score|live|stock|update|aaj|abhi|2026)\b/i.test(text);

const sendSSE = (res, payload) => {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
};

router.post("/upload", upload.single("pdf"), async (req, res) => {
  const tempPath = req.file?.path;

  try {
    if (!req.file) {
      return res.status(400).json({ error: "Koi PDF file select nahi ki gayi." });
    }

    const sessionId = getSessionId(req);
    const buffer = fs.readFileSync(tempPath);
    const parsed = await pdfParse(buffer);

    if (!parsed.text?.trim()) {
      return res.status(400).json({
        error: "PDF mein selectable text nahi mila (scanned image PDF ho sakti hai).",
      });
    }

    const splitter = new RecursiveCharacterTextSplitter({
      chunkSize: 1000,
      chunkOverlap: 200,
    });

    const docs = await splitter.createDocuments([parsed.text]);
    const texts = docs.map((d) => d.pageContent);
    const vectors = await embedBatch(texts);

    const chunkRecords = texts.map((text, idx) => ({
      text,
      embedding: vectors[idx],
      fileName: req.file.originalname,
    }));

    const activeFiles = addDocumentChunks(sessionId, req.file.originalname, chunkRecords);

    res.json({
      message: `${req.file.originalname} indexed (${docs.length} chunks)`,
      files: activeFiles,
    });
  } catch (err) {
    console.error("Upload failed:", err);
    res.status(500).json({ error: err.message });
  } finally {
    if (tempPath && fs.existsSync(tempPath)) {
      fs.unlinkSync(tempPath);
    }
  }
});

router.delete("/files/:name", (req, res) => {
  const sessionId = getSessionId(req);
  const files = removeDocument(sessionId, decodeURIComponent(req.params.name));
  res.json({ files });
});

router.post("/clear-chat", (req, res) => {
  clearHistory(getSessionId(req));
  res.json({ ok: true });
});

router.post("/chat", async (req, res) => {
  const question = req.body.question?.trim();
  if (!question) {
    return res.status(400).json({ error: "Question empty hai." });
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");

  try {
    const sessionId = getSessionId(req);
    const history = getHistory(sessionId);
    const historyText = history
      .map((m) => `${m.role === "user" ? "User" : "AI Era"}: ${m.content}`)
      .join("\n");

    const activeFiles = getDocuments(sessionId);
    let pdfContext = "";
    let matchedFiles = [];

    // 1. Sirf tab embed karein jab PDF uploaded ho aur sawal greeting/live-news na ho
    if (activeFiles.length > 0 && !isGreeting(question) && !needsLiveSearch(question)) {
      const queryVec = await embedText(question);
      const matches = findRelevantChunks(sessionId, queryVec, 4);

      if (matches.length && matches[0].score > 0.42) {
        pdfContext = matches.map((m) => `[File: ${m.fileName}]\n${m.text}`).join("\n\n");
        matchedFiles = [...new Set(matches.filter((m) => m.score > 0.42).map((m) => m.fileName))];
      }
    }

    // 2. Single-Pass Prompt (PDF + Normal Chat + Web Trigger ek hi call mein)
    let searchQuery = question;

    if (!needsLiveSearch(question)) {
      const unifiedPrompt = `You are "AI Era", a fast, friendly, and sharp AI assistant.
Rules:
1. ${
        pdfContext
          ? `If the user's question can be answered from the PDF Excerpts below, start your reply with exact tag [PDF] followed by a clear answer.`
          : `No PDF context is relevant.`
      }
2. If it is a greeting, general knowledge, coding, writing, or follow-up chat, start your reply with exact tag [AI] followed by a natural response in the user's language (English or Hinglish).
3. ONLY if real-time internet data is required (today's news, live prices, weather, recent events), output ONLY: [WEB] <short search query>

Recent Chat:
${historyText || "None"}
${pdfContext ? `\nPDF Excerpts:\n${pdfContext}\n` : ""}
User: ${question}
AI Era:`;

      let buf = "";
      let mode = null; // "PDF" | "AI" | "WEB"

      for await (const chunk of streamGemini(unifiedPrompt)) {
        buf += chunk;

        if (!mode && buf.length >= 6) {
          const trimmed = buf.trimStart();

          if (trimmed.startsWith("[WEB]")) {
            mode = "WEB";
          } else if (trimmed.startsWith("[PDF]")) {
            mode = "PDF";
            sendSSE(res, { type: "meta", source: "PDF", files: matchedFiles });
            const clean = trimmed.slice(5).replace(/^\s+/, "");
            if (clean) sendSSE(res, { type: "chunk", text: clean });
            buf = clean;
          } else {
            mode = "AI";
            sendSSE(res, { type: "meta", source: "AI Era" });
            const clean = trimmed.startsWith("[AI]")
              ? trimmed.slice(4).replace(/^\s+/, "")
              : trimmed;
            if (clean) sendSSE(res, { type: "chunk", text: clean });
            buf = clean;
          }
        } else if (mode === "PDF" || mode === "AI") {
          buf += "";
          sendSSE(res, { type: "chunk", text: chunk });
        }
      }

      // Bahut chhote replies (jaise "[AI] Hi!") ke liye fallback
      if (!mode && buf.trim()) {
        const trimmed = buf.trimStart();
        if (trimmed.startsWith("[WEB]")) {
          mode = "WEB";
        } else if (trimmed.startsWith("[PDF]")) {
          mode = "PDF";
          const clean = trimmed.slice(5).trimStart();
          sendSSE(res, { type: "meta", source: "PDF", files: matchedFiles });
          sendSSE(res, { type: "chunk", text: clean });
          buf = clean;
        } else {
          mode = "AI";
          const clean = trimmed.startsWith("[AI]") ? trimmed.slice(4).trimStart() : trimmed;
          sendSSE(res, { type: "meta", source: "AI Era" });
          sendSSE(res, { type: "chunk", text: clean });
          buf = clean;
        }
      }

      if (mode === "WEB") {
        searchQuery = buf.replace("[WEB]", "").trim() || question;
      } else {
        addMessage(sessionId, "user", question);
        addMessage(sessionId, "assistant", buf.trim());
        sendSSE(res, { type: "done" });
        return res.end();
      }
    }

    // 3. Live Web Search stream
    const { context: webContext, links } = await searchWeb(searchQuery);
    sendSSE(res, { type: "meta", source: "Web Search", links });

    const webPrompt = `You are "AI Era", a conversational assistant.
Answer clearly and concisely using these live web results.

Recent Chat:
${historyText || "None"}

Web Results:
${webContext}

User: ${question}
AI Era:`;

    let finalReply = "";
    for await (const chunk of streamGemini(webPrompt)) {
      finalReply += chunk;
      sendSSE(res, { type: "chunk", text: chunk });
    }

    addMessage(sessionId, "user", question);
    addMessage(sessionId, "assistant", finalReply.trim());
    sendSSE(res, { type: "done" });
    res.end();
  } catch (err) {
    console.error("Chat failed:", err);
    sendSSE(res, { type: "error", error: err.message });
    res.end();
  }
});

export default router;