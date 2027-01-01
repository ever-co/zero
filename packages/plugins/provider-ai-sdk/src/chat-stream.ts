/** 062 FR-016..019. Opt-in serial chat protocol for explicitly selected compatible endpoints. */
const encoder = new TextEncoder();
const invalid = () => new Error("Invalid chat stream");

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stable(previous: string | undefined, value: unknown): string | undefined {
  if (value == null) return previous;
  if (typeof value !== "string" || !value || (previous !== undefined && previous !== value)) throw invalid();
  return value;
}

/** One decision per HTTP request. Send only text deltas early. In particular,
 * never let an SDK recognize executable JSON in an unfinished tool request. */
class Decision {
  private id?: string;
  private model?: string;
  private call?: { id: string; name: string; args: string };
  private text = false;
  private finished = false;
  private usage?: Record<string, unknown>;
  private done = false;

  event(data: string, out: TransformStreamDefaultController<Uint8Array>): void {
    if (this.done) throw invalid();
    if (data === "[DONE]") {
      if (!this.finished) throw invalid();
      this.done = true;
      return;
    }
    let chunk: unknown;
    try { chunk = JSON.parse(data); } catch { throw invalid(); }
    if (!record(chunk) || chunk.error != null || this.usage || !Array.isArray(chunk.choices)) throw invalid();
    this.id = stable(this.id, chunk.id);
    this.model = stable(this.model, chunk.model);
    const [choice] = chunk.choices;
    if (chunk.choices.length === 0) {
      if (!this.finished || chunk.usage == null) throw invalid();
    } else {
      if (this.finished || chunk.choices.length !== 1 || !record(choice) || choice.index !== 0 ||
          choice.error != null || !record(choice.delta)) throw invalid();
      const delta = choice.delta;
      if ((delta.role != null && delta.role !== "assistant") || delta.refusal != null ||
          delta.error != null || delta.function_call != null) throw invalid();
      if (delta.content != null && typeof delta.content !== "string") throw invalid();
      if (delta.content) this.text = true;
      if (delta.tool_calls != null) {
        if (!Array.isArray(delta.tool_calls) || delta.tool_calls.length > 1) throw invalid();
        if (delta.tool_calls.length) this.fragment(delta.tool_calls[0]);
      }
      if (this.call && this.text) throw invalid();
      if (choice.finish_reason != null) {
        if (choice.finish_reason !== (this.call ? "tool_calls" : "stop")) throw invalid();
        this.finished = true;
      }
      if (delta.content) {
        // Forward only the display-plan data. Do not retain or publish private reasoning.
        emit(out, { id: this.id, model: this.model, choices: [
          { index: 0, delta: { content: delta.content }, finish_reason: null },
        ] });
      }
    }
    if (chunk.usage != null) {
      if (!this.finished || !record(chunk.usage) || typeof chunk.usage.completion_tokens !== "number" ||
          !Number.isSafeInteger(chunk.usage.completion_tokens) || chunk.usage.completion_tokens < 1) throw invalid();
      this.usage = chunk.usage;
    }
  }

  private fragment(part: unknown): void {
    if (!record(part) || part.index !== 0 || !record(part.function)) throw invalid();
    const fn = part.function;
    if (!this.call) {
      if (part.type !== "function" || typeof part.id !== "string" || !/^[!-~]{1,256}$/.test(part.id) ||
          typeof fn.name !== "string" || !fn.name) throw invalid();
      this.call = { id: part.id, name: fn.name, args: "" };
    }
    if ((part.type != null && part.type !== "function") || (part.id != null && part.id !== this.call.id) ||
        (fn.name != null && fn.name !== this.call.name)) throw invalid();
    if (fn.arguments != null) {
      if (typeof fn.arguments !== "string") throw invalid();
      this.call.args += fn.arguments;
      if (this.call.args.length > 8192) throw invalid();
    }
  }

  close(out: TransformStreamDefaultController<Uint8Array>): void {
    if (!this.done || (!this.call && !this.text)) throw invalid();
    const { call } = this;
    if (call) {
      if (!this.usage || encoder.encode(call.args).length > 8192) throw invalid();
      let args: unknown;
      try { args = JSON.parse(call.args); } catch { throw invalid(); }
      if (!record(args)) throw invalid();
    }
    const delta = call ? { tool_calls: [{ index: 0, id: call.id, type: "function",
      function: { name: call.name, arguments: call.args } }] } : {};
    emit(out, { id: this.id, model: this.model, usage: this.usage,
      choices: [{ index: 0, delta, finish_reason: call ? "tool_calls" : "stop" }] });
    out.enqueue(encoder.encode("data: [DONE]\n\n"));
  }
}

function emit(out: TransformStreamDefaultController<Uint8Array>, chunk: unknown): void {
  out.enqueue(encoder.encode("data: " + JSON.stringify(chunk) + "\n\n"));
}

function validated(): TransformStream<Uint8Array, Uint8Array> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const decision = new Decision();
  let left = 262_144;
  let cr = false;
  let line = "";
  const data: string[] = [];
  return new TransformStream({
    transform(bytes, out) {
      left -= bytes.byteLength;
      if (left < 0) throw invalid();
      for (const char of decoder.decode(bytes, { stream: true })) {
        const skip = cr && char === "\n";
        cr = char === "\r";
        if (skip) continue;
        if (!cr && char !== "\n") { line += char; continue; }
        if (!line && data.length) {
          decision.event(data.join("\n"), out);
          data.length = 0;
        } else if (line) {
          const colon = line.indexOf(":");
          const field = colon < 0 ? line : line.slice(0, colon);
          const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
          if (field === "data") data.push(value);
          if (field === "event" && value && value !== "message") throw invalid();
        }
        line = "";
      }
    },
    flush(out) {
      if (decoder.decode() || line || data.length) throw invalid();
      decision.close(out);
    },
  });
}

/** The compatible SDK serializes JSON before invoking its fetch hook. */
export const strictChatFetch: typeof fetch = async (input, init) => {
  const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
  if (!record(body)) throw invalid();
  const response = await fetch(input, { ...init, redirect: "error", cache: "no-store" });
  if (body.stream !== true) return response;
  if (!response.body || response.status !== 200 || response.redirected ||
      response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "text/event-stream") {
    await response.body?.cancel().catch(() => undefined);
    throw invalid();
  }
  return new Response(response.body.pipeThrough(validated()), {
    headers: { "content-type": "text/event-stream; charset=utf-8" },
  });
};
