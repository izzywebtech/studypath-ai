# FUTMxStore x StudyPath AI: one-page brief

## What StudyPath AI is (for the conversation)
A free web app (installable on phones) where anyone can learn a topic with an AI mentor: chat, paste code and get it checked by a real parser, get answers with web sources, fact-check any answer, take graded quizzes of 8 to 20 questions, get a deep course as a PDF, and earn a certificate that anyone can verify by link.

## Tech stack
- Server: Node.js 22, no third-party packages. Built-in HTTP server, SQLite database, scrypt password hashing.
- AI: Google Gemma for chat, Gemini with Google Search for live research and fact-checking, Gemini for voice transcription.
- Front end: plain JavaScript, installable web app (PWA). No framework.
- Hosting: Render, with an encrypted database backup to a private GitHub repo.

## What each side does best
- FUTMxStore + Aboki: the repository. Finding the right past question or material fast, from a community that contributes.
- StudyPath: after you find the material, learn it, practise it, get quizzed, and prove it.

## What to propose (small steps, no commitment)
1. **Links both ways.** StudyPath turns a course code like FUTM-LIS122 into a link to its FUTMxStore page. Aboki suggests StudyPath for "teach me this and test me". Needs only an agreed URL pattern.
2. **Search feed (later).** A read-only search endpoint on FUTMxStore. StudyPath would show matching materials as source cards that link back to FUTMxStore, with credit.
3. **Contribute back.** After a learner passes a quiz, StudyPath links to "upload your notes to FUTMxStore".

## What you need from him
- A yes to step 1 and the URL pattern for courses and search pages.
- If he agrees to step 2: a rate-limited read-only endpoint, how he wants credit shown, and his rules on reusing uploads (copyright stays with uploaders and lecturers).
- A named contact for problems.

## What he gets from you
- Traffic back to FUTMxStore from every link.
- A learning and certification layer for his users without building one.
- Open communication: you can share usage numbers if he wants them.

## How to open the conversation (60 seconds)
"I built StudyPath, an AI tutor that teaches, checks code, quizzes you and issues verifiable certificates. Aboki is great at finding material from FUTMxStore. I'd like our apps to link to each other: course codes in mine open your pages, and Aboki points people to mine when they want to learn the material. No code from you at first, just agreeing on links. Can I show you on my phone?"
