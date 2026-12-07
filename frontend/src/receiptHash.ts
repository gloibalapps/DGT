import { decode as decodeJpeg } from "jpeg-js";

import {
  bytesFromBase64, lumaFromRgba, perceptualFromLuma, sha256Hex, type Perceptual, decodePng,
} from "./receiptPixels";

export interface ReceiptHashes extends Perceptual {
  sha256: string;
}

export function decodeImage(bytes: Uint8Array): { rgba: Uint8Array; width: number; height: number } | null {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    try {
      const decoded = decodeJpeg(bytes, { useTArray: true, formatAsRGBA: true });
      return { rgba: decoded.data, width: decoded.width, height: decoded.height };
    } catch {
      return null;
    }
  }
  return decodePng(bytes);
}

const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0));

export async function hashReceipt(base64: string): Promise<ReceiptHashes> {
  // Let the spinner paint before any synchronous byte work starts.
  await yieldToUi();
  const bytes = bytesFromBase64(base64);
  const sha256 = await sha256Hex(bytes);
  // Decoding a full-size photo with jpeg-js blocks the JS thread for many seconds
  // (the app appears frozen), so only small images get a perceptual hash.
  if (bytes.length > 250_000) return { sha256, dhash: "", ahash: "", dhashRots: [], ahashRots: [] };
  await yieldToUi();
  const image = decodeImage(bytes);
  if (!image || image.width < 8 || image.height < 8) {
    return { sha256, dhash: "", ahash: "", dhashRots: [], ahashRots: [] };
  }
  const luma = lumaFromRgba(image.rgba, image.width, image.height);
  const perceptual = perceptualFromLuma(luma, image.width, image.height);
  return { sha256, ...perceptual };
}
