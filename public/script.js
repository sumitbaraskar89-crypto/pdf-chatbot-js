const API_BASE = "";
const chatBox = document.getElementById("chatBox");
const chatForm = document.getElementById("chatForm");
const msgInput = document.getElementById("msgInput");
const pdfInput = document.getElementById("pdfInput");
const fileChip = document.getElementById("fileChip");
const fileNameEl = document.getElementById("fileName");
const removeFileBtn = document.getElementById("removeFileBtn");
const themeBtn = document.getElementById("themeBtn");
const newChatBtn = document.getElementById("newChatBtn");

let history = JSON.parse(localStorage.getItem("ai_era_history")) || [];

function saveHistory() {
  localStorage.setItem("ai_era_history", JSON.stringify(history));
}

function addMsg(role, text) {
  const div = document.createElement("div");
  div.className = role === "user" ? "msg user-msg" : "msg bot-msg";
  div.textContent = role === "bot" || role === "assistant" ? `🤖 ${text}` : text;
  chatBox.appendChild(div);
  chatBox.scrollTop = chatBox.scrollHeight;
  return div;
}

function renderSavedHistory() {
  chatBox.innerHTML = "";
  history.forEach((item) => {
    addMsg(item.role === "user" ? "user" : "bot", item.text);
  });
}

async function clearBackendPdf() {
  try {
    await fetch(`${API_BASE}/clear`, { method: "POST" });
  } catch {}
}

async function uploadPdf(file) {
  const formData = new FormData();
  formData.append("pdf", file);

  const res = await fetch(`${API_BASE}/upload`, {
    method: "POST",
    body: formData
  });

  const text = await res.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Upload failed (${res.status}): ${text}`);
  }

  if (!res.ok) throw new Error(data.error || `Upload error (${res.status})`);
  return data.message;
}

async function handlePdfFile(file) {
  if (!file) return;

  const isPdf =
    file.type === "application/pdf" ||
    file.name.toLowerCase().endsWith(".pdf");

  if (!isPdf) {
    addMsg("bot", "Please select a valid PDF file.");
    return;
  }

  pdfInput.value = "";
  fileNameEl.textContent = file.name;
  fileChip.classList.remove("hidden");

  try {
    await uploadPdf(file);
  } catch (err) {
    addMsg("bot", err.message);
    fileChip.classList.add("hidden");
  }
}

pdfInput.addEventListener("change", (e) => {
  handlePdfFile(e.target.files[0]);
});

removeFileBtn.addEventListener("click", async () => {
  pdfInput.value = "";
  fileChip.classList.add("hidden");
  await clearBackendPdf();
});

chatBox.addEventListener("dragover", (e) => {
  e.preventDefault();
  chatBox.classList.add("dragover");
});

chatBox.addEventListener("dragleave", () => {
  chatBox.classList.remove("dragover");
});

chatBox.addEventListener("drop", (e) => {
  e.preventDefault();
  chatBox.classList.remove("dragover");
  handlePdfFile(e.dataTransfer.files[0]);
});

themeBtn.addEventListener("click", () => {
  document.body.classList.toggle("light");
  themeBtn.textContent = document.body.classList.contains("light") ? "🌙" : "☀️";
});

newChatBtn.addEventListener("click", async () => {
  chatBox.innerHTML = "";
  history = [];
  localStorage.removeItem("ai_era_history");
  pdfInput.value = "";
  fileChip.classList.add("hidden");
  await clearBackendPdf();
});

chatForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const question = msgInput.value.trim();
  if (!question) return;

  msgInput.value = "";
  addMsg("user", question);
  const botDiv = addMsg("bot", "");
  botDiv.innerHTML = `🤖 <span class="typing"><span></span><span></span><span></span></span>`;

  try {
    const res = await fetch(`${API_BASE}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, history })
    });

    if (!res.ok || !res.body) {
      const errText = await res.text();
      botDiv.textContent = `🤖 Error ${res.status}: ${errText || "Server error"}`;
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let fullText = "";

    const handleLine = (line) => {
      const clean = line.trim();
      if (!clean) return;
      try {
        const data = JSON.parse(clean);
        if (data.error) {
          botDiv.textContent = `🤖 ${data.error}`;
          return;
        }
        if (data.token) {
          fullText += data.token;
          botDiv.textContent = `🤖 ${fullText}`;
          chatBox.scrollTop = chatBox.scrollHeight;
        }
      } catch {}
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      lines.forEach(handleLine);
    }

    if (buffer.trim()) handleLine(buffer);

    if (fullText) {
      history.push({ role: "user", text: question });
      history.push({ role: "assistant", text: fullText });
      if (history.length > 10) history = history.slice(-10);
      saveHistory();
    } else if (botDiv.textContent.trim() === "🤖") {
      botDiv.textContent = "🤖 No response.";
    }
  } catch (err) {
    botDiv.textContent = `🤖 Could not reach server: ${err.message}`;
  }
});

renderSavedHistory();
