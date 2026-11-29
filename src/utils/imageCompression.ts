export interface ImageCompressionOptions {
  maxDimension?: number;
  quality?: number;
  maxDataUrlLength?: number;
}

const VALID_PHOTO_DATA_URL_REGEX =
  /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;

export const MAX_LATE_PROOF_PHOTO_DATA_URL_LENGTH = 260000;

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
  const maxDimension = options.maxDimension ?? 900;
  const initialQuality = options.quality ?? 0.72;
  const maxDataUrlLength =
    options.maxDataUrlLength ?? MAX_LATE_PROOF_PHOTO_DATA_URL_LENGTH - 15000;

  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('File harus berupa gambar (JPG, PNG, atau WebP).'));
      return;
    }
    if (file.type === 'image/svg+xml') {
      reject(new Error('Format SVG tidak didukung untuk foto bukti absensi. Gunakan JPG, PNG, atau WebP.'));
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      reject(new Error('Ukuran file asli maksimal 15 MB.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => {
      reject(new Error('Gagal membaca file gambar.'));
    };
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => {
        reject(new Error('File gambar tidak valid atau rusak.'));
      };
      img.onload = () => {
        try {
          let width = img.naturalWidth || img.width || 1;
          let height = img.naturalHeight || img.height || 1;
          let targetMax = maxDimension;

          const renderWith = (dim: number, quality: number): string => {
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
            return canvas.toDataURL('image/jpeg', quality);
          };

          let dataUrl = renderWith(targetMax, initialQuality);
          let q = initialQuality;
          while (dataUrl.length > maxDataUrlLength && q > 0.36) {
            q = Math.max(0.35, Number((q - 0.12).toFixed(2)));
            dataUrl = renderWith(targetMax, q);
          }
          while (dataUrl.length > maxDataUrlLength && targetMax > 420) {
            targetMax = Math.round(targetMax * 0.72);
            dataUrl = renderWith(targetMax, 0.48);
          }

          if (!VALID_PHOTO_DATA_URL_REGEX.test(dataUrl) || dataUrl.length > MAX_LATE_PROOF_PHOTO_DATA_URL_LENGTH) {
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
              : new Error('Gagal memproses foto bukti keterlambatan.')
          );
        }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}
