// Loads madlibs.wasm in Node and calls every export, like the page does.
import { readFile } from "node:fs/promises";

const wasmPath = process.argv[2] || new URL("../madlibs.wasm", import.meta.url);
const bytes = await readFile(wasmPath);
const { instance } = await WebAssembly.instantiate(bytes, {});
const w = instance.exports;

if (WebAssembly.Module.imports(new WebAssembly.Module(bytes)).length !== 0) {
  throw new Error("wasm module must have no host imports");
}

function callString(fn) {
  let cap = 4096;
  for (let tries = 0; tries < 6; tries++) {
    const ptr = w.blood_alloc(cap, 16) >>> 0;
    if (!ptr) throw new Error("out of memory");
    const n = fn(ptr, cap) >>> 0;
    const out = new TextDecoder().decode(new Uint8Array(w.memory.buffer, ptr, Math.min(n, cap)));
    w.blood_free(ptr, cap);
    if (n <= cap) return out;
    cap = n;
  }
  throw new Error("buffer did not grow enough");
}

const count = w.ml_count() >>> 0;
console.log("stories:", count);
if (count < 10) throw new Error(`expected 10 or more stories, got ${count}`);
const answers = Array.from({ length: 10 }, (_, i) => `answer ${i} & <tag>`).join("\n");

for (let i = 0; i < count; i++) {
  const meta = callString((p, c) => w.ml_meta(i, p, c));
  const [title, ...prompts] = meta.split("\n").filter(Boolean);
  if (prompts.length !== 10) throw new Error(`story ${i} has ${prompts.length} prompts`);
  if (meta.includes(" | ")) throw new Error(`story ${i} meta leaked prompt variants`);

  // Randomized prompts: every line is one variant, and seeds give different prompt sets.
  const seen = new Set();
  for (const seed of [1, 2, 3, 4, 5, 99, 4242]) {
    const text = callString((p, c) => w.ml_prompts(i, seed, p, c));
    const [rTitle, ...rPrompts] = text.split("\n").filter(Boolean);
    if (rTitle !== title) throw new Error(`story ${i} title mismatch in prompts`);
    if (rPrompts.length !== 10) throw new Error(`story ${i} randomized prompts: ${rPrompts.length}`);
    if (text.includes(" | ")) throw new Error(`story ${i} randomized prompt leaked variants`);
    seen.add(rPrompts.join("\n"));
  }
  if (seen.size < 2) throw new Error(`story ${i} prompts did not vary across seeds`);

  const html = callString((p, c) => w.ml_fill(i, ...withText(answers), p, c, 1));
  const plain = callString((p, c) => w.ml_fill(i, ...withText(answers), p, c, 0));
  if (/\{\d+\}/.test(html)) throw new Error(`story ${i} left a placeholder`);
  if (!html.includes("<strong>answer 0 &amp; &lt;tag&gt;</strong>")) throw new Error("bold or escape failed");
  if (plain.includes("<strong>")) throw new Error("plain text has html");
  console.log(`${i}: ${title} (${prompts.length} prompts, ${html.length} chars, ${seen.size} prompt sets)`);
}

// ml_fill takes (idx, ptr, len, out_ptr, out_len, html); reorders the helper args for that call shape.
function withText(text) {
  const enc = new TextEncoder().encode(text);
  const ptr = w.blood_alloc(enc.length, 16) >>> 0;
  new Uint8Array(w.memory.buffer, ptr, enc.length).set(enc);
  return [ptr, enc.length];
}

if ((w.ml_pick(7) >>> 0) >= count) throw new Error("pick out of range");
if ((w.ml_prompts(999, 1, w.blood_alloc(16, 16), 16) >>> 0) !== 0) throw new Error("bad index should return 0");
console.log("pick(7):", w.ml_pick(7) >>> 0);
console.log("smoke ok");
