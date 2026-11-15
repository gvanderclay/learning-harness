// Port baseline: @earendil-works/pi-coding-agent 1.1.0 image utilities (MIT).
import type { ModelImageResizeOptions as CatalogImageResizeOptions } from "@earendil-works/pi-ai";

/** Native resize overrides use the selected model catalog’s supported options. */
export type ModelImageResizeOptions = CatalogImageResizeOptions;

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
