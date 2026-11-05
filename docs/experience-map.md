# Approved end-goal experience map

Status: approved by the owner in the planning conversation. This is a lightweight journey and screen map, not an implementation commitment or a claim of current capability. Product context and the first milestone's constraints live in `../PRODUCT.md`.

## Journey

```text
Open app
  ├─ Resume current lab — primary
  └─ Choose another lab — secondary; first-use entry
               │
        Confirm lab and goal
               ↓
             Probe
               ↓
      Review starting point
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

Teach, build and measure form a learning loop, not rigid chapters. A result may call for an explanation or another code change before continuing.

| Stage | Learner experience | Outcome |
|---|---|---|
| Resume or choose | Return to the current lab and saved place, or choose another lab. | Recognizable lab, goal and next action. |
| Confirm goal | Establish what the lab should help the learner understand; eventually discuss whether its scope still fits the broader goal. | Agreed target; no course changes without approval. |
| Probe | Answer one question at a time within the conversation. Answer or skip a pending question before ordinary discussion. | Saved questions and answers informing an assessment. |
| Review starting point | Review strengths, gaps, misconceptions and a suggested starting point. | Saved conclusion, not a silent transition into teaching. |
| Approve plan — later | Review the proposed route and why topics were included or skipped; approve or discuss changes. | Agreed plan available for orientation without dominating the lesson. |
| Teach — later | Predict, work through one reasoning step, check understanding and repair misses. | Evidence of understanding and a next step. |
| Build — later | Understand the task, who writes what and what to bring back; work in the editor and return for discussion. | Work connected to the idea being learned. |
| Measure — later | Record a prediction, confidence and reasoning; run externally; explain the result and apply the idea to a new case. | Measurements connected to reasoning. |
| Review — later | Discuss what the lab demonstrated, remaining uncertainty and what comes next; approve proposed format notes. | Useful stopping point and next destination. |

Practice and drills are future destinations only. Their entry points and internals remain open.

## Two main surfaces

### Lab entry / chooser

Prioritize the current lab and Resume. Choosing another lab is secondary. Give enough context to recognize the lab and the saved place without expanding this into a course dashboard.

### Lab session

A readable central column holds conversation and question cards together, with a quiet composer and secondary session controls. Lab identity, current activity and next action remain understandable.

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

## Approved probe interaction flow

Confirmed by the owner after the interaction interview:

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

Original scratch artifacts are preserved. The earlier blue/purple/sage alternatives are not approved.

Carry forward the approved composition, using actual native controls rather than reproducing generated pixels. Corrections: soften the active question's heading weight, label submitted reasoning “Your thinking,” and show question-preparation status only once. Completed questions and answers remain available; compact presentation must not discard saved information. Assessment headings illustrate content, not authorization to replace the existing per-strand assessment schema or fabricate absent findings.

Light and dark appearance follow the system with no custom theme picker initially. Preserve hierarchy and layout across both; use semantic colors/materials, including in embedded lesson content. The light layouts are approved; dark appearance remains to be inspected in the real app. Both appearances are acceptance criteria for the first UI slice, with one review and one bounded correction pass by default.

## First milestone and approval boundary

Selected lab → real ChatGPT probe → saved starting-point assessment.

The broader map gives the probe a place to grow without requiring planning, teaching or later capabilities now. The probe interaction flow and three visual states above are approved. The [first UI slice](probe-ui-slice.md) is separately approved, including client-only authoritative lab-slug plumbing and hands-on verification without new capture infrastructure. Implementation resumed with explicit owner approval; see the slice plan for current verification and hands-on acceptance status. This is not approval of live-provider validation, later behavioral capabilities or old-spike removal.
