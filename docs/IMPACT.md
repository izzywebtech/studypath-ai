# Impact thesis & pilot plan

*This is the part of the submission judges weigh most under "AI for Social Impact". The numbers below are placeholders to be replaced with your real pilot data. Do not publish figures you have not measured.*

## 1. Who we serve

Undergraduate students at Nigerian (and wider African) universities who:

- study with limited data and shared devices,
- have large classes, little one-to-one academic guidance and limited library access,
- need to show evidence of self-directed learning to lecturers and employers.

## 2. The problem, stated measurably

| Gap | How we will measure it |
|---|---|
| Students do not know what to study first | Pre-pilot survey: "I know what to study first for this course" (1-5) |
| Self-study is unstructured and hard to evidence | Share of students with any verifiable record of self-study |
| Generic AI invents sources | Audit: % of recommended links that resolve and match the title |

## 3. Pilot design (2 to 4 weeks, 20 to 50 students)

1. **Recruit** students from one department (e.g. Library & Information Science) and one other. Get verbal consent and explain that chats are stored; show them *Delete my account*.
2. **Baseline survey** (5 minutes): confidence about starting a topic, weekly self-study hours, current tools.
3. **Use**: each student picks one real course topic and works with StudyPath for two weeks.
4. **Outcome measures**
   - Quiz pass rate and number of attempts per topic (from the database)
   - Certificates issued and verified
   - Link audit: sample 50 recommended sources, count how many resolve and are relevant
   - Post-survey: repeat baseline questions plus "Would you keep using it?" and open comments
5. **Report** honestly, including what did *not* work.

Useful queries (run on the SQLite file, remove personal data before sharing):

```sql
SELECT COUNT(*) AS students FROM users;
SELECT COUNT(*) AS quizzes, SUM(score * 100.0 / json_array_length(questions) >= 70) AS passed FROM quizzes WHERE submitted = 1;
SELECT COUNT(*) AS certificates FROM certificates;
SELECT AVG(n) FROM (SELECT COUNT(*) n FROM messages m JOIN chats c ON c.id = m.chat_id WHERE m.role='user' GROUP BY c.user_id);
```

## 4. Why open source matters here

- A university can host its own copy for the price of a small server.
- The curriculum dataset (course codes → topics → vetted resources) becomes a public good that librarians and lecturers can improve.
- Anyone can audit how student data and AI answers are handled.

## 5. Responsible AI statement (copy into your submission)

- AI replies are labelled as fallible; certificates are labelled as proof of learning, not accredited credentials.
- Resource links come from live public APIs and a fixed allow-list, never from the model's memory.
- Quiz answer keys never leave the server before submission; the model never grades its own work.
- Students can delete their account, chats and certificates at any time.
- Data is minimal (name, email, level, chats). No tracking or ads.

## 6. Pitch outline (3 minutes)

1. **Hook (20 s)**: a student with a course code and no idea where to start.
2. **Problem (30 s)**: information overload, invented AI sources, no proof of learning.
3. **Demo (80 s)**: sign up → chat → verified sources → graded quiz → certificate → open the verify link on a phone.
4. **Impact (30 s)**: pilot numbers and one student quote.
5. **Open source and next step (20 s)**: self-hostable by any campus; call for contributors.
