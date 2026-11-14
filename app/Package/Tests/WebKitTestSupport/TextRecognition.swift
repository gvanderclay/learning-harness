import CoreGraphics
import Vision

/// OCR is image processing, not native layout. Keep it off the main actor so concurrent
/// offscreen fixtures can finish their view tasks, rendering callbacks and native deadlines.
/// The immutable CGImage is captured on the main actor; Vision's value observations are Sendable.
@concurrent
func recognizeText(in image: CGImage) async throws -> [RecognizedTextObservation] {
  var request = RecognizeTextRequest()
  request.recognitionLevel = .accurate
  return try await request.perform(on: image)
}
