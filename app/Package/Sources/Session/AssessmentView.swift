import Connection
import Questions
import SwiftUI

struct AssessmentView: View {
  let assessment: Assessment
  var body: some View {
    VStack(alignment: .leading, spacing: 24) {
      Text("Your starting point").font(.title2.weight(.medium))
      ForEach(assessment.strands.indices, id: \.self) { index in
        VStack(alignment: .leading, spacing: 8) {
          Text(assessment.strands[index].name).font(.body.weight(.medium))
          LessonContent(markdown: assessment.strands[index].assessment)
        }
      }
      if let summary = assessment.summary { LessonContent(markdown: summary) }
    }
  }
}
