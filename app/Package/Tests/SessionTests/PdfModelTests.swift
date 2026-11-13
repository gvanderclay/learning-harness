import Connection
import Foundation
import Testing
@testable import Session

@MainActor
struct PdfModelTests {
  @Test func loadingSettingsIsNotConsentAndLostReceiptOnlyReloads() async {
    let backend = PdfSettingsBackend()
    let model = PdfModelModel(transport: .init(
      load: { await backend.load() },
      start: { id, identity in try await backend.start(id, identity) },
      cancel: { id in await backend.cancel(id) }
    ))
    await model.load()
    #expect(await backend.starts == 0)
    #expect(model.status?.state == .missing)
    await model.download()
    #expect(await backend.starts == 1)
    #expect(model.uncertain)
    #expect(!model.canDownload)
    await model.load()
    #expect(await backend.starts == 1, "GET never retries POST")
    #expect(model.status?.state == .downloading)
    await model.cancel()
    #expect(model.status?.state == .cancelled)
  }

  @Test func pdfFailureLabelIsNeutralAndDeliveryStaysPlain() {
    let source = SourceRead(tool: .pdf, target: "/notes/book.pdf", text: "PDF failed: denied")
    let section = SessionReadingContent.sourceSection(id: "pdf", [source], expanded: true)
    #expect(section.blocks.count == 1)
    #expect(section.blocks[0].kind == .process)
    #expect(section.blocks[0].text == "PDF reader result for book.pdf in notes")
    #expect(section.blocks[0].children[0].text == source.text)
    #expect(section.blocks[0].children[0].children[0]
      .text == "PDF reader result for book.pdf in notes")
    #expect(section.expanded)
  }
}

private actor PdfSettingsBackend {
  var starts = 0
  var value = PdfModelStatus(
    model: .init(
      name: "EmbeddingGemma 2",
      estimatedBytes: 310000000,
      repo: "pinned",
      revision: "rev",
      sha256: "hash"
    ),
    state: .missing
  )
  func load() -> PdfModelStatus { value }
  func start(_ id: String, _ identity: PdfModelStatus.Identity) throws -> PdfModelStatus {
    starts += 1
    value = .init(model: identity, state: .downloading, operationID: id)
    throw ConnectionFailure.unavailable("Lost receipt")
  }
  func cancel(_ id: String) -> PdfModelStatus {
    value = .init(model: value.model, state: .cancelled, operationID: id)
    return value
  }
}
