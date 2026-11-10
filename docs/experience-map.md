# Approved end-goal experience map

Status: owner-confirmed goal-first revision, 2026-11-05 (`decisions.md` §10). This supersedes the earlier lab-first new-session journey. The bounded implementation and verification status is in `goal-first-learning-plan.md`. The selected-lab probe flow was removed on 2026-11-10 (`decisions.md` §21). This is a lightweight journey and screen map, not an implementation commitment or a claim of current capability. Product context and the first milestone's constraints live in `../PRODUCT.md`.

## Journey

```text
Open app
  ├─ Resume existing learning
  └─ Start from “What do you want to learn?”
               │
       Clarify learning goal
               ↓
     Probe current understanding
               ↓
      Review starting point
               ↓
  Propose a learning route, including
       a suitable lab when useful
               ↓
         Approve plan
               ↓
             Teach
               ↓
             Build ───────→ External editor
               ↑                   │
               └── Discuss work ←──┘
               ↓
       Predict, then measure ──→ External terminal
               ↑                         │
               └── Discuss results ←─────┘
               ↓
          Review the lab
               │
       Later: practice / drills
```

This is the conceptual journey, not a new set of rigid phases. Goal clarification, probing and lab fit can inform each other; the approved bounded slice associates at most one lab through an explicit native Use this lab action, never by parsing tutor prose (`decisions.md` §12). A learner may bring a specific lab, but need not select one to begin. Teach, build and measure form a learning loop, not rigid chapters. A result may call for an explanation or another code change before continuing.

| Stage | Learner experience | Outcome |
|---|---|---|
| Resume or start | Return to saved learning, or state what you want to learn. | Continuity or a learner-authored starting aim; no required lab choice. |
| Clarify goal | Establish the desired understanding and investigate current understanding. The tutor helps assess a suitable route and lab rather than requiring the learner to solve that logistics first. | Agreed target; proposed route and lab fit, with no course changes without approval. |
| Probe | Answer one question at a time within the conversation. Answer or skip a pending question before ordinary discussion. | Saved questions and answers informing an assessment. |
| Review starting point | Review strengths, gaps, misconceptions and a suggested starting point. | Saved conclusion, not a silent transition into teaching. |
| Approve plan — later | Review the proposed route, any recommended lab, and why topics were included or skipped; approve or discuss changes. | Agreed plan available for orientation without dominating the lesson. |
| Teach — later | Predict, work through one reasoning step, check understanding and repair misses. | Evidence of understanding and a next step. |
| Build — later | Understand the task, who writes what and what to bring back; work in the editor and return for discussion. | Work connected to the idea being learned. |
| Measure — later | Record a prediction, confidence and reasoning; run externally; explain the result and apply the idea to a new case. | Measurements connected to reasoning. |
| Review — later | Discuss what the lab demonstrated, remaining uncertainty and what comes next; approve proposed format notes. | Useful stopping point and next destination. |

Practice and drills are future destinations only. Their entry points and internals remain open.

## Two main surfaces

### Learning entry

Make saved learning easy to resume. A new session starts from the learner's goal; choosing a lab is not a mandatory first action. Do not turn this into a course dashboard or assume the learner already knows which activity will help. Exact controls and layout are not yet designed. Polish pass (decisions §14, 2026-11-07): with saved learning, Resume comes first and is the prominent action; the goal field follows (DESIGN.md "Entry").

Premium pass: with no saved learning at all, the entry itself briefly introduces
goal → questions → a plan the learner approves → teaching, then points to typing
a goal. The capability line and closed “How the tutor works” disclosure remain.
The introduction stays the same after Send while a fresh start is in progress.
Only when there is no saved learning or current session does the
saved-learning area explain that conversations will appear there; unavailable
records retain their warning instead of being treated as first use.
An empty lab chooser explains that learning can continue without a lab and how
to make a lab available. Settings with no allowed folders points to Add Folder…
and makes clear that no learner-file access has been granted.

### Learning session

A readable central column holds conversation and question cards together, with a quiet composer and secondary session controls. The learning goal, current activity and next action remain understandable; lab identity becomes relevant when a lab is chosen.

Assessment, plan approval and eventual review are meaningful moments within the same session, not separate phase screens. Earlier completed messages, questions and submitted answers remain available as the session advances.

Supporting views cover connection/sign-in when required, lab context, saved history and later the plan. Sheet, sidebar and other presentation choices remain open until detailed layout work.

## External-work transitions

Before leaving the app, the learner should know:

- What am I doing, and why?
- Where do I do it?
- What should I bring back?

On return, the discussion establishes:

- What changed or was observed?
- What evidence does the tutor actually have?
- What should we discuss or do next?

Distinguish learner-supplied information from files or results the tutor actually accessed. The evidence-transfer mechanism remains open; this map does not authorize file tools or execution.

## Session states

Normal return, interrupted replies, uncertain submissions and provider failures belong within the session, not separate destinations. Their preservation and recovery requirements are recorded in `../PRODUCT.md`.

Passive entry/catalog and Settings loads show native progress only after half a
second, with no indicator for quick waits. Opening a saved session and restoring
a start use the same delay; entry progress overlays the reading inset so the
page stays still. Fresh starts and recovery use different wording, as do Settings
loads and updates. The existing session “Connecting…” behavior remains.
Tutor work and question preparation remain immediate action feedback after Send
or Answer. An idle empty conversation invites a first message; loading, tutor
work and recovery use their existing feedback without another reading-area status.

## Historical lab-scoped probe interaction flow

Historical approval for the selected-lab tracer, not the goal-first entry specification. Its lab start (item 1) and assessment-only ending were removed on 2026-11-10 (`decisions.md` §21). Its answer, confidence, recovery and reading-surface behavior still apply to goal-first learning unless explicitly revised. Previously confirmed after the interaction interview:

1. **Start:** show a short introduction with the lab goal, what the tutor can see and what the probe will produce; begin on explicit **Start probe**. This applies to new sessions, not resume.
2. **Reference:** expose the supplied spec through an on-demand **Lab context** control, not a permanently visible reference pane.
3. **Orientation:** show a quiet **Probe** label, without question counts, percentages or a topic checklist.
4. **Pending question:** answer or skip before ordinary discussion. Optional thinking accompanies answer submission. Ungraded questions are tutor-authored clarification/preferences, not a learner interruption channel that preserves the unanswered question.
5. **Confidence:** keep the existing multiple-choice default of 50% and stops at 0/30/50/70/90/100. Explicit slider interaction is not required. Free recall and “I don’t know” do not submit confidence.
6. **Completion:** save and display the assessment as a read-only endpoint for the first trial. Earlier conversation remains available. No assessment discussion or teacher turn is included in this milestone.
7. **Later continuation:** when planning is added, follow LearnHarness’s automatic continuation into planning and discussion, with plan confirmation before teaching. Reading the assessment is not a new mandatory assessment-approval gate.

### Reference and adaptation boundaries

LearnHarness remains the teaching-method reference. Read-only source inspection at `713377f366771e3e4730e6acd1bc290e0ebc6d6e` established:

- `../learnharness/components/chat.tsx` and `components/question-dock.tsx`: the ordinary UI does not permit clarification while preserving a pending question; answer thinking is submitted with the answer.
- `../learnharness/src/core/question-core.ts` and `components/question-dock.tsx`: the confidence default and submission behavior above.
- `../learnharness/src/agent/tools/probe.ts`, `src/server/jobs.ts`, and `src/agent/prompts/teacher/10-planning.md`: successful probe completion queues planning; the teacher asks for plan confirmation before teaching. There is no guaranteed assessment-review pause before planning.

These are static source findings, not live verification. Start, context access and quiet orientation are owner-approved presentation choices for this app, not claims about upstream UI parity. The read-only endpoint is a temporary scope boundary, not a permanent teaching-method change.

## Approved visual foundation

Apple Notes is the primary reference: one compact integrated native toolbar, a neutral reading canvas, and conversation and questions in a continuous central column. Avoid enclosing question cards, full-window color treatments and oversized form controls. Bear and NetNewsWire supply supporting reading-layout references; Messages supplies continuity and authorship cues, not a chat-bubble design.

The owner viewed and approved all three states individually in macOS Preview. Durable copies of the images and exact generation prompts are in [docs/design/probe](design/probe/README.md):

| State | Approved file |
|---|---|
| Unanswered question | [question.png](design/probe/question.png) |
| Submitted answer | [submitted.png](design/probe/submitted.png) |
| Completed assessment | [assessment.png](design/probe/assessment.png) |

The earlier blue/purple/sage alternatives are not approved.

Carry forward the approved composition, using actual native controls rather than reproducing generated pixels. Corrections: soften the active question's heading weight, label submitted reasoning “Your thinking,” and show question-preparation status only once. Completed questions and answers remain available; compact presentation must not discard saved information. Assessment headings illustrate content, not authorization to replace the existing per-strand assessment schema or fabricate absent findings.

Light and dark appearance follow the system with no custom theme picker initially. Preserve hierarchy and layout across both; use semantic colors/materials, including in embedded lesson content. The owner accepted both appearances in the built app on 2026-11-05.

## First milestone and approval boundary

The implemented first tracer is: selected lab → real ChatGPT probe → saved starting-point assessment. It is a validation slice, not the intended entry requirement for new learning.

Goal-first product direction alone did not authorize implementation. The owner subsequently approved `goal-first-learning-plan.md` and asked implementation to continue until owner input is needed (`decisions.md` §§11–12). That bounded slice connects entry, teacher continuation and optional lab use; it still authorizes no broader model trial, desktop control or course edits. The broader map gives the probe a place to grow without requiring all later capabilities at once. The probe interaction flow and three visual states above are approved. The first UI slice was built and accepted on 2026-11-05 (`decisions.md` §3). Later behavioural capabilities each need their own approval.
