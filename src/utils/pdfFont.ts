import type { jsPDF } from 'jspdf';
import regularUrl from '../assets/fonts/BeVietnamPro-Regular.ttf?url';
import boldUrl from '../assets/fonts/BeVietnamPro-Bold.ttf?url';

/**
 * Phông Unicode có đủ dấu tiếng Việt cho jsPDF.
 * Phông mặc định của jsPDF (helvetica) chỉ có bảng mã Latin-1 nên chữ có dấu bị vỡ.
 * Be Vietnam Pro — SIL Open Font License 1.1 (xem src/assets/fonts/OFL-BeVietnamPro.txt).
 */
export const PDF_FONT = 'BeVietnamPro';

let fontCache: Promise<{ normal: string; bold: string }> | null = null;

const toBase64 = (buffer: ArrayBuffer) => {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
};

const fetchFont = async (url: string) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Không tải được phông chữ PDF: ' + url);
  return toBase64(await response.arrayBuffer());
};

const loadFonts = () => {
  if (!fontCache) {
    fontCache = Promise.all([fetchFont(regularUrl), fetchFont(boldUrl)])
      .then(([normal, bold]) => ({ normal, bold }))
      .catch((error) => {
        fontCache = null;
        throw error;
      });
  }
  return fontCache;
};

/** Nhúng phông tiếng Việt vào tài liệu và đặt làm phông hiện tại. */
export const registerVietnameseFont = async (pdf: jsPDF) => {
  const fonts = await loadFonts();
  pdf.addFileToVFS('BeVietnamPro-Regular.ttf', fonts.normal);
  pdf.addFont('BeVietnamPro-Regular.ttf', PDF_FONT, 'normal');
  pdf.addFileToVFS('BeVietnamPro-Bold.ttf', fonts.bold);
  pdf.addFont('BeVietnamPro-Bold.ttf', PDF_FONT, 'bold');
  pdf.setFont(PDF_FONT, 'normal');
  return PDF_FONT;
};
