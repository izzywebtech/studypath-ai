# Contributing to StudyPath by Izzy

Thanks for helping students learn better. This project is deliberately small: **no build step and no runtime dependencies**. Please keep it that way unless a dependency clearly earns its place.

## Setup

```bash
git clone https://github.com/izzywebtech/studypath-ai.git
cd studypath-ai
npm test        # needs Node 22.13+
npm run dev     # auto-restarts; runs in demo mode without GEMMA_API_KEY
```

## Ground rules

- **Tests**: new server behaviour needs a test in `test/`. Gemma and the grounding APIs are injected, so tests never touch the network.
- **Safety**: model output is untrusted. Never insert it into the DOM except through `renderMarkdown` (which escapes first) or `textContent`.
- **CSP**: no inline scripts, inline event handlers or `style=""` attributes in markup. Setting `element.style` from JS is fine.
- **Honesty**: do not add UI that implies certificates are accredited, or that AI answers are guaranteed correct.
- **Privacy**: collect the minimum. Anything new that stores personal data needs a delete path.
- **Low bandwidth matters**: avoid heavy assets, web fonts and large libraries.

## Good first issues

- Translate UI strings (start with Hausa, Yoruba, Igbo, Pidgin)
- Add more trusted free platforms to `TRUSTED_PLATFORMS` in `server/prompt.js` (stable home pages only)
- Improve the markdown renderer's edge cases (with tests)
- Add flashcards from a chat
- Add a curriculum JSON format for course codes and a loader

## Pull requests

Keep PRs focused, describe the user-facing change, and make sure `npm test` passes.
