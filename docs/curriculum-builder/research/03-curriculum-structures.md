# 03 — How existing curricula are structured

Research for ticket 03 (curriculum builder). 13 real curricula opened and read in this session: 4 local folders the owner already allows, 9 web sources. Evidence below is per sample; the "Answer" section is the summary the design needs.

**Path note.** The ticket asks for this file at `.scratch/wayfinder/curriculum-builder/research/03-curriculum-structures.md`. This session's sandbox denies every write outside `.scratch/reports/` (both `write` and `mkdir` were refused), so the file is here. Move it into `research/` to match the ticket.

## Answer

**1. Every sample is a list of named units, and that is the only structure all 13 share.** The list is a table of contents, a sidebar, a folder of files, a numbered calendar, or a graph of nodes. A builder can always get "the units, in the source's own names and order".

**2. Order is usually stated; prerequisites almost never are.** 12 of 13 state some order (numbers, a sidebar, "read it front to back", a lecture calendar, or a graph). None states prerequisites *between individual units*. Three state one prerequisite for the whole thing (Rust: "you've written code in another programming language"; MIT 18.06: "Multivariable Calculus (18.02)"; OpenStax: chapters 1–2 are a prerequisite for functions in chapter 3). The rest are silent, so a builder must infer prerequisites from content, or ask the learner.

**3. Outcomes per unit are the exception, not the rule.** Three of 13 give per-unit outcomes: OpenStax ("Learning Objectives: In this section, you will…" at the head of every section), MDN ("Learning outcomes:" bullets under each numbered sub-section), Deutsche Welle ("Here you will learn: how to greet other people…" per episode). MIT 18.06 states 10 goals for the whole course, not per session. Every interview-prep repository states none.

**4. A level is stated by 6 of 13, in six incompatible vocabularies.** "Beginner's level" (MDN), "Intermediate level — some related experience required" (Coursera), "an introductory book about Rust… assumes you've written code in another language" (Rust), "a typical introductory algebra course" (OpenStax), CEFR "A1" (Deutsche Welle), "Level I/II/III" (CFA). None uses a seniority word like "senior", and none attaches a level to a unit. The two places "senior" appears at all are inside content: the SDE roadmap's repeated "**Senior-level reasoning:**" paragraph (a writing register, identical in every section) and Android's "Junior/Middle android developer" interview examples. **A builder cannot read a usable level off the source.** It has to infer one or ask.

**5. Exercises are common in books and courses, absent in reference material.** Five of 13 give work the learner does: OpenStax (68 numbered exercises in section 1.1 alone), MIT 18.06 (10 problem sets, 3 exams, final, with weights), MIT 21L.001 (three written assignments and an open-book final), Coursera (13 assignments), CFA (exams). A sixth, Deutsche Welle, probably does but I did not open its exercise sets. Four more are question-and-answer collections where the answer is already printed (Android, front-end handbook, SDE roadmap, system-design-primer) — useful as material, not as assessment. Three have no exercises at all (Rust book, MDN, roadmap.sh).

**6. Unit sizes span four orders of magnitude, and most units are bigger than one lesson.** Minutes: a Deutsche Welle episode. 30–60 minutes: an Android question (median 649 words), a Rust section (1,845–4,160 words), a median SDE topic file (425 words). 1–2 hours: an OpenStax section (~5,900 words including 68 exercises), an MIT lecture session. Half a day: a Coursera module (~4.4 h). 300 hours: a CFA level. Against a lesson of about 9 plan steps and 20 teaching cards, only the interview repositories' units sit at or below lesson size; books and course sites have to be cut, and course-site sessions have to be cut or merged.

**7. Pointing at one unit is solved by the locator the source already has, and the app already supports the three main kinds.** File path plus heading (local folders), URL plus heading or section number (web), page plus quote (PDF). `docs/spec.md:74` already describes exactly this: local text evidence as inclusive file line ranges, PDF evidence as a code-verified quote, and web evidence as a heading-scoped reference (`view: "sections", headings: [{heading: "Caching", occurrence: 1}]`). The gap is not citation mechanics; it is that a folder can contain a 613-page book and a 269-page book (both in the SDE roadmap) whose internal units are only discoverable by reading the PDF.

**8. Honest limit.** 13 samples, chosen by me, mostly free/open English sources that render without a login, four of them interview-prep repositories from the owner's own folders. This is not a random sample. Six are non-software subjects (math ×3, humanities ×1, language ×1, finance ×1); nine are outside software-interview preparation. A different sample (textbooks with teacher guides, professional syllabi, non-English sources) could shift points 3 and 4.

## Evidence

### 1. SDE Interview and Prep Roadmap — local folder, software interviews

Path `~/workspace/SDE-Interview-and-Prep-Roadmap` (listed in `allowed-folders.json`).

- **Form.** Git repository of Markdown opened as a folder: 83 non-git files, 47 `.md` (46 topic files plus `README.md`), 16 `.svg` progress bars, 3 `.py`, 2 PDFs.
- **Units.** Two levels at once. `README.md` (1,899 lines, 8,054 words) is the curriculum: 15 numbered domains (`### 1. Agentic AI…` at README.md:29 through `### 15. Version control System` at README.md:1829), each a collapsible `<details>` block of checkbox topics under sub-topic headings. README.md:13 counts **699 topics**. On disk, 46 topic files.
- **Unit size.** Very uneven: 242 words (`Databases/SQL Data Control Language (DCL)/REVOKE statement.md`) to 7,349 (`System Design/Microservices.md`); 82,149 words in total across 47 files; median 425 words across the 47 Markdown files, p25 296, p75 3,682. The ten `Agentic AI…/Agent Fundamentals and Decision-Making` files are 3,682–4,489 words each and share one template (same section headings, same repeated "Senior-level reasoning" paragraph — `…/Core agent loop….md:67, 79, 91, 103, 115`).
- **Stated order.** Domains are numbered 1–15 and README.md:1863 calls it a "Structured Learning Path", but the numbering groups topics; nothing says domain 4 follows domain 3.
- **Stated prerequisites.** None. The only ordering signal is a per-topic priority tag, README.md:19–27: `P0` essential / `P1` important / `P2` advanced, explicitly "interview-prep recommendations, not difficulty ratings".
- **Level / outcomes.** No level. The nearest is the "Interview Readiness Assessment" (README.md:1843–1859): six can-do statements ("I can explain the core idea without notes in 1–2 minutes", …) plus a 0–4 self-rating, applied to every topic rather than to a unit.
- **Exercises / assessment.** Per topic file: "Practice: whiteboard, coding, behavioral articulation" (`…/Core agent loop….md:253`) and 40 Q&A interview questions with answers (`:271–431`). Databases files end with "Possible interview questions (with answer guidance)" (`Databases/Joins/Inner joins.md:33`, `Databases/Joins/Overview.md:62`). Self-marked checklist, no graded work.
- **Pointing at one unit.** A file path. Topics with no file can only be named by their heading text inside README.md.
- **Extra.** `System Design/Resources/` holds two whole books as PDFs — 613 pages (`System Design Interview by Alex Xu.pdf`) and 269 pages (`Designing Data Intensive Applications by Martin Kleppmann.pdf`). A folder curriculum can contain books.

### 2. system-design-primer — local folder, software interviews

Path `~/workspace/system-design-primer`.

- **Form.** One repository whose curriculum is a single `README.md` (1,839 lines, **12,030 words**) plus a `solutions/` folder (9 system-design solutions, 6 object-oriented-design solutions) and images.
- **Units.** 29 `##` sections. The index at README.md:89–180 lists them with sub-topics (Database → RDBMS, NoSQL, SQL or NoSQL; Cache → client/CDN/web-server/database/application caching, cache-aside, write-through, …).
- **Unit size.** 12,030 / 29 ≈ 415 words on average, but wildly uneven: `## Database` runs README.md:808–1132 (324 lines), `## Security` runs :1560–1577 (17 lines).
- **Stated order.** Two partial orders. "System design topics: start here" (README.md:372–412) gives Step 1 (scalability video), Step 2 (scalability article), "Next steps" (trade-offs, then DNS/CDN/load balancers). The "Study guide" (README.md:182–218) gives a short/medium/long-timeline table of what to read and how many questions to work.
- **Stated prerequisites.** One entry condition — "New to system design?" (README.md:373) — and nothing per topic.
- **Level / outcomes.** No level per unit. README.md:198: "More experienced candidates are generally expected to know more about system design. Architects or team leads might be expected to know more than individual contributors."
- **Exercises / assessment.** Nine system-design interview questions with full solutions, six OOD questions with solutions, and a method section ("How to approach a system design interview question", README.md:218–287). No self-marking, no grading.
- **Pointing at one unit.** `##` heading plus a line range in one file; a solution is a file under `solutions/system_design/`.

### 3. Front End Interview Handbook — local folder, software interviews

Path `~/workspace/front-end-interview-handbook`.

- **Form.** A Docusaurus site inside a repo. The curriculum is `website/contents/*.md`; `questions/*.md` are 100-byte stubs (7 words) that point elsewhere.
- **Units.** 13 topic pages plus 36 per-company pages, ordered by `website/sidebars.js` (a `root` array with four categories: Coding interview, Quiz/trivia, System design, Interview questions 🔥).
- **Unit size.** 290 words (`behavioral.md`) to 9,989 (`javascript-questions.md`); 25,916 words across the 13 topic pages. Inside `javascript-questions.md` there are 55 `###` questions (≈180 words each), `css-questions.md` 32, `html-questions.md` 14 — so the real unit is a question, not a page.
- **Stated order.** Yes, and explicitly: `sidebars.js` fixes the reading order, and the site renders it as a sidebar.
- **Stated prerequisites.** None.
- **Level / outcomes.** None.
- **Exercises / assessment.** None to do: every question is followed by its answer (`website/contents/javascript-questions.md:19–31`). The `trivia` page answers the h5bp question list.
- **Pointing at one unit.** File path, or a `###` heading inside a file (each question is a stable heading).

### 4. Android-Interview-Questions — local folder, software interviews

Path `~/workspace/Android-Interview-Questions`.

- **Form.** One Markdown file per question, in 8 topic folders (`Android`, `Java`, `Kotlin`, `Rx`, `General`, `Testing`, `Patterns`, `Libraries`) plus `Coding Challenges` and `Test Assignments`.
- **Units.** 396 `.md` files; `README.md` claims 335 questions across the 8 categories (the file count is higher than the claimed question count).
- **Unit size.** Median 649 words, p25 396, p75 884, min 29 (`Java/Can a static method be overridden.md`), max 2,186 (`Android/What is ANR.md`); 268,094 words in total.
- **Stated order.** None. Categories only, and `README.md` lists them with counts.
- **Stated prerequisites.** None.
- **Level / outcomes.** No level on any question. `README.md` links three "Interview examples" on the project wiki — "Junior android developer", "Middle android developer (Rx stack)", "Middle android developer (Coroutines stack)" — so level is attached to sample interview scripts, not to questions.
- **Exercises / assessment.** Answers only, each with source links (`Android/What is ANR.md:1–20`), and a `## Links` footer (`Kotlin/Crossinline keyword.md`).
- **Pointing at one unit.** File path, unambiguously.

### 5. The Rust Programming Language — web book, software

`https://doc.rust-lang.org/book/`; table of contents from `https://raw.githubusercontent.com/rust-lang/book/main/src/SUMMARY.md`.

- **Form.** Online book (mdBook), one HTML page per section, source in a repo.
- **Units.** 21 chapters plus 7 appendices; 86 sub-entries in the summary. Chapters are concept chapters and project chapters (the introduction says so).
- **Unit size.** Sampled sections: `ch04-01-what-is-ownership.md` 4,160 words, `ch08-01-vectors.md` 1,845 words. A chapter is 2–6 sections.
- **Stated order.** Yes, in prose: "this book assumes that you're reading it in sequence from front to back. Later chapters build on concepts in earlier chapters" (`ch00-00-introduction.md`).
- **Stated prerequisites.** Yes, one for the whole book: "This book assumes that you've written code in another programming language, but it doesn't make any assumptions about which one… If you're entirely new to programming, you would be better served by reading a book that specifically provides an introduction to programming" (`ch00-00-introduction.md`).
- **Level / outcomes.** "an introductory book about Rust"; a "Who Rust Is For" section addresses teams, students, companies and open-source developers by role, not by knowledge level. No per-chapter outcomes.
- **Exercises / assessment.** None in the sections sampled (no occurrence of "exercise" in either). The book's index page advertises an interactive edition "featuring: quizzes, highlighting, visualizations" — I did not open that edition.
- **Pointing at one unit.** URL per section (`…/ch04-01-what-is-ownership.html`), i.e. a heading-scoped page.

### 6. MDN Curriculum — published web guide, software

`https://developer.mozilla.org/en-US/curriculum/`; module page `https://developer.mozilla.org/en-US/curriculum/core/semantic-html/`; about page `https://developer.mozilla.org/en-US/curriculum/about-curriculum/`.

- **Form.** Web curriculum, 20 modules in three groups: Getting started (2), Core (9), Extensions (9).
- **Units.** Module → numbered sub-sections. `core/semantic-html` has 2.1–2.9 (2.6 missing from the rendered headings), each with "Learning outcomes:" bullets and a "Resources:" list.
- **Unit size.** The semantic-html module is 14,198 characters (~2,300 words) across 8 sub-sections — but that is outcomes bullets and links, not prose. The curriculum teaches by pointing at other material.
- **Stated order.** Yes: numbered modules, numbered sub-sections.
- **Stated prerequisites.** None found: the word "prerequisite" does not occur in the module page I read, and the curriculum page states no entry requirement.
- **Level / outcomes.** Level: "Beginner's level" (curriculum page, "About the curriculum"). Outcomes: yes, per sub-section ("Learning outcomes: The need for a doctype…, The need to set the language…"). This is the clearest example of per-unit outcomes in the sample.
- **Exercises / assessment.** None. It recommends external courses (Scrimba, Codecademy).
- **Pointing at one unit.** URL plus numbered heading (`/curriculum/core/semantic-html/#2.1_basic_html_syntax`).

### 7. roadmap.sh frontend — roadmap site, software

`https://roadmap.sh/frontend`.

- **Form.** An interactive graph rendered on the page; the fetched text is role description plus a numbered skill list.
- **Units.** The text gives a 12-item list ("**1. Understanding the core technologies** … **12. TypeScript**") and links to per-topic pages (`/frontend/technologies`, `/frontend/developer-skills`).
- **Unit size.** Not measurable from the text: a node is a label, and the learning happens in linked pages.
- **Stated order.** Only as a graph, plus one sentence of prose: "The main skills required… are HTML, CSS, and JavaScript. The rest are also important, but without those three basic ones, you can't apply any of the others."
- **Stated prerequisites.** That one sentence, informally, for three nodes.
- **Level / outcomes.** None.
- **Exercises / assessment.** None; it links to `/questions/frontend`.
- **Pointing at one unit.** A node on the graph. The fetched text exposes no stable per-node URL, so a builder reading the page as text gets a flat list, not the graph.
- **Caveat.** I did not open the site's data files; the graph is client-rendered, and the repo's per-roadmap directory could not be listed (the GitHub listing returned the repository root only).

### 8. OpenStax College Algebra 2e — web book, mathematics

`https://openstax.org/books/college-algebra-2e/pages/preface`, `…/pages/1-introduction-to-prerequisites`, `…/pages/1-1-real-numbers-algebra-essentials`.

- **Form.** Web edition of a full-length textbook (also PDF and print).
- **Units.** 9 chapters (preface, "Coverage and Scope"), each with sections; chapter 1 has six (1.1–1.6).
- **Unit size.** Section 1.1 is ~5,900 words including worked examples and **68 numbered exercises** grouped under "For the following exercises…", "Technology" and "Extensions".
- **Stated order.** Yes, in the preface: "Chapters 1 and 2 provide both a review and foundation for study of functions that begins in Chapter 3"; chapters 3–6 are "The Algebraic Functions", 7–9 "Further Study".
- **Stated prerequisites.** One, at chapter level: "some institutions may find this material a prerequisite, other institutions have told us that they have a cohort that need the prerequisite skills built into the course" (chapters 1–2). Nothing per section.
- **Level / outcomes.** Level: "meets scope and sequence requirements for a typical introductory algebra course" (preface). Outcomes: **every section opens with "Learning Objectives — In this section, you will:"** and 3–5 bullets (1.1 has five).
- **Exercises / assessment.** Yes, per section (68 in 1.1), with answers available to instructors; no per-section self-check.
- **Pointing at one unit.** URL per section plus section number (`/pages/1-1-real-numbers-algebra-essentials`).

### 9. MIT OpenCourseWare 18.06 Linear Algebra — university course site, mathematics

`https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/`, `…/pages/syllabus/`, `…/pages/calendar/`.

- **Form.** Course site: syllabus, 40-session calendar, problem sets, exams, lecture videos.
- **Units.** 40 numbered sessions (three 1-hour lectures plus one recitation per week), plus 10 problem sets, three one-hour exams and a final.
- **Unit size.** One session = one 1-hour lecture plus assigned reading from Strang's *Introduction to Linear Algebra*.
- **Stated order.** Yes, explicitly: sessions 1–40 each name a topic; exams mark boundaries ("Exam 1: Chapters 1 to 3.4", "Exam 2: Chapters 1-5, 6.1-6.2, 8.2", "Exam 3: Chapters 1-8 (8.1, 2, 3, 5)").
- **Stated prerequisites.** Yes, one: "Prerequisites: Multivariable Calculus (18.02)" (syllabus).
- **Level / outcomes.** Level: not stated in words; the course number and the prerequisite imply undergraduate. Outcomes: 10 numbered course goals (syllabus, "Goals"), e.g. "Solving Ax = b … by elimination", "Eigenvalues and eigenvectors". No per-session outcomes.
- **Exercises / assessment.** Yes, and weighted: problem sets 15%, three one-hour exams 45%, final 40%; "The homeworks are essential in learning linear algebra."
- **Pointing at one unit.** Session number plus topic in the calendar, plus the textbook chapter range.

### 10. MIT OpenCourseWare 21L.001 Foundations of Western Culture — university course site, humanities

`https://ocw.mit.edu/courses/21l-001-foundations-of-western-culture-homer-to-dante-fall-2008/` and `…/pages/syllabus/`.

- **Form.** Course site with syllabus and assignments.
- **Units.** Two 1.5-hour sessions per week over a term (the syllabus gives the meeting pattern, not a session count); the unit is a class meeting plus a reading (Homer, Aeschylus, Virgil, Ovid, Dante, *Njáls saga*, *Beowulf*).
- **Unit size.** One class meeting plus a substantial reading — a book or a large part of one, i.e. hours of reading per session.
- **Stated order.** Chronological ("Homer to Dante"), stated in the course description.
- **Stated prerequisites.** None stated in the syllabus.
- **Level / outcomes.** No level and no per-session outcomes; a course description and a requirements list.
- **Exercises / assessment.** Yes, weighted: three two-page plot summaries (15%), a four-page close-reading exercise (first draft 5%, second 10%), an eight-page essay (first draft 10%, second 20%), and an open-book, open-note final exam; participation graded, with a stated absence policy.
- **Pointing at one unit.** Session/date plus the reading. **Caveat:** the calendar page failed to load ("too many redirects"), so I did not see the per-session reading list; I am inferring the session shape from the syllabus and description.

### 11. Deutsche Welle "Nicos Weg" A1 — language course site

`https://learngerman.dw.com/en/nicos-weg/c-36519789`, episode `https://learngerman.dw.com/en/hallo/l-37250531`, catalogue `https://learngerman.dw.com/en/overview`.

- **Form.** Video course, one page per episode, grouped in blocks of four.
- **Units.** 77 episode links on the course page, in blocks of four; each episode has a title, a topic and a grammar point ("Ich heiße Emma — Introducing yourself — Personal pronouns: ich, du").
- **Unit size.** One short video plus exercises — minutes, not hours.
- **Stated order.** Yes: block order, and the grammar points progress (personal pronouns → present-tense conjugation → definite/indefinite articles → subject word order).
- **Stated prerequisites.** None; the whole course is tagged A1.
- **Level / outcomes.** Level: CEFR **A1**, stated on the catalogue and the course card. Outcomes: yes, per episode — "**Here you will learn:** how to greet other people; to ask people how they're doing; to say how you feel; to distinguish between formal and informal greetings."
- **Exercises / assessment.** The episode page shows the video and objectives; I did not open the exercise sets, so I cannot confirm their form.
- **Pointing at one unit.** Episode URL (`/en/hallo/l-37250531`).

### 12. Coursera "Introduction to Mathematical Thinking" (Stanford) — course site, mathematics

`https://www.coursera.org/learn/mathematical-thinking`.

- **Form.** MOOC page: level, effort, module count, assessment count.
- **Units.** "There are 9 modules in this course".
- **Unit size.** "4 weeks at 10 hours a week" ≈ 40 hours total, so ~4.4 hours per module.
- **Stated order.** Modules are numbered; the page's module list is rendered client-side and was not in the fetched text, so I did not read the sequence.
- **Stated prerequisites.** Stated as level rather than as a topic: "**Intermediate level — Some related experience required**".
- **Level / outcomes.** Level: "Intermediate level" (a three-value Coursera scale). Outcomes: not in the fetched text.
- **Exercises / assessment.** "13 assignments".
- **Pointing at one unit.** Module — the page exposes modules but the fetched text did not give per-module anchors.

### 13. CFA Program — professional certification, finance

`https://www.cfainstitute.org/programs/cfa-program/curriculum`, `…/candidate-resources/level-i-exam`.

- **Form.** Program site: three levels, each with an exam and curriculum.
- **Units.** Three levels; Level I is 180 multiple-choice questions in two 135-minute sessions; each level also requires at least one "Practical Skills Module" of 10–20 hours.
- **Unit size.** "Successful candidates report spending over 300 hours on average preparing for each level."
- **Stated order.** Levels are named I, II, III and each has its own exam. I did **not** verify the rule that a candidate must pass one level before sitting the next.
- **Stated prerequisites.** Not verified on the pages I opened.
- **Level / outcomes.** Level: ordinal (Level I/II/III), with no skill descriptors on the page I read.
- **Exercises / assessment.** Exams (180 MCQs at Level I) plus the practical modules.
- **Pointing at one unit.** Level plus topic. I did not fetch the topic weights.

## Cross-cutting

| # | Source | Form | Units | Typical unit | Order stated | Prereqs stated | Outcomes per unit | Level stated | Exercises |
|---|---|---|---|---|---|---|---|---|---|
| 1 | SDE roadmap | local folder | 15 domains / 699 topics / 46 files | 425 words (median) | numbered groups | no | no | no | Q&A + self-checklist |
| 2 | system-design-primer | local folder | 29 sections | 415 words avg, 17–324 lines | start-here + study guide | no | no | vague prose | solutions to 15 questions |
| 3 | front-end handbook | local folder | 13 pages + 36 company pages | 180 words per question | sidebar | no | no | no | answers only |
| 4 | Android questions | local folder | 396 files | 649 words (median) | no | no | no | no (wiki examples) | answers only |
| 5 | Rust book | web book | 21 chapters / 86 sections | 1.8k–4.2k words | yes, explicit | one, whole book | no | "introductory" + prior coding | no |
| 6 | MDN Curriculum | web guide | 20 modules / numbered sub-sections | ~300 words of outcomes | yes, numbered | no | **yes** | "Beginner's level" | no |
| 7 | roadmap.sh | roadmap site | nodes on a graph | a label | graph only | informal, 3 nodes | no | no | no |
| 8 | OpenStax College Algebra | web book | 9 chapters / sections | ~5.9k words + 68 exercises | yes, by chapter group | chapter-level note | **yes** | "introductory" course | **yes** |
| 9 | MIT 18.06 | course site | 40 sessions | 1 h lecture + reading | yes, session numbers | one course prereq | course-level goals | not in words | **yes**, weighted |
| 10 | MIT 21L.001 | course site | 2 sessions/week | 1.5 h + a book | chronological | none | no | no | **yes**, weighted |
| 11 | DW Nicos Weg A1 | language course | 77 episodes | minutes | yes, blocks | none | **yes** | CEFR A1 | not verified |
| 12 | Coursera math thinking | course site | 9 modules | ~4.4 h | numbered | "some related experience" | not read | "Intermediate" | **yes**, 13 |
| 13 | CFA Program | certification | 3 levels | 300 h per level | levels | not verified | no | Level I/II/III | **yes**, exams |

### What a builder can rely on

1. **A named, enumerable unit list.** 13/13. Even the roadmap site's text reduces to a 12-item list.
2. **A locator per unit that the app can already cite.** 13/13, in one of three shapes: file path (+ heading or line range), URL (+ heading), PDF page + quote. `docs/spec.md:74` already defines all three.
3. **A reading order in the source's own sequence.** 12/13 (all but the Android repo; the roadmap site's order is a graph, not a sequence). It is safe to present the source's order as the recommended path, and unsafe to present it as a dependency order.
4. **Unit titles that are meaningful to a learner.** 13/13. Titles are the cheapest reliable signal for grouping and naming lessons.
5. **Exercises in books and course sites.** 5/13 give real work (one more, Deutsche Welle, unverified); when a source has them they are per section or per session, and can seed a lesson's checks.

### What the builder must infer

1. **Prerequisites between units.** 0/13 state them per unit. Three state one for the whole source. Any recommended path beyond the source's own order is the builder's inference.
2. **What a unit's outcome is.** 3/13 state it; for the other 10 the builder must derive it from the text.
3. **How big a lesson should be.** Nothing in any source is sized for a 9-step, 20-card lesson. The builder must cut.
4. **Target level.** 6/13 state something, in six vocabularies, none of them seniority-based, none per unit.
5. **Which units are optional or advanced.** Only the SDE roadmap has a priority tag (P0/P1/P2) and it explicitly is not difficulty.

### Unit size against one lesson

The app's single sessions have worked for goals like "algebra" at about 9 plan steps and 20 teaching cards, and failed for goals like "system design" (given in the ticket). Against that:

- **Smaller than a lesson:** Android question (median 649 words), DW episode (minutes), SDE topic file (median 425 words). Several units fit in one lesson; a builder that maps 1:1 wastes the lesson.
- **About a lesson:** a Rust section (1,845–4,160 words ≈ 30–60 minutes of reading), an MDN sub-section (outcomes only — the reading is elsewhere).
- **Bigger than a lesson:** an OpenStax section (~5,900 words + 68 exercises ≈ 1.5–2 hours), an MIT session (1 hour + reading), a Coursera module (~4.4 hours), a CFA level (300 hours), a 613-page book.
- **The failure mode matches the ticket's example.** "System design" is exactly the subject whose units are whole chapters of a 12,000-word README or a 613-page book, with no stated prerequisites and no outcomes; "algebra" is the subject whose units are 5,900-word sections with five stated objectives and 68 exercises. The sample suggests the difficulty is not subject matter but whether the source gives per-unit outcomes and a unit size near a lesson.

### Level

- Level exists as a **course property**, never as a unit property, in all six sources that state one.
- The vocabularies do not translate: CEFR A1, "Beginner's/Intermediate" (two different providers' scales), "introductory undergraduate", "Level I", a music grade. A builder that reads "Intermediate" from Coursera cannot map it to "senior".
- The only "senior" in the sample is a repeated content paragraph in the SDE roadmap ("**Senior-level reasoning:** Ask what changes if this component is wrong, slow, unavailable, stale, or malicious…", `…/Core agent loop….md:67` and 9 more times in that file), which is a writing register applied to every sub-section, not a level.
- Android's "Junior / Middle" labels attach to sample interview scripts on a wiki, not to questions.
- **Consequence for the open question:** a course cannot inherit a level from its source. Either the learner states the level, or the builder infers it from the source's own words ("introductory", "assumes you've written code before") and says so.

## Not checked

- The Book of Proof PDF (`https://www.people.vcu.edu/~rhammack/BookOfProof/Main.pdf`) did not yield extractable text; the tool returned a generated summary, which I did not use as evidence. No PDF book was read directly, so the PDF locator claim rests on the two PDFs' page counts and on `docs/spec.md:74`, not on reading a PDF's table of contents.
- MIT 21L.001's calendar (per-session readings) failed to load; the session shape is inferred from the syllabus.
- Coursera's module list and per-module objectives are client-rendered and were not in the fetched text.
- DW's exercise sets were not opened.
- CFA's prerequisites and pass-before-proceed rule were not verified; topic weights were not fetched.
- roadmap.sh's data model and per-node URLs were not verified; the GitHub directory listing returned the repository root, not the frontend roadmap folder.
- Hefferon's *Linear Algebra* (which states "Prerequisite: One semester of calculus" and "Each subsection has a wide range of exercises", `https://hefferon.net/linearalgebra/`) was opened but its HTML edition was not reachable, so it is not counted as a sample.
- Trinity College London piano grades (`https://www.trinitycollege.com/qualifications/music/grade-exams/piano`) were opened only at the overview: Initial to Grade 8, 42 pieces per grade. The per-grade exam structure and any prerequisites between grades were not read, so it is not counted as a sample.
- ABRSM, NCSBN, Open University and OpenLearn blocked automated access (403); Goethe-Institut likewise.
- No non-English source was sampled.
- I did not check whether any of these sources has a machine-readable index (JSON, EPUB, sitemap) that a builder could read instead of the rendered page.
