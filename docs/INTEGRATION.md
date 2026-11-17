# Working with FUTMxStore and Aboki AI

FUTMxStore is a community repository of past questions and course materials. Aboki AI answers from it.
StudyPath teaches, checks code and facts, and issues verifiable certificates. They solve different halves of the same problem: **where to find material** and **how to learn and prove it**.

## Proposed integration (needs agreement with the FUTMxStore team)

1. **Resource source.** If FUTMxStore exposes a read-only search endpoint (for example `GET /api/search?q=FUTM-LIS122`), StudyPath adds it as one more grounded source next to Wikipedia and OpenAlex. Results appear as "checked source" cards that link to the FUTMxStore page. Add a function in `server/grounding.js` that returns `{ kind, title, meta, url }`.
2. **Deep links.** Course codes in a StudyPath chat link to the matching FUTMxStore filter page. No API needed, only a URL pattern.
3. **Contribute back.** After a learner passes a quiz, offer "Upload your notes to FUTMxStore" as a link.
4. **Aboki handoff.** Aboki answers "where is the past question"; StudyPath takes over for "teach me this and test me". Either app links to the other with the course code in the URL.
5. **Shared sign-in (later).** Only if both teams agree on OAuth/OIDC; not needed for 1-4.

## What we need from them
- Permission and a stable, rate-limited search endpoint or a data export.
- Their terms for reusing uploaded materials (copyright belongs to the uploaders and lecturers).
- A named contact. Nothing here is built against FUTMxStore until they say yes.

## How the two products divide the work
Aboki AI answers "where is it": it retrieves past questions and materials from the FUTMxStore repository.
StudyPath answers "help me learn it": explains, checks code, flags doubtful facts, quizzes, and issues a verifiable certificate.
Both can chat, but the value of each is different. Keep it that way: Aboki stays the retrieval specialist, StudyPath the teaching and proof layer.

Step 1 (no engineering): each app links to the other, passing the course code in the URL.
Step 2 (small engineering): StudyPath calls a FUTMxStore search endpoint and shows results as source cards.
Step 3 (optional): Aboki sends a learner to StudyPath with the chosen material as context, and StudyPath returns a completion record.
