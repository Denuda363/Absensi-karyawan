import React, { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  AlertCircle,
  BookOpen,
  Building2,
  CheckCircle2,
  Compass,
  FileDown,
  Globe,
  Loader2,
  Lock,
  Printer,
  Search,
  ShieldCheck,
  Ticket,
  Wrench,
  X,
} from 'lucide-react';
import {
  AppSettings,
  FeatureAccessSnapshot,
  isSubFeatureLocked,
  LockableFeatureKey,
} from '../types';
import { exportManualToPdf } from '../utils/pdfManualExport';
import { recordExportPrintActivity } from '../services/activityLogService';
import {
  FigureDashboardAndNotif,
  FigureDayOffAndCalendar,
  FigureDualPinAndSidebar,
  FigureFinanceDashboard,
  FigureMatrixColorAndExport,
  FigureMatrixInputMethods,
  FigurePayrollAndSlip,
  FigureRecapAndLateSettlement,
  FigureSettingsDualPin,
  FigureShiftAndMoveOff,
  FigureSystemWorkflow,
  FigureThemes3DAndMobile,
  FigureWarningLetter,
} from './ManualVisualGuides';

interface PanduanPenggunaViewProps {
  settings: AppSettings;
  featureAccess?: FeatureAccessSnapshot | null;
  isSuperuser?: boolean;
  nowTick?: number;
  onRequestFeatureUnlock?: (key: LockableFeatureKey) => void;
}

type GuideCategoryId =
  | 'all'
  | 'tema-mobile'
  | 'absensi-shift'
  | 'sp-rekap'
  | 'keuangan-gaji'
  | 'keamanan-voucher';

interface BookSectionAnchor {
  id: string;
  shortLabel: string;
  fullTitle: string;
  page: string;
  category: Exclude<GuideCategoryId, 'all'>;
  keywords: string;
}

const GUIDE_CATEGORIES: { id: GuideCategoryId; label: string }[] = [
  { id: 'all', label: 'Semua Bab' },
  { id: 'tema-mobile', label: 'Tampilan 3D & Mobile' },
  { id: 'absensi-shift', label: 'Absensi, Shift & Libur' },
  { id: 'sp-rekap', label: 'Rekap & Surat Peringatan' },
  { id: 'keuangan-gaji', label: 'Keuangan, OBOS & Gaji' },
  { id: 'keamanan-voucher', label: 'Keamanan, PIN & Voucher' },
];

const BOOK_ANCHORS: BookSectionAnchor[] = [
  {
    id: 'sampul',
    shortLabel: 'Sampul',
    fullTitle: 'Halaman Sampul Resmi',
    page: 'i',
    category: 'tema-mobile',
    keywords: 'sampul cover buku panduan resmi denuda hris',
  },
  {
    id: 'pengantar',
    shortLabel: 'Pengantar',
    fullTitle: 'Kata Pengantar',
    page: 'ii',
    category: 'tema-mobile',
    keywords: 'kata pengantar prakata penyusun developer mode biasa admin',
  },
  {
    id: 'daftar-isi',
    shortLabel: 'Daftar Isi',
    fullTitle: 'Daftar Isi Lengkap',
    page: 'iii',
    category: 'tema-mobile',
    keywords: 'daftar isi indeks navigasi halaman bab materi',
  },
  {
    id: 'bab-1',
    shortLabel: 'Bab I',
    fullTitle: 'Bab I · Pengenalan Aplikasi',
    page: '1',
    category: 'tema-mobile',
    keywords: 'pengenalan link akses resmi alur kerja portal absensi',
  },
  {
    id: 'bab-2',
    shortLabel: 'Bab II',
    fullTitle: 'Bab II · Mode Biasa, PIN Ganda & Superuser',
    page: '2',
    category: 'keamanan-voucher',
    keywords: 'mode biasa admin absensi keuangan akun 1 akun 2 superuser pin rahasia tunggu 10 detik',
  },
  {
    id: 'bab-2-visual',
    shortLabel: 'Bab II (Langkah)',
    fullTitle: 'Bab II · Cara Membuka Mode Admin',
    page: '3',
    category: 'keamanan-voucher',
    keywords: 'verifikasi pin buka mode admin sidebar compact ciutkan',
  },
  {
    id: 'bab-tema-mobile',
    shortLabel: 'Bab III (3D)',
    fullTitle: 'Bab III · 8 Tema 3D, Ikon Adaptif & Mobile',
    page: '4',
    category: 'tema-mobile',
    keywords: 'tema 3d lumen curved glass kaca melengkung ikon adaptif mobile minimalis floating dock responsif hp',
  },
  {
    id: 'bab-3',
    shortLabel: 'Bab IV',
    fullTitle: 'Bab IV · Dashboard & Notifikasi',
    page: '5',
    category: 'absensi-shift',
    keywords: 'dashboard kpi grafik 7 hari belum diabsen popup notifikasi non-blur perangkat',
  },
  {
    id: 'bab-4',
    shortLabel: 'Bab V (Input)',
    fullTitle: 'Bab V · Mengisi Matriks Absensi',
    page: '6',
    category: 'absensi-shift',
    keywords: 'matriks daftar hadir kode h t it p i s a l pulang cepat foto bukti terlambat keyboard klik sel',
  },
  {
    id: 'bab-4-warna',
    shortLabel: 'Bab V (Warna)',
    fullTitle: 'Bab V · Warna, Kalender & Uang Makan',
    page: '7',
    category: 'absensi-shift',
    keywords: 'warna keterangan kalender libur nasional cuti bersama log bukti foto uang makan 1 bulan excel',
  },
  {
    id: 'bab-5',
    shortLabel: 'Bab VI (Shift)',
    fullTitle: 'Bab VI · Jadwal Shift, Sakit & JPG/WA',
    page: '8',
    category: 'absensi-shift',
    keywords: 'jadwal shift anti double shift pindah libur karyawan sakit terpisah atur karyawan sakit portrait jpg ultra tajam share wa whatsapp tanpa pesan pengantar',
  },
  {
    id: 'bab-6',
    shortLabel: 'Bab VII',
    fullTitle: 'Bab VII · Jadwal Libur & Karyawan',
    page: '9',
    category: 'absensi-shift',
    keywords: 'jadwal libur rutin tanggal khusus kalender bulanan tambah karyawan data pegawai',
  },
  {
    id: 'bab-7',
    shortLabel: 'Bab VIII',
    fullTitle: 'Bab VIII · Rekap & Ganti Jam',
    page: '10',
    category: 'sp-rekap',
    keywords: 'rekap bulanan lembur telat pulang cepat ganti jam awal shift akhir shift potongan gaji',
  },
  {
    id: 'bab-8-sp',
    shortLabel: 'Bab IX (SP)',
    fullTitle: 'Bab IX · Surat Peringatan (SP)',
    page: '11',
    category: 'sp-rekap',
    keywords: 'surat peringatan sp 1 2 3 ukuran kertas a4 f4 folio letter kustom sipa arsip',
  },
  {
    id: 'bab-8',
    shortLabel: 'Bab X',
    fullTitle: 'Bab X · Keuangan, OBOS & Bayar Gaji',
    page: '12',
    category: 'keuangan-gaji',
    keywords: 'keuangan perusahaan kas tunai rekening bank transfer antarkas catat transaksi keuangan rekapan obos pinjaman obos kasbon bayar gaji karyawan',
  },
  {
    id: 'bab-9',
    shortLabel: 'Bab XI',
    fullTitle: 'Bab XI · Rekap Gaji & Slip Gaji',
    page: '13',
    category: 'keuangan-gaji',
    keywords: 'rekap gaji profil gaji bpjs lembur kenaikan gaji bayar gaji lewat catat transaksi slip gaji',
  },
  {
    id: 'bab-10',
    shortLabel: 'Bab XII',
    fullTitle: 'Bab XII · Pengaturan & Voucher Aktivasi',
    page: '14',
    category: 'keamanan-voucher',
    keywords: 'profil perusahaan sipa nib cabang jam shift uang makan backup json restore reset voucher aktivasi berjangka detik menit jam harian mingguan bulanan tahunan permanen masa aktif aplikasi hubungi develover kunci fitur harga paket diskon promo beli kode aktivasi matikan kode berjalan hangus',
  },
  {
    id: 'bab-11',
    shortLabel: 'Bab XIII',
    fullTitle: 'Bab XIII · Penyelesaian Masalah & Kolofon',
    page: '15',
    category: 'keamanan-voucher',
    keywords: 'troubleshooting penyelesaian masalah kendala solusi jpg whatsapp sakit obos voucher pin pdf kolofon beli kode aktivasi promo hangus permanen',
  },
];

interface TocEntry {
  code: string;
  title: string;
  page: string;
  indent?: boolean;
  anchorId: string;
}

const TOC_ENTRIES: TocEntry[] = [
  { code: '', title: 'Halaman Sampul Resmi', page: 'i', anchorId: 'sampul' },
  { code: '', title: 'Kata Pengantar Penyusun dan Developer', page: 'ii', anchorId: 'pengantar' },
  { code: '', title: 'Daftar Isi Lengkap', page: 'iii', anchorId: 'daftar-isi' },
  { code: 'BAB I', title: 'Pengenalan Aplikasi & Link Akses Resmi', page: '1', anchorId: 'bab-1' },
  { code: '1.1', title: 'Fungsi Terpadu, Alamat Resmi, dan Kelompok Pengguna', page: '1', indent: true, anchorId: 'bab-1' },
  { code: '1.2', title: 'Empat Bagian Utama & Alur Kerja Sistem (Gambar 1.1)', page: '1', indent: true, anchorId: 'bab-1' },
  { code: 'BAB II', title: 'Hak Akses, PIN Ganda, & Kontrol Superuser', page: '2', anchorId: 'bab-2' },
  { code: '2.1', title: 'Perbedaan Mode Biasa, Admin Absensi, Admin Keuangan, & Superuser', page: '2', indent: true, anchorId: 'bab-2' },
  { code: '2.2', title: 'Langkah Membuka Kunci Admin & Mengatur Sidebar (Gambar 2.1)', page: '3', indent: true, anchorId: 'bab-2-visual' },
  { code: 'BAB III', title: '8 Tema 3D, Ikon Adaptif, & Mode Mobile Minimalis', page: '4', anchorId: 'bab-tema-mobile' },
  { code: '3.1', title: 'Tema Lumen Curved Glass, 8 Gaya Ikon 3D, & Navigasi HP (Gambar 3.1)', page: '4', indent: true, anchorId: 'bab-tema-mobile' },
  { code: 'BAB IV', title: 'Dashboard Harian dan Jendela Pop-Up Notifikasi', page: '5', anchorId: 'bab-3' },
  { code: '4.1', title: 'KPI Harian, Grafik 7 Hari, & Notifikasi Non-Blur (Gambar 4.1)', page: '5', indent: true, anchorId: 'bab-3' },
  { code: 'BAB V', title: 'Mencatat Kehadiran di Matriks Daftar Hadir', page: '6', anchorId: 'bab-4' },
  { code: '5.1', title: 'Kode Hadir, Pulang Cepat (P), & Foto Bukti Telat (Gambar 5.1)', page: '6', indent: true, anchorId: 'bab-4' },
  { code: '5.2', title: 'Warna Keterangan, Kalender Libur, Uang Makan & Excel (Gambar 5.2)', page: '7', indent: true, anchorId: 'bab-4-warna' },
  { code: 'BAB VI', title: 'Jadwal Shift, Karyawan Sakit, & Portrait JPG ke WhatsApp', page: '8', anchorId: 'bab-5' },
  { code: '6.1', title: 'Anti Double Shift, Pindah Libur, Panel Sakit Terpisah & Share WA (Gambar 6.1)', page: '8', indent: true, anchorId: 'bab-5' },
  { code: 'BAB VII', title: 'Mengatur Jadwal Libur Individu dan Data Karyawan', page: '9', anchorId: 'bab-6' },
  { code: '7.1', title: 'Libur Rutin, Tanggal Khusus, Kalender Bulanan, & Pegawai (Gambar 7.1)', page: '9', indent: true, anchorId: 'bab-6' },
  { code: 'BAB VIII', title: 'Rekap Bulanan, Pulang Cepat, & Cicil Kekurangan Jam', page: '10', anchorId: 'bab-7' },
  { code: '8.1', title: 'Foto Bukti Telat, Ganti Awal/Akhir Shift, & Potongan (Gambar 8.1)', page: '10', indent: true, anchorId: 'bab-7' },
  { code: 'BAB IX', title: 'Surat Peringatan (SP) Resmi — Khusus Mode Admin', page: '11', anchorId: 'bab-8-sp' },
  { code: '9.1', title: 'Pencarian Pegawai, Kertas A4/F4/Kustom, SIPA, & Arsip (Gambar 9.1)', page: '11', indent: true, anchorId: 'bab-8-sp' },
  { code: 'BAB X', title: 'Keuangan Perusahaan, Rekapan OBOS, & Catat Transaksi', page: '12', anchorId: 'bab-8' },
  { code: '10.1', title: 'Kas/Bank, Bayar Gaji & Rekapan OBOS di Catat Transaksi (Gambar 10.1)', page: '12', indent: true, anchorId: 'bab-8' },
  { code: 'BAB XI', title: 'Menghitung Rekap Gaji dan Mencetak Slip Gaji', page: '13', anchorId: 'bab-9' },
  { code: '11.1', title: 'Profil Gaji, BPJS, Pembayaran via Catat Transaksi, & Slip (Gambar 11.1)', page: '13', indent: true, anchorId: 'bab-9' },
  { code: 'BAB XII', title: 'Profil Perusahaan, Pengaturan, & Voucher Aktivasi Berjangka', page: '14', anchorId: 'bab-10' },
  { code: '12.1', title: 'Shift/Uang Makan, PIN Terpisah, Voucher Fitur, & Backup (Gambar 12.1)', page: '14', indent: true, anchorId: 'bab-10' },
  { code: '12.4', title: 'Harga Paket, Diskon/Promo, Beli Kode Aktivasi, & Mematikan Kode Berjalan', page: '14', indent: true, anchorId: 'bab-10' },
  { code: 'BAB XIII', title: 'Penyelesaian Masalah (Troubleshooting) dan Kolofon', page: '15', anchorId: 'bab-11' },
];

interface SheetChromeProps {
  companyName: string;
  sectionTitle: string;
  pageLabel: string;
  children: React.ReactNode;
  id: string;
  visible: boolean;
}

const BookSheet: React.FC<SheetChromeProps> = ({
  companyName,
  sectionTitle,
  pageLabel,
  children,
  id,
  visible,
}) => (
  <article
    id={id}
    data-book-page={id}
    className={`book-sheet p-5 sm:p-10 md:p-12 print:p-0 ${
      visible ? 'flex' : 'hidden print:flex'
    } flex-col justify-between text-slate-800 overflow-x-hidden`}
  >
    <div>
      <header className="grid grid-cols-[1fr_auto] items-center gap-3 sm:gap-4 pb-2.5 mb-4 sm:mb-5 border-b border-slate-300 text-[10px] sm:text-[10.5px] text-slate-500">
        <span className="font-semibold uppercase tracking-wider text-slate-700 truncate text-left">
          {companyName} — Buku Panduan Pengguna
        </span>
        <span className="font-mono uppercase tracking-wide shrink-0 text-right">
          {sectionTitle}
        </span>
      </header>

      <div className="book-prose text-[12px] leading-relaxed text-slate-800">
        {children}
      </div>
    </div>

    <footer className="mt-6 pt-2.5 border-t border-slate-300 grid grid-cols-3 items-center gap-2 text-[10px] text-slate-500">
      <span className="text-left truncate">Penyusun &amp; Developer: Denuda</span>
      <span className="font-mono font-bold text-slate-800 text-center">
        — {pageLabel} —
      </span>
      <span className="text-right truncate uppercase tracking-wide">{companyName}</span>
    </footer>
  </article>
);

interface ChapterHeadingProps {
  kicker: string;
  title: string;
  subtitle?: string;
  accentClass?: string;
}

const ChapterHeading: React.FC<ChapterHeadingProps> = ({
  kicker,
  title,
  subtitle,
  accentClass = 'text-blue-800',
}) => (
  <div className="text-center pb-3.5 mb-4 border-b-2 border-slate-900">
    <div className={`text-[10px] font-mono font-bold uppercase tracking-[0.2em] ${accentClass}`}>
      {kicker}
    </div>
    <h2 className="font-display text-lg sm:text-[20px] font-bold text-slate-900 mt-1 leading-snug">
      {title}
    </h2>
    {subtitle && (
      <p className="book-center-copy text-[11px] text-slate-500 mt-1 font-medium">
        {subtitle}
      </p>
    )}
    <div className="mt-2 mx-auto w-14 h-0.5 bg-slate-900/80" />
  </div>
);

export const PanduanPenggunaView: React.FC<PanduanPenggunaViewProps> = ({
  settings,
  featureAccess = null,
  isSuperuser = false,
  nowTick,
  onRequestFeatureUnlock,
}) => {
  const exportLocked = isSubFeatureLocked(
    'panduan-ekspor',
    featureAccess,
    isSuperuser,
    nowTick
  );
  const [activeAnchor, setActiveAnchor] = useState<string>('sampul');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<GuideCategoryId>('all');
  const [bypassFilterForExport, setBypassFilterForExport] = useState<boolean>(false);
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<{ current: number; total: number } | null>(
    null
  );
  const [exportError, setExportError] = useState<string | null>(null);
  const bookContainerRef = useRef<HTMLDivElement>(null);

  const companyName =
    settings.companyName && settings.companyName.trim()
      ? settings.companyName.trim()
      : 'KARYAPRESENSI';
  const companySubtitle =
    settings.companySubtitle && settings.companySubtitle.trim()
      ? settings.companySubtitle.trim()
      : 'SISTEM HRIS & KEUANGAN PERUSAHAAN';
  const companyLogo = settings.companyProfile?.logoDataUrl;
  const currentYear = new Date().getFullYear();

  const matchingAnchorIds = useMemo(() => {
    if (bypassFilterForExport) {
      return new Set(BOOK_ANCHORS.map((a) => a.id));
    }
    const q = searchQuery.trim().toLowerCase();
    const matched = BOOK_ANCHORS.filter((anchor) => {
      if (selectedCategory !== 'all' && anchor.category !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      const hay = `${anchor.shortLabel} ${anchor.fullTitle} ${anchor.keywords}`.toLowerCase();
      return hay.includes(q);
    });
    return new Set(matched.map((a) => a.id));
  }, [bypassFilterForExport, searchQuery, selectedCategory]);

  const isSheetVisible = (id: string): boolean => matchingAnchorIds.has(id);

  // Synchronize active chapter badge when user scrolls through sheets
  useEffect(() => {
    const container = bookContainerRef.current;
    if (!container || typeof IntersectionObserver === 'undefined') return;
    const sheets = Array.from(container.querySelectorAll<HTMLElement>('[data-book-page]'));
    if (sheets.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        if (visible.length > 0) {
          const pageId = visible[0].target.getAttribute('data-book-page');
          if (pageId) setActiveAnchor(pageId);
        }
      },
      { rootMargin: '-25% 0px -55% 0px', threshold: [0.1, 0.4, 0.7] }
    );

    sheets.forEach((sheet) => observer.observe(sheet));
    return () => observer.disconnect();
  }, [matchingAnchorIds]);

  const scrollToSection = (id: string) => {
    // Ensure target page becomes visible if filtered out
    if (!matchingAnchorIds.has(id)) {
      flushSync(() => {
        setSelectedCategory('all');
        setSearchQuery('');
      });
    }
    setActiveAnchor(id);
    window.requestAnimationFrame(() => {
      const el = document.getElementById(id);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  };

  const handleExportPdf = async () => {
    if (exportLocked) {
      onRequestFeatureUnlock?.('panduan-ekspor');
      return;
    }
    if (!bookContainerRef.current || exportingPdf) return;
    setExportError(null);
    flushSync(() => {
      setBypassFilterForExport(true);
      setExportingPdf(true);
      setExportProgress({ current: 0, total: BOOK_ANCHORS.length });
    });

    try {
      const safeBrand = companyName
        .replace(/[^a-zA-Z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '');
      const fileName = `Buku-Panduan-Pengguna-${safeBrand || 'KaryaPresensi'}.pdf`;
      await exportManualToPdf({
        container: bookContainerRef.current,
        fileName,
        onProgress: (current, total) => setExportProgress({ current, total }),
      });
      recordExportPrintActivity({
        action: 'export_guide_pdf',
        summary: `Mengekspor Buku Panduan Pengguna ke PDF A4 (${fileName})`,
        entityType: 'guide_book',
        entityLabel: fileName,
        locationContext: 'Panduan Pengguna',
        metadata: { totalPages: BOOK_ANCHORS.length },
      });
    } catch (err) {
      setExportError(
        err instanceof Error
          ? err.message
          : 'Gagal mengekspor Buku Panduan ke PDF. Silakan coba lagi atau gunakan tombol Cetak Buku.'
      );
    } finally {
      setExportingPdf(false);
      setExportProgress(null);
      setBypassFilterForExport(false);
    }
  };

  const handlePrintBook = () => {
    if (exportLocked) {
      onRequestFeatureUnlock?.('panduan-ekspor');
      return;
    }
    recordExportPrintActivity({
      action: 'print_guide_book',
      summary: `Mencetak Buku Panduan Pengguna (${companyName})`,
      entityType: 'guide_book',
      entityLabel: companyName,
      locationContext: 'Panduan Pengguna',
    });
    window.print();
  };

  const hasActiveFilter = selectedCategory !== 'all' || searchQuery.trim().length > 0;
  const visibleCount = matchingAnchorIds.size;

  return (
    <div className="space-y-4 sm:space-y-5 print:space-y-0">
      <style media="print">{`
        @page {
          size: A4 portrait;
          margin: 16mm 16mm 16mm 20mm;
        }
        @page cover-page {
          size: A4 portrait;
          margin: 0mm;
        }
      `}</style>

      {/* Modern Web Guidance Navigation Header */}
      <section className="surface-3d-dark rounded-2xl p-3.5 sm:p-5 text-white relative overflow-hidden no-print">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 -right-16 w-64 h-64 rounded-full bg-blue-500/15 blur-3xl"
        />
        <div className="relative flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="icon-cube-3d w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 border border-blue-300/35 text-white flex items-center justify-center shrink-0">
              <BookOpen className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-sky-300 flex flex-wrap items-center gap-2">
                <span>Modern Web Guidance</span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span className="text-slate-300">Penyusun &amp; Developer: Denuda</span>
              </div>
              <h2 className="font-display text-sm sm:text-lg font-bold text-white mt-0.5 tracking-tight truncate">
                Buku Panduan Interaktif — {companyName}
              </h2>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full lg:w-auto shrink-0">
            <button
              type="button"
              disabled={exportingPdf}
              onClick={() => void handleExportPdf()}
              title={
                exportLocked
                  ? 'Fitur Ekspor PDF Panduan dikunci — klik untuk masukkan Kode Aktivasi'
                  : 'Ekspor seluruh Buku Panduan ke PDF ukuran A4'
              }
              className="btn-3d-primary min-h-[42px] inline-flex items-center justify-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs font-semibold text-white bg-gradient-to-b from-emerald-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-600 disabled:opacity-70 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
            >
              {exportingPdf ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>
                    {exportProgress
                      ? `PDF (${exportProgress.current}/${exportProgress.total})...`
                      : 'Siapkan PDF...'}
                  </span>
                </>
              ) : (
                <>
                  {exportLocked ? (
                    <Lock className="w-4 h-4 text-amber-300" />
                  ) : (
                    <FileDown className="w-4 h-4" />
                  )}
                  <span>Export PDF A4</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handlePrintBook}
              title={
                exportLocked
                  ? 'Fitur Cetak Buku Panduan dikunci — klik untuk masukkan Kode Aktivasi'
                  : 'Cetak Buku Panduan ukuran A4'
              }
              className="btn-3d-primary min-h-[42px] inline-flex items-center justify-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs font-semibold text-white bg-gradient-to-b from-blue-600 to-blue-700 hover:from-blue-500 hover:to-blue-600 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
            >
              {exportLocked ? (
                <Lock className="w-4 h-4 text-amber-300" />
              ) : (
                <Printer className="w-4 h-4" />
              )}
              <span>Cetak Buku</span>
            </button>
          </div>
        </div>

        {/* Interactive Search & Category Guidance Controls */}
        <div className="relative mt-3.5 pt-3.5 border-t border-slate-800/90 space-y-2.5">
          <div className="flex flex-col md:flex-row md:items-center gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari materi panduan (mis. Tema 3D, Sakit, JPG WA, OBOS, Bayar Gaji, Voucher)..."
                aria-label="Cari topik buku panduan"
                className="w-full min-h-[40px] pl-9 pr-9 py-2 text-xs text-white placeholder:text-slate-400 bg-slate-900/90 border border-slate-700/90 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-400/35 focus:border-sky-400"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Hapus pencarian"
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md text-slate-400 hover:text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300 shrink-0 px-1">
              <span className="inline-flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5 text-sky-400" />
                <span className="tabular-nums">
                  {visibleCount} dari {BOOK_ANCHORS.length} halaman
                </span>
              </span>
              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategory('all');
                    setSearchQuery('');
                  }}
                  className="text-amber-300 hover:text-amber-200 font-semibold underline underline-offset-2 cursor-pointer"
                >
                  Tampilkan Semua
                </button>
              )}
            </div>
          </div>

          {/* Topic Category Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {GUIDE_CATEGORIES.map((cat) => {
              const active = selectedCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`px-3 py-1.5 rounded-lg text-[11.5px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-sky-500 text-slate-950 shadow-xs'
                      : 'bg-slate-900/75 text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-800'
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>
        </div>

        {exportError && (
          <div className="relative mt-3 p-2.5 rounded-xl bg-rose-950/70 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
            <span>{exportError}</span>
          </div>
        )}

        {/* Quick Chapter Anchor Strip */}
        <div className="relative mt-2.5 pt-2.5 border-t border-slate-800/80 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {BOOK_ANCHORS.map((item) => {
            const isSelected = activeAnchor === item.id;
            const inFilter = matchingAnchorIds.has(item.id);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToSection(item.id)}
                title={`${item.fullTitle} (Hal. ${item.page})`}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-blue-600 text-white shadow-xs'
                    : inFilter
                      ? 'bg-slate-900/80 text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-800'
                      : 'bg-slate-950/50 text-slate-500 hover:text-slate-300 border border-slate-800/50'
                }`}
              >
                {item.shortLabel}
              </button>
            );
          })}
        </div>
      </section>

      {visibleCount === 0 && (
        <div className="surface-3d rounded-2xl p-8 text-center bg-white border border-slate-200 space-y-3 no-print">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-500 mx-auto flex items-center justify-center">
            <Search className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h3 className="font-display text-sm font-bold text-slate-900">
              Materi Panduan Tidak Ditemukan
            </h3>
            <p className="text-xs text-slate-600 max-w-md mx-auto">
              Kata kunci &ldquo;{searchQuery}&rdquo; tidak cocok pada kategori yang dipilih. Coba kata lain atau tampilkan kembali seluruh bab buku.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setSelectedCategory('all');
              setSearchQuery('');
            }}
            className="btn-3d-primary px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold cursor-pointer"
          >
            Reset Pencarian &amp; Kategori
          </button>
        </div>
      )}

      {/* Book Pages Container */}
      <div ref={bookContainerRef} className="book-container flex flex-col gap-6 print:gap-0">
        {/* HALAMAN SAMPUL (FULL-BLEED A4 HARDCOVER) */}
        <article
          id="sampul"
          data-book-page="sampul"
          className={`book-sheet book-cover overflow-hidden bg-[#080F1F] text-white ${
            isSheetVisible('sampul') ? 'flex' : 'hidden print:flex'
          } flex-col justify-between p-7 sm:p-12 md:p-14 relative`}
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-25"
            style={{
              backgroundImage:
                'linear-gradient(to right, rgba(148, 163, 184, 0.14) 1px, transparent 1px), linear-gradient(to bottom, rgba(148, 163, 184, 0.14) 1px, transparent 1px)',
              backgroundSize: '36px 36px',
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(37,99,235,0.24),_transparent_58%)]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_bottom,_rgba(217,119,6,0.16),_transparent_55%)]"
          />

          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-4 sm:inset-5 border border-slate-600/60"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-6 sm:inset-7 border border-amber-400/25"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-4 left-4 sm:top-5 sm:left-5 w-6 h-6 border-t-2 border-l-2 border-amber-400/85"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-4 right-4 sm:top-5 sm:right-5 w-6 h-6 border-t-2 border-r-2 border-amber-400/85"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-4 left-4 sm:bottom-5 sm:left-5 w-6 h-6 border-b-2 border-l-2 border-amber-400/85"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-4 right-4 sm:bottom-5 sm:right-5 w-6 h-6 border-b-2 border-r-2 border-amber-400/85"
          />

          <div className="relative z-10 pt-2 text-center space-y-2 border-b border-slate-700/70 pb-5">
            <div className="text-[10.5px] font-mono uppercase tracking-[0.26em] text-amber-300/95 font-semibold">
              Dokumentasi Standar Operasional Sistem
            </div>
            <div className="font-display text-sm sm:text-base font-bold text-white tracking-[0.12em] uppercase">
              {companyName}
            </div>
            <div className="text-[11px] text-slate-400 tracking-wide">
              {companySubtitle}
            </div>
          </div>

          <div className="relative z-10 my-auto py-8 flex flex-col items-center text-center space-y-6">
            <div className="relative flex items-center justify-center">
              <div className="w-24 h-24 rounded-2xl rotate-45 border border-amber-400/45 bg-slate-900/75 flex items-center justify-center shadow-[0_12px_32px_rgba(2,6,23,0.65)]">
                <div className="-rotate-45 w-16 h-16 rounded-xl bg-gradient-to-br from-blue-600 via-indigo-700 to-slate-900 border border-blue-300/35 flex items-center justify-center overflow-hidden">
                  {companyLogo ? (
                    <img
                      src={companyLogo}
                      alt={companyName}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain bg-white p-1.5"
                    />
                  ) : (
                    <Building2 className="w-8 h-8 text-amber-300" />
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-3 max-w-xl mx-auto">
              <div className="text-[11px] font-mono uppercase tracking-[0.24em] text-sky-300 font-semibold">
                Pedoman Modern Web Guidance · Desktop &amp; Mobile
              </div>
              <h1 className="font-display text-3xl sm:text-4xl md:text-[42px] font-extrabold tracking-tight text-white leading-[1.12] [text-wrap:balance]">
                BUKU PANDUAN PENGGUNA
              </h1>
              <p className="font-display text-base sm:text-lg font-semibold text-amber-300/95 leading-snug max-w-lg mx-auto [text-wrap:balance]">
                Sistem Manajemen Presensi, Penjadwalan Shift, Penggajian, dan Keuangan Perusahaan
              </p>
            </div>

            <div className="flex items-center justify-center gap-3 w-full max-w-xs">
              <span className="h-px flex-1 bg-gradient-to-r from-transparent to-amber-400/75" />
              <span className="w-2 h-2 rotate-45 bg-amber-400 shrink-0" />
              <span className="h-px flex-1 bg-gradient-to-l from-transparent to-amber-400/75" />
            </div>

            <p className="text-[13px] text-slate-300 leading-relaxed max-w-lg mx-auto text-center">
              Panduan interaktif berdesain modern disertai ilustrasi layar untuk operator Mode Biasa, Admin Absensi, Admin Keuangan, hingga tata cara penggunaan 8 Tema 3D, Mode Mobile Minimalis, Portrait JPG WhatsApp, Rekapan OBOS &amp; Bayar Gaji terintegrasi, serta aktivasi voucher fitur.
            </p>
          </div>

          <div className="relative z-10 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 border border-slate-700/80 rounded-xl overflow-hidden bg-slate-900/75 divide-y sm:divide-y-0 sm:divide-x divide-slate-700/80">
              <div className="p-4 text-center sm:text-left">
                <div className="text-[10px] font-mono uppercase tracking-widest text-slate-400">
                  Diterbitkan Untuk
                </div>
                <div className="font-display text-sm font-bold text-white mt-1 uppercase">
                  {companyName}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Tata Kelola SDM &amp; Administrasi Perusahaan
                </div>
              </div>

              <div className="p-4 text-center sm:text-right">
                <div className="text-[10px] font-mono uppercase tracking-widest text-slate-400">
                  Penyusun &amp; Developer Aplikasi
                </div>
                <div className="font-display text-base font-extrabold text-amber-300 mt-1">
                  Denuda
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Arsitek Sistem &amp; Penulis Dokumentasi
                </div>
              </div>
            </div>

            <div className="border-t border-slate-700/70 pt-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-400 text-center sm:text-left">
              <span>
                Disusun dan dikembangkan oleh <strong className="text-white font-semibold">Denuda</strong>
              </span>
              <span className="font-mono tracking-wider uppercase text-slate-300">
                Edisi Diperbarui · {currentYear}
              </span>
            </div>
          </div>
        </article>

        {/* HALAMAN ii: KATA PENGANTAR */}
        <BookSheet
          id="pengantar"
          companyName={companyName}
          sectionTitle="Kata Pengantar"
          pageLabel="ii"
          visible={isSheetVisible('pengantar')}
        >
          <div className="space-y-4">
            <ChapterHeading
              kicker="Prakata Resmi"
              title="Kata Pengantar"
              subtitle="Pengantar Penyusun dan Developer Aplikasi"
            />

            <p className="book-indent">
              Puji syukur ke hadirat Tuhan Yang Maha Esa atas terselesaikannya pembaruan{' '}
              <strong>
                Buku Panduan Pengguna Sistem Manajemen Presensi, Penjadwalan Shift, Penggajian, dan Keuangan Perusahaan
              </strong>{' '}
              untuk <strong>{companyName}</strong>. Buku ini disusun dengan gaya{' '}
              <em>Modern Web Guidance</em> agar mudah dicari secara interaktif di layar desktop maupun ponsel, sekaligus siap dicetak rapi pada kertas A4 atau diekspor menjadi berkas PDF.
            </p>

            <p className="book-indent">
              Sistem memisahkan hak akses dengan tegas antara <strong>Mode Biasa</strong> (hanya lihat untuk operasional harian), <strong>Mode Admin Absensi</strong> (untuk presensi, shift, karyawan sakit, SP, warna matriks, serta pengaturan sistem), dan <strong>Mode Admin Keuangan</strong> (Akun Keuangan 1 &amp; 2 yang datanya terisolasi untuk kas, <em>Rekapan OBOS</em>, pembayaran gaji melalui <em>Catat Transaksi Keuangan</em>, dan <em>Rekap Gaji</em>).
            </p>

            <p className="book-indent">
              Pembaruan edisi ini juga membahas tampilan antarmuka <strong>8 Tema 3D</strong> (termasuk tema unggulan <em>Lumen Curved Glass</em> berikon 3D adaptif), <strong>Mode Mobile Minimalis</strong> dengan bilah dok apung di layar HP, pemisahan panel <strong>Karyawan Sakit</strong> pada Jadwal Shift, ekspor <strong>Portrait JPG Ultra-Tajam</strong> ke WhatsApp tanpa pesan pengantar tambahan, serta penggunaan <strong>Voucher Aktivasi Berjangka</strong> bila pengelola sistem mengunci fitur tertentu.
            </p>

            <p className="book-indent">
              Semoga dokumentasi ini membantu setiap operator dan administrator di lingkungan <strong>{companyName}</strong> bekerja dengan lebih cepat, tertib, dan akurat setiap hari.
            </p>

            <div className="mt-8 pt-6 flex justify-end book-avoid-break">
              <div className="w-72 rounded-xl border border-slate-300 bg-slate-50/80 p-5 text-center">
                <div className="text-[11px] text-slate-500">Hormat kami,</div>
                <div className="text-xs text-slate-800 font-semibold mt-0.5">
                  Penyusun &amp; Developer Aplikasi
                </div>
                <div className="my-6 border-b border-dashed border-slate-400 w-44 mx-auto" />
                <div className="font-display text-base font-bold text-slate-900">Denuda</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Software Engineer &amp; System Architect
                </div>
              </div>
            </div>
          </div>
        </BookSheet>

        {/* HALAMAN iii: DAFTAR ISI LENGKAP */}
        <BookSheet
          id="daftar-isi"
          companyName={companyName}
          sectionTitle="Daftar Isi"
          pageLabel="iii"
          visible={isSheetVisible('daftar-isi')}
        >
          <div>
            <ChapterHeading
              kicker="Struktur Dokumentasi"
              title="Daftar Isi Lengkap"
              subtitle="Klik salah satu judul di bawah ini untuk langsung melompat ke halaman terkait"
            />

            <div className="flex items-center justify-between pb-1.5 mb-2 border-b border-slate-300 text-[10.5px] font-mono uppercase tracking-wider text-slate-500">
              <span>Bagian / Bab / Materi</span>
              <span>Halaman</span>
            </div>

            <div className="space-y-0.5">
              {TOC_ENTRIES.map((entry, index) => (
                <button
                  key={`${entry.code}-${entry.title}-${index}`}
                  type="button"
                  onClick={() => scrollToSection(entry.anchorId)}
                  className={`w-full flex items-baseline text-left py-0.5 px-1.5 rounded hover:bg-blue-50/70 transition-colors cursor-pointer ${
                    entry.indent
                      ? 'pl-5 sm:pl-6 text-[10.5px] sm:text-[11px] text-slate-700 font-normal'
                      : 'text-[11px] sm:text-[11.5px] font-bold text-slate-900 pt-1.5'
                  }`}
                >
                  {entry.code && (
                    <span
                      className={`font-mono shrink-0 mr-2 ${
                        entry.indent
                          ? 'text-[10px] text-slate-500 w-7'
                          : 'text-[10px] sm:text-[10.5px] text-blue-800 font-bold w-14'
                      }`}
                    >
                      {entry.code}
                    </span>
                  )}
                  <span className="truncate">{entry.title}</span>
                  <span className="book-toc-leader" aria-hidden="true" />
                  <span className="font-mono text-[11px] font-semibold text-slate-700 shrink-0 tabular-nums">
                    {entry.page}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </BookSheet>

        {/* HALAMAN 1: BAB I - PENGENALAN APLIKASI */}
        <BookSheet
          id="bab-1"
          companyName={companyName}
          sectionTitle="Bab I · Pengenalan Aplikasi"
          pageLabel="1"
          visible={isSheetVisible('bab-1')}
        >
          <div className="space-y-3">
            <ChapterHeading
              kicker="Bab I"
              title="Pengenalan Aplikasi"
              subtitle="Fungsi Utama, Alamat Akses Resmi, dan Alur Kerja Sehari-hari"
            />

            <section className="space-y-1.5">
              <h3 className="font-display text-sm font-bold text-slate-900">
                1.1 Apa Itu Aplikasi Ini, Link Akses, dan Siapa Penggunanya?
              </h3>
              <p className="book-indent">
                Aplikasi <strong>{companyName}</strong> adalah portal kerja terpadu berbasis web untuk mencatat absensi harian karyawan, menyusun jadwal shift, memisahkan anggota yang sakit atau libur, menghitung keterlambatan serta lembur, mencetak Surat Peringatan, mengelola kas/OBOS, hingga menghitung gaji resmi karyawan.
              </p>

              <div className="rounded-xl border border-blue-300 bg-blue-50/75 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 book-avoid-break">
                <div className="flex items-start sm:items-center gap-2.5">
                  <span className="w-7 h-7 rounded-lg bg-blue-700 text-white flex items-center justify-center shrink-0">
                    <Globe className="w-4 h-4" />
                  </span>
                  <div className="text-[11px] leading-snug text-slate-700">
                    <div className="font-bold text-slate-900">
                      Link Resmi Mengakses Aplikasi (Komputer, Laptop, &amp; HP):
                    </div>
                    <div>Buka Chrome, Edge, atau Safari lalu kunjungi alamat berikut:</div>
                  </div>
                </div>
                <a
                  href="https://absensi-karyawan-12.vercel.app/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-[11px] font-bold text-blue-800 underline underline-offset-2 hover:text-blue-950 break-all shrink-0"
                >
                  https://absensi-karyawan-12.vercel.app/
                </a>
              </div>

              <p className="book-indent">
                Aplikasi dapat dioperasikan dengan nyaman baik pada layar lebar maupun ponsel melalui tata letak adaptif, serta dibagi untuk <strong>Mode Biasa</strong> (lihat laporan), <strong>Admin Absensi</strong>, <strong>Admin Keuangan</strong>, dan tingkat pengelola sistem tertinggi (<strong>Superuser</strong>).
              </p>
            </section>

            <section className="space-y-1.5">
              <h3 className="font-display text-sm font-bold text-slate-900">
                1.2 Empat Bagian Utama dan Urutan Penggunaan (Gambar 1.1)
              </h3>
              <ul className="list-disc pl-6 space-y-1 text-[11.5px] text-slate-700">
                <li>
                  <strong>Bagian 1 — Pemantauan &amp; Personalisasi:</strong> Berisi <em>Dashboard</em>, <em>8 Tema 3D</em> (termasuk <em>Lumen Curved Glass</em>), <em>Mode Mobile Minimalis</em>, dan <em>Pusat Notifikasi</em>.
                </li>
                <li>
                  <strong>Bagian 2 — Matriks &amp; Penjadwalan:</strong> Berisi <em>Matriks Daftar Hadir</em>, <em>Jadwal Shift</em> (termasuk panel terpisah <em>Karyawan Sakit</em> dan ekspor <em>Portrait JPG</em> WhatsApp), serta <em>Jadwal Libur</em>.
                </li>
                <li>
                  <strong>Bagian 3 — Rekap, SP, Keuangan, OBOS &amp; Gaji:</strong> Berisi <em>Rekap Bulanan</em>, <em>Surat Peringatan (SP)</em>, <em>Keuangan Perusahaan</em> (<em>Catat Transaksi Keuangan</em> terpadu dengan <em>Rekapan OBOS</em> dan <em>Bayar Gaji</em>), serta <em>Rekap Gaji</em>.
                </li>
                <li>
                  <strong>Bagian 4 — Panduan Modern &amp; Keamanan:</strong> Berisi <em>Buku Panduan</em> interaktif, <em>Pengaturan</em>, kontrol keamanan PIN ganda, serta penguncian fitur dengan <em>Voucher Aktivasi</em>.
                </li>
              </ul>

              <FigureSystemWorkflow />
            </section>
          </div>
        </BookSheet>

        {/* HALAMAN 2: BAB II (1/2) - MODE BIASA, PIN GANDA & SUPERUSER */}
        <BookSheet
          id="bab-2"
          companyName={companyName}
          sectionTitle="Bab II · Hak Akses & Keamanan"
          pageLabel="2"
          visible={isSheetVisible('bab-2')}
        >
          <div className="space-y-3.5">
            <ChapterHeading
              kicker="Bab II"
              title="Mode Biasa, Keamanan PIN Ganda, &amp; Kontrol Superuser"
              subtitle="Pemisahan Hak Akses Operasional, Keuangan Rahasia, dan Tata Kelola Pengawas Sistem"
            />

            <section className="space-y-1.5">
              <h3 className="font-display text-sm font-bold text-slate-900">
                2.1 Mode Biasa (Hanya Lihat — Aman dari Salah Pencet)
              </h3>
              <p className="book-indent">
                Saat pertama kali dibuka, sistem langsung aktif di <strong>Mode Biasa</strong>. Seluruh tombol pengubah data disembunyikan otomatis, namun pengguna tetap dapat menyaring data, melihat jadwal shift dan libur, mencetak laporan, mengunduh file Excel/JPG (selama fitur dibuka), dan membaca Buku Panduan ini.
              </p>
            </section>

            <section className="space-y-2">
              <h3 className="font-display text-sm font-bold text-slate-900">
                2.2 Perbandingan Empat Tingkat Otorisasi Keamanan
              </h3>
              <p className="book-indent">
                Demi kerahasiaan data gaji dan buku kas, PIN Absensi dipisahkan dari PIN Keuangan. Kesalahan memasukkan PIN sebanyak <strong>3 kali berturut-turut</strong> memicu jeda keamanan <strong>10 detik</strong> sebelum dapat mencoba kembali:
              </p>

              <div className="overflow-x-auto print:overflow-visible rounded-xl border border-slate-300 my-2 book-avoid-break">
                <table className="w-full min-w-[480px] sm:min-w-0 text-left border-collapse text-[11px]">
                  <thead>
                    <tr className="bg-slate-900 text-white">
                      <th className="py-2 px-3 font-semibold w-[24%]">Peran Akses</th>
                      <th className="py-2 px-3 font-semibold w-[18%] text-center">Kredensial</th>
                      <th className="py-2 px-3 font-semibold">Kewenangan di Dalam Aplikasi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    <tr>
                      <td className="py-2 px-3 font-bold text-slate-900">Mode Biasa</td>
                      <td className="py-2 px-3 font-mono text-center">Tanpa PIN</td>
                      <td className="py-2 px-3">
                        Hanya melihat Dashboard, Matriks, Jadwal Shift &amp; Libur, Rekap Bulanan, dan Panduan. Menu SP, Pengaturan, Keuangan, dan Rekap Gaji tersembunyi.
                      </td>
                    </tr>
                    <tr className="bg-blue-50/50">
                      <td className="py-2 px-3 font-bold text-blue-950">Admin Absensi</td>
                      <td className="py-2 px-3 font-semibold text-blue-900 text-center">PIN Absensi</td>
                      <td className="py-2 px-3">
                        Membuka input/edit Absensi, Data Karyawan, Jadwal Shift &amp; Karyawan Sakit, Pindah Libur, <strong>Surat Peringatan (SP)</strong>, Warna Matriks, serta <strong>Pengaturan &amp; Profil Perusahaan</strong>.
                      </td>
                    </tr>
                    <tr className="bg-emerald-50/50">
                      <td className="py-2 px-3 font-bold text-emerald-950">Admin Keuangan (Akun 1 &amp; 2)</td>
                      <td className="py-2 px-3 font-semibold text-emerald-900 text-center">PIN Keuangan</td>
                      <td className="py-2 px-3">
                        Membuka buku <strong>Keuangan Perusahaan</strong> (Akun 1 dan Akun 2 terisolasi penuh), <em>Rekapan OBOS</em>, <em>Bayar Gaji</em> via <em>Catat Transaksi</em>, serta <strong>Rekap Gaji Karyawan</strong>.
                      </td>
                    </tr>
                    <tr className="bg-amber-50/60">
                      <td className="py-2 px-3 font-bold text-amber-950">Superuser (Pengawas Sistem)</td>
                      <td className="py-2 px-3 font-semibold text-amber-900 text-center">PIN Khusus Superuser</td>
                      <td className="py-2 px-3">
                        Memiliki akses penuh lintas peran, melihat <strong>Log Aktivitas Sistem</strong>, mereset PIN kembali ke bawaan, serta mengakses fitur tersembunyi untuk <strong>mengunci fitur aplikasi</strong> dan menerbitkan <strong>Voucher Aktivasi Berjangka / Permanen</strong>.
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </BookSheet>

        {/* HALAMAN 3: BAB II (2/2) - LANGKAH MEMBUKA MODE ADMIN & SIDEBAR */}
        <BookSheet
          id="bab-2-visual"
          companyName={companyName}
          sectionTitle="Bab II · Cara Membuka Mode Admin"
          pageLabel="3"
          visible={isSheetVisible('bab-2-visual')}
        >
          <div className="space-y-3.5">
            <ChapterHeading
              kicker="Bab II (Lanjutan)"
              title="Langkah Membuka Kunci Admin dan Mengatur Sidebar"
              subtitle="Panduan Bergambar Cara Masuk ke Admin Absensi atau Admin Keuangan"
            />

            <FigureDualPinAndSidebar />

            <section className="space-y-2">
              <h3 className="font-display text-sm font-bold text-slate-900">
                2.3 Langkah Demi Langkah Membuka &amp; Mengunci Kembali Mode Admin
              </h3>
              <ol className="list-decimal pl-6 space-y-1.5 text-[11.5px] text-slate-700">
                <li>
                  <strong>Klik Tombol Admin:</strong> Pilih tombol <strong>Admin Absensi</strong> / <strong>Admin Keuangan</strong> di kanan atas atau klik tombol <strong>Masuk Mode Admin</strong> di bawah menu kiri (<em>Sidebar</em>).
                </li>
                <li>
                  <strong>Pilih Jenis Admin (atau Otomatis):</strong> Pada jendela pengisian PIN (<em>label ④ pada Gambar 2.1</em>), tab <em>Otomatis</em> akan langsung mengenali PIN Anda, atau pilih manual peran yang dituju.
                </li>
                <li>
                  <strong>Ketik Angka PIN lalu Verifikasi:</strong> Masukkan <strong>PIN Absensi</strong> untuk membuka presensi, SP, dan Pengaturan (<em>label ②</em>), atau <strong>PIN Keuangan</strong> untuk buku kas &amp; gaji (<em>label ③</em>). Setelah selesai bekerja, klik ikon kunci/keluar di atas atau di bawah Sidebar agar aman.
                </li>
                <li>
                  <strong>Mengecilkan Sidebar Desktop:</strong> Klik tombol panah kecil di garis tepi kanan Sidebar (<em>label ①</em>) agar menu berubah menjadi ikon 3D ringkas dan area tabel menjadi lebih lega.
                </li>
              </ol>
            </section>
          </div>
        </BookSheet>

        {/* HALAMAN 4: BAB III - 8 TEMA 3D, IKON ADAPTIF & MODE MOBILE MINIMALIS */}
        <BookSheet
          id="bab-tema-mobile"
          companyName={companyName}
          sectionTitle="Bab III · Tema 3D & Mode Mobile"
          pageLabel="4"
          visible={isSheetVisible('bab-tema-mobile')}
        >
          <div className="space-y-3">
            <ChapterHeading
              kicker="Bab III"
              title="8 Tema 3D, Ikon Adaptif, &amp; Mode Mobile Minimalis"
              subtitle="Tampilan Dimensi Nyata untuk Desktop dan Navigasi Nyaman di Layar HP"
            />

            <section className="space-y-1.5">
              <h3 className="font-display text-sm font-bold text-slate-900">
                3.1 Mengganti 8 Tema 3D, Sidebar Kaca Melengkung, dan 8 Set Ikon Hidup
              </h3>
              <p className="book-indent">
                Klik tombol <strong>Tema</strong> di bilah atas atau di bawah Sidebar (<em>label ① pada Gambar 3.1</em>) untuk membuka Galeri Tema 3D. Tersedia <strong>8 tema 3D profesional</strong>, termasuk tema unggulan <strong>Lumen Curved Glass</strong> dengan efek kaca krom melengkung, <em>Executive Cobalt</em>, <em>Emerald Obsidian</em>, <em>Royal Amethyst</em>, <em>Cyber Ocean</em>, <em>Copper &amp; Sand</em>, <em>Nordic Frost</em>, dan <em>Velvet Rose</em>.
              </p>
              <p className="book-indent">
                Setiap tema memiliki <strong>bentuk ikon 3D adaptif yang berbeda</strong> (seperti Prisma Kaca Krom, Kubus Kobalt Bevel, Oktagon Zamrud, Heksagon Kristal, atau Medali Tembaga). Anda juga dapat mengganti bentuk <strong>Sidebar Kaca Melengkung (Curved)</strong> atau <strong>Standar</strong> secara bebas (<em>label ②</em>).
              </p>
            </section>

            <section className="space-y-1.5">
              <h3 className="font-display text-sm font-bold text-slate-900">
                3.2 Kenyamanan Mode Mobile Minimalis (Semua Ukuran Layar)
              </h3>
              <ul className="list-disc pl-6 space-y-1 text-[11.5px] text-slate-700 leading-snug">
                <li>
                  <strong>Floating 3D Dock Bawah (Label ④):</strong> Saat dibuka di ponsel atau tablet, 5 menu utama (<em>Beranda</em>, <em>Matriks</em>, <em>Shift</em>, <em>Rekap</em>, dan <em>Menu</em>) selalu siap di jangkauan ibu jari.
                </li>
                <li>
                  <strong>Kartu Harian &amp; KPI Geser (Label ③):</strong> Di layar HP, angka KPI Dashboard disusun dengan ringkasan cepat dan Matriks berubah menjadi kartu harian yang mudah diketuk tanpa perlu menggeser tabel terlalu lebar.
                </li>
              </ul>

              <FigureThemes3DAndMobile />
            </section>
          </div>
        </BookSheet>

        {/* HALAMAN 5: BAB IV - DASHBOARD & POP-UP NOTIFIKASI */}
        <BookSheet
          id="bab-3"
          companyName={companyName}
          sectionTitle="Bab IV · Dashboard & Notifikasi"
          pageLabel="5"
          visible={isSheetVisible('bab-3')}
        >
          <div className="space-y-3">
            <ChapterHeading
              kicker="Bab IV"
              title="Dashboard Harian dan Jendela Pop-Up Notifikasi"
              subtitle="Memantau Kehadiran Hari Ini dan Riwayat Aktivitas Tanpa Menghalangi Layar"
            />

            <section className="space-y-1.5">
              <h3 className="font-display text-sm font-bold text-slate-900">
                4.1 Cara Membaca Halaman Dashboard
              </h3>
              <p className="book-indent">
                Halaman <strong>Dashboard</strong> menyajikan ringkasan cepat kondisi kehadiran hari ini: jumlah karyawan aktif, yang sudah hadir, yang terlambat atau izin terlambat, dan yang sedang libur. Di bawahnya tampil grafik tren 7 hari terakhir serta daftar nama karyawan yang <strong>belum tercatat absensinya hari ini</strong> agar Admin Absensi segera menindaklanjutinya.
              </p>
            </section>

            <section className="space-y-1.5">
              <h3 className="font-display text-sm font-bold text-slate-900">
                4.2 Pop-Up Notifikasi Non-Blur &amp; Notifikasi Perangkat (Gambar 4.1)
              </h3>
              <ol className="list-decimal pl-6 space-y-1 text-[11.5px] text-slate-700">
                <li>
                  Klik ikon <strong>Lonceng</strong> di bilah atas kanan (<em>label ①</em>) untuk membuka pop-up <strong>Pusat Notifikasi</strong>.
                </li>
                <li>
                  Layar utama di belakang pop-up <strong>tidak dibuat buram (non-blur) dan tetap bisa diklik</strong> (<em>label ②</em>) sehingga Anda dapat membaca riwayat sambil memeriksa data.
                </li>
                <li>
                  Klik kartu pemberitahuan (<em>label ③</em>) untuk langsung melompat ke halaman terkait, atau buka tab <strong>Perangkat &amp; Preferensi</strong> (<em>label ④</em>) agar notifikasi juga dikirim ke HP/komputer.
                </li>
              </ol>

              <FigureDashboardAndNotif />
            </section>
          </div>
        </BookSheet>

        {/* HALAMAN 6: BAB V (1/2) - MENGISI MATRIKS DAFTAR HADIR */}
        <BookSheet
          id="bab-4"
          companyName={companyName}
          sectionTitle="Bab V · Mengisi Matriks Absensi"
          pageLabel="6"
          visible={isSheetVisible('bab-4')}
        >
          <div className="space-y-3">
            <ChapterHeading
              kicker="Bab V (Bagian 1)"
              title="Mencatat Kehadiran di Matriks Daftar Hadir"
              subtitle="Mengenal Kode Kehadiran dan Tiga Cara Input Absensi Sehari-hari"
            />

            <section className="space-y-1">
              <h3 className="font-display text-sm font-bold text-slate-900">
                5.1 Mengenal Kode Kehadiran (Termasuk Pulang Cepat)
              </h3>
              <p className="book-indent">
                Tabel <strong>Matriks Daftar Hadir</strong> merangkum status setiap tanggal dengan kode huruf: <strong>H</strong> (Hadir), <strong>T</strong> (Terlambat), <strong>IT</strong> (Izin Terlambat bebas denda), <strong>P</strong> (Pulang Cepat sebelum jam pulang shift), <strong>I</strong> (Izin), <strong>S</strong> (Sakit), <strong>A</strong> (Alpha / Tanpa Kabar), dan <strong>L</strong> (Libur Karyawan).
              </p>
            </section>

            <section className="space-y-1.5">
              <h3 className="font-display text-sm font-bold text-slate-900">
                5.2 Tiga Cara Input Absensi, Alasan &amp; Foto Bukti Telat (Wajib Admin Absensi)
              </h3>
              <ol className="list-decimal pl-6 space-y-1 text-[11.5px] text-slate-700 leading-snug">
                <li>
                  <strong>Cara 1 — Formulir Lengkap (+ Input Absensi):</strong> Klik <strong>Input Absensi</strong> (<em>label ① pada Gambar 5.1</em>), pilih karyawan, tanggal, shift, jam datang/pulang, dan lembur. Untuk status <strong>Terlambat (T)</strong>, tersedia kolom <strong>Alasan Keterlambatan</strong> serta tombol <strong>Unggah Foto Bukti</strong> (terkompresi otomatis agar ringan). Untuk status <strong>Pulang Cepat (P)</strong>, isi jam keluar lebih awal dari jam pulang shift.
                </li>
                <li>
                  <strong>Cara 2 — Mode Klik Sel Cepat:</strong> Pilih status pada bilah <em>Mode Klik Sel</em> (<em>label ②</em>), lalu ketuk kotak tanggal karyawan (<em>label ③</em>). Klik kanan sel untuk membuka form edit jam dan bukti foto.
                </li>
                <li>
                  <strong>Cara 3 — Pintasan Keyboard Desktop:</strong> Sorot kotak tanggal lalu tekan tombol huruf <code>H</code>, <code>T</code>, <code>P</code>, <code>I</code>, <code>S</code>, <code>A</code>, <code>L</code>, atau <code>Delete</code> (<em>label ④</em>).
                </li>
              </ol>

              <FigureMatrixInputMethods />
            </section>
          </div>
        </BookSheet>

        {/* HALAMAN 7: BAB V (2/2) - WARNA MATRIKS, KALENDER LIBUR NASIONAL & UANG MAKAN */}
        <BookSheet
          id="bab-4-warna"
          companyName={companyName}
          sectionTitle="Bab V · Warna, Kalender & Uang Makan"
          pageLabel="7"
          visible={isSheetVisible('bab-4-warna')}
        >
          <div className="space-y-3">
            <ChapterHeading
              kicker="Bab V (Bagian 2)"
              title="Warna Keterangan, Kalender Libur Nasional, Log, dan Ekspor"
              subtitle="Ubah Warna Status, Cek Hari Libur Nasional, Lihat Foto Bukti, dan Unduh Excel"
            />

            <section className="space-y-1">
              <h3 className="font-display text-sm font-bold text-slate-900">
                5.3 Cara Mengubah Warna Status Langsung di Panel Keterangan
              </h3>
              <ol className="list-decimal pl-6 space-y-1 text-[11.5px] text-slate-700">
                <li>
                  Pada kotak <strong>Keterangan</strong> di sisi Matriks (<em>label ① pada Gambar 5.2</em>), klik baris status yang ingin diganti warnanya (termasuk <em>Terlambat T</em> dan <em>Pulang Cepat P</em>).
                </li>
                <li>
                  Tentukan warna kotak dan warna teks (<em>label ②</em>), lalu klik <strong>Simpan</strong>. Warna baru langsung berlaku di layar, cetakan Landscape, dan ekspor Excel.
                </li>
              </ol>
            </section>

            <section className="space-y-1">
              <h3 className="font-display text-sm font-bold text-slate-900">
                5.4 Kalender Libur Nasional, Log Bukti Foto, &amp; Rekapan Uang Makan 1 Bulan
              </h3>
              <p className="book-indent">
                Klik ikon <strong>Kalender</strong> di bilah atas Matriks (<em>label ③</em>) untuk melihat kalender lengkap beserta daftar <strong>Hari Libur Nasional &amp; Cuti Bersama</strong> Indonesia. Buka tab <strong>Log Absensi</strong> (<em>label ④</em>) untuk mengecek alasan telat dan memperbesar bukti foto. Saat mencetak atau mengunduh <strong>Ekspor Excel (.xlsx)</strong>, sistem otomatis menyertakan tabel <strong>Rekapan Uang Makan 1 Bulan</strong> berdasarkan jumlah hadir (<code>H</code>) dikalikan tarif uang makan harian dari Pengaturan.
              </p>

              <FigureMatrixColorAndExport />
            </section>
          </div>
        </BookSheet>

        {/* HALAMAN 8: BAB VI - JADWAL SHIFT, KARYAWAN SAKIT TERPISAH & PORTRAIT JPG / WA */}
        <BookSheet
          id="bab-5"
          companyName={companyName}
          sectionTitle="Bab VI · Shift, Sakit & JPG/WA"
          pageLabel="8"
          visible={isSheetVisible('bab-5')}
        >
          <div className="space-y-3">
            <ChapterHeading
              kicker="Bab VI"
              title="Jadwal Shift, Karyawan Sakit Terpisah, &amp; Share JPG WhatsApp"
              subtitle="Aturan Anti Double Shift, Pindah Libur, Panel Sakit Terpisah, serta Portrait JPG Ultra-Tajam"
            />

            <section className="space-y-1.5">
              <h3 className="font-display text-sm font-bold text-slate-900">
                6.1 Mengatur Shift, Pindah Libur, dan Panel Karyawan Sakit Terpisah
              </h3>
              <p className="book-indent">
                Pada menu <strong>Jadwal Shift</strong>, Admin Absensi mengatur anggota tiap shift dengan proteksi <strong>Anti Double Shift</strong>. Karyawan yang sedang libur terkunci agar tidak bentrok; klik <strong>Pindah Libur</strong> (<em>label ① pada Gambar 6.1</em>) bila perlu menggeser libur rutin atau tanggal khususnya dan langsung memasukkannya ke shift hari tersebut.
              </p>
              <p className="book-indent">
                Jika ada karyawan yang berhalangan masuk karena sakit, klik tombol <strong>Atur Karyawan Sakit</strong> (<em>label ②</em>) di kartu jadwal harian atau gunakan modal pengaturan sakit per tanggal. Nama karyawan yang sakit akan otomatis dikeluarkan dari slot shift dan ditampilkan rapi pada panel <strong>Karyawan Sakit</strong> yang <strong>terpisah di bawah panel Karyawan Libur</strong>.
              </p>
            </section>

            <section className="space-y-1.5">
              <h3 className="font-display text-sm font-bold text-slate-900">
                6.2 Unduh Portrait JPG Ultra-Tajam &amp; Share JPG ke WhatsApp (Gambar 6.1)
              </h3>
              <ol className="list-decimal pl-6 space-y-1 text-[11.5px] text-slate-700 leading-snug">
                <li>
                  Klik tombol <strong>Unduh JPG</strong> / <strong>JPG</strong> (<em>label ③</em>) untuk mengunduh jadwal dalam format gambar <strong>Portrait beresolusi tinggi dan ultra-tajam</strong>, sangat jelas dibaca di layar HP tanpa perlu zoom berlebihan.
                </li>
                <li>
                  Klik tombol <strong>Share WA</strong> untuk langsung membagikan gambar JPG ke grup atau kontak WhatsApp melalui menu <em>Share perangkat</em> atau salin gambar (<code>Ctrl+V</code>) — <strong>tanpa tambahan pesan pengantar teks apa pun</strong> agar fokus hanya pada gambar jadwal.
                </li>
              </ol>

              <FigureShiftAndMoveOff />
            </section>
          </div>
        </BookSheet>

        {/* HALAMAN 9: BAB VII - JADWAL LIBUR & MASTER KARYAWAN */}
        <BookSheet
          id="bab-6"
          companyName={companyName}
          sectionTitle="Bab VII · Jadwal Libur & Karyawan"
          pageLabel="9"
          visible={isSheetVisible('bab-6')}
        >
          <div className="space-y-3.5">
            <ChapterHeading
              kicker="Bab VII"
              title="Mengatur Jadwal Libur Individu dan Data Karyawan"
              subtitle="Hari Libur Mingguan Berbeda, Tanggal Khusus, Kalender Bulanan, dan Tambah Karyawan"
            />

            <section className="space-y-2">
              <h3 className="font-display text-sm font-bold text-slate-900">
                7.1 Mengelola Pegawai dan Hari Libur Masing-Masing (Gambar 7.1)
              </h3>
              <p className="book-indent">
                Menu <strong>Jadwal Libur</strong> adalah pusat master data karyawan dan jadwal istirahatnya. Saat <strong>Admin Absensi</strong> aktif, lakukan pengelolaan melalui tiga fungsi utama:
              </p>
              <ol className="list-decimal pl-6 space-y-1.5 text-[11.5px] text-slate-700">
                <li>
                  <strong>Tambah &amp; Edit Data Karyawan (Label ①):</strong> Klik <strong>+ Tambah Karyawan</strong> untuk mendaftarkan kode pegawai, nama, divisi, jabatan, dan hari libur mingguan. Karyawan yang dinonaktifkan tetap aman tersimpan riwayat absensi dan gajinya untuk arsip bulan lalu.
                </li>
                <li>
                  <strong>Libur Rutin &amp; Tanggal Libur Khusus (Label ②):</strong> Atur hari libur rutin berbeda tiap orang, serta tambahkan tanggal cuti atau pengganti libur pada daftar Tanggal Khusus.
                </li>
                <li>
                  <strong>Kalender Bulanan Masuk vs Off (Label ③):</strong> Pantau ringkasan jumlah personel yang wajib masuk dan yang libur pada setiap tanggal di bulan berjalan.
                </li>
              </ol>

              <FigureDayOffAndCalendar />
            </section>
          </div>
        </BookSheet>

        {/* HALAMAN 10: BAB VIII - REKAP BULANAN, PULANG CEPAT & GANTI KURANG JAM */}
        <BookSheet
          id="bab-7"
          companyName={companyName}
          sectionTitle="Bab VIII · Rekap & Ganti Jam"
          pageLabel="10"
          visible={isSheetVisible('bab-7')}
        >
          <div className="space-y-3">
            <ChapterHeading
              kicker="Bab VIII"
              title="Rekap Bulanan, Pulang Cepat, dan Mengganti Kekurangan Jam"
              subtitle="Evaluasi Kehadiran, Bukti Foto Terlambat, serta Penggantian Jam di Awal atau Akhir Shift"
            />

            <section className="space-y-1">
              <h3 className="font-display text-sm font-bold text-slate-900">
                8.1 Mengecek Persentase Hadir, Pulang Cepat, Jam Kerja, dan Lembur
              </h3>
              <p className="book-indent">
                Menu <strong>Rekap Bulanan</strong> otomatis menghitung hari wajib masuk tiap pegawai (setelah dikurangi jadwal liburnya), jumlah Hadir, Terlambat, Pulang Cepat (<strong>P</strong>), Izin, Sakit, Alpha, persentase kehadiran, total jam kerja, dan jam lembur manual beserta ekspor Excel/CSV siap cetak.
              </p>
            </section>

            <section className="space-y-1.5">
              <h3 className="font-display text-sm font-bold text-slate-900">
                8.2 Bukti Foto Telat &amp; Pelunasan Kekurangan Jam (Gambar 8.1)
              </h3>
              <p className="book-indent">
                Buka tab <strong>Rekap Telat &amp; Pulang Cepat</strong> untuk melihat gabungan menit telat dan pulang cepat (<em>label ①</em>), alasan, dan bukti fotonya. Saat <strong>Admin Absensi</strong> aktif, klik <strong>Ganti / Cicil Kurang Jam</strong> dan pilih metode:
              </p>
              <ul className="list-disc pl-6 space-y-1 text-[11px] text-slate-700 leading-snug">
                <li>
                  <strong>Tambahan Jam Kerja — Awal Shift atau Akhir Shift (Label ②):</strong> Karyawan dapat melunasi kekurangan dengan datang lebih pagi sebelum jam shift atau menambah kerja sesudah jam pulang secara penuh maupun bertahap.
                </li>
                <li>
                  <strong>Potongan Gaji (Label ③):</strong> Sisa menit kekurangan dikonversi ke nominal rupiah sesuai tarif perusahaan dan langsung terhubung ke modul Rekap Gaji.
                </li>
              </ul>

              <FigureRecapAndLateSettlement />
            </section>
          </div>
        </BookSheet>

        {/* HALAMAN 11: BAB IX - SURAT PERINGATAN (SP) RESMI */}
        <BookSheet
          id="bab-8-sp"
          companyName={companyName}
          sectionTitle="Bab IX · Surat Peringatan (SP)"
          pageLabel="11"
          visible={isSheetVisible('bab-8-sp')}
        >
          <div className="space-y-3">
            <ChapterHeading
              kicker="Bab IX · Khusus Mode Admin Absensi"
              title="Membuat dan Mencetak Surat Peringatan (SP)"
              subtitle="Pencarian Karyawan, Tarik Pelanggaran Absensi, Pengaturan Ukuran Kertas, &amp; Arsip"
              accentClass="text-amber-700"
            />

            <div className="rounded-xl border border-amber-300 bg-amber-50/80 p-2.5 text-[11px] text-amber-950 flex items-start gap-2 book-avoid-break">
              <ShieldCheck className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <p className="leading-snug">
                <strong>Khusus Mode Admin:</strong> Menu <strong>Surat Peringatan (SP)</strong> hanya tampil dan dapat dioperasikan setelah Anda membuka kunci <strong>Mode Admin Absensi</strong>.
              </p>
            </div>

            <section className="space-y-1.5">
              <h3 className="font-display text-sm font-bold text-slate-900">
                9.1 Langkah Menyusun, Mengatur Kertas, dan Mencetak SP (Gambar 9.1)
              </h3>
              <ol className="list-decimal pl-6 space-y-1 text-[11px] text-slate-700 leading-snug">
                <li>
                  <strong>Cari &amp; Pilih Karyawan (Label ①):</strong> Ketik nama, jabatan, NIK, atau divisi di kotak pencarian cepat (atau isi manual), lalu klik <strong>Tarik ke Poin Pelanggaran</strong> untuk mengambil data Alpha, Telat, dan Pulang Cepat bulan berjalan.
                </li>
                <li>
                  <strong>Kop SIPA Resmi &amp; Privasi (Label ③):</strong> Kop surat otomatis menarik logo, alamat, dan <strong>SIPA</strong> perusahaan (tanpa NIB dan tanpa Divisi penerima), dilengkapi kolom tanda tangan Penerima SP &amp; Pembuat SP rata tengah.
                </li>
                <li>
                  <strong>Pilih Ukuran Kertas &amp; Export (Label ② &amp; ④):</strong> Pilih <strong>A4</strong>, <strong>F4/Folio</strong>, <strong>Letter</strong>, <strong>Legal</strong>, <strong>A5</strong>, atau <strong>Lainnya (mm)</strong>, simpan ke Arsip SP, lalu klik Cetak atau Export PDF.
                </li>
              </ol>

              <FigureWarningLetter />
            </section>
          </div>
        </BookSheet>

        {/* HALAMAN 12: BAB X - KEUANGAN PERUSAHAAN, REKAPAN OBOS & BAYAR GAJI */}
        <BookSheet
          id="bab-8"
          companyName={companyName}
          sectionTitle="Bab X · Keuangan, OBOS & Bayar Gaji"
          pageLabel="12"
          visible={isSheetVisible('bab-8')}
        >
          <div className="space-y-3">
            <ChapterHeading
              kicker="Bab X · Khusus Admin Keuangan"
              title="Keuangan Perusahaan, Rekapan OBOS, &amp; Bayar Gaji"
              subtitle="Kas Tunai, Rekening Bank, dan Pusat Catat Transaksi Keuangan Terintegrasi"
              accentClass="text-emerald-800"
            />

            <div className="rounded-xl border border-emerald-300 bg-emerald-50/80 p-2.5 text-[11px] text-emerald-950 flex items-start gap-2 book-avoid-break">
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <p className="leading-snug">
                <strong>Isolasi Akun 1 &amp; Akun 2:</strong> Masing-masing PIN Keuangan membuka buku kas, saldo bank, transaksi, dan data OBOS yang terpisah penuh antar-akun.
              </p>
            </div>

            <section className="space-y-1.5">
              <h3 className="font-display text-sm font-bold text-slate-900">
                10.1 Cara Menggunakan Buku Kas, Rekapan OBOS &amp; Catat Transaksi (Gambar 10.1)
              </h3>
              <ol className="list-decimal pl-6 space-y-1 text-[11px] text-slate-700 leading-snug">
                <li>
                  <strong>Pantau Saldo Kas &amp; Bank (Label ①):</strong> Cek saldo berjalan pada masing-masing dompet <em>Kas Tunai</em> dan <em>Rekening Bank</em>, serta gunakan <em>Perpindahan Saldo</em> untuk setor/tarik tunai antarkas.
                </li>
                <li>
                  <strong>Pusat Catat Transaksi Keuangan (Label ②):</strong> Klik tombol <strong>+ Catat Transaksi Keuangan</strong> untuk mencatat seluruh arus uang dalam satu tempat: <em>Pendapatan</em>, <em>Pengeluaran Operasional</em>, <strong>Bayar Gaji Karyawan</strong>, <em>Kasbon Karyawan</em>, maupun transaksi <strong>Rekapan OBOS</strong>.
                </li>
                <li>
                  <strong>Tab Rekapan OBOS &amp; Ekspor Excel (Label ③):</strong> Buka tab <strong>Rekapan OBOS</strong> untuk memantau ringkasan <em>PINJAMAN OBOS</em>, pembayaran masuk/cicilan, dan sisa saldo OBOS. Gunakan tombol <strong>Ekspor Excel</strong> untuk laporan pembukuan bulanan.
                </li>
              </ol>

              <FigureFinanceDashboard />
            </section>
          </div>
        </BookSheet>

        {/* HALAMAN 13: BAB XI - REKAP GAJI & SLIP GAJI */}
        <BookSheet
          id="bab-9"
          companyName={companyName}
          sectionTitle="Bab XI · Rekap & Slip Gaji"
          pageLabel="13"
          visible={isSheetVisible('bab-9')}
        >
          <div className="space-y-3.5">
            <ChapterHeading
              kicker="Bab XI · Khusus Admin Keuangan"
              title="Menghitung Rekap Gaji dan Mencetak Slip Gaji"
              subtitle="Perhitungan Otomatis dari Kehadiran, Pembayaran via Catat Transaksi, dan Slip Resmi"
              accentClass="text-emerald-800"
            />

            <section className="space-y-2">
              <h3 className="font-display text-sm font-bold text-slate-900">
                11.1 Langkah Menyusun, Membayar, dan Mencetak Slip Gaji (Gambar 11.1)
              </h3>
              <p className="book-indent">
                Menu <strong>Rekap Gaji</strong> menggabungkan profil gaji karyawan dengan data absensi secara akurat untuk periode bulan berjalan:
              </p>
              <ol className="list-decimal pl-6 space-y-1.5 text-[11.5px] text-slate-700">
                <li>
                  <strong>Atur Profil Gaji Karyawan (Label ①):</strong> Isi gaji pokok, tunjangan tetap, tarif lembur per jam, potongan tetap, serta BPJS Kesehatan dan BPJS Ketenagakerjaan.
                </li>
                <li>
                  <strong>Hitung Otomatis dari Kehadiran (Label ②):</strong> Sistem otomatis menjumlahkan lembur dan bonus, lalu menguranginya dengan potongan Alpha, sisa kekurangan jam telat/pulang cepat, serta angsuran kasbon.
                </li>
                <li>
                  <strong>Pembayaran Terintegrasi via Catat Transaksi Keuangan (Label ③):</strong> Untuk membayar gaji sekaligus memotong saldo kas/bank perusahaan secara akurat, gunakan menu <strong>Keuangan Perusahaan → Catat Transaksi Keuangan → Bayar Gaji</strong>. Setelah berstatus <em>Dibayar</em>, Anda dapat langsung mencetak <strong>Slip Gaji</strong> satuan maupun massal.
                </li>
              </ol>

              <FigurePayrollAndSlip />
            </section>
          </div>
        </BookSheet>

        {/* HALAMAN 14: BAB XII - PENGATURAN SISTEM & VOUCHER AKTIVASI */}
        <BookSheet
          id="bab-10"
          companyName={companyName}
          sectionTitle="Bab XII · Pengaturan & Voucher"
          pageLabel="14"
          visible={isSheetVisible('bab-10')}
        >
          <div className="space-y-3">
            <ChapterHeading
              kicker="Bab XII"
              title="Profil Perusahaan, Pengaturan, &amp; Voucher Aktivasi"
              subtitle="Identitas SIPA/NIB, Shift &amp; Uang Makan, Ganti PIN, Backup JSON, &amp; Aktivasi Fitur Terkunci"
            />

            <section className="space-y-1.5">
              <h3 className="font-display text-sm font-bold text-slate-900">
                12.1 Profil Perusahaan, Shift, Uang Makan, PIN Terpisah, &amp; Backup (Label ①–②)
              </h3>
              <p className="book-indent">
                Menu <strong>Pengaturan</strong> (khusus Mode Admin Absensi) memuat: <strong>Profil Perusahaan</strong> (logo, alamat, NIB, SIPA, dan daftar cabang), jam masuk/pulang serta toleransi tiap shift, <strong>Tarif Uang Makan Karyawan per Hari</strong> (bawaan Rp 10.000/hari), pengelolaan PIN Absensi &amp; PIN Keuangan Akun 1/2 (4–12 digit wajib berbeda), pengaturan warna matriks &amp; database, serta <strong>Unduh Backup JSON</strong> untuk pencadangan berkala.
              </p>
            </section>

            <section className="space-y-1.5 pt-1 border-t border-slate-200">
              <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Ticket className="w-4 h-4 text-amber-600 shrink-0" />
                <span>12.2 Cara Membuka Fitur yang Dikunci Menggunakan Voucher Aktivasi (Label ③)</span>
              </h3>
              <p className="book-indent">
                Pengelola Superuser dapat mengunci sementara menu atau fitur tertentu (misalnya <em>Ganti Tema</em>, <em>Unduh JPG &amp; Share WA</em>, <em>Keuangan</em>, atau halaman operasional lainnya). Apabila muncul layar <strong>Fitur Terkunci</strong> beserta pesan <strong>&ldquo;Hubungi Develover untuk mendapatkan Kode Aktivasi&rdquo;</strong>, masukkan <strong>Kode Voucher Aktivasi</strong> (format <code>KP-XXXX-XXXX-XXXX</code>) lalu klik <strong>Aktifkan Fitur Sekarang</strong>.
              </p>
              <ul className="list-disc pl-6 space-y-0.5 text-[11px] text-slate-700 leading-snug">
                <li>
                  <strong>Masa Berlaku Super Fleksibel:</strong> Setiap voucher membawa durasi yang ditetapkan Superuser, mulai dari <strong>per detik</strong>, <strong>per menit</strong>, <strong>per jam</strong>, <strong>harian</strong>, <strong>mingguan</strong>, <strong>bulanan</strong>, <strong>tahunan</strong>, hingga <strong>permanen (aktif selamanya)</strong>.
                </li>
                <li>
                  <strong>Indikator Masa Aktif Aplikasi:</strong> Sisa waktu aktif aplikasi dan fitur yang terbuka ditampilkan secara langsung (real-time) pada bilah atas/header serta Sidebar agar pengguna selalu mengetahui status masa aktif saat ini.
                </li>
                <li>
                  <strong>Satu Kali Pakai (Anti-Duplikasi):</strong> Demi keamanan, kode voucher yang sudah pernah dipakai akan berstatus <em>Terpakai</em> secara otomatis dan <strong>tidak dapat digunakan ulang</strong> oleh siapa pun.
                </li>
              </ul>

              <h3 className="font-display text-sm font-bold text-slate-900 pt-1.5">
                12.3 Mengatur Pop-up Peringatan Masa Aktif &amp; Kontak Develover
              </h3>
              <p className="book-indent">
                Peringatan masa aktif aplikasi tampil <strong>hanya berbentuk Pop-up</strong> secara otomatis sebelum masa berlaku voucher berakhir. Melalui menu <strong>Pengaturan &rarr; Peringatan Masa Aktif</strong>, Admin dapat mengatur ambang batas waktu (<strong>Detik</strong>, <strong>Menit</strong>, <strong>Jam</strong>, atau <strong>Hari</strong>), menulis pesan kustom, dan mengujinya lewat tombol <strong>Uji Pop-up Peringatan</strong>. Khusus <strong>Superuser</strong> dapat mengatur alamat <strong>Email</strong> dan <strong>No. WhatsApp Develover</strong> yang dapat dihubungi (melalui tab <em>Kontak Develover</em> di Brankas Superuser atau di menu Pengaturan) agar tombol chat WhatsApp dan kirim Email tampil langsung di pop-up maupun layar fitur terkunci.
              </p>

              <h3 className="font-display text-sm font-bold text-slate-900 pt-1.5">
                12.4 Harga Paket, Diskon/Promo, Beli Kode Aktivasi, &amp; Mematikan Kode Berjalan
              </h3>
              <p className="book-indent">
                Pengguna dapat menekan tombol <strong>Beli Kode Aktivasi dari Develover</strong> pada layar fitur terkunci, pop-up peringatan, modal tebus voucher, atau bilah <strong>Masa Aktif</strong> untuk memilih paket durasi, memasukkan <strong>kode promo</strong>, melihat rincian diskon otomatis, lalu mengirim pesanan langsung ke WhatsApp atau Email Develover. Di sisi pengelola, <strong>Superuser</strong> dapat mengatur <strong>Harga Paket &amp; Harga Kode Aktivasi</strong>, membuat <strong>Diskon/Promo</strong>, menerbitkan voucher untuk pesanan masuk di tab <em>Pesanan</em>, serta <strong>mematikan kode aktivasi yang sedang berjalan</strong> kapan saja&mdash;bila dimatikan, sisa masa aktif langsung <strong>hangus</strong> (termasuk paket <strong>Permanen</strong>) dan pengguna wajib membeli kode aktivasi baru kembali.
              </p>

              <FigureSettingsDualPin />
            </section>
          </div>
        </BookSheet>

        {/* HALAMAN 15: BAB XIII - PENYELESAIAN MASALAH & KOLOFON */}
        <BookSheet
          id="bab-11"
          companyName={companyName}
          sectionTitle="Bab XIII · Troubleshooting & Kolofon"
          pageLabel="15"
          visible={isSheetVisible('bab-11')}
        >
          <div className="space-y-2.5">
            <ChapterHeading
              kicker="Bab XIII"
              title="Penyelesaian Masalah (Troubleshooting) dan Kolofon"
              subtitle="Solusi Cepat Kendala Operasional Terbaru dan Informasi Pengembang"
              accentClass="text-rose-700"
            />

            <div className="overflow-x-auto print:overflow-visible rounded-xl border border-slate-300 book-avoid-break">
              <table className="w-full min-w-[520px] sm:min-w-0 text-left border-collapse text-[9.5px] sm:text-[10px] leading-snug">
                <thead>
                  <tr className="bg-slate-900 text-white">
                    <th className="py-1.5 px-2.5 font-semibold w-[28%]">Masalah yang Dialami</th>
                    <th className="py-1.5 px-2.5 font-semibold w-[26%]">Penyebabnya</th>
                    <th className="py-1.5 px-2.5 font-semibold w-[46%]">Cara Mengatasinya</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  <tr>
                    <td className="py-1.5 px-2.5 font-semibold text-slate-900">
                      Muncul layar Fitur Terkunci / tidak bisa buka JPG WA atau Tema
                    </td>
                    <td className="py-1.5 px-2.5">
                      Fitur sedang dikunci oleh Superuser, masa berlaku voucher habis, atau kode aktivasi yang berjalan telah dimatikan &amp; dihanguskan oleh Superuser (termasuk paket Permanen).
                    </td>
                    <td className="py-1.5 px-2.5">
                      Sesuai pesan di layar (<em>&ldquo;Hubungi Develover untuk mendapatkan Kode Aktivasi&rdquo;</em>), klik <strong>Beli Kode Aktivasi dari Develover</strong> untuk memilih paket &amp; memakai promo, atau klik tombol <strong>WhatsApp</strong> / <strong>Email</strong> yang tersedia untuk memesan <strong>Kode Voucher Aktivasi</strong> baru lalu masukkan ke kolom aktivasi. Voucher hanya berlaku <strong>1 kali pakai</strong> sesuai masa aktif (detik/menit/jam/hari/minggu/bulan/tahun/permanen), dan jika dimatikan Superuser maka sisa waktunya langsung hangus sehingga harus membeli kode baru kembali.
                    </td>
                  </tr>
                  <tr className="bg-slate-50/70">
                    <td className="py-1.5 px-2.5 font-semibold text-slate-900">
                      Tombol Input Absensi, SP, atau Pengaturan tidak terlihat
                    </td>
                    <td className="py-1.5 px-2.5">
                      Masih dalam Mode Biasa (hanya lihat).
                    </td>
                    <td className="py-1.5 px-2.5">
                      Klik <strong>Admin Absensi</strong> di kanan atas atau <strong>Masuk Mode Admin</strong> di Sidebar, lalu masukkan <strong>PIN Admin Absensi</strong>.
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 px-2.5 font-semibold text-slate-900">
                      Menu Keuangan &amp; Rekap Gaji tidak tampil / tidak bisa Bayar Gaji langsung
                    </td>
                    <td className="py-1.5 px-2.5">
                      Belum masuk PIN Keuangan, atau mencari tombol bayar di luar Catat Transaksi.
                    </td>
                    <td className="py-1.5 px-2.5">
                      Masuk dengan <strong>PIN Admin Keuangan (Akun 1 / 2)</strong>, lalu buka <strong>Keuangan Perusahaan → + Catat Transaksi Keuangan → Bayar Gaji</strong> (atau <strong>Rekapan OBOS</strong>).
                    </td>
                  </tr>
                  <tr className="bg-slate-50/70">
                    <td className="py-1.5 px-2.5 font-semibold text-slate-900">
                      Karyawan sakit masih muncul / tidak masuk panel terpisah di Jadwal Shift
                    </td>
                    <td className="py-1.5 px-2.5">
                      Status sakit tanggal tersebut belum diatur di Jadwal Shift.
                    </td>
                    <td className="py-1.5 px-2.5">
                      Klik tombol <strong>Atur Karyawan Sakit</strong> di kartu hari yang sesuai lalu simpan agar masuk ke panel <strong>Karyawan Sakit</strong> di bawah panel Libur.
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 px-2.5 font-semibold text-slate-900">
                      Gambar Share WhatsApp tidak muncul langsung atau hasil JPG buram
                    </td>
                    <td className="py-1.5 px-2.5">
                      Browser desktop tidak mendukung native file share langsung ke WhatsApp.
                    </td>
                    <td className="py-1.5 px-2.5">
                      Sistem menghasilkan <strong>Portrait JPG ultra-tajam</strong>; di PC klik <em>Salin Gambar</em> lalu tempel (<code>Ctrl+V</code>) di chat WhatsApp, atau gunakan tombol <em>Kirim File JPG (HP/WA)</em> di ponsel.
                    </td>
                  </tr>
                  <tr className="bg-slate-50/70">
                    <td className="py-1.5 px-2.5 font-semibold text-slate-900">
                      Tampilan Sidebar Melengkung (Lumen Curved Glass) / Ikon 3D belum berubah
                    </td>
                    <td className="py-1.5 px-2.5">
                      Masih memakai mode Standar atau tema bawaan lama.
                    </td>
                    <td className="py-1.5 px-2.5">
                      Klik tombol <strong>Tema</strong> di atas/Sidebar, pilih <strong>Lumen Curved Glass</strong> atau salah satu dari 8 tema 3D, lalu pastikan opsi Sidebar <em>Curved</em> aktif.
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 px-2.5 font-semibold text-slate-900">
                      Karyawan tidak bisa dicentang ke Shift / Ganti Jam Awal Shift ditolak
                    </td>
                    <td className="py-1.5 px-2.5">
                      Karyawan sedang libur / masuk shift lain, atau jam ganti melewati jam mulai shift.
                    </td>
                    <td className="py-1.5 px-2.5">
                      Gunakan tombol <strong>Pindah Libur</strong> di nama pegawai, dan pastikan ganti jam <strong>Awal Shift</strong> selesai tepat sebelum jam mulai shift.
                    </td>
                  </tr>
                  <tr className="bg-slate-50/70">
                    <td className="py-1.5 px-2.5 font-semibold text-slate-900">
                      Ukuran kertas SP atau cetak Buku Panduan tidak pas / warna hilang
                    </td>
                    <td className="py-1.5 px-2.5">
                      Setelan kertas salah atau <em>Background Graphics</em> belum dicentang.
                    </td>
                    <td className="py-1.5 px-2.5">
                      Pilih kertas (A4/F4/Letter/Kustom) di atas pratinjau SP; untuk Buku Panduan gunakan <strong>Export PDF A4</strong> atau cetak Portrait dengan <em>Background Graphics</em> aktif.
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Kolofon & Kredit Resmi */}
            <div className="mt-2.5 rounded-2xl border border-slate-300 bg-slate-50 p-4 book-avoid-break">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div className="space-y-1 text-center sm:text-left">
                  <div className="inline-flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-widest text-blue-800">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Kolofon &amp; Informasi Pengembang</span>
                  </div>
                  <h4 className="font-display text-sm font-bold text-slate-900">
                    {companyName} — Sistem Manajemen Presensi, Shift, dan Keuangan
                  </h4>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Seluruh materi panduan ini dirancang berbasis Modern Web Guidance agar mudah dicari secara langsung maupun dicetak rapi menjadi buku pegangan resmi perusahaan.
                  </p>
                  <div className="pt-0.5 text-[11px] text-slate-700">
                    <span className="font-semibold">Alamat Akses Aplikasi: </span>
                    <a
                      href="https://absensi-karyawan-12.vercel.app/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-mono font-bold text-blue-800 underline underline-offset-2"
                    >
                      https://absensi-karyawan-12.vercel.app/
                    </a>
                  </div>
                </div>
                <div className="rounded-xl bg-slate-900 text-white px-5 py-3 text-center shrink-0">
                  <div className="text-[9.5px] font-mono uppercase tracking-widest text-amber-300">
                    Penyusun &amp; Developer Aplikasi
                  </div>
                  <div className="font-display text-lg font-extrabold text-white mt-0.5">
                    Denuda
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-center gap-2 text-[10.5px] text-slate-500 pt-0.5">
              <Wrench className="w-3.5 h-3.5 text-slate-400" />
              <span>Dokumentasi Resmi · Disusun oleh Denuda</span>
            </div>
          </div>
        </BookSheet>
      </div>
    </div>
  );
};
