import SwiftUI
import Testing

@testable import Questions

struct CheckInvitationTests {
  @Test(arguments: [
    ("Which   layer\nowns the\tretry?", "Which layer owns the retry?"),
    (#"If \(n = 3\), what is $$\frac{a}{b}$$?"#, "If n = 3, what is a/b?"),
    (#"Is $\alpha$ larger than \[\beta^{2}\]?"#, "Is alpha larger than beta^2?"),
    ("Does **this** `stay` as written?", "Does **this** `stay` as written?"),
    ("  $$  $$  ", ""),
  ])
  func teaserFlattensMathAndWhitespaceLikeUpstream(question: String, teaser: String) {
    #expect(CheckInvitation.teaser(question) == teaser)
  }

  @Test func returnOpensTheCheckButShiftReturnStaysANewline() {
    #expect(CheckInvitation.returnOpensCheck([]))
    #expect(!CheckInvitation.returnOpensCheck(.shift))
    #expect(CheckInvitation.returnOpensCheck(.command))
    #expect(CheckInvitation.returnOpensCheck([.shift, .command]), "upstream's universal chord")
    #expect(CheckInvitation.returnOpensCheck([.shift, .control]))
    #expect(!CheckInvitation.returnOpensCheck([.shift, .capsLock]), "Caps Lock is not a chord")
    #expect(!CheckInvitation.returnOpensCheck([.shift, .option]))
  }
}
