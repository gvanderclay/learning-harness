import Foundation
import SwiftUI
import Testing
import WebKit

@testable import Questions
@testable import WebKitTestSupport

@MainActor
struct LessonContentTests {
  @Test(.timeLimit(.minutes(1)), arguments: [false, true], [480, 980])
  func lessonSerifKeepsLearnerVoiceAndControlsInSystemSans(dark: Bool, width: Int) async throws {
    let page = OffscreenWebPage()
    page.view.frame.size.width = CGFloat(width)
    page.view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.boundedJavaScript(
      #"""
      const text = '# Heading\n\nA paragraph with **emphasis**, `code` and $x^2$.\n\n' +
        '- List item\n\n> Quote\n\n> [!IMPORTANT]\n> Key idea text\n\n' +
        '| Reader | Requests | p99 (ms) |\n| --- | ---: | ---: |\n' +
        '| Shared | 11 | 88 |\n| Independent | 88 | 111 |\n\n```text\nCode\n```';
      window.renderLesson(text);
      await document.fonts.ready;
      const family = node => getComputedStyle(node).fontFamily;
      const fragment = document.querySelector('.lesson-markdown');
      const fragmentFonts = [...fragment.querySelectorAll('p,li,td,th')].map(family);
      const fragmentNumerals = [...fragment.querySelectorAll('td,th')].map(node =>
        getComputedStyle(node).fontVariantNumeric);
      const fragmentHeading = family(fragment.querySelector('h1'));
      const fragmentHeight = window.measureLesson();
      const fragmentActual = Math.ceil(document.querySelector('#content').getBoundingClientRect().height);
      window.renderConversation([{id: 'typography', expanded: true, blocks: [
        {kind: 'label', text: 'Tutor'}, {kind: 'heading', text: 'Lesson'},
        {kind: 'subheading', text: 'Section'}, {kind: 'markdown', text},
        {kind: 'label', text: 'You'}, {kind: 'plain', text: 'I read `/tmp/notes.md`.'},
        {kind: 'thinking', text: 'Your thinking', children: [{kind: 'plain', text: 'One fetch?'}]},
        {kind: 'review', text: 'Check', children: [
          {kind: 'markdown', text: 'Which request should wait?'},
          {kind: 'response', state: 'correct', children: [
            {kind: 'option', state: 'selectedCorrect', children: [{kind: 'markdown', text: 'The later request.'}]},
            {kind: 'label', text: 'Confidence: 90%'}
          ]}
        ]},
        {kind: 'disclosure', text: 'Read notes', children: [
          {kind: 'output', text: 'File contents', children: [{kind: 'label', text: 'notes.md'}]}
        ]}
      ]}], 'typography', 1);
      await document.fonts.ready;
      const content = document.querySelector('#content');
      return {
        fragmentFonts, fragmentNumerals, fragmentHeading, fragmentHeight, fragmentActual,
        tableNumerals: [...content.querySelectorAll('td,th')].map(node =>
          getComputedStyle(node).fontVariantNumeric),
        serif: [...content.querySelectorAll('.lesson-markdown p,.lesson-markdown li,td,th')]
          .filter(node => !node.closest('.option-content')).map(family),
        sans: [...content.querySelectorAll('h1,h2,h3,.callout-label,.lesson-label,.lesson-plain,' +
          '.option-content p,' +
          '.thinking-label,.review-kind,.answer-verdict,.option-state,summary,.output-toggle,.file-path-chip')].map(family),
        code: [...content.querySelectorAll('pre,code')].map(family),
        math: family(content.querySelector('.katex')),
        callout: getComputedStyle(content.querySelector('.lesson-callout')).fontSize,
        bodyLine: getComputedStyle(content.querySelector('.lesson-markdown p')).lineHeight,
        height: window.measureConversation().height,
        actual: Math.ceil(content.getBoundingClientRect().height)
      };
      """#, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    for key in ["fragmentFonts", "serif"] {
      let fonts = try #require(values[key] as? [String])
      #expect(fonts.isEmpty == false)
      for font in fonts { #expect(font.hasPrefix("ui-serif"), "\(key): \(font)") }
    }
    for key in ["fragmentNumerals", "tableNumerals"] {
      #expect(values[key] as? [String] == Array(repeating: "tabular-nums", count: 9))
    }
    #expect(values["fragmentHeading"] as? String == "system-ui, sans-serif")
    let sans = try #require(values["sans"] as? [String])
    #expect(sans.isEmpty == false)
    for font in sans { #expect(font == "system-ui, sans-serif") }
    let code = try #require(values["code"] as? [String])
    for font in code { #expect(font.contains("monospace")) }
    #expect((values["math"] as? String)?.contains("KaTeX_Main") == true)
    #expect(values["callout"] as? String == "18px")
    #expect(values["bodyLine"] as? String == "24px")
    #expect(values["fragmentHeight"] as? Double == values["fragmentActual"] as? Double)
    #expect(values["height"] as? Double == values["actual"] as? Double)
  }

  @Test(.timeLimit(.minutes(1)))
  func questionFragmentsUseTheReadingScaleAndBlockSpacing() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.boundedJavaScript(
      #"""
      window.renderLesson('# One\n\n## Two\n\n### Three\n\n#### Four\n\n##### Five\n\n###### Six\n\n' +
        'Paragraph.\n\n- Item\n\n| Key | Value |\n| --- | --- |\n| a | b |\n\n' +
        '```text\nCode\n```\n\n> Quote');
      const content = document.querySelector('#content');
      const headings = [...content.querySelectorAll('h1,h2,h3,h4,h5,h6')].map(heading => {
        const style = getComputedStyle(heading);
        return [style.fontSize, style.fontWeight];
      });
      const blocks = [...(content.querySelector('.lesson-markdown') ?? content).children];
      const gaps = blocks.slice(1).map((block, index) =>
        block.getBoundingClientRect().top - blocks[index].getBoundingClientRect().bottom);
      window.renderLesson('> [!IMPORTANT]\n> ### Key heading');
      const calloutHeading = getComputedStyle(content.querySelector('.lesson-callout h3'));
      return {headings, gaps, calloutSize: calloutHeading.fontSize};
      """#, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    #expect(values["headings"] as? [[String]] == [
      ["22px", "500"], ["16px", "500"], ["16px", "500"],
      ["16px", "500"], ["16px", "500"], ["16px", "500"]
    ])
    let gaps = try #require(values["gaps"] as? [Double])
    #expect(gaps.count == 10)
    for gap in gaps { #expect(abs(gap - 12) < 0.5) }
    #expect(values["calloutSize"] as? String == "18px")
  }

  @Test(.timeLimit(.minutes(1)), arguments: [
    "- First\n- Last", "```text\nOnly code\n```", "> [!IMPORTANT]\n> Only a callout."
  ])
  func questionFragmentEdgesHaveNoExtraMargins(text: String) async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.boundedJavaScript(
      """
      window.renderLesson(text);
      await document.fonts.ready;
      const content = document.querySelector('#content').getBoundingClientRect();
      const markdown = document.querySelector('.lesson-markdown');
      const first = markdown.firstElementChild, last = markdown.lastElementChild;
      return {
        top: first.getBoundingClientRect().top - content.top,
        bottom: content.bottom - last.getBoundingClientRect().bottom,
        margins: [getComputedStyle(first).marginTop, getComputedStyle(last).marginBottom],
        reported: window.measureLesson(), actual: Math.ceil(content.height)
      };
      """, arguments: ["text": text], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    #expect(values["top"] as? Double == 0)
    #expect(values["bottom"] as? Double == 0)
    #expect(values["margins"] as? [String] == ["0px", "0px"])
    #expect(values["reported"] as? Double == values["actual"] as? Double)
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func learnerPathChipSharesTheTextBaselineWithoutGrowingTheLine(dark: Bool) async throws {
    let page = OffscreenWebPage()
    page.view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.boundedJavaScript(
      #"""
      const render = text => window.renderConversation([{id: 'baseline', blocks: [
        {kind: 'plain', text, children: []}
      ]}], 'baseline', 1);
      render('before file.md after');
      const lineHeight = document.querySelector('.lesson-plain').getBoundingClientRect().height;
      render('before `/tmp/file.md` after');
      await document.fonts.ready;
      const plain = document.querySelector('.lesson-plain');
      const probe = parent => {
        const marker = document.createElement('span');
        marker.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
        parent.append(marker);
        return marker.getBoundingClientRect().top;
      };
      const labelBaseline = probe(plain.querySelector('.file-path-label'));
      const textBaseline = probe(plain);
      return {
        lineHeight, actualHeight: plain.getBoundingClientRect().height,
        baselineDelta: labelBaseline - textBaseline
      };
      """#, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    #expect(values["lineHeight"] as? Double == 24)
    #expect(values["actualHeight"] as? Double == values["lineHeight"] as? Double)
    #expect(abs(values["baselineDelta"] as? Double ?? .infinity) < 0.1)
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true], [480, 980])
  func learnerPathChipContainsDescendersWhileKeepingTheLineAndEllipsis(
    dark: Bool,
    width: Int
  ) async throws {
    let page = OffscreenWebPage()
    page.view.frame.size.width = CGFloat(width)
    page.view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.boundedJavaScript(
      #"""
      await document.fonts.ready;
      const metrics = [];
      for (const italic of [false, true]) {
        for (const long of [false, true]) {
          const name = (long ? 'typography-jpg-'.repeat(20) : 'typography-jpg') + '.py';
          const plain = {kind: 'plain', text: '`/tmp/' + name + '`', children: []};
          window.renderConversation([{id: 'descenders', blocks: italic ? [
            {kind: 'thinking', text: 'Your thinking', children: [plain]}
          ] : [plain]}], 'descenders', metrics.length + 1);
          const line = document.querySelector('.lesson-plain');
          const label = line.querySelector('.file-path-label');
          const range = document.createRange();
          range.selectNodeContents(label);
          const glyphs = range.getBoundingClientRect();
          const bounds = label.getBoundingClientRect();
          metrics.push({
            italic, long, topInset: glyphs.top - bounds.top,
            bottomInset: bounds.bottom - glyphs.bottom,
            leftInset: glyphs.left - bounds.left, rightInset: bounds.right - glyphs.right,
            lineHeight: line.getBoundingClientRect().height,
            truncated: label.scrollWidth > label.clientWidth,
            ellipsis: getComputedStyle(label).textOverflow
          });
        }
      }
      return metrics;
      """#, arguments: [:], in: nil, contentWorld: .page)
    let metrics = try #require(result as? [[String: Any]])
    #expect(metrics.count == 4)
    for metric in metrics {
      #expect((metric["topInset"] as? Double ?? -.infinity) >= 0)
      #expect((metric["bottomInset"] as? Double ?? -.infinity) >= 0)
      if metric["long"] as? Bool == false {
        #expect((metric["leftInset"] as? Double ?? -.infinity) >= 0)
        #expect((metric["rightInset"] as? Double ?? -.infinity) >= 0)
      }
      #expect(metric["lineHeight"] as? Double == 24)
      #expect(metric["truncated"] as? Bool == metric["long"] as? Bool)
      #expect(metric["ellipsis"] as? String == "ellipsis")
    }
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true], [480, 980])
  func learnerPathsAndThinkingKeepTheirLiteralPresentation(dark: Bool, width: Int) async throws {
    let page = OffscreenWebPage()
    page.view.frame.size.width = CGFloat(width)
    page.view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    try await page.load()
    defer { page.view.stopLoading() }
    let text = "**literal** $x$ <script>bad</script>\nRead `/tmp/one.md` and `~/notes/`."
    let card = QuestionCard(id: CardID("paths"), content: .ask(
      text: "Choose", details: nil, options: [], multiSelect: false), restored: .ask(
      selected: [], text: text, other: text, thinking: text, readingThinking: text))
    let longPath = "/tmp/" + String(repeating: "long-filename-", count: 20) + ".md"
    let sections = [LessonSection(id: "message", blocks: [.init(.plain, text),
                                                          .init(.plain, "`\(longPath)`")])] +
      [try #require(card.documentSection(id: "answer"))]
    let payload = String(decoding: try JSONEncoder().encode(sections), as: UTF8.self)
    let result = try await page.view.boundedJavaScript(
      """
      window.renderConversation(JSON.parse(payload), 'learner-paths', 1);
      await document.fonts.ready;
      const content = document.querySelector('#content');
      const plains = [...content.querySelectorAll('.lesson-plain')].filter(p => !p.textContent.startsWith('long-filename-'));
      const longChip = content.querySelector('section > .lesson-plain:nth-child(2) .file-path-chip');
      const thoughts = [...content.querySelectorAll('.lesson-thinking')];
      return {
        counts: plains.map(p => p.querySelectorAll('.file-path-chip').length),
        literals: plains.every(p => p.textContent.startsWith('**literal** $x$ <script>bad</script>\\n') ||
          p.textContent.startsWith('“**literal** $x$ <script>bad</script>\\n')),
        unsafe: !!content.querySelector('a,button,input,script,strong,.katex'),
        labels: [...content.querySelectorAll('.file-path-chip')].every(chip =>
          chip.title === chip.getAttribute('aria-label') && chip.getAttribute('role') === 'img' &&
          chip.querySelector('svg[aria-hidden="true"]') &&
          (['one.md', 'notes'].includes(chip.textContent) || chip === longChip)),
        fits: [...content.querySelectorAll('.file-path-chip')].every(chip =>
          chip.getBoundingClientRect().right <= innerWidth),
        thoughts: thoughts.length === 2 && thoughts.every(thought => {
          const plain = thought.querySelector('.lesson-plain');
          const style = getComputedStyle(plain);
          return style.fontStyle === 'italic' && style.opacity === '1' &&
            style.color === getComputedStyle(content).color &&
            parseFloat(getComputedStyle(thought).borderLeftWidth) > 0 &&
            getComputedStyle(thought).borderTopWidth === '0px' &&
            !thought.closest('details') && plain.getBoundingClientRect().height > 0;
        }),
        upright: getComputedStyle(plains[0]).fontStyle === 'normal',
        truncated: longChip.querySelector('.file-path-label').scrollWidth >
          longChip.querySelector('.file-path-label').clientWidth,
        height: window.measureConversation().height
      };
      """, arguments: ["payload": payload], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    #expect(values["counts"] as? [Int] == [2, 2, 2, 2, 2])
    for flag in ["literals", "labels", "fits", "thoughts", "upright", "truncated"] {
      #expect(values[flag] as? Bool == true, "\(flag), width \(width)")
    }
    #expect(values["unsafe"] as? Bool == false)
    // Reuse the existing disposable production-WebKit capture convention.
    page.view.frame.size.height = try #require(values["height"] as? Double)
    let snapshot = try await page.view.takeSnapshot(configuration: nil)
    let tiff = try #require(snapshot.tiffRepresentation)
    let bitmap = try #require(NSBitmapImageRep(data: tiff))
    let png = try #require(bitmap.representation(using: .png, properties: [:]))
    let directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("../../../../.scratch/tmp/answer-review", isDirectory: true)
      .standardizedFileURL
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try png
      .write(to: directory
        .appendingPathComponent("learner-\(dark ? "dark" : "light")-\(width).png"))
  }

  /// LearnHarness src/core/file-paths.ts: complete equal-width backtick runs,
  /// rooted syntax only, one-space padding, and no nested-span reinterpretation.
  @Test(.timeLimit(.minutes(1)))
  func learnerPathDetectionCopiesUpstreamBoundaries() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let examples: [(String, [String])] = [
      (#"`/tmp/file.md` `~/notes/` `C:\work\code.ts` `\\host\share\file`"#,
       ["/tmp/file.md", "~/notes/", #"C:\work\code.ts"#, #"\\host\share\file"#]),
      (#"before`/tmp/file`after `` /tmp/a`b ``"#, ["/tmp/file", "/tmp/a`b"]),
      ("` /tmp/padded ` `/tmp/double\\\"quote`", ["/tmp/padded", "/tmp/double\\\"quote"]),
      ("`/` `~/` `C:\\` `\\\\host\\share\\`", ["/", "~/", "C:\\", "\\\\host\\share\\"]),
      (
        #"/tmp/bare '/tmp/single' "/tmp/double" `relative/file` `./file` `../file` `~user/file` `K:/file` `ſ:/file`"#,
        []
      ),
      (#"``code `/tmp/inside` code`` `/tmp/outside`"#, ["/tmp/outside"]),
      (#"``/tmp/mismatched`"#, []),
      ("`/tmp/line\nbreak` `/tmp/tab\tbreak` `/tmp/control\u{7F}` `/tmp/\u{2028}`", []),
      ("`  /tmp/two-spaces  ` `   ` `\\\\host`", []),
      (#"`/tmp/<img src=x>.md` `/tmp/it's.md`"#, ["/tmp/<img src=x>.md", "/tmp/it's.md"]),
    ]
    for (source, paths) in examples {
      let result = try await page.view.boundedJavaScript(
        """
        window.renderConversation([{id: 'paths', blocks: [{kind: 'plain', text, children: []}]}], 'paths', 1);
        const plain = document.querySelector('.lesson-plain');
        return {
          paths: [...plain.querySelectorAll('.file-path-chip')].map(chip => chip.title),
          literal: plain.textContent,
          unsafe: !!plain.querySelector('img,script,a,button,input')
        };
        """, arguments: ["text": source], in: nil, contentWorld: .page)
      let values = try #require(result as? [String: Any])
      #expect(values["paths"] as? [String] == paths, "\(source)")
      if paths.isEmpty { #expect(values["literal"] as? String == source) }
      #expect(values["unsafe"] as? Bool == false)
    }
    // Known labels and icon choices, independent of the detector's implementation.
    let presentations: [(String, String, String)] = [
      ("/tmp/figure.PNG", "figure.PNG", "fileImage"),
      ("/tmp/lecture.mp3", "lecture.mp3", "fileAudio"),
      ("/tmp/clip.mp4", "clip.mp4", "fileVideo"),
      ("/tmp/course.zip", "course.zip", "fileArchive"),
      ("/tmp/data.csv", "data.csv", "fileSpreadsheet"),
      ("/tmp/example.ts", "example.ts", "fileCode"),
      ("/tmp/notes.md", "notes.md", "fileText"),
      ("/tmp/unknown.xyz", "unknown.xyz", "file"),
      ("/tmp/folder.pdf/", "folder.pdf", "folder"),
      ("/tmp/unmarked-folder", "unmarked-folder", "file"),
      (#"C:\work\code.ts"#, "code.ts", "fileCode"),
      (#"\\host\share\file.txt"#, "file.txt", "fileText"),
      (#"/tmp/a\b.txt"#, #"a\b.txt"#, "fileText"),
      ("/", "/", "folder"), ("~/", "~/", "folder"),
      ("C:\\", "C:\\", "folder"), ("C:/", "C:/", "folder"),
      (#"\\host\share"#, "share", "file"),
      ("\\\\host\\share\\", "share", "folder"),
    ]
    for (path, label, icon) in presentations {
      let result = try await page.view.boundedJavaScript(
        """
        window.renderConversation([{id: 'paths', blocks: [
          {kind: 'plain', text: 'before`' + path + '`after', children: []}
        ]}], 'paths', 1);
        const plain = document.querySelector('.lesson-plain');
        const chip = plain.querySelector('.file-path-chip');
        return {
          path: chip?.title, label: chip?.textContent,
          icon: chip?.querySelector('svg').classList.contains('icon-' + icon),
          around: [...plain.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent),
          combined: plain.textContent
        };
        """, arguments: ["path": path, "icon": icon], in: nil, contentWorld: .page)
      let values = try #require(result as? [String: Any])
      #expect(values["path"] as? String == path)
      #expect(values["label"] as? String == label)
      #expect(values["icon"] as? Bool == true, "\(path): \(icon)")
      #expect(values["around"] as? [String] == ["before", "after"])
      #expect(values["combined"] as? String == "before\(label)after")
    }
  }

  @Test(.timeLimit(.minutes(1)))
  func markdownHeadingsUseTheReadingTypeScale() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.boundedJavaScript(
      #"""
      const text = '# One\n\n## Two\n\n### Three\n\n#### Four\n\n##### Five\n\n###### Six';
      window.renderConversation([{id: 'headings', expanded: false, blocks: [
        {kind: 'markdown', text, children: []},
        {kind: 'disclosure', text: 'Read spec', children: [
          {kind: 'markdown', text, children: []}
        ]}
      ]}], 'headings', 1);
      return [...document.querySelectorAll('.lesson-markdown')].map(markdown =>
        [...markdown.querySelectorAll('h1,h2,h3,h4,h5,h6')].map(heading => {
          const style = getComputedStyle(heading);
          return [style.fontSize, style.fontWeight];
        })
      );
      """#, arguments: [:], in: nil, contentWorld: .page)
    let groups = try #require(result as? [[[String]]])
    #expect(groups.count == 2)
    for headings in groups {
      #expect(headings == [
        ["22px", "500"], ["16px", "500"], ["16px", "500"],
        ["16px", "500"], ["16px", "500"], ["16px", "500"]
      ])
    }
  }

  @Test(.timeLimit(.minutes(1)))
  func calloutHeadingsKeepTheKeyIdeaSize() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.boundedJavaScript(
      #"""
      const text = '> [!IMPORTANT]\n> # One\n>\n> ## Two\n>\n> ### Three\n>\n> #### Four\n>\n> ##### Five\n>\n> ###### Six';
      window.renderConversation([{id: 'callout-headings', expanded: false, blocks: [
        {kind: 'markdown', text, children: []}
      ]}], 'callout-headings', 1);
      return [...document.querySelectorAll('.lesson-callout h1,.lesson-callout h2,' +
        '.lesson-callout h3,.lesson-callout h4,.lesson-callout h5,.lesson-callout h6')].map(node => {
          const style = getComputedStyle(node);
          return [style.fontSize, style.fontWeight];
        });
      """#, arguments: [:], in: nil, contentWorld: .page)
    #expect(result as? [[String]] == Array(repeating: ["18px", "500"], count: 6))
  }

  @Test(.timeLimit(.minutes(1)))
  func nestedCodeKeepsItsOwnMarginsInAList() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.boundedJavaScript(
      #"""
      window.renderConversation([{id: 'list-code', expanded: false, blocks: [
        {kind: 'markdown', text: '- Before\n  ```text\n  Code\n  ```\n- After', children: []}
      ]}], 'list-code', 1);
      const code = document.querySelector('li pre');
      const style = getComputedStyle(code);
      const text = document.createRange();
      text.selectNode(code.parentElement.firstChild);
      return {
        margins: [style.marginTop, style.marginBottom],
        gap: code.getBoundingClientRect().top - text.getBoundingClientRect().bottom
      };
      """#, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    #expect(values["margins"] as? [String] == ["16px", "16px"])
    #expect((values["gap"] as? Double ?? 0) >= 16)
  }

  @Test(.timeLimit(.minutes(1)))
  func toolOutputKeepsItsOriginalDisclosureLabelAndToggleGaps() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let long = String(repeating: "Output line\n", count: 100)
    let sections = [LessonSection(id: "output-spacing", blocks: [
      .init(.disclosure, "Single read", children: [.init(.output, long)]),
      .init(.disclosure, "Multiple reads", children: [
        .init(.output, long, children: [.init(.label, "Read README.md")])
      ])
    ], expanded: true)]
    let payload = String(decoding: try JSONEncoder().encode(sections), as: UTF8.self)
    let result = try await page.view.boundedJavaScript(
      """
      window.renderConversation(JSON.parse(payload), 'output-spacing', 1);
      const [single, labelled] = document.querySelectorAll('.lesson-output-step');
      const toggles = [single, labelled].map(node => node.querySelector('.output-toggle'));
      const deadline = performance.now() + 8000;
      while (toggles.some(toggle => toggle.hidden)) {
        if (performance.now() >= deadline) { throw new Error('Timed out waiting for Show all'); }
        await new Promise(r => setTimeout(r, 20));
      }
      const output = node => node.querySelector('pre');
      const gap = (before, after) =>
        after.getBoundingClientRect().top - before.getBoundingClientRect().bottom;
      return {
        summaryToOutput: gap(single.parentElement.querySelector('summary'), output(single)),
        labelToOutput: gap(labelled.querySelector('.lesson-output-head'), output(labelled)),
        outputToToggle: gap(output(single), single.querySelector('.output-toggle'))
      };
      """, arguments: ["payload": payload], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Double])
    for (name, expected) in [
      "summaryToOutput": 12.0,
      "labelToOutput": 12.0,
      "outputToToggle": 16.0
    ] {
      let actual = try #require(values[name])
      #expect(abs(actual - expected) < 0.5, "\(name)")
    }
  }

  @Test(.timeLimit(.minutes(1)))
  func markdownBlocksHaveEvenSpacingAroundWideContent() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.boundedJavaScript(
      #"""
      const text = 'Paragraph.\n\n# Heading\n\n- First\n- Second\n\n' +
        '| Key | Value |\n| --- | --- |\n| a | b |\n\n' +
        '```mermaid\nflowchart LR\n A --> B\n```\n\n' +
        '```text\nCode\n```\n\n> Quote\n\nLast paragraph.';
      window.renderConversation([{id: 'spacing', expanded: false, blocks: [
        {kind: 'markdown', text, children: []}
      ]}], 'spacing', 1);
      await window.renderConversationDiagrams();
      const markdown = document.querySelector('.lesson-markdown');
      const blocks = [...markdown.children];
      return {
        count: blocks.length,
        gaps: blocks.slice(1).map((block, index) =>
          block.getBoundingClientRect().top - blocks[index].getBoundingClientRect().bottom),
        wideMargins: [...markdown.querySelectorAll('table,figure,pre')].map(block =>
          getComputedStyle(block).marginBottom),
        firstMargin: getComputedStyle(blocks[0]).marginTop,
        lastMargin: getComputedStyle(blocks.at(-1)).marginBottom
      };
      """#, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    #expect(values["count"] as? Int == 8)
    let gaps = try #require(values["gaps"] as? [Double])
    #expect(gaps.count == 7)
    for gap in gaps { #expect(abs(gap - 12) < 0.5) }
    #expect(values["wideMargins"] as? [String] == ["0px", "0px", "0px"])
    #expect(values["firstMargin"] as? String == "0px")
    #expect(values["lastMargin"] as? String == "0px")
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func conversationDiagramsRenderLocallyWithReadableFailure(dark: Bool) async throws {
    let page = OffscreenWebPage()
    page.view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.boundedJavaScript(
      #"""
      const section = (id, text) => ({
        id, expanded: false, blocks: [{kind: 'markdown', text, children: []}]
      });
      window.renderLesson('```mermaid\nflowchart LR\n A --> B\n```');
      const fragmentDidNotLoad = !window.mermaid;
      window.renderConversation([
        section('good', '```mermaid\nsequenceDiagram\n rect rgb(128,128,128)\n Client->>Cache: Read\n end\n Note over Cache: Stored\n```'),
        section('bad', '```mermaid\nnot a diagram\n```'),
        section('links', '```mermaid\nflowchart LR\n A --> B\n click A "https://example.invalid"\n```')
      ], 'g', 1);
      // Loading source is deliberately hidden; compare the failure with its authored input.
      const originalBadSource = 'not a diagram';
      await window.renderConversationDiagrams();
      const nodes = document.querySelectorAll('.diagram');
      const config = window.mermaid.mermaidAPI.getConfig();
      return {
        systemFont: config.fontFamily === 'system-ui, sans-serif' &&
          config.themeVariables.fontFamily === 'system-ui, sans-serif',
        flatTheme: config.themeVariables.dropShadow === 'none',
        shadows: [...document.querySelectorAll('.diagram svg,.diagram svg *')].flatMap(node => {
          const style = getComputedStyle(node);
          return style.filter === 'none' && style.boxShadow === 'none' ? [] :
            [`${node.tagName}.${node.getAttribute('class')}: ${style.filter}; ${style.boxShadow}`];
        }),
        systemLabels: [...nodes[0].querySelectorAll('text')].every(node =>
          getComputedStyle(node).fontFamily === 'system-ui, sans-serif'),
        systemFlowchartLabels: [...nodes[2].querySelectorAll('foreignObject .nodeLabel')].length === 2 &&
          [...nodes[2].querySelectorAll('foreignObject .nodeLabel, foreignObject .nodeLabel *')].every(node =>
            getComputedStyle(node).fontFamily === 'system-ui, sans-serif'),
        fragmentDidNotLoad,
        good: nodes[0].dataset.diagramState === 'rendered' && !!nodes[0].querySelector('svg'),
        fallback: nodes[1].dataset.diagramState === 'fallback' &&
          nodes[1].querySelector('code').textContent === originalBadSource,
        linksRendered: nodes[2].dataset.diagramState === 'rendered',
        inert: !document.querySelector('#content a[href], #content [onclick], #content img, #content image'),
        local: performance.getEntriesByType('resource').every(r => r.name.startsWith('file:')),
        dark: matchMedia('(prefers-color-scheme: dark)').matches,
        height: window.measureConversation().height
      };
      """#, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    for flag in [
      "systemFont",
      "flatTheme",
      "systemLabels",
      "systemFlowchartLabels",
      "fragmentDidNotLoad",
      "good",
      "fallback",
      "linksRendered",
      "inert",
      "local"
    ] {
      #expect(values[flag] as? Bool == true, "\(flag)")
    }
    #expect(values["shadows"] as? [String] == [])
    #expect(values["dark"] as? Bool == dark)
    #expect((values["height"] as? Double ?? 0) > 0)
  }

  @Test(.timeLimit(.minutes(1)))
  func diagramRedrawsOnSamePageAppearanceChange() async throws {
    let page = OffscreenWebPage()
    page.view.appearance = NSAppearance(named: .aqua)
    try await page.load()
    defer { page.view.stopLoading() }
    let first = try await page.view.boundedJavaScript(
      #"""
      window.renderConversation([{id:'a', expanded:false, blocks:[
        {kind:'markdown', text:'```mermaid\nflowchart LR\n A --> B\n```', children:[]}
      ]}], 'g', 1);
      await window.renderConversationDiagrams();
      window.firstDiagram = document.querySelector('.diagram svg');
      return window.firstDiagram?.outerHTML;
      """#, arguments: [:], in: nil, contentWorld: .page)
    let light = try #require(first as? String)
    page.view.appearance = NSAppearance(named: .darkAqua)
    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: .seconds(8))
    var changed = false
    while clock.now < deadline {
      changed = try await page.view.boundedJavaScript(
        """
        await window.renderConversationDiagrams();
        return matchMedia('(prefers-color-scheme: dark)').matches &&
          document.querySelector('.diagram svg') !== window.firstDiagram;
        """, arguments: [:], in: nil, contentWorld: .page) as? Bool == true
      if changed { break }
      try await Task.sleep(for: .milliseconds(20))
    }
    #expect(changed)
    let dark = try await page.view.boundedEvaluateJavaScript(
      "document.querySelector('.diagram svg')?.outerHTML") as? String
    #expect(dark != light)
  }

  @Test(.timeLimit(.minutes(1)))
  func diagramCompletionDiscardsReplacedSectionsAndCoalescesSnapshots() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.boundedJavaScript(
      #"""
      const section = text => ({
        id: 'a', expanded: false,
        blocks: [{kind: 'markdown', text: '```mermaid\n' + text + '\n```', children: []}]
      });
      window.renderConversation([section('flowchart LR\n A --> B')], 'g', 1);
      await window.renderConversationDiagrams();
      let release, entered;
      const started = new Promise(resolve => { entered = resolve; });
      const blocked = new Promise(resolve => { release = resolve; });
      const calls = [];
      window.mermaid.render = async (id, source) => {
        source = source.trim();
        calls.push(source);
        if (source === 'old') { entered(); await blocked; }
        return {svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>' + source + '</text></svg>'};
      };
      window.renderConversation([section('old')], 'g', 2);
      await started;
      const detached = document.querySelector('.diagram');
      for (let revision = 3; revision < 30; revision += 1) {
        window.renderConversation([section('obsolete-' + revision)], 'g', revision);
      }
      window.renderConversation([section('latest')], 'new-session', 0);
      release();
      await window.renderConversationDiagrams();
      return {
        calls,
        detached: !detached.isConnected && !detached.querySelector('svg'),
        latest: document.querySelector('.diagram svg text')?.textContent === 'latest',
        generation: window.measureConversation().generation,
        count: document.querySelectorAll('.diagram').length
      };
      """#, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    #expect(values["calls"] as? [String] == ["old", "latest"])
    #expect(values["detached"] as? Bool == true)
    #expect(values["latest"] as? Bool == true)
    #expect(values["generation"] as? String == "new-session")
    #expect(values["count"] as? Int == 1)
  }

  @Test(.timeLimit(.minutes(1)))
  func currencyAndMalformedMathStayReadableThroughTheTokenizer() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.boundedJavaScript(
      #"""
      window.renderLesson('Costs $5 per month or $50. Then $x$ and $x^2$. Unclosed $oops.');
      const content = document.querySelector('#content');
      const currency = content.textContent.includes('Costs $5 per month or $50.');
      const math = content.querySelectorAll('.katex').length;
      const unclosed = content.textContent.includes('$oops');
      window.renderLesson('$\\unknowncommand{x}$');
      const malformed = content.textContent.includes('unknowncommand');
      window.renderLesson('| Whole word | Value |\n| --- | --- |\n| supercalifragilisticexpialidocious | 1 |\n\n> Quote');
      return {
        currency, math, unclosed, malformed,
        wholeWords: getComputedStyle(content.querySelector('td')).overflowWrap === 'normal',
        sideways: getComputedStyle(content.querySelector('table')).overflowX === 'auto',
        quote: parseFloat(getComputedStyle(content.querySelector('blockquote')).borderLeftWidth) > 0,
        root: getComputedStyle(document.documentElement).overflowX === 'hidden'
      };
      """#, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    for flag in ["currency", "unclosed", "malformed", "wholeWords", "sideways", "quote", "root"] {
      #expect(values[flag] as? Bool == true, "\(flag)")
    }
    #expect(values["math"] as? Int == 2)
  }

  /// Ports LearnHarness tests/render-md-blocks.test.tsx "key-idea callouts"; the look
  /// deviates by design (spec §11).
  @Test(.timeLimit(.minutes(1)))
  func githubAlertMarkersRenderAsKeyIdeasWithoutTheMarker() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let result = try await page.view.boundedJavaScript(
      #"""
      const content = document.querySelector('#content');
      const render = (text) => {
        window.renderLesson(text);
        const box = content.querySelector('.lesson-callout');
        return {
          box: !!box, kind: box?.dataset.alertKind ?? null, text: content.textContent,
          paragraphs: box ? box.querySelectorAll('p').length : 0,
          quote: !!content.querySelector('blockquote')
        };
      };
      const important = render('> [!IMPORTANT]\n> ALL X is done through **Y**.');
      const callout = content.querySelector('.lesson-callout');
      const style = getComputedStyle(callout);
      const look = [style.fontSize, style.fontWeight, style.borderTopWidth, style.backgroundColor];
      const labelStyle = getComputedStyle(callout.firstElementChild);
      const rule = getComputedStyle(callout.firstElementChild, '::after');
      const label = [
        callout.firstElementChild.textContent, labelStyle.fontSize, labelStyle.color,
        rule.width, rule.borderTopWidth,
        getComputedStyle(callout.querySelector('p')).fontSize
      ];
      const secondary = getComputedStyle(document.documentElement)
        .getPropertyValue('--review-secondary').trim();
      const probe = document.createElement('span');
      probe.style.color = secondary;
      document.body.append(probe);
      const secondaryColor = getComputedStyle(probe).color;
      probe.remove();
      const referenced = '> [!IMPORTANT]\n> A [label][ref].\n\n[ref]: https://example.invalid';
      window.renderLesson(referenced);
      const fragmentLink = content.querySelector('.lesson-callout')?.textContent.trim() ?? '';
      const section = (text, streaming) => ({
        id: 's', expanded: false, streaming,
        blocks: [{kind: 'markdown', text, children: []}]
      });
      window.renderConversation([section(referenced, false)], 'callouts', 1);
      const conversationLink = content.querySelector('.lesson-callout')?.textContent.trim() ?? '';
      window.renderConversation([section('Before.\n\n> [!IMPOR', true)], 'stream', 1);
      const partial = content.textContent;
      window.renderConversation([section('Before.\n\n> [!IMPORTANT]\n> Shared reads.', true)], 'stream', 2);
      const streamed = content.querySelector('.lesson-callout');
      window.renderConversation([section('Before.\n\n> [!IMPORTANT]\n> Shared reads.', false)], 'stream', 3);
      const settled = content.querySelector('.lesson-callout');
      window.renderConversation([section('Before.\n\n> [!IMPORTANT]\n> Shared reads.\n\nAfter.', true)], 'stream', 4);
      const calloutStyle = getComputedStyle(settled);
      const calloutSpacing = [calloutStyle.marginTop, calloutStyle.marginBottom];
      const stream = {
        partialIsQuote: partial.includes('[!IMPOR'),
        callout: streamed?.textContent.trim() ?? '',
        reused: streamed === settled && settled === content.querySelector('.lesson-callout'),
        anchored: window.measureConversation().anchors.length > 0
      };
      return {
        important, kinds: ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'].map((kind) => {
          const r = render(`> [!${kind}]\n> Load-bearing words.`);
          return r.box && r.kind === kind.toLowerCase() && !r.text.includes('[!');
        }),
        standalone: render('> [!IMPORTANT]\n>\n> The payoff lands here.'),
        multi: render('> [!IMPORTANT]\n> First the truth.\n>\n> Then the payoff.'),
        plain: render('> Just an ordinary quote.'),
        inline: render('> [!IMPORTANT] not a marker line'),
        look, label, secondaryColor, fragmentLink, conversationLink, stream, calloutSpacing
      };
      """#, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    let important = try #require(values["important"] as? [String: Any])
    #expect(important["box"] as? Bool == true)
    #expect(important["kind"] as? String == "important")
    #expect((important["text"] as? String)?.contains("ALL X is done through Y.") == true)
    #expect((important["text"] as? String)?.contains("[!IMPORTANT]") == false)
    #expect(important["quote"] as? Bool == false)
    #expect(values["kinds"] as? [Bool] == Array(repeating: true, count: 5))
    let standalone = try #require(values["standalone"] as? [String: Any])
    #expect(standalone["box"] as? Bool == true)
    #expect(standalone["paragraphs"] as? Int == 1, "the marker's own paragraph is dropped")
    #expect((standalone["text"] as? String)?.contains("[!") == false)
    let multi = try #require(values["multi"] as? [String: Any])
    #expect(multi["paragraphs"] as? Int == 2)
    for name in ["plain", "inline"] {
      let plain = try #require(values[name] as? [String: Any])
      #expect(plain["box"] as? Bool == false, "\(name) stays an ordinary quote")
      #expect(plain["quote"] as? Bool == true, "\(name)")
    }
    #expect(
      values["look"] as? [String] == ["18px", "500", "0px", "rgba(0, 0, 0, 0)"],
      "set in type, not a box"
    )
    let label = try #require(values["label"] as? [String])
    #expect(
      label == [
        "Key idea",
        "14px",
        values["secondaryColor"] as? String ?? "",
        "32px",
        "1px",
        "18px"
      ],
      "static label in the review-label colour, 32 px rule, 18 px idea"
    )
    for name in ["fragmentLink", "conversationLink"] {
      #expect(values[name] as? String == "Key ideaA label.", "\(name): reference links resolve")
    }
    let stream = try #require(values["stream"] as? [String: Any])
    #expect(stream["partialIsQuote"] as? Bool == true, "an unfinished marker stays visible text")
    #expect(stream["callout"] as? String == "Key ideaShared reads.")
    #expect(stream["reused"] as? Bool == true, "settling and appending keep the callout node")
    #expect(values["calloutSpacing"] as? [String] == ["20px", "20px"])
  }
  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func toolOutputIsCappedWithAShowAllPerStepAndLabelsAreLegible(dark: Bool) async throws {
    let page = OffscreenWebPage()
    page.view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    try await page.load()
    defer { page.view.stopLoading() }
    let long = (1...300).map { "README.md:\($0): caching line \($0)" }.joined(separator: "\n")
    let tricky = "# Not a heading\n<b>not bold</b>\n```\n" + String(repeating: "x", count: 300)
    let section = LessonSection(id: "reads", blocks: [
      .init(.label, "The tutor looked through your files in 2 steps"),
      .init(.disclosure, "Show what the tutor read", children: [
        .init(.output, long, children: [.init(.label, "Searched SDE-Roadmap for “cach”")]),
        .init(.output, tricky, children: [.init(.label, "Read README.md in SDE-Roadmap")]),
      ]),
    ], expanded: true)
    let payload = String(decoding: try JSONEncoder().encode([section]), as: UTF8.self)
    let result = try await page.view.boundedJavaScript(
      """
      window.renderConversation(JSON.parse(payload), 'reads', 1);
      await document.fonts.ready;
      const outputs = [...document.querySelectorAll('pre.lesson-output')];
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d');
      const rgb = color => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
      };
      const luminance = color => rgb(color).map(c => {
        const v = c / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const contrast = node => {
        let background = node;
        while (background.parentElement &&
          getComputedStyle(background).backgroundColor === 'rgba(0, 0, 0, 0)') {
          background = background.parentElement;
        }
        const a = luminance(getComputedStyle(node).color);
        const b = luminance(getComputedStyle(background).backgroundColor);
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      };
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      const frame = () => new Promise(r => setTimeout(r, 50));
      await frame();
      const [longToggle, shortToggle] = outputs.map(o => o.parentElement.querySelector('.output-toggle'));
      const capped = outputs[0].getBoundingClientRect().height <= 16 * rem + 0.5 &&
        outputs[0].scrollHeight > outputs[0].clientHeight + 100;
      const offered = !longToggle.hidden && longToggle.textContent === 'Show all' &&
        outputs[0].parentElement.classList.contains('clipped');
      const shortUncut = shortToggle.hidden && !outputs[1].parentElement.classList.contains('clipped');
      const toggleContrast = contrast(longToggle);
      longToggle.click();
      await frame();
      const expanded = outputs[0].clientHeight >= outputs[0].scrollHeight - 1 &&
        outputs[0].clientHeight > 16 * rem && longToggle.textContent === 'Show less' &&
        longToggle.getAttribute('aria-expanded') === 'true' && !longToggle.hidden;
      const expandKeeps = window.measureConversation().keep;
      longToggle.click();
      const afterCollapse = window.measureConversation();
      const toggleAnchor = afterCollapse.anchors.find(a => a.id === afterCollapse.keep);
      const kept = typeof afterCollapse.keep === 'string' && expandKeeps === undefined &&
        Math.abs(toggleAnchor.top - (longToggle.getBoundingClientRect().top -
          document.querySelector('#content').getBoundingClientRect().top)) < 0.5 &&
        window.measureConversation().keep === undefined;
      await frame();
      const collapsed = outputs[0].getBoundingClientRect().height <= 16 * rem + 0.5 &&
        longToggle.textContent === 'Show all' && longToggle.getAttribute('aria-expanded') === 'false';
      return {
        count: outputs.length,
        verbatim: outputs[0]?.textContent === expected[0] && outputs[1]?.textContent === expected[1],
        plain: outputs.every(o => o.children.length === 0) &&
          outputs[0].parentElement.querySelector('.lesson-label')?.textContent === 'Searched SDE-Roadmap for “cach”',
        capped, offered, shortUncut, expanded, collapsed, kept,
        wraps: outputs.every(o => o.scrollWidth <= o.clientWidth + 1),
        labels: Math.min(...[...document.querySelectorAll('.lesson-label')].map(contrast)),
        output: Math.min(...outputs.map(contrast), toggleContrast)
      };
      """, arguments: ["payload": payload, "expected": [long, tricky]], in: nil,
      contentWorld: .page)
    let values = try #require(result as? [String: Any])
    #expect(values["count"] as? Int == 2)
    for flag in [
      "verbatim", "plain", "capped", "offered", "shortUncut", "expanded", "collapsed", "kept",
      "wraps",
    ] {
      #expect(values[flag] as? Bool == true, "\(flag), dark \(dark)")
    }
    #expect((values["labels"] as? Double ?? 0) >= 4.5, "label contrast, dark \(dark)")
    #expect((values["output"] as? Double ?? 0) >= 4.5, "output and Show all contrast, dark \(dark)")
  }

  /// A single read has no step label; when a second read joins the group, the first read's
  /// output node and the learner's Show all must survive the labels appearing.
  @Test(.timeLimit(.minutes(1)))
  func addingAReadKeepsTheFirstOutputAndItsExpansion() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let long = (1...300).map { "line \($0)" }.joined(separator: "\n")
    func section(_ steps: [LessonBlock]) -> LessonSection {
      .init(id: "reads", blocks: [
        .init(.label, "Summary"),
        .init(.disclosure, "Show what the tutor read", children: steps),
      ], expanded: true)
    }
    let one = [section([.init(.output, long)])]
    let two = [section([
      .init(.output, long, children: [.init(.label, "First step")]),
      .init(.output, "short", children: [.init(.label, "Second step")]),
    ])]
    let encode = { (sections: [LessonSection]) in
      String(decoding: try JSONEncoder().encode(sections), as: UTF8.self)
    }
    let result = try await page.view.boundedJavaScript(
      """
      window.renderConversation(JSON.parse(one), 'growth', 1);
      await new Promise(r => setTimeout(r, 50));
      const first = document.querySelector('.lesson-output-step');
      first.querySelector('.output-toggle').click();
      window.renderConversation(JSON.parse(two), 'growth', 2);
      await new Promise(r => setTimeout(r, 50));
      const steps = [...document.querySelectorAll('.lesson-output-step')];
      return {
        kept: steps[0] === first,
        expanded: first.classList.contains('expanded') &&
          first.querySelector('.output-toggle').textContent === 'Show less',
        labelled: steps.map(s => s.querySelector('.lesson-label')?.textContent).join('|') ===
          'First step|Second step',
        count: steps.length
      };
      """, arguments: ["one": try encode(one), "two": try encode(two)], in: nil,
      contentWorld: .page)
    let values = try #require(result as? [String: Any])
    for flag in ["kept", "expanded", "labelled"] {
      #expect(values[flag] as? Bool == true, "\(flag)")
    }
    #expect(values["count"] as? Int == 2)
  }

  @Test(.timeLimit(.minutes(1)))
  func conversationUpdatesKeepUnchangedNodesAndRejectOldRevisions() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    let result = try await page.view.boundedJavaScript(
      """
      const section = (id, text, expanded = false) => ({
        id, expanded, blocks: [
          {kind: 'label', text: '<script>unsafe</script>', children: []},
          {kind: 'markdown', text, children: []},
          {kind: 'disclosure', text: 'Why', children: [{kind: 'markdown', text: 'Because', children: []}]}
        ]
      });
      window.renderConversation([section('a', '**Alpha**'), section('b', 'Beta')], 'g', 1);
      const a = document.querySelector('section');
      const details = a.querySelector('details');
      const unchanged = a.querySelector('strong');
      window.renderConversation([section('a', '**Alpha**', true), section('b', 'Changed')], 'g', 2);
      const preserved = a === document.querySelector('section') &&
        unchanged === a.querySelector('strong') && details === a.querySelector('details');
      window.renderConversation([section('a', 'obsolete')], 'g', 1);
      const staleIgnored = a.querySelector('strong')?.textContent === 'Alpha';
      const open = details.open;
      const safe = !document.querySelector('#content script') &&
        a.querySelector('.lesson-label').textContent === '<script>unsafe</script>';
      window.renderConversation([section('b', 'Changed'), section('a', '**Alpha**', true)], 'g', 3);
      const reordered = document.querySelectorAll('section')[1] === a;
      window.renderConversation([section('a', '**Alpha**', true)], 'g', 4);
      const removed = document.querySelectorAll('section').length === 1;
      const height = window.measureConversation().height;
      window.renderConversation([], 'new-session', 0);
      return {preserved, staleIgnored, open, safe, reordered, removed, height,
        empty: document.querySelector('#content').children.length === 0,
        generation: window.measureConversation().generation};
      """, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    for flag in ["preserved", "staleIgnored", "open", "safe", "reordered", "removed", "empty"] {
      #expect(values[flag] as? Bool == true)
    }
    #expect((values["height"] as? Double ?? 0) > 0)
    #expect(values["generation"] as? String == "new-session")
    page.view.stopLoading()
  }

  @Test(.timeLimit(.minutes(1)))
  func conversationGeometryTracksUnchangedBlocksAcrossGrowthAndAsyncResize() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    let result = try await page.view.boundedJavaScript(
      """
      const section = (id, text) => ({
        id, expanded: false, blocks: [{kind: 'markdown', text, children: []}]
      });
      window.renderConversation([section('above', 'Short'), section('reading', 'Keep this paragraph')], 'g', 1);
      await document.fonts.ready;
      const paragraph = document.querySelectorAll('section')[1].querySelector('p');
      const first = window.measureConversation();
      const beforeTop = paragraph.getBoundingClientRect().top;
      const before = first.anchors.find(a => Math.abs(a.top - beforeTop) < 0.01 && a.height === paragraph.getBoundingClientRect().height);
      window.renderConversation([section('above', 'Line<br>'), section('reading', 'Keep this paragraph')], 'g', 2);
      const above = document.querySelector('section');
      above.style.height = '300px';
      await Promise.resolve();
      const second = window.measureConversation();
      const after = second.anchors.find(a => a.id === before.id);
      const preserved = paragraph === document.querySelectorAll('section')[1].querySelector('p');
      above.style.height = '500px'; // Simulates a late font/diagram layout change.
      await Promise.resolve();
      const third = window.measureConversation();
      const late = third.anchors.find(a => a.id === before.id);
      window.renderConversation([section('new', 'New session')], 'next', 0);
      const reset = window.measureConversation();
      return {
        preserved,
        grew: after.top > before.top,
        lateDelta: late.top - after.top,
        ordered: first.measurement < second.measurement && second.measurement < third.measurement,
        finite: third.anchors.every(a => Number.isFinite(a.top) && a.height > 0),
        unique: new Set(third.anchors.map(a => a.id)).size === third.anchors.length,
        reset: !reset.anchors.some(a => a.id === before.id)
      };
      """, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    for flag in ["preserved", "grew", "ordered", "finite", "unique", "reset"] {
      #expect(values[flag] as? Bool == true)
    }
    #expect(values["lateDelta"] as? Double == 200)
    page.view.stopLoading()
  }

  @Test(.timeLimit(.minutes(1)))
  func disclosureToggleSurvivesUnrelatedSnapshotBeforeNativeAcknowledgment() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    let result = try await page.view.boundedJavaScript(
      """
      const section = (expanded) => ({
        id: 'answer', expanded, blocks: [
          {kind: 'disclosure', text: 'Why', children: [{kind: 'markdown', text: 'Explanation', children: []}]}
        ]
      });
      window.renderConversation([section(false)], 'g', 1);
      const details = document.querySelector('details');
      details.open = true; // User opens it before native state is updated.
      window.renderConversation([section(false), {id: 'progress', expanded: false, blocks: []}], 'g', 2);
      const keptOpen = details.open;
      window.renderConversation([section(true)], 'g', 3); // Native acknowledgment.
      details.open = false; // User closes it while another snapshot is in flight.
      window.renderConversation([section(true)], 'g', 4);
      const keptClosed = !details.open;
      window.renderConversation([section(false)], 'g', 5);
      return keptOpen && keptClosed && !details.open;
      """, arguments: [:], in: nil, contentWorld: .page)
    #expect(result as? Bool == true)
    page.view.stopLoading()
  }

  @Test(.timeLimit(.minutes(1)))
  func conversationCoordinatorUpdatesWithoutNavigationAndTeardownIgnoresCallbacks() async throws {
    let coordinator = ConversationCoordinator()
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.userContentController.add(coordinator, name: "conversationHeight")
    configuration.userContentController.add(coordinator, name: "conversationDisclosure")
    let view = WKWebView(
      frame: .init(x: 0, y: 0, width: 600, height: 400),
      configuration: configuration)
    view.navigationDelegate = coordinator
    var height: CGFloat = 0
    var failure: String?
    var expanded = false
    var layouts: [ConversationLayout] = []
    var awaited: (count: Int, wait: WebKitWait)?
    func update(_ text: String) {
      coordinator.update(
        sections: [.init(id: "a", blocks: [.init(.review, "Probe", children: [
          .init(.markdown, text),
          .init(.disclosure, "Why", children: [.init(.markdown, "Explanation")]),
        ])])],
        height: Binding(get: { height }, set: { height = $0 }),
        failure: Binding(get: { failure }, set: { failure = $0 }), retry: 0,
        disclosureChanged: { _, value in expanded = value },
        layoutChanged: { layout in
          layouts.append(layout)
          if let awaited, layouts.count >= awaited.count {
            awaited.wait.settle(.success(WebKitValue(value: nil)))
          }
        }, view: view)
    }
    // The coordinator reports a layout only for an accepted measurement of its current revision
    // with the content applied: after the page load and the render it awaits. Wait for those
    // reports under the same deadline as any page load, not by polling the page on a shorter
    // clock that a load alone exceeded when the whole suite ran in parallel.
    func waitForLayouts(
      _ count: Int, _ what: String, after start: (WebKitWait) -> Void
    ) async throws {
      _ = try await waitForWebKit(what) { wait in
        awaited = (count, wait)
        start(wait)
      }
      awaited = nil
    }
    func waitFor(_ text: String, after start: () -> Void) async throws {
      try await waitForLayouts(layouts.count + 1, "Rendering \(text)") { _ in start() }
      #expect(height > 0)
      #expect(try await view.boundedEvaluateJavaScript(
        "document.querySelector('.lesson-markdown')?.textContent.trim()") as? String == text)
    }
    defer {
      coordinator.cancel()
      view.stopLoading()
      view.navigationDelegate = nil
      configuration.userContentController.removeScriptMessageHandler(forName: "conversationHeight")
      configuration.userContentController
        .removeScriptMessageHandler(forName: "conversationDisclosure")
    }
    try await waitFor("First") {
      update("First")
      view.loadFileURL(
        LessonCoordinator.document, allowingReadAccessTo: LessonCoordinator.directory)
    }
    _ = try await view.boundedEvaluateJavaScript("window.keptPage = 123")
    try await waitFor("Latest") {
      update("Intermediate")
      update("Latest")
    }
    #expect(failure == nil)
    #expect(try await view.boundedEvaluateJavaScript("window.keptPage") as? Int == 123)
    _ = try await view.boundedJavaScript(
      """
      const measurement = window.measureConversation();
      window.webkit.messageHandlers.conversationHeight.postMessage({...measurement, revision: measurement.revision - 1, height: 99999});
      window.webkit.messageHandlers.conversationHeight.postMessage({...measurement, measurement: -1, height: 99999});
      window.webkit.messageHandlers.conversationHeight.postMessage({...measurement, measurement: 999999, height: 99999, anchors: [{id: 'bad', top: 0, height: -1}]});
      window.webkit.messageHandlers.conversationDisclosure.postMessage({...measurement, revision: measurement.revision - 1, id: 'a', expanded: true});
      """, arguments: [:], in: nil, contentWorld: .page)
    #expect(height < 99999)
    #expect(expanded)
    // A Show less anchor reported with an older revision carries over to the next accepted
    // measurement, once.
    layouts.removeAll()
    try await waitForLayouts(2, "Two current measurements") { wait in
      view.callAsyncJavaScript(
        """
        const stale = window.measureConversation();
        window.webkit.messageHandlers.conversationHeight.postMessage({...stale, revision: stale.revision - 1, keep: stale.anchors[0].id});
        window.webkit.messageHandlers.conversationHeight.postMessage(window.measureConversation());
        window.webkit.messageHandlers.conversationHeight.postMessage(window.measureConversation());
        """, arguments: [:], in: nil, in: .page) { result in
          if case let .failure(error) = result {
            MainActor.assumeIsolated { wait.settle(.failure(error)) }
          }
        }
    }
    #expect(layouts.count == 2)
    #expect(layouts.first?.keep != nil)
    #expect(layouts.first?.keep == layouts.first?.anchors.first?.id)
    #expect(layouts.last?.keep == nil)
    coordinator.cancel()
    expanded = false
    _ = try await view.boundedJavaScript(
      """
      const measurement = window.measureConversation();
      window.webkit.messageHandlers.conversationDisclosure.postMessage({...measurement, id: 'a', expanded: true});
      """, arguments: [:], in: nil, contentWorld: .page)
    #expect(expanded == false)
  }

  @Test(
    .timeLimit(.minutes(1)),
    arguments: ["Many requests", "One request", "A label with $N$ requests"]
  )
  func richLabelHeightHasNoExtraBottomPadding(text: String) async throws {
    let page = OffscreenWebPage()
    try await page.load()
    let result = try await page.view.boundedJavaScript(
      """
      window.renderLesson(text);
      await document.fonts.ready;
      const content = document.getElementById('content');
      const bounds = content.getBoundingClientRect();
      const paragraph = content.querySelector('p').getBoundingClientRect();
      return {
        reported: window.measureLesson(),
        actual: Math.ceil(bounds.height),
        fontSize: parseFloat(getComputedStyle(content).fontSize),
        lineHeight: parseFloat(getComputedStyle(content).lineHeight),
        top: paragraph.top - bounds.top,
        bottom: bounds.bottom - paragraph.bottom
      };
      """, arguments: ["text": text], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    #expect(values["reported"] as? Double == values["actual"] as? Double)
    #expect(values["fontSize"] as? Double == 16)
    #expect(values["lineHeight"] as? Double == 24)
    #expect(values["top"] as? Double == 0)
    #expect(values["bottom"] as? Double == 0)
    page.view.stopLoading()
  }

  /// Synthetic records rendered with the production WebKit/CSS, not a native-window
  /// capture or pixel golden. Captures aid the bounded visual review under .scratch.
  @Test(.timeLimit(.minutes(1)), arguments: [false, true], [480, 980])
  func completedReviewsKeepChoicesVerdictsAndThinkingReadable(dark: Bool, width: Int) async throws {
    let page = OffscreenWebPage()
    page.view.frame.size.width = CGFloat(width)
    page.view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    try await page.load()
    defer { page.view.stopLoading() }
    let options: [CardOption] = [
      .init(
        value: "shared",
        markdown: "Coalesce concurrent misses so requests for one key share one database fetch.",
        description: nil),
      .init(
        value: "ttl",
        markdown: "Increase the time-to-live for every cache entry.",
        description: nil),
      .init(
        value: "api",
        markdown: "Add more stateless API instances behind the load balancer.",
        description: nil),
    ]
    let cards = [
      QuestionCard(id: CardID("correct"), content: .probe(
        text: "A popular cache entry expires. Thousands of requests miss at once. Which measure directly limits duplicate database lookups?",
        details: "Assume the database is already close to saturation.", options: options,
        multiSelect: false), restored: .probe(
        selected: ["shared"], dontKnow: false, correct: true, correctValues: ["shared"],
        explanation: "One in-flight fetch serves the concurrent misses for that key.",
        confidence: 90, thinking: "The requests need the same value. They can wait on one fetch.")),
      QuestionCard(id: CardID("wrong"), content: .probe(
        text: "The database is saturated after a hot-key expiry. Which change reduces the burst of duplicate work?",
        details: nil, options: options, multiSelect: false), restored: .probe(
        selected: ["api"], dontKnow: false, correct: false, correctValues: ["shared"],
        explanation: "More API instances do not reduce duplicate reads of the same value.",
        confidence: 70, thinking: "I thought more API capacity would absorb the burst.",
        readingThinking: "I need to distinguish API capacity from database work."), role: .check),
      QuestionCard(id: CardID("ask"),
                   content: .ask(
                     text: "Where would you like to go next?", details: nil,
                     options: [
                       .init(value: "example", markdown: "Work through one end-to-end example",
                             description: "Connect the cache to the request path.")
                     ],
                     multiSelect: false),
                   restored: .ask(
                     selected: [
                     ],
                     text: nil,
                     other: "Review failure recovery first.",
                     thinking: "I want to know what happens when the cache is unavailable.")),
      QuestionCard(id: CardID("recall"), content: .recall(
        text: "Explain why adding API capacity does not remove duplicate database reads.",
        details: nil), restored: .recall(
        answer: "Every cache miss still asks the database for the same value.",
        committed: "Capacity at the API tier is distinct from work done at the database.",
        thinking: nil), role: .predict),
    ]
    let sections = try cards.map { try #require($0.documentSection(id: $0.id.value)) }
    let payload = String(decoding: try JSONEncoder().encode(sections), as: UTF8.self)
    let result = try await page.view.boundedJavaScript(
      """
      window.renderConversation(JSON.parse(payload), 'review-fixture', 1);
      await document.fonts.ready;
      const reviews = [...document.querySelectorAll('.lesson-review')];
      const first = reviews[0], wrong = reviews[1], ask = reviews[2], recall = reviews[3];
      const bounds = document.querySelector('#content').getBoundingClientRect();
      const fits = [...document.querySelectorAll('.lesson-review, .lesson-option, .option-content')]
        .every(node => node.getBoundingClientRect().left >= 0 &&
          node.getBoundingClientRect().right <= innerWidth + 1);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d');
      const rgb = color => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
      };
      const luminance = color => rgb(color).map(c => {
        const v = c / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const contrast = node => {
        let background = node;
        while (background.parentElement &&
          getComputedStyle(background).backgroundColor === 'rgba(0, 0, 0, 0)') {
          background = background.parentElement;
        }
        const a = luminance(getComputedStyle(node).color);
        const b = luminance(getComputedStyle(background).backgroundColor);
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      };
      return {
        count: reviews.length, fits, height: Math.ceil(bounds.height),
        alternatives: first.querySelectorAll('.lesson-option').length === 3,
        selected: first.querySelector('.state-selectedCorrect .option-state')?.textContent === 'Selected',
        correct: first.querySelector('.answer-verdict')?.textContent.trim() === 'Correct',
        incorrect: wrong.querySelector('.answer-verdict')?.textContent.trim() === 'Not correct',
        missed: !!wrong.querySelector('.lesson-option.state-correct'),
        thinking: wrong.querySelectorAll('.thinking-label').length === 2,
        ungraded: !ask.querySelector('.answer-verdict') && !recall.querySelector('.answer-verdict'),
        otherSelected: ask.querySelector('.state-selected .option-content')?.textContent.includes('Review failure'),
        tucked: [...document.querySelectorAll('details')].every(d => !d.open),
        contrast: Math.min(...[...document.querySelectorAll(
          '.review-kind, .thinking-label, .option-state:not(:empty), .answer-verdict, .lesson-response > .lesson-label'
        )].map(contrast)),
        inert: !document.querySelector('.lesson-option button, .lesson-option input, #content a[href]')
      };
      """, arguments: ["payload": payload], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    for flag in ["fits", "alternatives", "selected", "correct", "incorrect", "missed",
                 "thinking", "ungraded", "otherSelected", "tucked", "inert"] {
      #expect(values[flag] as? Bool == true, "\(flag), width \(width), dark \(dark)")
    }
    #expect(values["count"] as? Int == 4)
    #expect((values["contrast"] as? Double ?? 0) >= 4.5)
    let height = try #require(values["height"] as? Double)
    page.view.frame.size.height = height
    let snapshot = try await page.view.takeSnapshot(configuration: nil)
    let tiff = try #require(snapshot.tiffRepresentation)
    let bitmap = try #require(NSBitmapImageRep(data: tiff))
    let png = try #require(bitmap.representation(using: .png, properties: [:]))
    let directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("../../../../.scratch/tmp/answer-review", isDirectory: true)
      .standardizedFileURL
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try png.write(to: directory.appendingPathComponent("\(dark ? "dark" : "light")-\(width).png"))
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true], [480, 980])
  func optionMarksAndCaptionsAlignWithTheFirstLine(dark: Bool, width: Int) async throws {
    let page = OffscreenWebPage()
    page.view.frame.size.width = CGFloat(width)
    page.view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    try await page.load()
    defer { page.view.stopLoading() }
    let md: (String) -> LessonBlock = { .init(.markdown, $0) }
    let section = LessonSection(id: "alignment", blocks: [.init(.review, "Question", children: [
      .init(.response, "Your answer", children: [
        .init(.option, "", children: [md("Accept this route")], state: .selected),
        .init(.option, "", children: [
          md(
            "Coalesce concurrent cache misses so requests for one key share one database fetch, rather than sending duplicate work to the already saturated database."),
          md("This description is separate from the option's first line.")
        ], state: .selectedCorrect),
        .init(.option, "", children: [md("Add more API instances")], state: .selectedIncorrect),
        .init(.option, "", children: [md("Limit the duplicate work")], state: .correct),
      ]),
    ])])
    let payload = String(decoding: try JSONEncoder().encode([section]), as: UTF8.self)
    let result = try await page.view.boundedJavaScript(
      """
      window.renderConversation(JSON.parse(payload), 'alignment', 1);
      await document.fonts.ready;
      const rows = [...document.querySelectorAll('.lesson-option')];
      const metrics = rows.map(row => {
        const paragraph = row.querySelector('.option-content p');
        const text = paragraph.getBoundingClientRect();
        const line = parseFloat(getComputedStyle(paragraph).lineHeight);
        const firstLine = text.top + line / 2;
        const mark = row.querySelector('.option-mark svg').getBoundingClientRect();
        const caption = row.querySelector('.option-state').getBoundingClientRect();
        const narrow = innerWidth <= 540;
        return {
          markDelta: mark.top + mark.height / 2 - firstLine,
          captionDelta: narrow ? 0 : caption.top + caption.height / 2 - firstLine,
          captionBelow: !narrow || caption.top >= text.bottom,
          wrapped: text.height > line + 1
        };
      });
      return {metrics, height: window.measureConversation().height};
      """, arguments: ["payload": payload], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    let metrics = try #require(values["metrics"] as? [[String: Any]])
    #expect(metrics.count == 4)
    for metric in metrics {
      #expect(abs(metric["markDelta"] as? Double ?? .infinity) < 0.5)
      #expect(abs(metric["captionDelta"] as? Double ?? .infinity) < 0.5)
      #expect(metric["captionBelow"] as? Bool == true)
    }
    #expect(metrics[1]["wrapped"] as? Bool == true)
    page.view.frame.size.height = try #require(values["height"] as? Double)
    let snapshot = try await page.view.takeSnapshot(configuration: nil)
    let tiff = try #require(snapshot.tiffRepresentation)
    let bitmap = try #require(NSBitmapImageRep(data: tiff))
    let png = try #require(bitmap.representation(using: .png, properties: [:]))
    let directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("../../../../.scratch/tmp/answer-review", isDirectory: true)
      .standardizedFileURL
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try png
      .write(to: directory
        .appendingPathComponent("alignment-\(dark ? "dark" : "light")-\(width).png"))
  }

  @Test func navigationAllowsOnlyTheExactBundledDocument() throws {
    let reconstructed = try #require(URL(string: LessonCoordinator.document.absoluteString))
    #expect(LessonCoordinator.allowsNavigation(to: reconstructed, type: .other))
    #expect(LessonCoordinator.allowsNavigation(to: reconstructed, type: .linkActivated) == false)
    let blocked = [
      "https://example.invalid/index.html",
      LessonCoordinator.directory.appendingPathComponent("renderer.js").absoluteString,
      LessonCoordinator.document.absoluteString + "?other",
      LessonCoordinator.document.absoluteString + "#fragment",
    ]
    for address in blocked {
      #expect(LessonCoordinator.allowsNavigation(to: URL(string: address), type: .other) == false)
    }
    #expect(LessonCoordinator.allowsNavigation(to: nil, type: .other) == false)
  }

  @Test(.timeLimit(.minutes(1)))
  func productionCoordinatorLoadsAndRendersBundledDocument() async throws {
    let coordinator = LessonCoordinator()
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.userContentController.add(coordinator, name: "lessonHeight")
    let view = WKWebView(
      frame: .init(x: 0, y: 0, width: 600, height: 200), configuration: configuration)
    view.navigationDelegate = coordinator
    var height: CGFloat = -1
    var readyHeight: CGFloat?
    coordinator.update(
      markdown: "# Production renderer", height: Binding(get: { height }, set: { height = $0 }),
      view: view, onReady: { readyHeight = height })
    #expect(readyHeight == nil, "An unloaded fragment is not ready")
    defer {
      coordinator.cancel()
      view.stopLoading()
      view.navigationDelegate = nil
      configuration.userContentController.removeScriptMessageHandler(forName: "lessonHeight")
    }
    // The coordinator is the navigation delegate, so follow the load through `isLoading`, under
    // the bound every page load has (`waitForWebKit`). Polling the page from before the load
    // also ran each probe against a navigation in flight.
    var loading: NSKeyValueObservation?
    defer { loading?.invalidate() }
    _ = try await waitForWebKit("Loading the bundled document") { wait in
      loading = view.observe(\.isLoading) { view, _ in
        MainActor.assumeIsolated {
          if !view.isLoading { wait.settle(.success(WebKitValue(value: nil))) }
        }
      }
      view.loadFileURL(
        LessonCoordinator.document, allowingReadAccessTo: LessonCoordinator.directory)
    }
    // The page's own height reports arrive before any render, so poll for the rendered state.
    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: .seconds(15))
    var rendererReady = false
    var text: String?
    var polls = 0
    var lastError: (any Error)?
    while clock.now < deadline {
      polls += 1
      // A busy WebKit process may still be loading the deferred renderer script. Probe
      // without invoking it, and require readiness before measuring below.
      do {
        let state = try await view.boundedEvaluateJavaScript(
          """
          ({ ready: typeof window.measureLesson === 'function',
             text: document.getElementById('content')?.textContent.trim() ?? '' })
          """) as? [String: Any]
        rendererReady = state?["ready"] as? Bool == true
        text = state?["text"] as? String
      } catch {
        lastError = error
      }
      if rendererReady, text == "Production renderer", readyHeight != nil { break }
      try await Task.sleep(for: .milliseconds(20))
    }
    try #require(
      rendererReady,
      "Renderer not ready after \(polls) probes; last error \(String(describing: lastError))"
    )
    try #require(text == "Production renderer", "Coordinator did not render the expected markdown")
    try #require(height > 0, "Coordinator did not report a positive rendered height")
    let measurement = try await view.boundedEvaluateJavaScript("window.measureLesson()")
    let measuredHeight = try #require(measurement as? Double)
    #expect(abs(height - measuredHeight) < 0.5)
    let renderedHeight = try #require(readyHeight)
    #expect(renderedHeight == CGFloat(measuredHeight),
            "Readiness must use the completed render's measurement, not the empty shell's height")
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func lessonHasOpaqueContrastingCanvas(dark: Bool) async throws {
    let page = OffscreenWebPage()
    page.view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    page.view.underPageBackgroundColor = .textBackgroundColor
    try await page.load()
    let result = try await page.view.boundedJavaScript(
      """
      window.renderLesson('Readable lesson');
      const style = getComputedStyle(document.documentElement);
      const channels = color => color.match(/[\\d.]+/g).map(Number);
      const background = channels(style.backgroundColor);
      const foreground = channels(style.color);
      const luminance = rgb => rgb.slice(0, 3).map(c => {
        const v = c / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const bg = luminance(background), fg = luminance(foreground);
      return {
        opaque: background.length === 3 || background[3] === 1,
        contrast: (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05),
        dark: matchMedia('(prefers-color-scheme: dark)').matches,
        text: document.getElementById('content').textContent.trim()
      };
      """, arguments: [:], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    #expect(values["opaque"] as? Bool == true)
    #expect((values["contrast"] as? Double ?? 0) >= 4.5)
    #expect(values["dark"] as? Bool == dark)
    #expect(values["text"] as? String == "Readable lesson")
    page.view.stopLoading()
  }

  @Test(.timeLimit(.minutes(1)))
  func localWebKitRendersMarkdownAndMathWithoutLoadingUntrustedContent() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    let source = #"""
    # Heading
    **Bold** and $x^2$.

    $$\frac{1}{2}$$

    \(N + 1\)

    [bad](javascript:alert(1))
    ![remote](https://example.invalid/image.png)
    <script>window.pwned = true</script>
    <iframe src="https://example.invalid"></iframe>
    $\href{javascript:alert(1)}{bad}$
    $\includegraphics{https://example.invalid/leak}$
    """#
    let result = try await page.view.boundedJavaScript(
      """
      window.renderLesson(text);
      await document.fonts.ready;
      const content = document.getElementById('content');
      return {
        heading: content.querySelector('h1')?.textContent,
        bold: content.querySelector('strong')?.textContent,
        math: content.querySelectorAll('.katex').length,
        unsafe: content.querySelectorAll('script,iframe,img,a,style,link').length,
        pwned: window.pwned === true,
        local: performance.getEntriesByType('resource').every(r => r.name.startsWith('file:')),
        font: document.fonts.check('12px KaTeX_Main')
      };
      """, arguments: ["text": source], in: nil, contentWorld: .page)
    let values = try #require(result as? [String: Any])
    #expect(values["heading"] as? String == "Heading")
    #expect(values["bold"] as? String == "Bold")
    #expect((values["math"] as? Int ?? 0) >= 3)
    #expect(values["unsafe"] as? Int == 0)
    #expect(values["pwned"] as? Bool == false)
    #expect(values["local"] as? Bool == true)
    #expect(values["font"] as? Bool == true)
    page.view.stopLoading()
  }

  // Code colouring: highlight.js by the fence's explicit language only (decisions §14).

  @Test(.timeLimit(.minutes(1)))
  func fencedCodeIsColouredByItsExplicitLanguageOnly() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      #"""
      const source = 'const answer: number = 42; // cache\nfunction get(key) { return "hit"; }';
      const fence = lang => '```' + lang + '\n' + source + '\n```';
      const render = lang => {
        window.renderLesson(fence(lang));
        const code = document.querySelector('#content pre > code');
        return {
          spans: code.querySelectorAll('span[class^="hljs-"]').length,
          keyword: code.querySelector('.hljs-keyword')?.textContent ?? null,
          elements: code.querySelectorAll('*').length,
          text: code.textContent
        };
      };
      return {
        source,
        typescript: render('typescript'), ts: render('ts'), js: render('js'),
        unknown: render('notalanguage'), none: render(''), text: render('text'),
        indented: (() => {
          window.renderLesson('Intro\n\n    const x = 1;');
          return document.querySelectorAll('#content pre span').length;
        })()
      };
      """#)
    let source = try #require(values["source"] as? String)
    for key in ["typescript", "ts", "js"] {
      let block = try #require(values[key] as? [String: Any], "\(key)")
      #expect((block["spans"] as? Int ?? 0) >= 3, "\(key)")
      #expect(block["keyword"] as? String == "const", "\(key)")
      #expect(block["text"] as? String == source + "\n", "\(key)")
    }
    for key in ["unknown", "none", "text"] {
      let block = try #require(values[key] as? [String: Any], "\(key)")
      #expect(block["elements"] as? Int == 0, "\(key)")
      #expect(block["text"] as? String == source + "\n", "\(key)")
    }
    #expect(values["indented"] as? Int == 0)
  }

  @Test(.timeLimit(.minutes(1)))
  func colouredCodeEscapesHostileSourceAndFallsBackWhenColouringThrows() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      #"""
      const hostile = '</code></pre><script>window.pwned = true</script>\n' +
        '<img src="https://example.invalid/x" onerror="window.pwned = true">\n' +
        'const s = "<iframe src=\'https://example.invalid\'></iframe>";';
      const content = document.querySelector('#content');
      const check = () => ({
        unsafe: content.querySelectorAll('script,iframe,img,a,style,link').length,
        text: content.querySelector('pre > code')?.textContent,
        spans: content.querySelectorAll('pre span').length
      });
      const results = {hostile};
      for (const lang of ['html', 'javascript']) {
        window.renderLesson('```' + lang + '\n' + hostile + '\n```');
        results[lang] = check();
      }
      const highlight = window.hljs.highlight;
      window.hljs.highlight = () => { throw new Error('broken grammar'); };
      // A language not coloured above, so no cached colouring applies.
      try {
        window.renderLesson('```typescript\n' + hostile + '\n```');
        results.thrown = check();
        window.renderConversation([{id: 'throw', expanded: false, blocks: [
          {kind: 'markdown', text: '```typescript\n' + hostile + '\n```', children: []}
        ]}], 'throw', 1);
        results.thrownConversation = check();
      } finally {
        window.hljs.highlight = highlight;
      }
      results.pwned = window.pwned === true;
      return results;
      """#)
    let hostile = try #require(values["hostile"] as? String)
    for key in ["html", "javascript", "thrown", "thrownConversation"] {
      let block = try #require(values[key] as? [String: Any], "\(key)")
      #expect(block["unsafe"] as? Int == 0, "\(key)")
      #expect(block["text"] as? String == hostile + "\n", "\(key)")
    }
    #expect((values["html"] as? [String: Any])?["spans"] as? Int ?? 0 > 0)
    #expect((values["thrown"] as? [String: Any])?["spans"] as? Int == 0)
    #expect((values["thrownConversation"] as? [String: Any])?["spans"] as? Int == 0)
    #expect(values["pwned"] as? Bool == false)
  }

  @Test(.timeLimit(.minutes(1)))
  func mermaidFencesKeepTheirPathAndAreNeverColoured() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      #"""
      const text = '```mermaid\nflowchart LR\n  A --> B\n```';
      window.renderLesson(text);
      const fragment = document.querySelector('#content pre > code');
      const result = {
        fragmentClass: fragment?.className, fragmentText: fragment?.textContent,
        fragmentElements: fragment?.querySelectorAll('*').length
      };
      window.renderConversation([{id: 'm', expanded: false, blocks: [
        {kind: 'markdown', text, children: []}
      ]}], 'm', 1);
      await window.renderConversationDiagrams();
      const content = document.querySelector('#content');
      result.diagrams = content.querySelectorAll('.diagram').length;
      result.conversationSpans = content.querySelectorAll('[class^="hljs-"]').length;
      result.conversationCode = content.querySelectorAll('pre > code').length;
      return result;
      """#)
    #expect(values["fragmentClass"] as? String == "language-mermaid")
    #expect(values["fragmentText"] as? String == "flowchart LR\n  A --> B\n")
    #expect(values["fragmentElements"] as? Int == 0)
    #expect(values["diagrams"] as? Int == 1)
    #expect(values["conversationSpans"] as? Int == 0)
    #expect(values["conversationCode"] as? Int == 0)
  }

  @Test(.timeLimit(.minutes(1)))
  func streamingFenceIsRecolouredWhileUnchangedBlocksKeepTheirNodes() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      #"""
      const first = '```python\ndef fetch(key):\n    return cache[key]\n```';
      const reply = (tail, streaming) => [{id: 'saved:reply', expanded: false, streaming, blocks: [
        {kind: 'markdown', text: 'Intro.\n\n' + first + '\n\n' + tail, children: []}
      ]}];
      const steps = ['```ts\n', '```ts\nconst', '```ts\nconst hit = cache.get(key)',
        '```ts\nconst hit = cache.get(key);\nreturn hit ?? "miss";',
        '```ts\nconst hit = cache.get(key);\nreturn hit ?? "miss";\n```'];
      let revision = 0;
      const snapshot = () => {
        const pres = document.querySelectorAll('#content pre');
        return {
          paragraph: document.querySelector('#content p'),
          first: pres[0], firstCode: pres[0]?.firstChild,
          streaming: pres[1] ?? null
        };
      };
      window.renderConversation(reply('', true), 'g', ++revision);
      const before = snapshot();
      const seen = [];
      for (const step of steps) {
        window.renderConversation(reply(step, true), 'g', ++revision);
        const now = snapshot();
        seen.push({
          reused: now.paragraph === before.paragraph && now.first === before.first &&
            now.firstCode === before.firstCode,
          keywords: now.streaming?.querySelectorAll('.hljs-keyword').length ?? 0,
          text: now.streaming?.textContent ?? null
        });
      }
      window.renderConversation(reply(steps.at(-1), false), 'g', ++revision);
      const settled = snapshot();
      return {
        seen,
        settledReused: settled.first === before.first && settled.paragraph === before.paragraph,
        firstSpans: before.first.querySelectorAll('[class^="hljs-"]').length,
        settledKeywords: [...settled.streaming.querySelectorAll('.hljs-keyword')].map(n => n.textContent),
        settledString: settled.streaming.querySelector('.hljs-string')?.textContent,
        settledText: settled.streaming.textContent
      };
      """#)
    let seen = try #require(values["seen"] as? [[String: Any]])
    #expect(seen.count == 5)
    for step in seen { #expect(step["reused"] as? Bool == true) }
    // The opening line alone has no code yet; the partial fence is coloured as it grows.
    #expect(seen[1]["text"] as? String == "const\n")
    #expect((seen[1]["keywords"] as? Int ?? 0) >= 1)
    #expect((seen[3]["keywords"] as? Int ?? 0) >= 2)
    #expect(values["settledReused"] as? Bool == true)
    #expect((values["firstSpans"] as? Int ?? 0) >= 2)
    #expect(values["settledKeywords"] as? [String] == ["const", "return"])
    #expect(values["settledString"] as? String == "\"miss\"")
    #expect(
      values["settledText"] as? String == "const hit = cache.get(key);\nreturn hit ?? \"miss\";\n"
    )
  }

  @Test(.timeLimit(.minutes(1)))
  func fragmentsAndConversationColourCodeIdentically() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      #"""
      const text = '```bash\nexport TTL=30 # seconds\ncurl -s "$HOST/key"\n```\n\n' +
        '- Step\n\n  ```json\n  {"ttl": 30, "stale": true}\n  ```\n\n```diff\n- old\n+ new\n```';
      window.renderLesson(text);
      const fragment = [...document.querySelectorAll('#content pre')].map(pre => pre.outerHTML);
      window.renderConversation([{id: 'p', expanded: false, blocks: [
        {kind: 'markdown', text, children: []}
      ]}], 'p', 1);
      const conversation = [...document.querySelectorAll('#content pre')].map(pre => pre.outerHTML);
      return {fragment, conversation,
        spans: document.querySelectorAll('#content pre [class^="hljs-"]').length};
      """#)
    let fragment = try #require(values["fragment"] as? [String])
    #expect(fragment.count == 3)
    #expect(fragment == values["conversation"] as? [String])
    #expect((values["spans"] as? Int ?? 0) >= 6)
  }

  @Test(.timeLimit(.minutes(1)), arguments: [false, true])
  func codeTokensAreLegibleOnTheUnchangedCodeSurface(dark: Bool) async throws {
    let page = OffscreenWebPage()
    page.view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      #"""
      window.renderLesson([
        '```typescript\nimport { readFile } from "node:fs";\n// comment\n' +
          'export class Cache<T> extends Map<string, T> {\n  ttl = 30; pattern = /a+/u;\n' +
          '  get(key: string): T | undefined { return super.get(key) ?? null; }\n}\n' +
          'console.log(`${Math.max(1, 2)}`, true);\n```',
        '```html\n<!doctype html>\n<div class="a" id="b">Text &amp; more</div>\n```',
        '```css\n.card:hover > #id[data-x] { color: red; }\n@media print {}\n```',
        '```markdown\n# Heading\n\n- **bold** _em_ `code`\n> quote\n[link](x)\n```',
        '```diff\n@@ -1 +1 @@\n- removed\n+ added\n```',
        '```python\n@decorator\ndef f(self, x=1):\n    """Doc."""\n    return f"{x}"\n```',
        '```bash\n#!/bin/sh\necho "$HOME" | grep -c x && exit 1\n```',
        '```yaml\nkey: value\nlist:\n  - 1\n  - true\n```',
        '```sql\nSELECT id FROM t WHERE n > 1;\n```'
      ].join('\n\n'));
      const parse = color => {
        const [r, g, b, a = 1] = color.match(/[\d.]+/g).map(Number);
        return {rgb: [r, g, b], a};
      };
      const luminance = rgb => rgb.map(c => {
        const v = c / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const contrast = (a, b) => {
        const [x, y] = [luminance(a), luminance(b)];
        return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
      };
      const pres = [...document.querySelectorAll('#content pre')];
      const surface = getComputedStyle(pres[0]);
      const low = [];
      const classes = new Set();
      for (const pre of pres) {
        const base = parse(getComputedStyle(pre).backgroundColor).rgb;
        for (const span of pre.querySelectorAll('span')) {
          span.classList.forEach(name => classes.add(name));
          const style = getComputedStyle(span);
          const own = parse(style.backgroundColor);
          const ground = own.a > 0 ? own.rgb : base;
          const ratio = contrast(parse(style.color).rgb, ground);
          if (ratio < 4.5) {
            low.push(`${span.className} ${style.color} ${ratio.toFixed(2)}`);
          }
        }
      }
      const plain = getComputedStyle(pres[0].firstChild).color;
      return {
        low, classes: classes.size,
        background: surface.backgroundColor, padding: surface.padding,
        overflow: surface.overflowX, font: surface.fontFamily,
        keyword: getComputedStyle(pres[0].querySelector('.hljs-keyword')).color,
        plain, ink: getComputedStyle(document.documentElement).color
      };
      """#)
    #expect(values["low"] as? [String] == [])
    #expect((values["classes"] as? Int ?? 0) >= 15)
    #expect(values["background"] as? String == (dark ? "rgb(41, 41, 41)" : "rgb(242, 242, 242)"))
    #expect(values["padding"] as? String == "8px")
    #expect(values["overflow"] as? String == "auto")
    #expect((values["font"] as? String)?.contains("monospace") == true)
    #expect(values["keyword"] as? String != values["plain"] as? String)
    #expect(values["plain"] as? String == values["ink"] as? String)
  }

  @Test(.timeLimit(.minutes(1)))
  func unchangedNestedFenceIsNotHighlightedAgainWhileASiblingStreams() async throws {
    let page = OffscreenWebPage()
    try await page.load()
    defer { page.view.stopLoading() }
    let values = try await page.run(
      #"""
      const source = 'const nestedAnswer = 42;';
      const calls = [];
      const highlight = window.hljs.highlight;
      window.hljs.highlight = (code, options) => {
        calls.push(code);
        return highlight.call(window.hljs, code, options);
      };
      const reply = tail => [{id: 'saved:nested', expanded: false, streaming: true, blocks: [
        {kind: 'markdown', text: '- Static example:\n\n  ```ts\n  ' + source + '\n  ```\n\n- Tail' + tail,
          children: []}
      ]}];
      try {
        window.renderConversation(reply(''), 'nested', 1);
        window.renderConversation(reply(' grows'), 'nested', 2);
        window.renderConversation(reply(' grows more'), 'nested', 3);
      } finally {
        window.hljs.highlight = highlight;
      }
      const code = document.querySelector('li pre > code');
      return {
        calls: calls.filter(code => code === source).length,
        keyword: code.querySelector('.hljs-keyword')?.textContent,
        text: code.textContent,
        tail: document.querySelectorAll('li')[1]?.textContent.trim()
      };
      """#)
    // Nested blocks re-render with their list (decisions §14); the colouring is cached.
    #expect(values["calls"] as? Int == 1)
    #expect(values["keyword"] as? String == "const")
    #expect(values["text"] as? String == "const nestedAnswer = 42;\n")
    #expect(values["tail"] as? String == "Tail grows more")
  }
}
