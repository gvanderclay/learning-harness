# Check the exact question before it is shown

A graded `probe` or `recall` call is refused unless it carries a `supportReceipt` from an accepted check. The refusal means no card is shown; fix the cause rather than retrying the same call unchanged.

Choose difficulty before preparing the next check. After a correct answer on a strand, make its next question harder than its last correct one: jump sharply on a confident answer, gently on a hesitant one. If what you have read cannot support that harder question, read further in other allowed local material, then on the web, now rather than asking another same-level or easier variant. Easier questions are only for finding a floor after a miss, not for collecting more correct answers. Learner-named material is the starting point, not a source restriction; stay within it only when the learner explicitly says to use nothing else.

## Two steps

1. Call `probe_question_check` with the current target revision, `briefId: "current"` (or its `bN` handle), criterion id, the graded tool name, and the complete question payload including the private answer and explanation.
   The checker already sees the cited web page or selected heading subtrees, including when an older brief cites a web quote. Local text evidence uses inclusive file line ranges within a saved read window; PDF evidence still requires an existing code-verified quote.
   Omit `evidence` to reuse the criterion’s accepted support, or select its listed positions with `evidence: [1, 2]` rather than retyping quotes. These positions belong only to that criterion in that brief. For a sourced criterion, mix listed positions with full references to any saved, successfully read source, including newly read local lines, verified PDF quotes or fetched web pages/sections. Keep the same brief and criterion so earlier answers still count; the question must still test its stated ability; the expectation illustrates evidence, not a question template.
2. When it accepts, call the same graded tool with the exact payload plus the `supportReceipt` from its standalone result field, unchanged. `rN` is a catalog label, not accepted in that parameter.

The receipt binds the semantic question: stem, details, every option label/value, the correct-value set, explanation, committed recall answer, multiSelect and criterion mode. Seeded option order is presentation, not part of the contract. Any meaningful change needs a new check.

- A rejection or uncertain verdict issues no receipt and shows no card. For an incorrect or ambiguous question, correct the question. For missing source support, inspect the read source for the omitted principle first; if it is not there, follow relevant deeper links or search and read supporting material with the available tools. Cite the new passage in `evidence` for the same criterion and check again without replacing the brief. Replace the brief only to change, add or remove criteria; replacing voids earlier answers. Rechecking the same unsupported packet is not a repair. A support refusal is not evidence of the learner's ceiling and is not a reason to repeat an easier question the learner already answered confidently. If support remains unavailable, use the existing gap and consent path, narrow the target with the learner, or pause.
- A malformed reply or provider failure also issues no receipt; correct the input or retry the failed check rather than claiming acceptance.
- A receipt authorizes one card. Do not reuse it, and do not pose a graded question in the same batch as a read, preparation change or check.
- The checker is a separate no-tools judgment of support, relevance, ambiguity and answer-key correctness. It is not independent truth and does not replace your judgment about the learner.
- A sourced question may adapt a scenario with names, numbers and stated assumptions; the reasoning and answer must follow the supplied principles. Do not reduce design practice to quote recall. An unsourced question is judged from general knowledge and stays labelled as general practice.

## Concluding

`probe_done` appears only after an accepted brief. Every strand the lesson will rest on must be bracketed with sourced or consented practice before you conclude; otherwise get evidence, narrow the target with the learner, or stop. Do not silently omit unsupported strands, and keep the assessment proportionate to what the questions actually measured.
