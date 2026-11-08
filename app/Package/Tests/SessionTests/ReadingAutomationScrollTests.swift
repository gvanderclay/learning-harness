#if DEBUG
  import Testing

  @testable import Session

  @MainActor
  struct ReadingAutomationScrollTests {
    private let middle = ReadingScrollState.Geometry(offset: 500, content: 2000, viewport: 400)

    @Test func stepsStayWithinTheScrollableRange() {
      #expect(ReadingAutomationScroll.top.target(middle) == 0)
      #expect(ReadingAutomationScroll.bottom.target(middle) == 1600)
      #expect(ReadingAutomationScroll.pageDown.target(middle) == 860)
      #expect(ReadingAutomationScroll.pageUp.target(middle) == 140)
      let nearTop = ReadingScrollState.Geometry(offset: 100, content: 2000, viewport: 400)
      #expect(ReadingAutomationScroll.pageUp.target(nearTop) == 0)
      let nearBottom = ReadingScrollState.Geometry(offset: 1500, content: 2000, viewport: 400)
      #expect(ReadingAutomationScroll.pageDown.target(nearBottom) == 1600)
      #expect(ReadingAutomationScroll.bottom.target(nil) == nil, "nothing before first layout")
    }

    @Test func topAndPageUpIncludeTheToolbarInsetInTheScrollableRange() {
      // ScrollPosition adds this inset back to visible-rect coordinates. The true
      // top must therefore be -52, so the requested y is zero and the 32 pt pad survives.
      #expect(ReadingAutomationScroll.top.target(middle, topInset: 52) == -52)
      let nearTop = ReadingScrollState.Geometry(offset: 100, content: 2000, viewport: 400)
      #expect(ReadingAutomationScroll.pageUp.target(nearTop, topInset: 52) == -52)
      #expect(ReadingAutomationScroll.bottom.target(middle, topInset: 52) == 1600)
    }

    @Test func theMoveIsReaderNavigationSoFollowingResumesOnlyAtTheBottom() {
      let scroll = ReadingScrollState()
      _ = scroll.observe(.init(offset: 1600, content: 2000, viewport: 400))
      #expect(scroll.following)
      let up = ReadingAutomationScroll.top.target(scroll.geometry) ?? -1
      #expect(scroll.observe(.init(offset: up, content: 2000, viewport: 400)) == nil)
      #expect(!scroll.following, "moving up detaches like a reader scrolling up")
      let down = ReadingAutomationScroll.bottom.target(scroll.geometry) ?? -1
      #expect(scroll.observe(.init(offset: down, content: 2000, viewport: 400)) == nil)
      #expect(scroll.following, "reaching the bottom resumes following")
    }
  }
#endif
