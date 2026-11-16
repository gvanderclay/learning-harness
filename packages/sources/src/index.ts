// biome-ignore lint/performance/noBarrelFile: public sources boundary.
export {
  describeFolders,
  FolderFile,
  type FolderSettings,
  type FolderSource,
  type FolderStatus,
  type FoldersResult,
  folderStatus,
  memoryFolders,
  parseFolders,
} from "./access.ts";
export {
  deniedCheck,
  isSensitivePath,
  type Protection,
  requireProtectedDirectory,
  SourceAccessError,
} from "./paths.ts";
export {
  PdfChangedError,
  type PdfEvidence,
  PdfLibrary,
  type PdfLibraryOptions,
  type PdfRawPage,
  type PdfSnapshot,
} from "./pdf.ts";
export {
  mathDensity,
  openPdfBytes,
  type PdfInfo,
  type PdfPageInfo,
  type PdfSearchHit,
  parsePageSpec,
} from "./pdf-ops.ts";
export {
  MAX_PDF_CANVAS_PIXELS,
  MAX_PDF_CANVAS_SIDE,
  pdfCanvasGeometry,
  providerSafePng,
  type RenderedPdfPage,
  type RenderPdfOptions,
  renderDocumentPages,
} from "./pdf-render.ts";
export {
  type PdfEntry,
  type PdfOutlineEntry,
  storedPdf,
  validPdfEntry,
} from "./pdf-store.ts";
export {
  authorizeCanonicalSources,
  canonicalAccessError,
  decodedTextHash,
  type SourceAccessLike,
  type TextReadProvenance,
  type TextSlice,
  textReadProvenance,
} from "./provenance.ts";
export { isDiscoveryNoise } from "./text.ts";
export {
  type SourceAccess,
  type SourceReadDetails,
  type SourceTool,
  sourceTools,
} from "./tools.ts";
