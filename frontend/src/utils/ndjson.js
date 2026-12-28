export async function parseJsonSafely(response) {
  // A nodemon restart or dev-proxy timeout can return an empty body with a
  // 5xx, which turns `response.json()` into a confusing
  // `SyntaxError: Unexpected end of JSON input`. Always read text first.
  const rawText = await response.text();
  try {
    return { data: rawText ? JSON.parse(rawText) : {}, rawText };
  } catch {
    return { data: null, rawText };
  }
}

// Stream the NDJSON body of a search-channel / random-working-stream
// request and invoke `onMessage` for each JSON object the backend emits.
// Returns the final `done` / `error` message (the terminal record in the
// stream), or null if the body wasn't readable.
export async function consumeNdjson(response, onMessage) {
  if (!response.body || !response.body.getReader) return null;

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let terminal = null;

  const handleLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      console.warn('[Find Alternative] Bad NDJSON line:', trimmed);
      return;
    }
    if (msg.type === 'done' || msg.type === 'error') terminal = msg;
    onMessage(msg);
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let newlineIndex;
    while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newlineIndex);
      buffer = buffer.slice(newlineIndex + 1);
      handleLine(line);
    }
  }
  if (buffer.trim()) handleLine(buffer);

  return terminal;
}
