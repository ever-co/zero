/** 058 FR-022. Only registered same-zone media reaches the transformation path. */
import { imageProvider, type ImageSettings } from "@ever-zero/runtime";

export function cloudflareImages(settings: ImageSettings) {
  return imageProvider(settings, (url, width, quality) =>
    "/cdn-cgi/image/width=" + width + ",quality=" + quality + ",format=auto" + url);
}
