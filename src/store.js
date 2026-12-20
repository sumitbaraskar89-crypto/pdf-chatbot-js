export const sessions = new Map();
export const embedCache = new Map();

export function getSession(id = "default") {
  if (!sessions.has(id)) {
    sessions.set(id, { chunks: [], fileName: "" });
  }
  return sessions.get(id);
}

export function clearSession(id = "default") {
  sessions.delete(id);
}

export function splitText(text, size = 850, overlap = 150) {
  const clean = text.replace(/\s+/g, " ").trim();
  const out = [];
  for (let i = 0; i < clean.length; i += size - overlap) {
    const part = clean.slice(i, i + size).trim();
    if (part.length > 20) out.push(part);
  }
  return out;
}

export function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return !na || !nb ? 0 : dot / (Math.sqrt(na) * Math.sqrt(nb));
}
