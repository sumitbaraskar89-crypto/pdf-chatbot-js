
const $ = (id) => document.getElementById(id);
const chat = $("chat"), form = $("form"), input = $("input"), send = $("send");
 
// If opened with Live Server or as a file, send requests to the Node server (3000)
const isLocal = ["localhost", "127.0.0.1", ""].includes(location.hostname);
const API = isLocal && location.port !== "3000" ? "http://localhost:3000" : "";
 
const colors = { "PDF": "var(--pdf)", "Web Search": "var(--web)", "AI Era": "var(--ai)" };
 
// Escape HTML first, then basic markdown
function format(text) {
  return text
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/```\w*\n?([\s\S]*?)```/g, "<pre>$1</pre>")
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
}
 
function addMessage(type, text) {
  $("welcome")?.remove();
  const div = document.createElement("div");
  div.className = `msg ${type}`;
  div.textContent = text;
  chat.appendChild(div);
  chat.scrollTop = chat.scrollHeight;
  return div;
}
 
async function request(url, options) {
  let res;
  try {
    res = await fetch(API + url, options);
  } catch {
    throw new Error("Cannot connect to the server. Is `node server.js` running?");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
 
const chatHistory = []; // chat memory (cleared on page refresh)
 
async function ask(question) {
  if (!question || send.disabled) return;
  addMessage("user", question);
  input.value = "";
  input.style.height = "auto";
  send.disabled = true;
  const bubble = addMessage("bot typing", "Thinking...");
 
  try {
    const res = await fetch(API + "/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, history: chatHistory.slice(-6) }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Request failed (${res.status})`);
    }
 
    // Read the reply piece by piece and show it word by word
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "", answer = "", label = "";
 
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop();
 
      for (const line of lines) {
        const data = JSON.parse(line);
        if (data.error) throw new Error(data.error);
        if (data.source) {
          label = data.source === "AI Era" ? "🤖" : data.source;
          bubble.style.setProperty("--c", colors[data.source]);
        }
        for (const word of data.token?.match(/\S+\s*|\s+/g) || []) {
          answer += word;
          bubble.classList.remove("typing");
          bubble.innerHTML = `<small>${label}</small>${format(answer.trimStart())}`;
          chat.scrollTop = chat.scrollHeight;
          await new Promise((r) => setTimeout(r, 30));
        }
      }
    }
    chatHistory.push({ role: "user", text: question }, { role: "bot", text: answer });
  } catch (err) {
    bubble.style.setProperty("--c", "var(--pdf)");
    bubble.textContent = err.message;
  } finally {
    bubble.classList.remove("typing");
    send.disabled = false;
    chat.scrollTop = chat.scrollHeight;
    input.focus();
  }
}
 
form.addEventListener("submit", (e) => {
  e.preventDefault();
  ask(input.value.trim());
});
 
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    form.requestSubmit();
  }
});
 
input.addEventListener("input", () => {
  input.style.height = "auto";
  input.style.height = input.scrollHeight + 2 + "px";
});
 
let pdfUrl;
$("pdf").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
 
  // Show the PDF on the side
  if (pdfUrl) URL.revokeObjectURL(pdfUrl);
  pdfUrl = URL.createObjectURL(file);
  $("viewer").src = pdfUrl;
  $("preview").hidden = false;
 
  const status = $("status") || {};
  status.className = "";
  status.textContent = `Processing ${file.name}...`;
 
  const body = new FormData();
  body.append("pdf", file);
 
  try {
    const data = await request("/upload", { method: "POST", body });
    status.textContent = `${file.name}: ${data.message}`;
  } catch (err) {
    status.className = "error";
    status.textContent = err.message;
  }
  e.target.value = "";
});
 