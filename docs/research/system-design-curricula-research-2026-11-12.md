# Premade curricula for system-design learning

Date: 2026-11-12. **Research only; no app, prompt, course or session changes.**

## Bottom line

**Yes: an existing curriculum is a credible starting route for the tutor, rather than asking it to invent the entire route from a small diagnostic.** The best-supported provisional interview backbone in this review is **Hello Interview’s current System Design Course**. Its published sequence explicitly connects foundations, reusable patterns, attempts, reviews and harder applications.

That is a judgment about observable instructional design and goal fit—not proof that it is the most effective course. We found no direct comparative outcomes study establishing a winner for senior/staff system-design preparation.

A practical shortlist:

| Role | Candidate | Reason and main limitation |
|---|---|---|
| **First interview-backbone candidate** | [Hello Interview: System Design Course](https://www.hellointerview.com/learn/courses/system-design) | Explicit foundations → pattern practice → synthesis sequence. Public worked cases connect requirements, design decisions and communication. Paid lessons and feedback were not fully evaluated. |
| **Broader text-first alternative** | [Educative: Grokking Modern System Design Interview](https://www.educative.io/courses/grokking-the-system-design-interview) | Detailed component-to-system syllabus with estimation, operations, integrated designs and assessments. Breadth is not a reason to complete every chapter; sample assumptions deserve scrutiny. |
| **Additional explanations/cases** | [ByteByteGo: System Design Interview](https://bytebytego.com/courses/system-design-interview) | Incremental, illustrated worked designs. The inspected evidence supports a handbook/case-bank role more strongly than an interleaved feedback curriculum. |
| **Free reference/scaffold** | [System Design Primer](https://raw.githubusercontent.com/donnemartin/system-design-primer/master/README.md) | Organized concepts, study advice and worked examples; openly licensed README. Not an assessed course or a source of calibrated personalized feedback. |
| **Broad systems-design foundations** | [MIT 6.1800, Spring 2025](https://web.mit.edu/6.1800/2025/wwwdocs/overview.shtml) | Strong design/critique/communication model with staged revision. A semester course, not a timed-interview curriculum; self-study omits staff, peers and live discussion. |
| **Targeted depth, not default backbone** | [MIT 6.5840, Spring 2026](https://pdos.csail.mit.edu/6.5840/general.html); [CMU 15-445/645, Fall 2024](https://15445.courses.cs.cmu.edu/fall2024/syllabus.html) | Distributed-systems implementation and DBMS internals respectively. Rigorous, substantial and narrower than the interview goal. |
| **Conceptual reference** | [DDIA, second edition](https://martin.kleppmann.com/2026/03/24/designing-data-intensive-applications-2e.html) | Officially published March 2026, by Kleppmann and Riccomini. Current full contents/preface were not accessible in this review; no detailed second-edition reading sequence is claimed. |

These are different resource types, not interchangeable competing courses. No recommendation here requires buying, ingesting or completing all of them.

## 1. What was investigated

Two task-scoped researchers inspected interview-focused products and foundational university/book resources. Both used OpenAI gpt-6.1-sol with high reasoning: separate investigations, **not independent model-family replication**. The coordinator examined the Primer, an empirical interview-preparation study, Hello’s public guidance/course navigation, and decisive source pages from the other investigations.

Selection considered:
- alignment with broad design performance rather than isolated mechanisms;
- explicit sequence and prerequisite assumptions;
- substantive learner work, feedback and revision;
- application to changed/unseen problems;
- realistic access, effort and authorized tutor use;
- the distinction between documented features and effectiveness claims.

Researchers read complete accessible samples: Hello’s Ticketmaster, Educative’s TinyURL, ByteByteGo’s scaling chapter, MIT’s design specification and Raft lab, and CMU’s buffer-pool project. The coordinator separately read the full Primer README and Twitter solution. Images, every linked source, all paid content and interactive feedback were **not** comprehensively inspected.

Detailed evidence, retrieval boundaries and additional URLs:
- `.scratch/reports/system-design-curricula-interview-focused.md`
- `.scratch/reports/system-design-curricula-foundations.md`
- `.scratch/reports/system-design-curricula-open-and-evidence.md`

Design Gurus’ official course page failed retrieval; it is **unassessed**, not judged inferior. “Grokking” must not conflate providers: Educative’s live course currently credits Fahim ul Haq and describes its own modernized offering.

## 2. Why Hello is the first candidate

This recommendation concerns the actual **ordered System Design Course**, not merely the independent “System Design in a Hurry” guide. Public course navigation reveals, for example:

- **Scaling reads:** Bitly first attempt → optional review → instruction/quiz → PostgreSQL/Redis → harder News Aggregator application.
- **Contention:** Ticketmaster first attempt → review → instruction/quiz → harder Online Auction application.
- Further patterns cover real-time updates, multi-step processes, blobs, long-running tasks and proximity, followed by a News Feed synthesis.

That supplies a concrete reference route broader than one diagnostic’s questions. The course lists videos, quizzes and Guided Practices; those vendor-listed features do not establish quality, completion time or outcomes.

The public [preparation guide](https://www.hellointerview.com/learn/system-design/in-a-hurry/how-to-prepare) recommends independent attempts before answer review, followed by spoken peer practice. The [Ticketmaster case](https://www.hellointerview.com/learn/system-design/problem-breakdowns/ticketmaster) works through prioritized requirements, entities/APIs, integrated design and trade-offs around reservations, payment and search. It includes user-facing simplifications rather than treating every problem as a distributed-consistency puzzle.

**Limits:** this is interview-scoped, not comprehensive production-architecture training. The case explicitly deprioritizes some security/compliance/deployment concerns. Its senior/staff descriptions are provider coaching, not official employer standards. The [practice platform](https://www.hellointerview.com/practice/overview) advertises rubric-based AI feedback; we did not test its scoring or establish that it can reliably judge readiness.

The important remaining access check is an authorized review of one complete paid pattern module and its actual feedback—not a purchase recommendation based on a landing page.

## 3. What the alternatives contribute

### Educative: breadth and explicit component designs

The live syllabus spans requirements/nonfunctional qualities, estimation, building blocks, integrated applications, operations/failures and newer AI-system examples. Its [structure lesson](https://www.educative.io/courses/grokking-the-system-design-interview/course-structure-for-modern-system-design) recommends the presented order while describing chapters as independent.

The researcher read the full public TinyURL lesson, including requirements, calculations, APIs, generation/storage design and assessment prompts. This establishes substantive instruction, not just a topic list. It does **not** establish the quality of the entire paid course or its interactive feedback.

The detailed interview report records a questionable workload-to-server-count transition in that sample. The coordinator has not independently reproduced that quantitative critique; it is not used as a decisive ranking criterion here. More generally, worked answers are examples to examine, not unquestionable answer keys.

### ByteByteGo and the Primer: valuable resources, incomplete feedback systems

ByteByteGo’s [public scaling chapter](https://bytebytego.com/courses/system-design-interview/scale-from-zero-to-millions-of-users) incrementally adds tiers, replication, caching/CDN, queues and sharding in response to bottlenecks. This is useful explanatory material. We did not establish a comparable embedded attempt–feedback–revision schedule from the inspected pages; that does not prove the wider product has none.

The Primer explicitly presents itself as an organized resource collection. Its [Twitter worked example](https://raw.githubusercontent.com/donnemartin/system-design-primer/master/solutions/system_design/twitter/README.md) covers scope, assumptions, APIs, data flows, fanout and bottlenecks. Its study advice adjusts breadth/depth to experience and available time.

Neither static reference demonstrates individualized assessment. Some Primer sections are unfinished and many linked architectures are historical. Openness/popularity does not certify factual accuracy, current production relevance or learning effectiveness.

### University courses: deeper foundations, not an automatic interview route

MIT 6.1800’s [project](https://web.mit.edu/6.1800/2025/wwwdocs/dp.shtml) progresses through preparation, preliminary report, presentation, final report and peer review. Its [rubric](https://web.mit.edu/6.1800/2025/wwwdocs/assignments/dpr_rubric.pdf) evaluates requirements/constraints, justified choices, metrics/estimates and clear presentation. This is an especially useful model of **design → justify → receive critique → revise**.

MIT 6.5840 demands implementation and explanation of distributed systems, with significant systems/programming prerequisites. CMU’s projects are cumulative and assume C++17; its public grading tests are incomplete. Those are meaningful implementation objectives, not shortcuts to interview fluency.

**Choosing only distributed-data or DBMS material could recreate the original narrowing problem in a more rigorous package.** These resources should serve identified needs, not replace the broad goal merely because they are technically deep.

## 4. What this suggests for our tutor—not an implementation decision

The useful combination is **a curriculum as a reference route, learner evidence as personalization, and demonstrated performance as a check**.

A possible curriculum packet would describe the intended outcome, broad module sequence, permitted readings/tasks and examples of satisfactory work. The diagnostic would inform entry point, pace and additional support. Unassessed abilities would remain unknown rather than being silently declared mastered or omitted because no question sampled them.

This differs from:
- dumping several books into context;
- requiring every source/topic to appear in the map;
- rigidly marching through a beginner course;
- treating one provider’s solution or level rubric as truth;
- assuming a broader map by itself fixes teaching.

The immediate lesson may still target a narrow weakness. The curriculum’s value is preserving a defensible connection between that lesson and the larger aim—not forcing maximum breadth into every session.

**This is a candidate approach, not a proven remedy.** Earlier source research found that our copied planning doctrine already requires goal-directed planning; adding a curriculum does not establish why the current run narrowed or whether the planner will use the route well. The prior [goal-directed planning research](goal-directed-planning-research-2026-11-12.md) remains applicable. No prompt/phase/tool change or planning trial is authorized by this report.

## 5. Access, rights and actual app capability

The coding/research session can browse the web; **the learning app currently cannot**. Its spec supports permitted local text/PDF reading, with web/background research still deferred (`docs/spec.md` §§3,6.5,12). Giving the app a URL is not equivalent to supplying readable course material.

A future bounded experiment could use an independently authored local outline and suitably licensed local material in an explicitly allowed folder. External reading can remain a human assignment. This requires separate scope/rights review; the research did not create or install that packet.

Public readability or a subscription does not establish bulk-ingestion, redistribution or automated-access permission. Paid export/access terms were not verified sufficiently to recommend copying whole courses. The Primer README declares CC BY 4.0; attribution and separate third-party rights still matter.

Course integrity also matters:
- [MIT 6.1800](https://web.mit.edu/6.1800/2025/wwwdocs/grades.shtml) forbids AI-generated assignment text.
- MIT 6.5840 warns about AI-written code and requires understanding/explanation.
- CMU requires the learner’s own work and restricts unauthorized solutions.

A tutor must not be represented as equivalent to instructors/teammates or as a means to outsource assessed work. No signups, purchases, authentication, paid access, downloads of course collections or private learner-data sharing were performed.

## 6. How strong is the effectiveness evidence?

**There is no demonstrated winner in this research.** The ranking is qualitative and bounded to inspectable resources.

The coordinator read the full seven-page [Kapoor/Gardner-McCune 2025 interview-preparation study](https://www.cise.ufl.edu/~kapoor/documents/research/papers/Retrospective_Interviews_ITiCSE2025_Kapoor%26Gardner-McCune.pdf). It concerns undergraduate DSA activities and retrospective self-report, not senior/staff system-design curricula. Its response rate, lack of control group and other acknowledged biases prevent using it to establish comparative course or hiring effects.

The foundational researcher read the full [MIT active-learning paper](https://people.csail.mit.edu/ghobadi/papers/active_learning_sigcomm_edu_2020.pdf). It reports engagement and observational course-score evidence for an earlier offering, not proof of current self-study or interview transfer.

Unknowns include learning gain, retention, transfer to unseen designs, self-study completion, personalized effort, feedback accuracy and employer-level calibration. Vendor testimonials, learner counts and success claims were not treated as independent evidence.

**Recommendation:** shortlist Hello’s route for an interview-oriented curriculum experiment; use MIT’s design/justification criteria and selected depth resources as references where appropriate. First establish lawful, inspectable materials and a suitable performance task. Do not commit to a paid ecosystem or change production planning on the strength of this qualitative review alone.

No application/source-code changes, model-planning trial, commit or push were made.
