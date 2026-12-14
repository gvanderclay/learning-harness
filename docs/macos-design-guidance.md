# Using Impeccable for native macOS design

Project-scoped companion to the installed Impeccable skill, not a fork or CLI patch. Use it when shaping, implementing or reviewing the native `app/` UI. Keep Impeccable for design discovery, hierarchy, composition and critique; apply the macOS boundaries below when its generic or browser/mobile guidance does not fit.

## Authority and existing decisions

- Approved product goals and task scope govern what is built. Read `../PRODUCT.md` (product intent), `../DESIGN.md` (visual system: colours, type, spacing and component rules), `experience-map.md` (approved flow), `decisions.md` §1–3 (renderer, scrolling and layout constraints), `../app/README.md` (behaviour to preserve, previews and hands-on checks) and, for the probe, `design/probe/README.md` (approved layout and prompts). Reuse confirmed decisions instead of repeating the product interview.
- Current Apple macOS documentation and the installed SDK govern native API behavior, controls and platform conventions. Use Impeccable's general design advice within those constraints, not as an override of native behavior.
- LearnHarness remains the teaching-method reference under `spec.md` §2. Design guidance does not authorize changing questions, grading, phases or persistence.
- Apple Notes is the approved primary visual reference. Preserve the focused central reading column, comfortable lesson typography and bounded shortcut scope. Do not introduce a mandatory sidebar, mobile touch-target sizing, 13-point lesson prose, or a shortcut for every action merely to satisfy a generic checklist.

## Platform and tool boundaries

Keep `macos` as the truthful platform in PRODUCT.md. Target `app/`. Do not relabel the app as web, iOS or adaptive to satisfy a tool's platform vocabulary.

Impeccable 4.8.0's `reference/init.md` omits macOS from its platform values. Research checkout `5af4319` also routes unrecognized platforms as web in `crates/context/src/context_cli.rs`; exact parity with the installed binary was not established. This companion guides the agent around that limitation; it does not repair CLI detection. Treat context output as discovery information, not proof that its platform-specific instructions fit this app.

For native work, substitute macOS evidence and checks for browser/mobile-only steps. Do not start a browser prototype, concept tournament, image round, hook, detector setup or background automation unless it serves the approved task and is authorized. A pinned reference or approved layout is not a request to generate a new identity. Browser live mode and DOM/CSS checks do not inspect SwiftUI controls or native window behavior. Checks on the embedded lesson renderer cover only that renderer.

Keep the installed skill and shared record formats unchanged. Do not let another design tool independently initialize or overwrite PRODUCT.md, DESIGN.md or the approved brief. If a required tool step cannot represent native work, report the limitation and use the approved manual/native path rather than claiming the tool validated it.

## Native construction

- Use real system windows, toolbars, menus and controls. Do not implement traffic lights, fake titlebars or browser-style window frames to match a mockup.
- Let the content occupy a quiet reading surface. Use spacing, typography and modest authorship labels before extra cards, shadows or tinted panels.
- Use semantic colors and native materials; follow system light/dark appearance without a custom theme picker initially. Keep the lesson renderer consistent with the native surface, but add bridging only when inspected rendering establishes a need.
- Use the installed `swiftui-pro` guidance for implementation/review, plus concurrency and testing guidance when those concerns are involved. Verify exact API availability against the project's existing target; do not silently upgrade it.
- Preserve normal focus, selection and keyboard behavior. A broad audit, new shortcut system or additional dependencies require separate scope approval.
- VoiceOver is not a requirement (owner, 2026-11-07, restated 2026-11-15). Accessibility work exists only so agents and tests can drive the app: labels, pressable controls, readable state. Don't weigh VoiceOver in design trade-offs, test it, report on it or ask the owner about it.

## Evidence and review

Inspect the actual running app at relevant window sizes and in light/dark appearance. Check native and embedded content together. Generated mockups establish composition intent; they do not prove native control fidelity. A build or model test is not visual verification, and a browser rendering is not a native app capture.

Use the faux previews in `app/README.md` and owner-assisted inspection. With the owner's approval, Hermes computer use can inspect the running app (it replaces the Pi-era `agent-desktop` skill; `decisions.md` §13). Do not add a screenshot framework, UI-test target or fixture infrastructure without approval. Label static findings, runtime findings and unverified behavior separately. Run `just check` for code changes.

Default to one review pass and one bounded correction pass, returning further work or unrelated findings to the owner. Record any approved change to the brief; do not silently recompose the design during implementation. Create final DESIGN.md guidance from the inspected native result, not generated images alone.

## Primary references

Consult the relevant current pages before making platform-specific changes:

- [Designing for macOS](https://developer.apple.com/design/human-interface-guidelines/designing-for-macos)
- [Apple Design Resources](https://developer.apple.com/design/resources/)
- [SwiftUI window toolbar styles](https://developer.apple.com/documentation/swiftui/windowtoolbarstyle)
- [SwiftUI ColorScheme](https://developer.apple.com/documentation/swiftui/colorscheme)
- [Modernize your AppKit app, WWDC26](https://developer.apple.com/videos/play/wwdc2026/289/) — platform direction, not a substitute for SwiftUI API checks

The appearance conclusions and visual-test tooling notes are in `decisions.md` §1 and §3. This companion does not certify every linked API or current rendered behavior.
