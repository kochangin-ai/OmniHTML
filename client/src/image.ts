// Turning a picked, dropped or pasted image into something to embed in the HTML.

export interface ImageVersion {
  dataUrl: string;
  bytes: number;
  width: number;
  height: number;
}

export interface PreparedImage {
  name: string;
  original: ImageVersion;
  /** Resized and compressed; missing when that would not help (already small, animated, vector). */
  light: ImageVersion | null;
}

/** Long side of the light version: sharp on large and high-density screens, still small. */
const LIGHT_MAX_SIDE = 1600;
const LIGHT_QUALITY = 0.82;

const readDataUrl = (blob: Blob) => new Promise<string>((ok, fail) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result));
  r.onerror = () => fail(r.error);
  r.readAsDataURL(blob);
});

export async function prepareImage(file: File): Promise<PreparedImage> {
  if (!file.type.startsWith('image/')) throw new Error(`${file.name} is not an image.`);
  const originalUrl = await readDataUrl(file);
  let width = 0, height = 0, bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    width = bitmap.width;
    height = bitmap.height;
  } catch { /* SVG and some formats: keep the original only */ }
  const original = { dataUrl: originalUrl, bytes: file.size, width, height };
  const name = file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').trim();

  // Vector and animated images would lose what makes them special.
  if (!bitmap || /svg|gif/i.test(file.type)) return { name, original, light: null };

  const scale = Math.min(1, LIGHT_MAX_SIDE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const canvas = new OffscreenCanvas(w, h);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: LIGHT_QUALITY });
  // Not meaningfully smaller: the original is already light.
  if (blob.size > file.size * 0.85) return { name, original, light: null };
  return { name, original, light: { dataUrl: await readDataUrl(blob), bytes: blob.size, width: w, height: h } };
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Below this, embed the original without asking. */
export const ASK_ABOVE_BYTES = 200 * 1024;
