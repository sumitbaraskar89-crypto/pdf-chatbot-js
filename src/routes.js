import express from "express";
import multer from "multer";
import fs from "fs";
import { createRequire } from "module";
import { streamGemini } from "./ai.js";
import { searchWeb } from "./web.js";

const pdfParse = createRequire(import.meta.url)("pdf-parse");
const upload = multer({ dest: "uploads/" });
const router = express.Router();

const pdfs = new Map();
const getId = (req) => req.headers["x-session-id"] || "default";

router.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

router.post("/clear", (req, res) => {
  pdfs.delete(getId(req));
  res.json({ ok: true });
});

router.post("/upload", upload.single("pdf"), async (req, res) => {
  const path = req.file?.path;
  try {
    if (!req.file) return res.status(400).json({ error: "No PDF uploaded." });
    const { text } = await pdfParse(fs.readFileSync(path));
    if (!text?.trim()) return res.status(400).json({ error: "No text in PDF." });

    pdfs.set(getId(req), text.slice(0, 15000));
    res.json({ message: "PDF uploaded!" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    if (path && fs.existsSync(path)) fs.unlinkSync(path);
  }
});

router.post("/chat", async (req, res) => {
  let closed = false;
  res.on("close", () => { if (!res.writableEnded) closed = true; });

  const send = (obj) => {
    if (closed) return;
    if (!res.headersSent) {
      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders?.();
    }
    res.write(JSON.stringify(obj) + "\n");
  };

  try {
    const q = req.body.question?.trim();
    const history = Array.isArray(req.body.history) ? req.body.history : [];
    console.log("Q:", q, "| History count:", history.length);

    if (!q) return res.status(400).json({ error: "Question is empty." });

    const pdf = pdfs.get(getId(req)) || "";
    const isMemory = /\b(first message|second|previous|last message|earlier|what did i say|what did i ask|history|remember)\b/i.test(q);
    const isLive = /\b(today|latest|news|weather|price|score|live|2026)\b/i.test(q);
    let context = "", source = "AI";

    if (!isMemory && isLive && !q.toLowerCase().includes("pdf")) {
      const web = await searchWeb(q);
      if (web) {
        context = `Web:\n${web}\n\n`;
        source = "Web";
      }
    } else if (!isMemory && pdf) {
      context = `PDF:\n${pdf}\n\n`;
      source = "PDF";
    }

    const historyText = history
      .slice(-10)
      .map((m) => `${m.role === "user" ? "User" : "Bot"}: ${m.text}`)
      .join("\n");

    const prompt = historyText
      ? `${context}Conversation history:\n${historyText}\n\nUser: ${q}\nBot:`
      : `${context}User: ${q}\nBot:`;

    send({ source });
    await streamGemini(prompt, (token) => send({ token }));
    if (!closed) res.end();
  } catch (err) {
    if (!res.headersSent) return res.status(500).json({ error: err.message });
    send({ error: err.message });
    res.end();
  }
});

export default router;
