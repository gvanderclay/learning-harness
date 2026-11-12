import Foundation
import Testing
import WebKit
@testable import Questions
@testable import WebKitTestSupport

@MainActor
struct FigureTests {
  @Test(.timeLimit(.minutes(1)), arguments: [false, true], [420, 980])
  func safeFigureIsAnIsolatedBoundedImage(dark: Bool, width: Int) async throws {
    let page = OffscreenWebPage()
    page.view.frame.size.width = CGFloat(width)
    page.view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.boundedJavaScript(
      #"""
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400" viewBox="0 0 800 400"><rect width="800" height="400" fill="white"/><text x="20" y="50">Point</text></svg>';
      const section = {id:'figure',blocks:[{kind:'figure',text:svg}]};
      window.renderConversation([section],'figure',1);
      const img=document.querySelector('.lesson-figure img');
      if (!img) return {missing:true};
      await img.decode();
      const before=img;
      window.renderConversation([section,{id:'prose',blocks:[{kind:'markdown',text:'Notice the point.'}]}],'figure',2);
      return {loaded:img.naturalWidth, width:img.getBoundingClientRect().width, available:document.querySelector('#content').clientWidth, same:before===document.querySelector('.lesson-figure img'), inline:document.querySelectorAll('.lesson-figure svg').length, alt:img.alt, height:window.measureConversation().height};
      """#, arguments: [:], in: nil, contentWorld: .page
    )
    let values = try #require(result as? [String: Any])
    #expect(values["loaded"] as? Int == 800)
    #expect(values["same"] as? Bool == true)
    #expect(values["inline"] as? Int == 0)
    #expect(values["alt"] as? String == "Figure")
    let rendered = try #require(values["width"] as? Double)
    let available = try #require(values["available"] as? Double)
    #expect(rendered <= available)
    #expect(rendered > 0)
  }

  @Test(.timeLimit(.minutes(1)))
  func displayRejectsActiveExternalAndMalformedSvgAndMarkdownCannotBypassTool() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.boundedJavaScript(
      #"""
      const root = body => '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200" viewBox="0 0 400 200">'+body+'</svg>';
      const bad = [root('<script>window.figurePwned=true</script>'),root('<image href="https://example.org/x"/>'), root('<rect width="20" height="20" onclick="alert(1)"/>'),root('<style>@import "https://example.org/x";</style>'),root('<foreignObject><div>unsafe</div></foreignObject>'),root('<rect fill="url(https://example.org/x)"/>'),root('<rect fill="url(&#35;x)"/>'),root('<g>')];
      const rejected=[];
      for (const text of bad) {
        window.renderConversation([{id:'unsafe',blocks:[{kind:'figure',text}]}],'unsafe',1);
        rejected.push(document.querySelectorAll('.lesson-figure img').length===0);
      }
      window.renderConversation([{id:'markdown',blocks:[{kind:'markdown',text:root('<script>window.figurePwned=true</script>')+'\n\n```checked-svg\n'+root('<rect/>')+'\n```'}]}],'unsafe',2);
      return {rejected,images:document.querySelectorAll('img').length,pwned:!!window.figurePwned};
      """#, arguments: [:], in: nil, contentWorld: .page
    )
    let values = try #require(result as? [String: Any])
    #expect(values["rejected"] as? [Bool] == Array(repeating: true, count: 8))
    #expect(values["images"] as? Int == 0)
    #expect(values["pwned"] as? Bool == false)
  }
}
