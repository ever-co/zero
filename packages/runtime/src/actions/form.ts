/** 058 FR-008. Strict decoding for a host-declared scalar HTML form. */
const name = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

/** Call after checking the route, method, origin, content type and raw body length. */
export function parseActionForm<const N extends string>(
  body: Uint8Array, fields: readonly N[],
): Readonly<Record<N, string>> | undefined {
  if (!body.length || body.length > 32_768 || !fields.length || fields.length > 32 ||
      fields.some(key => !name.test(key)) || new Set(fields).size !== fields.length) return;
  if (body.some(byte => byte < 33 || byte > 126)) return;
  const pairs = new TextDecoder().decode(body).split("&", fields.length + 1);
  if (pairs.length !== fields.length) return;
  const values = Object.create(null) as Record<string, string>;
  try {
    for (const pair of pairs) {
      const split = pair.indexOf("=");
      if (split <= 0) return;
      const key = decodeURIComponent(pair.slice(0, split).replaceAll("+", " "));
      if (!fields.includes(key as N) || Object.hasOwn(values, key)) return;
      const value = decodeURIComponent(pair.slice(split + 1).replaceAll("+", " "));
      if (value.includes("\0")) return;
      values[key] = value;
    }
  } catch { return; }
  return Object.freeze(values);
}
