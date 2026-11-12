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
      return {text:button.textContent, type:button.type, html:button.innerHTML};
      """#
    )
    #expect(values["text"] as? String == "Review later")
    #expect(values["type"] as? String == "button")
    #expect(values["html"] as? String == "Review later")
  }
}
