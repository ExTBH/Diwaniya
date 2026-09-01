/**
 * Shrink + re-encode an image to WebP before it leaves the device, so a several-MB
 * camera shot becomes a few hundred KB. Bucket-agnostic: avatars and meter photos
 * both go through here.
 *
 * `image-blob-reduce` (pica) is imported HERE, dynamically, so it is not in any
 * chunk until a member actually picks a photo. Callers are themselves already
 * lazily imported by their sheets, so the library sits two dynamic imports deep and
 * never touches the initial load.
 *
 * pica resizes with a Lanczos filter in a web worker, which is why the result stays
 * sharp rather than looking like a browser downscale.
 *
 * ## Why this resizes to a CANVAS and encodes by hand
 *
 * The library's documented way to change the output format is to override
 * `_create_blob`. Doing that is BROKEN for our case, and silently so — measured in
 * a browser, not guessed:
 *
 *     ['encoded', 'image/webp', 2322]   ← pica really did encode WebP
 *     ['out',     'image/jpeg', 2322]   ← what toBlob() handed back
 *
 * When the input is a JPEG, `toBlob` re-attaches the ORIGINAL file's EXIF segments
 * to whatever `_create_blob` produced and relabels it `image/jpeg`. So JPEG headers
 * get spliced into WebP bytes: the result does not decode (`createImageBitmap`
 * throws `InvalidStateError`), and — worse — it arrives wearing an ALLOWLISTED
 * content-type, so the guard below would have waved it through and we'd have
 * uploaded corrupt images. Every phone photo is a JPEG, so that is every real
 * upload.
 *
 * `toCanvas` runs the same decode → orientation → Lanczos resize pipeline and stops
 * before that post-processing, so we take the canvas and encode it ourselves. EXIF
 * is not lost in any way that matters: orientation is already baked into the pixels
 * by the transform step, which is the only tag that affects how the photo looks.
 *
 * ## Why the mime comes from the BLOB and not from what we asked for
 *
 * That encode ultimately goes through `canvas.toBlob`, which is specified to fall
 * back to `image/png` when the browser can't encode the requested type, and it does
 * so SILENTLY — you get a PNG blob back and no error. Trusting our own request
 * would then have us upload PNG bytes labelled `image/webp`: the bucket accepts it
 * (both are allowlisted), the object is stored with a lying content-type, and it
 * renders as a broken image. So the produced blob's own `type` decides the
 * content-type and the file extension. If it comes back as something outside the
 * caller's allowlist, or compression throws at all, the ORIGINAL file is returned
 * untouched — a bigger upload is far better than a failed one.
 */

/** What compression produced: the bytes to upload and their REAL content-type. */
export interface CompressedImage {
  body: Blob;
  mime: string;
}

export interface CompressOptions {
  /** Longest edge kept after the resize. */
  maxEdge: number;
  /** WebP quality, 0–1. */
  quality: number;
  /**
   * Content-types the caller's bucket will accept. A produced blob outside this
   * list is discarded in favour of the original — this is what makes the silent
   * PNG-fallback case safe.
   */
  mimeTypes: readonly string[];
  /** Prefix for the console warning when compression falls back. */
  label: string;
}

/**
 * Best-effort. Never throws: every failure path returns the original file, because
 * an upload that is bigger than we wanted still beats an upload that did not happen.
 */
export async function compressToWebp(file: File, opts: CompressOptions): Promise<CompressedImage> {
  const original: CompressedImage = { body: file, mime: file.type };

  try {
    const { default: imageBlobReduce } = await import('image-blob-reduce');

    const reducer = imageBlobReduce();

    // Resize on a canvas, then encode it ourselves — see the docstring for why
    // going through toBlob() would hand back corrupt bytes for a JPEG input.
    const canvas = await reducer.toCanvas(file, { max: opts.maxEdge });

    let compressed: Blob;
    try {
      compressed = await reducer.pica.toBlob(canvas, 'image/webp', opts.quality);
    } finally {
      // iOS caps total canvas memory hard, and toCanvas hands us ownership — the
      // library's own cleanup step only runs on the toBlob path we skipped.
      // Zeroing the dimensions is what frees the backing store.
      canvas.width = 0;
      canvas.height = 0;
    }

    // The allowlist check is what makes the silent-PNG-fallback case safe, and it's
    // also our guard against the library ever handing back something odd.
    const mime = compressed.type;
    if (!opts.mimeTypes.includes(mime)) return original;

    // Compression that made the file BIGGER is not compression. Small PNGs and
    // already-optimised images can come out heavier; keep whichever is smaller.
    if (compressed.size >= file.size) return original;

    return { body: compressed, mime };
  } catch (err) {
    console.warn(`[${opts.label}] compression failed, uploading the original`, err);
    return original;
  }
}
