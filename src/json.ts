/**
 * Cliniko ids are 64-bit integers ("507944033264337974"), above JavaScript's
 * safe integer limit. The API sends them as strings, but older payloads and
 * some fields have used bare numbers. JSON.parse would silently round those.
 * parseJson turns any integer literal too big to be exact into a string
 * before parsing, and leaves everything else (including text inside
 * strings) alone.
 */
export function parseJson<T = unknown>(text: string): T {
  return JSON.parse(quoteBigInts(text)) as T;
}

export function quoteBigInts(text: string): string {
  let out = "";
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i]!;
    if (c === '"') {
      // copy the whole string literal, honouring escapes
      let j = i + 1;
      while (j < n && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === "-" || (c >= "0" && c <= "9")) {
      let j = i + 1;
      while (j < n && /[0-9.eE+-]/.test(text[j]!)) j++;
      const lit = text.slice(i, j);
      if (/^-?\d+$/.test(lit) && !Number.isSafeInteger(Number(lit))) out += `"${lit}"`;
      else out += lit;
      i = j;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}
