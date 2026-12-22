// T-31 checks raw byte length and decodes UTF-8 strictly before passing text.
export const MAX_TRANSFER_BYTES = 1_048_576;
const maxDepth = 5;

export function fitsUtf8(text: string): boolean {
  if (text.length > MAX_TRANSFER_BYTES) return false;
  let bytes = 0;
  for (const char of text) {
    const unit = char.charCodeAt(0);
    if (char.length === 1 && unit >= 0xd800 && unit <= 0xdfff) return false;
    bytes += char.length === 2 ? 4 : unit < 0x80 ? 1 : unit < 0x800 ? 2 : 3;
    if (bytes > MAX_TRANSFER_BYTES) return false;
  }
  return true;
}

// JSON numbers such as 1.00000000000000001 round to 1 in JavaScript.
// Exact representations of 1 have just one nonzero digit in the mantissa,
// including equivalent decimal and exponent forms (1.0, 10e-1).
function roundsToV1(text: string, start: number): boolean {
  const token = /^[ \t\r\n]*([0-9.eE+-]+)/.exec(text.slice(start))?.[1];
  if (!token || Number(token) !== 1) return false;
  const mantissa = token.replace(/[eE].*$/, "").replace(".", "");
  return !/^0*10*$/.test(mantissa);
}

// JSON.parse alone loses duplicate properties. Scan containers and quoted
// tokens first, leaving the full grammar (including escapes) to JSON.parse.
export function parseTransferText(text: string): unknown {
  if (typeof text !== "string" || !fitsUtf8(text)) return null;
  const stack: (Set<string> | null)[] = [];
  try {
    for (let i = 0; i < text.length; i++) {
      const token = text[i];
      if (token === "{" || token === "[") {
        if (stack.length === maxDepth) return null;
        stack.push(token === "{" ? new Set() : null);
      } else if (token === "}" || token === "]") {
        if (!stack.length || (stack.pop() === null) !== (token === "]")) return null;
      } else if (token === '"') {
        const start = i;
        while (++i < text.length && text[i] !== '"') {
          if (text[i] === "\\") i++;
        }
        if (i >= text.length) return null;
        const keys = stack.at(-1);
        if (!keys) continue;
        let after = i + 1;
        while (after < text.length && /[ \t\n\r]/.test(text.charAt(after))) after++;
        if (text[after] !== ":") continue;
        const key: unknown = JSON.parse(text.slice(start, i + 1));
        if (typeof key !== "string" || keys.has(key)) return null;
        if (stack.length === 1 && key === "formatVersion" && roundsToV1(text, after + 1)) return null;
        keys.add(key);
      }
    }
    return stack.length === 0 ? JSON.parse(text) : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}
