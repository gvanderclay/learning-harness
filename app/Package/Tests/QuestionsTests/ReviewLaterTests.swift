import Testing
@testable import Questions

@MainActor struct ReviewLaterTests {
  @Test(.timeLimit(.minutes(1)))
  func reviewLaterIsAnExplicitSafeRendererControl() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      #"""
      window.renderConversation([{id:'answer',blocks:[{kind:'reviewLater',text:'["q",0]'}]}], 'review', 1);
      const button = document.querySelector('button');
      return {text:button.textContent, type:button.type,
        bookmark: button.querySelector('.icon-bookmark')?.getAttribute('aria-hidden') === 'true',
        safe: !button.innerHTML.includes('["q",0]') && !button.querySelector('script, a')};
      """#
    )
    #expect(values["text"] as? String == "Review later")
    #expect(values["type"] as? String == "button")
    #expect(values["bookmark"] as? Bool == true)
    #expect(values["safe"] as? Bool == true)
  }
}
