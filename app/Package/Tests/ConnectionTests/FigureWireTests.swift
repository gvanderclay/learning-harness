import API
import Foundation
import Testing
@testable import Connection

struct FigureWireTests {
  @Test func figureMapsIndependentlyOfOrdinaryTextAndKeepsSavedIdentity() throws {
    let data = Data(#"{"kind":"figure","id":"saved-figure","svg":"<svg/>","notes":"A point."}"#
      .utf8)
    let value = try JSONDecoder().decode(Components.Schemas.HistoryItem.self, from: data)
    let item = try WireMapping.item(value)
    #expect(item == .figure(id: "saved-figure", svg: "<svg/>", notes: "A point."))
    #expect(item.id == "saved-figure")
  }
}
