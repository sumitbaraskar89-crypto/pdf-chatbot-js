const sessions = new Map();
const SESSION_TTL = 2 * 60 * 60 * 1000; // 2 hours

function getSession(sessionId) {
  const now = Date.now();

  // Purane inactive sessions clean karein taaki RAM full na ho
  for (const [id, data] of sessions.entries()) {
    if (now - data.lastActive > SESSION_TTL) {
      sessions.delete(id);
    }
  }

  if (!sessions.has(sessionId)) {
    sessions.set(sessionId, {
      chunks: [],
      files: [],
      history: [],
      lastActive: now,
    });
  }

  const session = sessions.get(sessionId);
  session.lastActive = now;
  return session;
}

export function addDocumentChunks(sessionId, fileName, newChunks) {
  const session = getSession(sessionId);

  // Agar same naam ki file dobara upload ho toh purani replace karein
  session.chunks = session.chunks.filter((c) => c.fileName !== fileName);
  session.chunks.push(...newChunks);

  if (!session.files.includes(fileName)) {
    session.files.push(fileName);
  }
  return session.files;
}

export function removeDocument(sessionId, fileName) {
  const session = getSession(sessionId);
  session.chunks = session.chunks.filter((c) => c.fileName !== fileName);
  session.files = session.files.filter((f) => f !== fileName);
  return session.files;
}

export function getDocuments(sessionId) {
  return getSession(sessionId).files;
}

export function addMessage(sessionId, role, content) {
  const session = getSession(sessionId);
  session.history.push({ role, content });

  // Sirf pichle 8 messages yaad rakhein
  if (session.history.length > 8) {
    session.history = session.history.slice(-8);
  }
}

export function getHistory(sessionId) {
  return getSession(sessionId).history;
}

export function clearHistory(sessionId) {
  getSession(sessionId).history = [];
}

function cosineSimilarity(a, b) {
  let dot = 0;
  let magA = 0;
  let magB = 0;

  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

export function findRelevantChunks(sessionId, queryEmbedding, topK = 4) {
  const { chunks } = getSession(sessionId);
  if (!chunks.length) return [];

  return chunks
    .map((item) => ({
      text: item.text,
      fileName: item.fileName,
      score: cosineSimilarity(queryEmbedding, item.embedding),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}