import Connection
import Questions
import SwiftUI

struct AssessmentView: View {
  let assessment: Assessment
  var body: some View {
    VStack(alignment: .leading) {
      Text("Probe complete. Ready for the teacher.").font(.headline)
      ForEach(assessment.strands.indices, id: \.self) { index in
        Text(assessment.strands[index].name).font(.headline)
        LessonContent(markdown: assessment.strands[index].assessment)
      }
      if let summary = assessment.summary { LessonContent(markdown: summary) }
    }
  }
}
