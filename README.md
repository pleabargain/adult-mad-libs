# Adults Only Mad Libs — Improv Edition

An adult Mad Libs game for one or more people reading out loud. It is built with
[Blood](https://github.com/anomalyco/blood) and runs in the browser as WebAssembly. It is a static
site hosted on GitHub Pages.

**Live site:** https://pleabargain.github.io/adult-mad-libs/

## How to play

1. Pick a scene, or press **Surprise me** for a random scene. Press **New prompts** to get a new
   set of improv prompts for the same scene.
2. Each blank is an improv situation. Answer with the first thing in your head.
3. Press **Fill in the blanks**. Your words appear in **bold** inside the story.
4. Press **Read aloud**, or read it yourself with a straight face.
5. **Save story** keeps it in this browser. **Download .txt** saves a file. The share buttons post to
   X, Facebook, Telegram, or your messages app. **More…** opens the device share sheet when the
   browser has one.
6. Use **A−** and **A+** at the top to change the text size. The page remembers your choice.

There are 10 stories. Every story asks for:

- a phrase used to express angry surprise,
- a phrase for food that is too hot,
- a phrase for food that is too cold,
- and seven more improv-situation blanks (nouns, sounds, names, and other odd things).

Each blank also has several prompt variants in the engine. When a scene loads or the prompts are
reshuffled, the engine picks one variant per blank from a seed, so the prompts change between
rounds.

## How it works

| File | Part |
| --- | --- |
| `madlibs.blood` | The engine: 10 story titles, improv prompts with variants, story templates, seed picker, blank filling, HTML escaping, bold markup. Has 7 native tests. |
| `madlibs.wasm` | The built engine. About 80 KB. Exports `ml_count`, `ml_meta`, `ml_prompts`, `ml_fill`, `ml_pick`. No host imports. |
| `index.html`, `style.css`, `app.js` | The page: input form, text size control, read-aloud, saving in `localStorage`, `.txt` download, share links (X, Facebook, Telegram, SMS, device share). |
| `tools/smoke.mjs` | Node check that loads `madlibs.wasm` and calls every export. |
| `package.blood` | Blood package file. `ffi.symbols` lists the `ml_*` exports. |

The page calls `blood_alloc` to get a buffer in WebAssembly memory, passes the answers as UTF-8
with a newline between each one, and reads the returned text back. The engine escapes `& < > " '`
before it adds `<strong>` tags, so HTML typed into a blank shows as text, not markup.

`ml_meta` returns the default prompt for each blank. `ml_prompts(idx, seed, out)` returns the same
title and blank count, with a seed-chosen variant for each prompt. The page picks a fresh random
seed when you load a scene, press **Surprise me**, or press **New prompts**.

## Layout and text size

The layout uses relative units and fluid grids, so the page fits narrow screens without sideways
scrolling:

- prompt cards stack in one column on phones, and long words wrap inside the story and labels,
- buttons stretch across the panel on small screens,
- the base text size is set on the page root, and **A−** / **A+** change it from 14 px to 26 px.
  The choice is stored in `localStorage` under `adult-madlibs-fontsize-v1`.

## Rebuild

Needs Blood 0.0.28 or newer, Clang 16+ with the wasm32 target, `wasm-ld`, and Node 18+ for the smoke check.

```sh
blood check
blood test
blood lint
blood build madlibs --target wasm32-unknown-unknown --emit cdylib -o madlibs.wasm
node tools/smoke.mjs madlibs.wasm
```

Local preview: `python3 -m http.server 8080`, then open http://localhost:8080/.

## GitHub Pages

`.github/workflows/pages.yml` builds and deploys the site on every push to `main`. The workflow
installs Clang, `wasm-ld` and Blood, runs `blood check`, `blood test` and `blood lint`, builds
`dist/madlibs.wasm`, runs `node tools/smoke.mjs dist/madlibs.wasm`, then publishes `dist/` to GitHub
Pages with `actions/deploy-pages`. All asset paths are relative, so the site works in a project
subpath such as `/adult-mad-libs/`.

## Small language models: what was checked

The request asked to check for a small language model that can be embedded in the WebAssembly app to
generate the story text. The check found these options (as of December 2026):

| Model / project | Size | Runtime | Fit for this game |
| --- | --- | --- | --- |
| [TinyLM](https://github.com/jateenyadav/tiny-lm) (5.8M params) | ~7 MB int8 | Transformers.js / ONNX on WASM | Trained on TinyStories for children. Cannot follow adult Mad Libs prompts. |
| [eeny](https://huggingface.co/sprapp/eeny-tinystories-999k) | 1.76 MB int8 | own browser WASM engine | Children's story model. No instruction following. |
| [SmolLM2-135M-Instruct](https://huggingface.co/HuggingFaceTB/SmolLM2-135M-Instruct) | ~131 MB (uint8 WASM) | Transformers.js on WASM | Smallest useful instruct model that runs on CPU WebAssembly. First load is heavy for a static page, and short adult jokes are often weak. |
| Qwen3-0.6B | ~618 MB (q8 WASM) | Transformers.js on WASM | Too large for a fast static page. |

The small models that fit in a few megabytes were trained on children's stories and cannot generate
adult Mad Libs. The instruct models that can follow prompts start around 130 MB. For that reason this
site does not download a model. The story text is generated inside `madlibs.wasm` in Blood: each story
is a template with improv prompts, and the answers are placed into it and wrapped in `<strong>`.
That runs offline, loads in one small file, and gives exact control over the bold words.

If a model is added later, the clean place is the `app.js` `engine.fill` call: keep the Blood fill for
the bold answers, and use a model only to add an optional opening or closing line.
