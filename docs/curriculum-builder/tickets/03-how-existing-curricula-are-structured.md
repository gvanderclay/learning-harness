---
id: "03"
title: "How existing curricula are structured"
label: wayfinder:research
status: closed
assignee: research subagent (done)
map: ../map.md
blocked-by: []
---

# How existing curricula are structured

## Question

Across a sample of real curricula in the forms the design must handle (a local folder, a PDF book, a published web guide or course site), what structure do they actually have? For each: units and their size, a stated order, stated prerequisites, a stated target level, exercises or assessments, and how a reader could point at one part of it. Include subjects other than software interviews. Which structures are common enough to rely on, and which must the builder infer?

Feeds: "What a course and a lesson contain", "How a source curriculum is cut into lessons", "How the app finds and proposes source curricula", and the open question of target level.
Start from: the folders listed in `~/Library/Application Support/dev.learningharness.app/allowed-folders.json`, then the web. Do not read `private study notes`.

## Resolution

Closed 16 November 2026. Findings: [research/03-curriculum-structures.md](../research/03-curriculum-structures.md). Thirteen real curricula were opened: the four allowed folders and nine web sources (the Rust book, MDN Curriculum, roadmap.sh, OpenStax College Algebra, two MIT courses, a Deutsche Welle German course, a Coursera course, the CFA Program). Nine are outside software interviews.

**Answer.**
- **Units: always.** Every sample is a list of named units. A builder can always get the units in the source's own names.
- **Order: usually.** Twelve of thirteen state an order.
- **What a unit builds on: almost never.** None states prerequisites between its own units. The builder has to infer them and mark them as inferred.
- **What a unit should leave the learner able to do: sometimes.** Three of thirteen state outcomes per unit (OpenStax, MDN, Deutsche Welle). None of the four interview folders does.
- **Level: not usable.** Six state a level for the whole thing, each in its own vocabulary ("beginner", "A1", "Level I"). None attaches a level to a unit, and none uses a word like "senior". A builder cannot read a target level off the source.
- **Exercises:** books and course sites have them. Reference material and the interview folders do not; they print the answer beside the question.
- **Unit size:** from minutes to hundreds of hours. Most units in books and course sites are bigger than one lesson and must be cut. Only the interview folders' units are at or below lesson size.
- **Pointing at one unit:** the app's existing references already cover it (file and lines, web page and heading, PDF page and quote).
- **Folders can hide books.** `SDE-Interview-and-Prep-Roadmap` contains two whole books as PDFs (*Designing Data-Intensive Applications* and *System Design Interview*).

**Limits of the evidence.** Thirteen samples chosen by the researcher, mostly free English sources. No PDF book was read directly. Several sites blocked automated access.

**Checked by the coordinator:** the allowed-folders list, the 47 files and two book PDFs in the SDE folder, its repeated "Senior-level reasoning" paragraph, and the per-unit outcome claims for MDN and OpenStax by opening one page of each. Not re-checked: the other samples, word counts.
