export interface ImageCompressionOptions {
  maxDimension?: number;
  quality?: number;
  maxDataUrlLength?: number;
}

const VALID_PHOTO_DATA_URL_REGEX =
  /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;

export const MAX_LATE_PROOF_PHOTO_DATA_URL_LENGTH = 260000;

const IMAGE_EXTENSION_REGEX = /\.(jpe?g|png|webp|heic|heif|bmp|gif)$/i;
const HEIC_EXTENSION_REGEX = /\.(heic|heif)$/i;

export function sanitizeProofPhotoDataUrl(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.length > MAX_LATE_PROOF_PHOTO_DATA_URL_LENGTH) {
    return '';
  }
  return VALID_PHOTO_DATA_URL_REGEX.test(trimmed) ? trimmed : '';
}

export function compressImageFileToDataUrl(
  file: File,
  options: ImageCompressionOptions = {}
): Promise<string> {
  const maxDimension = options.maxDimension ?? 960;
  const initialQuality = options.quality ?? 0.74;
  const maxDataUrlLength =
    options.maxDataUrlLength ?? MAX_LATE_PROOF_PHOTO_DATA_URL_LENGTH - 15000;

  return new Promise((resolve, reject) => {
    const fileType = (file?.type || '').toLowerCase();
    const fileName = file?.name || '';
    const isLikelyImage =
      Boolean(file) &&
      (fileType.startsWith('image/') ||
        (!fileType && IMAGE_EXTENSION_REGEX.test(fileName)));

    if (!isLikelyImage) {
      reject(new Error('File harus berupa gambar (JPG, PNG, atau WebP).'));
      return;
    }
    if (fileType === 'image/svg+xml' || /\.svg$/i.test(fileName)) {
      reject(
        new Error(
          'Format SVG tidak didukung untuk foto bukti absensi. Gunakan JPG, PNG, atau WebP.'
        )
      );
      return;
    }
    if (file.size === 0) {
      reject(new Error('File gambar kosong atau tidak dapat dibaca.'));
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      reject(new Error('Ukuran file asli maksimal 15 MB.'));
      return;
    }

    const isHeic =
      fileType === 'image/heic' ||
      fileType === 'image/heif' ||
      HEIC_EXTENSION_REGEX.test(fileName);

    const reader = new FileReader();
    reader.onerror = () => {
      reject(new Error('Gagal membaca file gambar.'));
    };
    reader.onload = () => {
      const resultStr = String(reader.result || '');
      if (!resultStr) {
        reject(new Error('Gagal membaca isi file gambar.'));
        return;
      }
      const img = new Image();
      img.onerror = () => {
        if (isHeic) {
          reject(
            new Error(
              'Format HEIC/HEIF tidak didukung langsung oleh browser ini. Gunakan foto JPG, PNG, atau tangkapan layar (screenshot).'
            )
          );
          return;
        }
        reject(
          new Error(
            'File gambar tidak valid atau tidak didukung browser. Gunakan JPG, PNG, atau WebP.'
          )
        );
      };
      img.onload = () => {
        try {
          const width = img.naturalWidth || img.width || 1;
          const height = img.naturalHeight || img.height || 1;

          const renderWith = (
            dim: number,
            quality: number,
            mime: 'image/jpeg' | 'image/webp' = 'image/jpeg'
          ): string => {
            let w = width;
            let h = height;
            if (w > dim || h > dim) {
              const scale = Math.min(dim / w, dim / h);
              w = Math.max(1, Math.round(w * scale));
              h = Math.max(1, Math.round(h * scale));
            }
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              throw new Error('Canvas tidak tersedia di browser.');
            }
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            return canvas.toDataURL(mime, quality);
          };

          const targetLimit = Math.min(
            maxDataUrlLength,
            MAX_LATE_PROOF_PHOTO_DATA_URL_LENGTH
          );

          // Pass 1: JPEG quality step-down at initial dimension
          let targetMax = maxDimension;
          let dataUrl = renderWith(targetMax, initialQuality, 'image/jpeg');
          let q = initialQuality;
          while (dataUrl.length > targetLimit && q > 0.28) {
            q = Math.max(0.26, Number((q - 0.12).toFixed(2)));
            dataUrl = renderWith(targetMax, q, 'image/jpeg');
          }

          // Pass 2: JPEG dimension step-down for dense text/document photos (e.g. surat sakit)
          while (dataUrl.length > targetLimit && targetMax > 280) {
            targetMax = Math.max(280, Math.round(targetMax * 0.74));
            const nextQ = targetMax <= 480 ? 0.36 : 0.48;
            dataUrl = renderWith(targetMax, nextQ, 'image/jpeg');
            if (dataUrl.length > targetLimit) {
              dataUrl = renderWith(targetMax, 0.26, 'image/jpeg');
            }
          }

          // Pass 3: WebP fallback if JPEG still exceeds limit (browser encodes WebP when supported)
          if (dataUrl.length > targetLimit) {
            let webpDim = Math.min(maxDimension, 840);
            let webpUrl = renderWith(webpDim, 0.62, 'image/webp');
            if (webpUrl.startsWith('data:image/webp;base64,')) {
              let webpQ = 0.62;
              while (webpUrl.length > targetLimit && webpQ > 0.32) {
                webpQ = Math.max(0.3, Number((webpQ - 0.1).toFixed(2)));
                webpUrl = renderWith(webpDim, webpQ, 'image/webp');
              }
              while (webpUrl.length > targetLimit && webpDim > 280) {
                webpDim = Math.max(280, Math.round(webpDim * 0.74));
                webpUrl = renderWith(webpDim, 0.32, 'image/webp');
              }
              if (
                VALID_PHOTO_DATA_URL_REGEX.test(webpUrl) &&
                webpUrl.length <= MAX_LATE_PROOF_PHOTO_DATA_URL_LENGTH
              ) {
                dataUrl = webpUrl;
              }
            }
          }

          if (
            !VALID_PHOTO_DATA_URL_REGEX.test(dataUrl) ||
            dataUrl.length > MAX_LATE_PROOF_PHOTO_DATA_URL_LENGTH
          ) {
            reject(
              new Error(
                'Ukuran foto bukti setelah kompresi masih terlalu besar. Pilih foto dengan resolusi lebih kecil.'
              )
            );
            return;
          }
          resolve(dataUrl);
        } catch (err) {
          reject(
            err instanceof Error
              ? err
              : new Error('Gagal memproses foto bukti absensi.')
          );
        }
      };
      img.src = resultStr;
    };
    reader.readAsDataURL(file);
  });
}
