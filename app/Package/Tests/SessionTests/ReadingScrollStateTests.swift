import Questions
import Testing

@testable import Session

@MainActor
struct ReadingScrollStateTests {
  @Test(arguments: [true, false])
  func explicitDisclosureKeepHoldsTheClickedRowWhileFollowing(opening: Bool) throws {
    let state = ReadingScrollState()
    let initialHeight = opening ? 1200.0 : 1600.0
    let nextHeight = opening ? 1600.0 : 1200.0
    _ = state.observe(.init(offset: initialHeight - 500, content: initialHeight, viewport: 500))
    _ = state.documentChanged(.init(height: initialHeight, anchors: [
      .init(id: "toggle", top: initialHeight - 350, height: 20),
    ]))
    let nextTop = opening ? initialHeight - 350 : nextHeight - 350
    let target = opening ? initialHeight - 500 : nextHeight - 500
    #expect(state.documentChanged(.init(height: nextHeight, anchors: [
      .init(id: "toggle", top: nextTop, height: 20),
    ], keep: "toggle")) == .offset(target))
    #expect(state.following == false)
    _ = state.observe(.init(offset: target, content: nextHeight, viewport: 500))
    #expect(state.following == !opening)
  }

  @Test func explicitJumpClearsAnchorsAndResumesOneShotFollow() throws {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 700, content: 1200, viewport: 500))
    state.contentArrived()
    #expect(!state.offersJump(isRunning: false))
    _ = state.observe(.init(offset: 200, content: 1200, viewport: 500))
    #expect(!state.offersJump(isRunning: false))
    #expect(state.offersJump(isRunning: true))
    state.contentArrived()
    #expect(state.offersJump(isRunning: false))
    #expect(state.jumpToLatest() == .bottom)
    #expect(!state.offersJump(isRunning: true))
    _ = state.observe(.init(offset: 700, content: 1200, viewport: 500))
    #expect(state.following)
    #expect(!state.hasPendingDestination)
    #expect(state.observe(.init(offset: 700, content: 1500, viewport: 500)) == .bottom)
  }

  /// reader 8E92B877, paced-full-trace.log seq 44–49: the second geometry still carries
  /// 5120 after the clip view applied our 5408 correction.
  @Test func coalescedGrowthDoesNotMistakeOurAppliedBottomForReaderNavigation() throws {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 5120, content: 6140, viewport: 1020, topInset: 52))
    try #require(state.observe(
      .init(offset: 5120, content: 6428, viewport: 1020, topInset: 52)
    ) == .bottom)
    state.correctionApplied(at: 5408)
    try #require(state.observe(
      .init(offset: 5120, content: 6740, viewport: 1020, topInset: 52)
    ) == .bottom)
    #expect(state.correctionSuperseded(nativeOffset: 5408) == .bottom)
    #expect(state.geometry?.offset == 5408)
    #expect(state.following)
    #expect(state.hasPendingDestination)
    #expect(state.observe(
      .init(offset: 5408, content: 7028, viewport: 1020, topInset: 52)
    ) == .bottom)
  }

  @Test func olderNativeAcknowledgmentDuringGrowthIsNotNavigation() throws {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 5120, content: 6140, viewport: 1020))
    try #require(state.observe(.init(offset: 5120, content: 6428, viewport: 1020)) == .bottom)
    state.correctionApplied(at: 5408)
    try #require(state.observe(.init(offset: 5120, content: 6740, viewport: 1020)) == .bottom)
    try #require(state.correctionSuperseded(nativeOffset: 5408) == .bottom)
    state.correctionApplied(at: 5720)
    // An earlier application can arrive before the latest acknowledgment, at the same size.
    #expect(state.observe(.init(offset: 5408, content: 6740, viewport: 1020)) == nil)
    #expect(state.following)
    #expect(state.hasPendingDestination)
    _ = state.observe(.init(offset: 5720, content: 6740, viewport: 1020))
    #expect(state.hasPendingDestination == false)
    // Once the latest is acknowledged, returning to an older application is reader navigation.
    _ = state.observe(.init(offset: 5408, content: 6740, viewport: 1020))
    #expect(state.following == false)
  }

  @Test func readerMoveDuringCoalescedGrowthWinsAndJumpResumesFollow() throws {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 5120, content: 6140, viewport: 1020))
    try #require(state.observe(.init(offset: 5120, content: 6428, viewport: 1020)) == .bottom)
    state.correctionApplied(at: 5408)
    try #require(state.observe(.init(offset: 5120, content: 6740, viewport: 1020)) == .bottom)
    // Unlike our correction at 5408, the live clip moved away from both known offsets.
    #expect(state.correctionSuperseded(nativeOffset: 4900) == nil)
    #expect(state.following == false)
    #expect(state.hasPendingDestination == false)
    #expect(state.observe(.init(offset: 4900, content: 7028, viewport: 1020)) == nil)
    state.contentArrived()
    #expect(state.offersJump(isRunning: false))
    #expect(state.jumpToLatest() == .bottom)
    state.correctionApplied(at: 6008)
    _ = state.observe(.init(offset: 6008, content: 7028, viewport: 1020))
    #expect(state.following)
    #expect(state.offersJump(isRunning: true) == false)
    #expect(state.observe(.init(offset: 6008, content: 7340, viewport: 1020)) == .bottom)
  }

  @Test func readerGestureInvalidatesAppliedCorrectionProvenance() throws {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 5120, content: 6140, viewport: 1020))
    try #require(state.observe(.init(offset: 5120, content: 6428, viewport: 1020)) == .bottom)
    state.correctionApplied(at: 5408)
    _ = state.interactionChanged(true, geometry: .init(offset: 5408, content: 6428, viewport: 1020))
    _ = state.observe(.init(offset: 5100, content: 6740, viewport: 1020))
    _ = state.interactionChanged(
      false,
      geometry: .init(offset: 5100, content: 6740, viewport: 1020)
    )
    #expect(state.following == false)
    #expect(state.observe(.init(offset: 5100, content: 7028, viewport: 1020)) == nil)
    // The reader returning to our old applied offset is no longer an app-owned move.
    _ = state.observe(.init(offset: 5408, content: 7028, viewport: 1020))
    #expect(state.following == false)
    #expect(state.hasPendingDestination == false)
  }

  // Scenarios adapted from Textual IRC's TVCLogScrollerTests, not its DOM harness.
  // Reference: blendbyte/Textual at 5e45d0dff48b2248d86580fec3e2a74fa54a6ca8,
  // App/Tests/TVCLogScrollerTests.m. These test our native policy, not WebKit scrolling.
  @Test func unflaggedNavigationSurvivesViewportShrinkAndAppend() {
    let state = ReadingScrollState()
    // Values from the live trace; bottom normalization is a separate investigation.
    _ = state.observe(.init(offset: 6631, content: 7677, viewport: 1006))
    _ = state.observe(.init(offset: 4641.5, content: 7677, viewport: 1006))
    #expect(state.following == false)
    #expect(state.observe(
      .init(offset: 4641.5, content: 7677, viewport: 980)
    ) == nil)
    #expect(state.observe(
      .init(offset: 4641.5, content: 9615, viewport: 980)
    ) == nil)
  }

  @Test func unflaggedReturnToBottomResumesFollowing() throws {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 400, content: 900, viewport: 500))
    _ = state.observe(.init(offset: 100, content: 900, viewport: 500))
    try #require(state.following == false)
    _ = state.observe(.init(offset: 400, content: 900, viewport: 500))
    #expect(state.following)
    #expect(state.observe(
      .init(offset: 400, content: 1000, viewport: 500)
    ) == .bottom)
  }

  @Test func unflaggedNavigationSupersedesPendingAnchorCorrection() throws {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 700, content: 1200, viewport: 500))
    _ = state.documentChanged(.init(height: 1000, anchors: [
      .init(id: "paragraph", top: 300, height: 300),
    ]))
    _ = state.observe(.init(offset: 400, content: 1200, viewport: 500))
    try #require(state.documentChanged(.init(height: 1100, anchors: [
      .init(id: "paragraph", top: 400, height: 300),
    ])) == .offset(500))
    // Reader moves UP before the requested downward correction is acknowledged.
    #expect(state.observe(
      .init(offset: 350, content: 1200, viewport: 500)
    ) == nil)
    #expect(state.observe(
      .init(offset: 350, content: 1300, viewport: 500)
    ) == nil)
    #expect(state.following == false)
  }

  @Test func ownAnchorAcknowledgmentDoesNotResumeFollowing() throws {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 700, content: 1200, viewport: 500))
    _ = state.documentChanged(.init(height: 1000, anchors: [
      .init(id: "paragraph", top: 300, height: 300),
    ]))
    _ = state.observe(.init(offset: 400, content: 1200, viewport: 500))
    try #require(state.documentChanged(.init(height: 1100, anchors: [
      .init(id: "paragraph", top: 400, height: 300),
    ])) == .offset(500))
    // Same-size callback is the completion of our own correction, not navigation.
    #expect(state.observe(
      .init(offset: 500, content: 1200, viewport: 500)
    ) == nil)
    #expect(state.following == false)
    #expect(state.observe(
      .init(offset: 500, content: 1300, viewport: 500)
    ) == nil)
    #expect(state.following == false)
  }

  @Test func topClampedAnchorAcknowledgesItsNegativeInsetOffsetDuringResize() throws {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 700, content: 1200, viewport: 500, topInset: 52))
    _ = state.documentChanged(.init(height: 1000, anchors: [
      .init(id: "toggle", top: 500, height: 20),
    ]))
    _ = state.observe(.init(offset: 100, content: 1200, viewport: 500, topInset: 52))
    try #require(state.documentChanged(.init(height: 600, anchors: [
      .init(id: "toggle", top: 100, height: 20),
    ], keep: "toggle")) == .offset(-52))
    // The requested point can land in the same callback as the new document height.
    // A zero lower bound fails to acknowledge -52 and reissues the correction.
    #expect(state.observe(.init(offset: -52, content: 800, viewport: 500, topInset: 52)) == nil)
    #expect(state.hasPendingDestination == false)
    #expect(state.following == false)
    #expect(state.observe(.init(offset: -52, content: 900, viewport: 500, topInset: 52)) == nil)
  }

  @Test func shortInsetContentDoesNotQueueUnnecessaryBottomScrolls() {
    let state = ReadingScrollState()
    #expect(state.observe(.init(offset: -52, content: 64, viewport: 1020)) == nil)
    #expect(state.observe(.init(offset: -52, content: 64, viewport: 1046)) == nil)
    #expect(state.hasPendingDestination == false)
    #expect(state.following)
  }

  @Test func nativeClampWhenTheWholeDocumentFitsResumesFollowing() {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 500, content: 1000, viewport: 500, topInset: 52))
    _ = state.observe(.init(offset: 0, content: 1000, viewport: 500, topInset: 52))
    #expect(!state.following)
    _ = state.observe(.init(offset: 0, content: 400, viewport: 500, topInset: 52))
    // There is no longer an off-bottom reading position; AppKit clamps to its inset top.
    _ = state.observe(.init(offset: -52, content: 400, viewport: 500, topInset: 52))
    #expect(state.following)
    #expect(state.observe(.init(offset: -52, content: 900, viewport: 500, topInset: 52)) == .bottom)
  }

  @Test func removingBottomControlsCorrectsOverscrollBeforeFollowingFurtherGrowth() throws {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 5144, content: 6226, viewport: 1082))
    // Native question removed before its WebKit review height arrives. Correct
    // even though the old offset is beyond the new bottom, before native clamping.
    #expect(state.observe(.init(offset: 5144, content: 6022, viewport: 1046)) == .bottom)
    _ = state.observe(.init(offset: 4976, content: 6022, viewport: 1046))
    #expect(state.following)
    #expect(state.observe(.init(offset: 4976, content: 6241, viewport: 1046)) == .bottom)
  }

  @Test(arguments: [4940.0, 4000.0])
  func nativeShrinkClampPreservesFollowButNavigationStillCancels(offset: Double) throws {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 5144, content: 6226, viewport: 1082))
    try #require(state.observe(.init(offset: 5144, content: 6022, viewport: 1046)) == .bottom)
    // The native clip view can first clamp using the previous viewport (1082).
    // Any other unflagged movement still counts as the reader navigating away.
    let clamped = offset == 4940
    #expect(state.observe(.init(offset: offset, content: 6022, viewport: 1046))
      == (clamped ? .bottom : nil))
    #expect(state.following == clamped)
    #expect(state.observe(.init(offset: offset, content: 6241, viewport: 1046))
      == (clamped ? .bottom : nil))
  }

  /// The native correction lands at once, so the clamp can arrive after our acknowledgment
  /// (offscreen trace: 4415 acknowledged, then 4379 = 5461 − 1082).
  @Test func shrinkClampAfterAcknowledgedBottomPreservesFollow() throws {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 4625, content: 5707, viewport: 1082))
    try #require(state.observe(.init(offset: 4625, content: 5461, viewport: 1046)) == .bottom)
    try #require(state.observe(.init(offset: 4415, content: 5461, viewport: 1046)) == nil)
    #expect(state.observe(.init(offset: 4379, content: 5461, viewport: 1046)) == .bottom)
    #expect(state.following)
    _ = state.observe(.init(offset: 4415, content: 5461, viewport: 1046))
    #expect(state.hasPendingDestination == false)
    #expect(state.observe(.init(offset: 4415, content: 5680, viewport: 1046)) == .bottom)
  }

  /// Codex review of 51692ea: the bridge skipped the bottom correction because the reader had
  /// already moved to 3625; with following left on, the next (grown) geometry pulled them down.
  @Test(arguments: [
    ReadingScrollState.Geometry(offset: 3625, content: 5680, viewport: 1046),
    ReadingScrollState.Geometry(offset: 3625, content: 5461, viewport: 1146),
  ])
  func supersededBottomCorrectionIsTheReadersNavigation(
    next: ReadingScrollState.Geometry
  ) throws {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 4625, content: 5707, viewport: 1082))
    try #require(state.observe(.init(offset: 4625, content: 5461, viewport: 1046)) == .bottom)
    state.correctionSuperseded(nativeOffset: 3625)
    #expect(state.following == false)
    #expect(state.hasPendingDestination == false)
    #expect(state.observe(next) == nil)
    #expect(state.following == false)
  }

  /// A superseded correction whose live offset is AppKit's known shrink clamp keeps following.
  @Test func supersededAtTheKnownShrinkClampKeepsFollowing() throws {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 4625, content: 5707, viewport: 1082))
    try #require(state.observe(.init(offset: 4625, content: 5461, viewport: 1046)) == .bottom)
    state.correctionSuperseded(nativeOffset: 4379)
    #expect(state.following)
    #expect(state.observe(.init(offset: 4379, content: 5461, viewport: 1046)) == .bottom)
  }

  /// Codex review of 51692ea: a reader move from the acknowledged bottom straight onto the late
  /// clamp offset was swallowed. The exemption ends with the layout turn that acknowledged it;
  /// reader input arrives in a later turn.
  @Test func readerMoveOntoTheLateClampOffsetAfterItsTurnIsNavigation() throws {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 4625, content: 5707, viewport: 1082))
    try #require(state.observe(.init(offset: 4625, content: 5461, viewport: 1046)) == .bottom)
    try #require(state.observe(.init(offset: 4415, content: 5461, viewport: 1046)) == nil)
    state.layoutTurnEnded()
    #expect(state.observe(.init(offset: 4379, content: 5461, viewport: 1046)) == nil)
    #expect(state.following == false)
    #expect(state.hasPendingDestination == false)
  }

  @Test func lateShrinkClampIsExemptForOnlyOneGeometry() throws {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 4625, content: 5707, viewport: 1082))
    try #require(state.observe(.init(offset: 4625, content: 5461, viewport: 1046)) == .bottom)
    try #require(state.observe(.init(offset: 4415, content: 5461, viewport: 1046)) == nil)
    // The reader moves first; a later landing on the clamp offset is theirs too.
    #expect(state.observe(.init(offset: 3625, content: 5461, viewport: 1046)) == nil)
    #expect(state.observe(.init(offset: 4379, content: 5461, viewport: 1046)) == nil)
    #expect(state.following == false)
    #expect(state.hasPendingDestination == false)
  }

  @Test(arguments: [
    ReadingScrollState.Geometry(offset: 5144, content: 8000, viewport: 1046),
    ReadingScrollState.Geometry(offset: 5144, content: 6022, viewport: 500),
  ])
  func laterResizeCannotReuseAnEarlierShrinkClamp(resized: ReadingScrollState.Geometry) throws {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 5144, content: 6226, viewport: 1082))
    try #require(state.observe(.init(offset: 5144, content: 6022, viewport: 1046)) == .bottom)
    try #require(state.observe(resized) == .bottom)
    // This was the old shrink's clamp, but at the resized dimensions it is a reader move.
    #expect(state.observe(.init(
      offset: 4940,
      content: resized.content,
      viewport: resized.viewport
    )) == nil)
    #expect(state.following == false)
    #expect(state.hasPendingDestination == false)
  }

  @Test func bottomCompletionReleasesItsRequestButKeepsFollowIntent() throws {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 400, content: 900, viewport: 500))
    try #require(state.observe(.init(offset: 400, content: 1000, viewport: 500)) == .bottom)
    #expect(state.hasPendingDestination)
    #expect(state.observe(.init(offset: 500, content: 1000, viewport: 500)) == nil)
    #expect(state.hasPendingDestination == false)
    #expect(state.following)
  }

  @Test func navigationCancelsAnOutstandingBottomRequest() throws {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 400, content: 900, viewport: 500))
    try #require(state.observe(.init(offset: 400, content: 1000, viewport: 500)) == .bottom)
    _ = state.observe(.init(offset: 200, content: 1000, viewport: 500))
    #expect(state.following == false)
    #expect(state.observe(.init(offset: 200, content: 1200, viewport: 500)) == nil)
  }

  @Test func growthFollowsButUserScrollSuspendsUntilBottom() {
    let state = ReadingScrollState()
    #expect(state
      .observe(.init(offset: 0, content: 400, viewport: 500)) == nil)
    #expect(state
      .observe(.init(offset: 0, content: 900, viewport: 500)) == .bottom)
    _ = state.observe(.init(offset: 400, content: 900, viewport: 500))
    _ = state.interactionChanged(true, geometry: .init(offset: 400, content: 900, viewport: 500))
    _ = state.observe(.init(offset: 100, content: 900, viewport: 500))
    _ = state.interactionChanged(false, geometry: .init(offset: 100, content: 900, viewport: 500))
    #expect(!state.following)
    #expect(state
      .observe(.init(offset: 100, content: 1200, viewport: 500)) == nil)
    _ = state.observe(.init(offset: 700, content: 1200, viewport: 500))
    #expect(state.following)
    #expect(state
      .observe(.init(offset: 700, content: 1300, viewport: 500)) == .bottom)
  }

  @Test func viewportChangesFollowOnlyWhenAlreadyFollowing() {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 400, content: 900, viewport: 500))
    #expect(state
      .observe(.init(offset: 400, content: 900, viewport: 300)) == .bottom)
    _ = state.observe(.init(offset: 200, content: 900, viewport: 300))
    #expect(state
      .observe(.init(offset: 200, content: 900, viewport: 200)) == nil)
  }

  @Test func anchorCorrectionUsesLatestReaderPositionAndDoesNotDisableFollowing() {
    let state = ReadingScrollState()
    _ = state.observe(.init(offset: 700, content: 1200, viewport: 500))
    let before = ConversationLayout(height: 1000, anchors: [.init(id: "p", top: 300, height: 300)])
    let after = ConversationLayout(height: 1100, anchors: [.init(id: "p", top: 400, height: 300)])
    #expect(state.documentChanged(before) == nil)
    _ = state.observe(.init(offset: 400, content: 1200, viewport: 500))
    #expect(state.documentChanged(after) == .offset(500))
    #expect(state.observe(
      .init(offset: 500, content: 1300, viewport: 500)
    ) == nil)
    #expect(!state.following)
    #expect(state.documentChanged(after) == nil)
  }

  @Test func gestureCancelsCorrectionAndSessionResetStartsFollowing() {
    var state = ReadingScrollState()
    _ = state.observe(.init(offset: 700, content: 1200, viewport: 500))
    _ = state.documentChanged(.init(height: 1000, anchors: []))
    _ = state.observe(.init(offset: 400, content: 1200, viewport: 500))
    _ = state.interactionChanged(true, geometry: .init(offset: 400, content: 1200, viewport: 500))
    #expect(state.documentChanged(.init(height: 1100, anchors: [])) == nil)
    #expect(state
      .observe(.init(offset: 380, content: 1300, viewport: 500)) == nil)
    state = ReadingScrollState()
    #expect(state.following)
    #expect(state.documentChanged(.init(height: 5000, anchors: [])) == nil)
  }
}
