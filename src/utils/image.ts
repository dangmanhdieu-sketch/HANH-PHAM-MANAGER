/**
 * Downscale and re-encode an image as JPEG in the browser before upload.
 * Phone photos are often 3–8 MB; attendance and receipt photos stay clearly
 * readable at ~1–1.6k px, which cuts upload time on mobile networks a lot.
 */
export function compressImageDataUrl(
  source: string,
  maxDimension = 1280,
  quality = 0.8,
): Promise<string> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      const width = image.naturalWidth || image.width;
      const height = image.naturalHeight || image.height;
      if (!width || !height) return resolve(source);
      const scale = Math.min(1, maxDimension / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext('2d');
      if (!context) return resolve(source);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      try {
        const compressed = canvas.toDataURL('image/jpeg', quality);
        // Keep the original if re-encoding would not make it smaller.
        resolve(compressed.length < source.length ? compressed : source);
      } catch {
        resolve(source);
      }
    };
    image.onerror = () => resolve(source);
    image.src = source;
  });
}

/** Read a File as a compressed JPEG data URL. */
export function readImageFileCompressed(file: File, maxDimension = 1600, quality = 0.8): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return reject(new Error('Không thể đọc ảnh.'));
      void compressImageDataUrl(reader.result, maxDimension, quality).then(resolve);
    };
    reader.onerror = () => reject(new Error('Không thể đọc ảnh.'));
    reader.readAsDataURL(file);
  });
}
