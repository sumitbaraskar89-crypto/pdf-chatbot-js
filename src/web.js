const KEY = process.env.TAVILY_API_KEY;

export async function searchWeb(query) {
  if (!KEY) return "";

  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: KEY,
      query,
      search_depth: "basic",
      max_results: 3
    })
  });

  if (!res.ok) return "";
  const data = await res.json();
  return (data.results || [])
    .map((r) => `${r.title}\n${r.content}`)
    .join("\n\n");
}
