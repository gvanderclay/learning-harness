// Port baseline: @earendil-works/pi-coding-agent 1.1.0 image utilities (MIT).
/** Native resize overrides, supplied by the caller for the selected model. */
export interface ModelImageResizeOptions {
  jpegQuality?: number;
  maxBytes?: number;
  maxHeight?: number;
  maxWidth?: number;
}

export interface ResizedImage {
  data: string;
  height: number;
  mimeType: string;
  originalHeight: number;
  originalWidth: number;
  wasResized: boolean;
  width: number;
}

export interface ProcessImageOptions {
  autoResizeImages?: boolean;
  resizeOptions?: ModelImageResizeOptions;
}

export type ProcessImageResult =
  | {
      ok: true;
      data: string;
      mimeType: string;
      hints: string[];
    }
  | {
      ok: false;
      message: string;
    };

export type SupportedImageMimeType =
  | "image/jpeg"
  | "image/png"
  | "image/gif"
  | "image/webp"
  | "image/bmp";
