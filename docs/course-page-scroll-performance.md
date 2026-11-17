# Course page scroll performance — 2026-11-17

## Result and scope

The large course page had a reproducible upward-scroll hitch: returning from the
second milestone recreated all **140 first-milestone lesson row bodies in one
small scroll update**. One page-wide `LazyVStack`, with milestones represented by
`Section` headers and individually lazy lesson items, removes that burst.

This fixes a measured headless layout problem, **not a verified real-window FPS
or trackpad-momentum problem**. The owner's running app was not launched,
controlled or interrupted. No live inference was used.

## Measurement

Environment: Apple Silicon, macOS 27.0.1 (26A434), Apple Swift 6.4.2.
SwiftPM Debug and Release builds used four compile jobs. The fixture is invented:
205 lessons in milestones of 140 and 65, seven long part names, varied title
lengths, 203 lab marks, one failed-check mark and one lesson in progress. It
matches the reported course's size without copying its curriculum.

The production `CoursePageView` and `CoursesModel` used an immediate fixture
transport in a never-ordered 650 × 800 pt native window: **594 pt inside the
horizontal gutters**, a narrow layout with long part names. After loading and
initial layout, the diagnostic harness traversed down, up and down again:

1. Move the native clip view by 20 pt from its current offset, clamped against the
   **current** document height, then reflect the scroll.
2. Lay out the host, allow a main-queue turn, lay out again and service ordinary
   view/layer display and the Core Animation transaction.
3. Record wall time and main-thread CPU time
   (`clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)`), plus row-body evaluations.
4. Recompute the document height and continue to the actual edge. Also repeat
   with 800 pt viewport-sized jumps to expose first-realization costs.

The timing harness and instrumented before/after sources were temporary; local
copies are in `.scratch/reports/course-scroll/`. The committed regression test
keeps only the deterministic work-count and reachability checks, not timings.

### Same-harness before/after

Times below are **main-thread CPU milliseconds per native scroll update**, not
GPU frame times. These are observed runs, not a statistical performance promise.

| Traversal / metric | Original nested lazy stacks | One page-wide lazy stack |
| --- | ---: | ---: |
| Debug, first 20 pt downward pass, median | 1.206 | 0.708 |
| Debug, 20 pt upward pass, median | 1.045 | 0.438 |
| Debug, 20 pt upward pass, maximum | 41.456 | 4.141 |
| Debug, largest upward row-body batch | 140 | 1 |
| Release, first 20 pt downward pass, median | 1.111 | 0.804 |
| Release, 20 pt upward pass, median | 1.008 | 0.651 |
| Release, 20 pt upward pass, maximum | 37.068 | 6.012 |
| Release, largest upward row-body batch | 140 | 1 |

The Debug upward hitch was 41.60 ms wall time before, 4.15 ms after. The 140-row
burst happened at the milestone boundary (about y=8912). Removing the burst also
reduced ordinary 20 pt update medians; the improvement is not just excluding a
bitmap capture from the comparison.

### Remaining expensive path

800 pt jumps still create about 12–14 rows at once. In Debug the first downward
pass changed from 26.00 ms median / 42.12 ms maximum CPU to 23.54 / 32.13 ms.
The upward-jump median **increased** from 9.62 to 23.42 ms: the old implementation
retained many row bodies after its large batch, whereas the new one incrementally
recreates rows. The upward traversal's total CPU changed from 274 to 303 ms.
This change removes the small-step milestone burst; it does not make every
viewport-sized jump fit a 16 ms budget.

An additional never-shown `NavigationSplitView` host used the real sidebar and a
toolbar. It reproduced the original 140-row burst and its removal, including in
Release. However, its native detail scroll view measured 888 pt wide even though
the split pane measured 628 pt; it is **not** evidence for the owner's actual
sidebar-open geometry. The controlled 594 pt row-width host is the primary
comparison.

## Attribution and rejected changes

- The first downward-only bitmap harness was misleading as a frame proxy.
  `sample` attributed 957 of 1440 main-thread samples to AppKit bitmap caching /
  layer rasterization. Those capture costs were removed from the native timing
  experiment, not claimed as an application optimization.
- Initial downward traversal realized eight row bodies before scrolling and the
  remaining 197 incrementally. It missed the problem; the return traversal is
  essential.
- The page body did not reevaluate during scrolling. Its repeated lesson
  lookups, part-name lookups and moved-ID set construction were not demonstrated
  to be this scrolling hot path; no caching or model/index rewrite was added.
- A forced-stacked-row diagnostic removed roughly 1.2 ms of layout in the earlier
  bitmap harness; removing row help removed roughly 0.5 ms. Neither justified
  changing the required adaptive layout or help. `ViewThatFits`, both row
  layouts, labels, marks and help remain unchanged.
- Grouping each row and separator **without removing the nested lazy stacks**
  was not a fix: a 20 pt downward traversal failed to reach the bottom within
  1500 steps, repeatedly recreated rows and produced a 115 ms CPU spike. That
  variant was rejected. Lesson-sized items and a single lazy layout are used
  together.
- `CourseLessonView` also has a `ScrollView > VStack > LazyVStack`, but not the
  course page's second lazy stack inside each large milestone item. There is no
  measured reason to change it. Its rendering remains untouched.

## Implementation and regression guard

`app/Package/Sources/Session/CoursePageView.swift` now has one lazy stack with
zero inter-item spacing. Explicit section/heading padding preserves the previous
36 pt section gaps and 10 pt heading-to-lessons gap. Each row and its separator
form one lazy item. Milestone headers are not pinned. No text, button action,
accessibility label, adaptive row layout or build-report control was changed.

`CoursePageScrollTests` hosts the production view in a never-shown window and
walks down and back up in 20 pt steps. It asserts both edges are reached, all
205 lesson IDs are realized, and no update recreates an entire first milestone.
An optional **per-instance internal** row-body observer supplies the count; the
public initializer uses no observer. There is no global probe or elapsed-time
threshold. Against the original layout this test failed specifically with
`largestBatch = 140`; the fixed layout passed three consecutive repetitions.

Run after `just app-resources`:

```sh
mise exec -- swift test --jobs 4 --package-path app/Package --filter CoursePageScrollTests
mise exec -- swift test --jobs 4 --package-path app/Package --filter 'Course|OffscreenReading'
```

## Acceptance limits

- Real-window scrolling, trackpad momentum and display-server/GPU frame pacing
  remain unverified.
- Headless fixtures do not validate every possible course, Dynamic Type setting
  or future SwiftUI implementation.
- Full checks and offscreen appearance comparisons are recorded in the task
  report; neither is a claim of running-window acceptance.
