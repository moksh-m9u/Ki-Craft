/** Split the API's byte stream into server-sent events. */

type Frame = { event: string; data: string };

/** Yield a frame after its blank line, even when network reads split lines or UTF-8. */
export async function* readSse(stream: ReadableStream<Uint8Array>): AsyncGenerator<Frame> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let event = "message";
  let fields: string[] = [];

  function* addText(text: string, eof = false): Generator<Frame> {
    pending += text;
    // At a read boundary keep a trailing CR until we know if an LF follows.
    const trailingCr = !eof && pending.endsWith("\r");
    const complete = trailingCr ? pending.slice(0, -1) : pending;
    const lines = complete.split(/\r\n|\r|\n/);
    pending = (lines.pop() ?? "") + (trailingCr ? "\r" : "");
    for (const line of lines) {
      if (!line) {
        const frame = fields.length ? { event, data: fields.join("\n") } : null;
        event = "message";
        fields = [];
        if (frame) yield frame;
      } else if (line.startsWith("event:")) {
        event = line.slice(6).replace(/^ /, "");
      } else if (line.startsWith("data:")) {
        fields.push(line.slice(5).replace(/^ /, ""));
      }
    }
  }

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        yield* addText(decoder.decode(), true);
        break;
      }
      yield* addText(decoder.decode(value, { stream: true }));
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
