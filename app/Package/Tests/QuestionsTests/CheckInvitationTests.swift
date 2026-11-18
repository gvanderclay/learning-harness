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

}
