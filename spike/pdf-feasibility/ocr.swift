// Step 0 item 2 helper: local OCR with Apple Vision (no network), to check that
// rendered pages are legible. usage: swift ocr.swift <image.png>... (writes <image>.ocr.txt)
import Foundation
import Vision

for path in CommandLine.arguments.dropFirst() {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    let handler = VNImageRequestHandler(url: URL(fileURLWithPath: path))
    try handler.perform([request])
    let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
    try lines.joined(separator: "\n").write(toFile: path + ".ocr.txt", atomically: true, encoding: .utf8)
    print(path, lines.count, "lines")
}
