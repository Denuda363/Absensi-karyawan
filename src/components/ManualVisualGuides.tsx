import React from 'react';
import {
  ArrowRight,
  Bell,
  CalendarDays,
  CalendarRange,
  Camera,
  ChevronLeft,
  CircleDollarSign,
  Clock,
  Download,
  FileImage,
  FileSpreadsheet,
  FileWarning,
  HeartPulse,
  KeyRound,
  Lock,
  MessageCircle,
  Palette,
  Printer,
  Search,
  Settings,
  Smartphone,
  Sparkles,
  Table2,
  Ticket,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';

interface PinBadgeProps {
  num: number;
  tone?: 'blue' | 'amber' | 'emerald' | 'rose';
}

const PinBadge: React.FC<PinBadgeProps> = ({ num, tone = 'blue' }) => {
  const cls =
    tone === 'amber'
      ? 'bg-amber-500 text-slate-950 border-amber-200'
      : tone === 'emerald'
        ? 'bg-emerald-600 text-white border-emerald-200'
        : tone === 'rose'
          ? 'bg-rose-600 text-white border-rose-200'
          : 'bg-blue-700 text-white border-blue-200';
  return (
    <span
      className={`inline-flex items-center justify-center w-5 h-5 rounded-full text-[10px] font-mono font-extrabold border shadow-xs shrink-0 ${cls}`}
    >
      {num}
    </span>
  );
};

interface VisualBoxProps {
  title: string;
  caption: string;
  legends?: { num: number; text: string; tone?: 'blue' | 'amber' | 'emerald' | 'rose' }[];
  children: React.ReactNode;
}

const VisualBox: React.FC<VisualBoxProps> = ({ title, caption, legends, children }) => (
  <figure className="my-3 rounded-xl border border-slate-300 bg-slate-100/80 p-3 sm:p-3.5 book-avoid-break">
    <div className="rounded-lg border border-slate-300 bg-white overflow-hidden shadow-xs">
      {/* Crisp Mini Window Header */}
      <div className="bg-slate-900 text-white px-3 py-1.5 flex items-center justify-between gap-2 text-[10px]">
        <span className="font-semibold tracking-wide truncate">{title}</span>
        <span className="font-mono text-slate-400 shrink-0">Ilustrasi Layar</span>
      </div>
      <div className="p-2.5 sm:p-3">{children}</div>
    </div>

    {legends && legends.length > 0 && (
      <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 px-1">
        {legends.map((item) => (
          <div
            key={item.num}
            className="flex items-start gap-2 text-[10.5px] text-slate-700 leading-snug"
          >
            <PinBadge num={item.num} tone={item.tone} />
            <span className="pt-0.5">{item.text}</span>
          </div>
        ))}
      </div>
    )}

    <figcaption className="mt-2.5 pt-2 border-t border-slate-300/80 text-center text-[11px] font-semibold text-slate-700">
      {caption}
    </figcaption>
  </figure>
);

/* 1.1 ALUR KERJA TERPADU APLIKASI */
export const FigureSystemWorkflow: React.FC = () => (
  <VisualBox
    title="Alur Penggunaan Aplikasi dari Awal Hingga Akhir"
    caption="Gambar 1.1 — Urutan kerja sistem: mulai dari Data Karyawan, Jadwal Shift & Sakit, Absensi Harian, hingga Gaji dan Buku Kas."
    legends={[
      {
        num: 1,
        text: 'Isi profil perusahaan, jam shift, tarif uang makan, daftar karyawan, dan hari libur rutin.',
      },
      {
        num: 2,
        text: 'Susun jadwal shift harian, atur karyawan sakit terpisah, dan bagikan Portrait JPG ke WhatsApp.',
      },
      {
        num: 3,
        text: 'Catat kehadiran harian di Matriks, warna Keterangan, serta pantau Rekap Bulanan & SP.',
      },
      {
        num: 4,
        text: 'Masuk PIN Keuangan untuk Rekap Gaji dan Catat Transaksi (Bayar Gaji, OBOS, & Kas).',
        tone: 'emerald',
      },
    ]}
  >
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-stretch">
      {[
        {
          num: 1,
          icon: Users,
          name: '1. Data Awal',
          detail: 'Karyawan, Jam Shift, & Libur Rutin',
          bg: 'bg-slate-900 text-white',
        },
        {
          num: 2,
          icon: Clock,
          name: '2. Jadwal Shift',
          detail: 'Shift, Sakit, Pindah Libur, JPG/WA',
          bg: 'bg-blue-700 text-white',
        },
        {
          num: 3,
          icon: Table2,
          name: '3. Absensi & SP',
          detail: 'Matriks, Rekap Jam, & Surat SP',
          bg: 'bg-indigo-700 text-white',
        },
        {
          num: 4,
          icon: Wallet,
          name: '4. Gaji & Kas',
          detail: 'Slip Gaji, OBOS, & Transaksi Kas',
          bg: 'bg-emerald-700 text-white',
        },
      ].map((step, index) => {
        const Icon = step.icon;
        return (
          <div key={step.num} className="flex items-center gap-1">
            <div className="flex-1 h-full rounded-lg border border-slate-200 bg-slate-50 p-2.5 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className={`w-7 h-7 rounded-lg flex items-center justify-center ${step.bg}`}>
                  <Icon className="w-4 h-4" />
                </span>
                <PinBadge num={step.num} tone={index === 3 ? 'emerald' : 'blue'} />
              </div>
              <div className="mt-2">
                <div className="text-[11px] font-bold text-slate-900">{step.name}</div>
                <div className="text-[10px] text-slate-600 leading-snug mt-0.5">{step.detail}</div>
              </div>
            </div>
            {index < 3 && (
              <ArrowRight className="hidden sm:block w-3.5 h-3.5 text-slate-500 shrink-0 -mr-1" />
            )}
          </div>
        );
      })}
    </div>
  </VisualBox>
);

/* 2.1 SIDEBAR 3D & MODAL PIN GANDA */
export const FigureDualPinAndSidebar: React.FC = () => (
  <VisualBox
    title="Cara Membuka Kunci Mode Admin dengan PIN Terpisah"
    caption="Gambar 2.1 — Tampilan menu samping (Sidebar) dan jendela pengisian PIN untuk membuka Mode Admin Absensi atau Admin Keuangan."
    legends={[
      {
        num: 1,
        text: 'Klik tombol panah di tepi kanan Sidebar untuk mengecilkan atau melebarkan menu kiri.',
      },
      {
        num: 2,
        text: 'Menu Surat Peringatan (SP) & Pengaturan hanya muncul jika masuk Admin Absensi memakai PIN rahasia.',
        tone: 'amber',
      },
      {
        num: 3,
        text: 'Menu Keuangan & Rekap Gaji baru muncul setelah memasukkan PIN Keuangan (Akun 1 atau Akun 2).',
        tone: 'emerald',
      },
      {
        num: 4,
        text: 'Ketik PIN rahasia lalu Verifikasi. Salah PIN 3x berturut-turut memicu kunci keamanan 10 detik.',
      },
    ]}
  >
    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-stretch text-[10px]">
      {/* Sidebar Schematic */}
      <div className="sm:col-span-5 rounded-lg bg-[#090F1D] text-slate-200 p-3 flex flex-col justify-between relative border border-slate-800">
        <div>
          <div className="flex items-center justify-between border-b border-slate-800 pb-2 mb-2">
            <span className="font-bold text-white text-[11px]">Menu Utama</span>
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-sky-300 text-[9px]">
              <ChevronLeft className="w-3 h-3" />
              <PinBadge num={1} />
            </span>
          </div>
          <div className="space-y-1.5">
            <div className="px-2 py-1.5 rounded bg-blue-600/30 border border-blue-400/40 text-white font-semibold flex justify-between">
              <span>Dashboard &amp; Matriks</span>
              <span className="text-[9px] text-sky-200">Terbuka</span>
            </div>
            <div className="px-2 py-1.5 rounded bg-slate-900 border border-slate-800 text-slate-300 flex justify-between">
              <span>Shift, Libur, Rekap, Panduan</span>
              <span className="text-[9px] text-slate-400">Lihat</span>
            </div>
            <div className="px-2 py-1.5 rounded bg-amber-950/50 border border-amber-500/40 text-amber-200 flex items-center justify-between">
              <span className="flex items-center gap-1 font-semibold">
                <Settings className="w-3 h-3" /> SP &amp; Pengaturan
              </span>
              <PinBadge num={2} tone="amber" />
            </div>
            <div className="px-2 py-1.5 rounded bg-emerald-950/50 border border-emerald-500/40 text-emerald-200 flex items-center justify-between">
              <span className="flex items-center gap-1 font-semibold">
                <CircleDollarSign className="w-3 h-3" /> Keuangan &amp; Gaji
              </span>
              <PinBadge num={3} tone="emerald" />
            </div>
          </div>
        </div>
        <div className="mt-2.5 pt-2 border-t border-slate-800 text-center">
          <span className="block w-full py-1.5 rounded bg-blue-600 text-white font-bold text-[10px]">
            Masuk Mode Admin
          </span>
        </div>
      </div>

      {/* PIN Modal Schematic */}
      <div className="sm:col-span-7 rounded-lg border border-slate-300 bg-slate-50 overflow-hidden flex flex-col justify-between">
        <div className="bg-slate-950 text-white px-3 py-2 flex items-center justify-between">
          <span className="font-bold text-[11px] flex items-center gap-1.5">
            <KeyRound className="w-3.5 h-3.5 text-blue-400" /> Masuk ke Mode Admin
          </span>
          <PinBadge num={4} />
        </div>
        <div className="p-3 space-y-2.5 bg-white flex-1">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 border border-slate-200 text-center font-semibold text-[9.5px]">
            <span className="py-1 rounded text-slate-600">Otomatis</span>
            <span className="py-1 rounded bg-white text-blue-800 border border-blue-300 shadow-2xs">
              Admin Absensi
            </span>
            <span className="py-1 rounded text-emerald-800">Admin Keuangan</span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-[9.5px]">
            <div className="p-2 rounded-lg bg-blue-50 border border-blue-200 text-blue-950">
              <div className="font-bold">PIN Admin Absensi</div>
              <div className="text-blue-800 mt-0.5 leading-snug">
                Membuka input absensi, jadwal, Surat Peringatan (SP), warna, &amp; Pengaturan.
              </div>
            </div>
            <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-950">
              <div className="font-bold">PIN Admin Keuangan</div>
              <div className="text-emerald-800 mt-0.5 leading-snug">
                Membuka buku Keuangan (Akun 1 / Akun 2 terpisah) &amp; Rekap Gaji Karyawan.
              </div>
            </div>
          </div>

          <div className="space-y-1">
            <div className="text-[9.5px] font-semibold text-slate-700">Ketik Angka PIN Rahasia:</div>
            <div className="flex items-center gap-2">
              <div className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 font-mono text-xs tracking-widest text-slate-800 bg-slate-50">
                • • • • • •
              </div>
              <span className="px-3 py-1.5 rounded-lg bg-blue-700 text-white font-bold text-[10px]">
                Verifikasi &amp; Aktifkan
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </VisualBox>
);

/* 3.1 TEMA 3D, SIDEBAR KACA MELENGKUNG & MODE MOBILE MINIMALIS */
export const FigureThemes3DAndMobile: React.FC = () => (
  <VisualBox
    title="Pemilih 8 Tema 3D, Ikon 3D Adaptif, & Navigasi Mode Mobile Minimalis"
    caption="Gambar 3.1 — Kustomisasi 8 tema 3D termasuk Lumen Curved Glass beserta 8 gaya ikon adaptif (kiri) dan tata letak HP modern dengan Floating Dock (kanan)."
    legends={[
      {
        num: 1,
        text: 'Klik tombol Tema di atas atau Sidebar untuk memilih 8 tema 3D termasuk Lumen Curved Glass.',
      },
      {
        num: 2,
        text: 'Aktifkan gaya Sidebar Kaca Melengkung (Curved) atau Standar; ikon 3D otomatis menyesuaikan tema.',
        tone: 'amber',
      },
      {
        num: 3,
        text: 'Di layar HP, kartu harian dan KPI dapat digeser rapi tanpa terpotong.',
        tone: 'emerald',
      },
      {
        num: 4,
        text: 'Floating 3D Dock di bawah layar HP memudahkan perpindahan Beranda, Matriks, Shift, Rekap, & Menu.',
      },
    ]}
  >
    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-stretch text-[10px]">
      {/* Left: 3D Themes & Icons */}
      <div className="sm:col-span-7 rounded-lg border border-slate-300 bg-slate-900 text-white p-3 flex flex-col justify-between space-y-2.5">
        <div className="flex items-center justify-between border-b border-slate-700 pb-2">
          <span className="font-bold flex items-center gap-1.5 text-[11px]">
            <Sparkles className="w-3.5 h-3.5 text-sky-300" />
            Galeri 8 Tema 3D &amp; Ikon Adaptif
          </span>
          <PinBadge num={1} />
        </div>

        <div className="grid grid-cols-2 gap-1.5 text-[9.5px]">
          {[
            { name: 'Lumen Curved Glass', style: 'Prisma Kaca Krom 3D', active: true },
            { name: 'Executive Cobalt', style: 'Kubus Kobalt Bevel', active: false },
            { name: 'Emerald Obsidian', style: 'Oktagon Zamrud 3D', active: false },
            { name: 'Cyber Ocean', style: 'Inti Sirkuit Holo 3D', active: false },
          ].map((t) => (
            <div
              key={t.name}
              className={`p-2 rounded-lg border ${
                t.active
                  ? 'bg-white/15 border-sky-300/70 text-white'
                  : 'bg-slate-800/80 border-slate-700 text-slate-300'
              }`}
            >
              <div className="font-bold truncate">{t.name}</div>
              <div className="text-[8.5px] text-slate-300 truncate">{t.style}</div>
            </div>
          ))}
        </div>

        <div className="p-2 rounded-lg bg-slate-800/90 border border-slate-700 flex items-center justify-between gap-2">
          <div className="text-[9.5px] text-slate-200">
            <strong className="text-amber-300">Gaya Sidebar:</strong> Kaca Melengkung (Curved) / Standar
          </div>
          <PinBadge num={2} tone="amber" />
        </div>
      </div>

      {/* Right: Mobile Minimalist Frame */}
      <div className="sm:col-span-5 rounded-xl border-2 border-slate-800 bg-slate-100 p-2.5 flex flex-col justify-between">
        <div className="flex items-center justify-between border-b border-slate-300 pb-1.5 mb-2">
          <span className="font-bold text-slate-900 flex items-center gap-1 text-[10.5px]">
            <Smartphone className="w-3.5 h-3.5 text-blue-700" /> Tampilan HP Minimalis
          </span>
          <PinBadge num={3} tone="emerald" />
        </div>

        <div className="space-y-1.5 flex-1">
          <div className="p-2 rounded-lg bg-white border border-slate-200">
            <div className="text-[9px] text-slate-500 font-semibold">KPI Geser Horizontal</div>
            <div className="font-mono font-bold text-slate-900 text-[10.5px]">
              Hadir 94% · Telat 1 · Libur 2
            </div>
          </div>
          <div className="p-2 rounded-lg bg-white border border-slate-200 text-[9.5px] text-slate-700">
            Daftar Kartu Harian (1 ketuk buka absensi)
          </div>
        </div>

        <div className="mt-2.5 rounded-xl bg-[#0B1222] text-slate-300 px-2 py-1.5 flex items-center justify-between text-[8.5px] font-semibold">
          <span className="text-sky-300">Beranda</span>
          <span>Matriks</span>
          <span>Shift</span>
          <span>Rekap</span>
          <span className="inline-flex items-center gap-1">
            Menu <PinBadge num={4} />
          </span>
        </div>
      </div>
    </div>
  </VisualBox>
);

/* 4.1 DASHBOARD & POP-UP PUSAT NOTIFIKASI */
export const FigureDashboardAndNotif: React.FC = () => (
  <VisualBox
    title="Tampilan Dashboard dan Jendela Pop-Up Notifikasi (Tidak Memburamkan Layar)"
    caption="Gambar 4.1 — Pengguna dapat melihat grafik kehadiran di layar utama sambil membuka daftar notifikasi tanpa terhalang blur."
    legends={[
      { num: 1, text: 'Klik ikon lonceng di kanan atas untuk membuka atau menutup jendela Pop-Up Notifikasi.' },
      { num: 2, text: 'Layar utama tetap jelas (tidak buram) dan tombol di belakangnya tetap dapat diklik.' },
      { num: 3, text: 'Daftar catatan riwayat aktivitas terbaru tersusun rapi berdasarkan waktu kejadian.', tone: 'amber' },
      { num: 4, text: 'Klik tab Perangkat & Preferensi untuk mengaktifkan notifikasi langsung ke HP/Windows.', tone: 'emerald' },
    ]}
  >
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[10px]">
      <div className="flex items-center justify-between pb-2 mb-2.5 border-b border-slate-200">
        <span className="font-bold text-slate-900 text-[11px]">Bilah Atas Aplikasi — Dashboard</span>
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 rounded bg-white border border-slate-300 text-slate-700">
            Admin Absensi
          </span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-600 text-white font-bold">
            <Bell className="w-3.5 h-3.5" />
            <span>2 Baru</span>
            <PinBadge num={1} tone="amber" />
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-stretch">
        <div className="sm:col-span-6 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-bold text-slate-800">Layar Utama (Tetap Aktif)</span>
            <PinBadge num={2} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="p-2 rounded-lg bg-white border border-slate-200">
              <div className="text-[9px] text-slate-500">Hadir Hari Ini</div>
              <div className="font-mono font-bold text-sm text-emerald-700">24 Orang</div>
            </div>
            <div className="p-2 rounded-lg bg-white border border-slate-200">
              <div className="text-[9px] text-slate-500">Telat / Libur</div>
              <div className="font-mono font-bold text-sm text-amber-700">1 / 2 Org</div>
            </div>
          </div>
          <div className="p-2 rounded-lg bg-white border border-slate-200">
            <div className="text-[9.5px] font-semibold text-slate-700 mb-1.5">
              Grafik Kehadiran 7 Hari Terakhir
            </div>
            <div className="flex items-end gap-2 h-11 pt-1">
              {[72, 85, 92, 78, 96, 88, 94].map((val, idx) => (
                <div
                  key={idx}
                  className="flex-1 bg-blue-600 rounded-t"
                  style={{ height: `${Math.round((val / 100) * 34)}px` }}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="sm:col-span-6 rounded-xl border-2 border-slate-300 bg-white shadow-md overflow-hidden flex flex-col justify-between">
          <div className="bg-slate-900 text-white px-3 py-1.5 flex items-center justify-between">
            <span className="font-bold text-[10.5px]">Pusat Notifikasi (Pop-Up)</span>
            <PinBadge num={3} tone="amber" />
          </div>
          <div className="p-2.5 space-y-2 flex-1">
            <div className="flex flex-wrap gap-1.5 text-[9.5px] font-semibold">
              <span className="px-2 py-0.5 rounded bg-blue-600 text-white">Aktivitas</span>
              <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-300 text-emerald-900 inline-flex items-center gap-1">
                Perangkat &amp; Preferensi <PinBadge num={4} tone="emerald" />
              </span>
            </div>
            <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
              <div className="font-bold text-slate-900">Absensi Budi Santoso Dicatat</div>
              <div className="text-[9.5px] text-slate-600">Status Hadir · Masuk 07:55 WIB</div>
            </div>
            <div className="p-2 rounded-lg bg-amber-50 border border-amber-200">
              <div className="font-bold text-amber-950">Jadwal Libur Dipindahkan</div>
              <div className="text-[9.5px] text-amber-800">Rizal F. · Libur Senin pindah ke Rabu</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </VisualBox>
);

/* 5.1 TIGA CARA INPUT ABSENSI DI MATRIKS */
export const FigureMatrixInputMethods: React.FC = () => (
  <VisualBox
    title="Tiga Cara Mudah Mengisi Absensi, Alasan & Foto Bukti Telat, serta Pulang Cepat"
    caption="Gambar 5.1 — Pengisian dapat dilakukan lewat Formulir Lengkap (1, lengkap dengan alasan & foto bukti telat), Mode Klik Sel (2), atau Keyboard (4)."
    legends={[
      {
        num: 1,
        text: 'Klik Input Absensi untuk isi jam datang/pulang, alasan & upload foto bukti telat, izin telat, atau pulang cepat.',
      },
      {
        num: 2,
        text: 'Pilih status di Mode Klik Sel (H, T, Plg Cepat P, I, S, A, L), lalu klik langsung kotak tanggal (3).',
        tone: 'emerald',
      },
      {
        num: 3,
        text: 'Klik kotak tanggal mana saja pada baris karyawan (klik kanan untuk edit jam, alasan, & foto bukti).',
      },
      {
        num: 4,
        text: 'Sorot kotak tanggal lalu tekan huruf H, T, P, I, S, A, L, atau Delete di keyboard.',
        tone: 'amber',
      },
    ]}
  >
    <div className="space-y-2 text-[10px]">
      <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-slate-50 border border-slate-200">
        <div className="flex items-center gap-1.5">
          <span className="px-2.5 py-1 rounded-lg bg-blue-700 text-white font-bold inline-flex items-center gap-1.5">
            <PinBadge num={1} tone="amber" /> + Input Absensi / Foto Telat
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1 bg-white px-2 py-1 rounded-lg border border-emerald-300">
          <PinBadge num={2} tone="emerald" />
          <span className="font-bold text-emerald-900">Mode Klik:</span>
          <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white font-bold">Hadir (H)</span>
          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-bold">Telat (T)</span>
          <span className="px-1.5 py-0.5 rounded bg-orange-100 text-orange-900 font-bold">Plg Cpt (P)</span>
        </div>
      </div>

      <div className="rounded-lg border border-slate-300 overflow-x-auto">
        <div className="bg-slate-900 text-white px-2.5 py-1.5 flex items-center justify-between">
          <span className="font-bold">Tabel Matriks Daftar Hadir Bulanan</span>
          <span className="inline-flex items-center gap-1.5 text-[9.5px] text-amber-300">
            <PinBadge num={4} tone="amber" /> Keyboard: H / T / P / I / S / A / L
          </span>
        </div>
        <table className="w-full border-collapse text-center font-mono text-[10px]">
          <thead>
            <tr className="bg-slate-100 text-slate-800 border-b border-slate-300">
              <th className="py-1.5 px-2.5 text-left font-sans">Nama Karyawan</th>
              <th className="py-1.5 px-2">Tgl 01</th>
              <th className="py-1.5 px-2">Tgl 02</th>
              <th className="py-1.5 px-2">Tgl 03</th>
              <th className="py-1.5 px-2">Tgl 04</th>
              <th className="py-1.5 px-2 bg-blue-50 text-blue-900">Total H</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            <tr>
              <td className="py-1.5 px-2.5 text-left font-sans font-bold text-slate-900">Andi Pratama</td>
              <td className="p-1">
                <span className="block py-1 rounded bg-emerald-100 text-emerald-900 font-bold">H</span>
              </td>
              <td className="p-1">
                <span className="inline-flex items-center justify-center gap-1 w-full py-1 rounded bg-amber-100 text-amber-900 font-bold">
                  T <Camera className="w-2.5 h-2.5 text-amber-700" />
                </span>
              </td>
              <td className="p-1">
                <span className="block py-1 rounded bg-orange-100 text-orange-900 font-bold">P</span>
              </td>
              <td className="p-1">
                <span className="inline-flex items-center justify-center gap-1 w-full py-1 rounded bg-emerald-100 text-emerald-900 font-bold ring-2 ring-blue-600">
                  H <PinBadge num={3} />
                </span>
              </td>
              <td className="font-bold text-slate-900">22</td>
            </tr>
            <tr>
              <td className="py-1.5 px-2.5 text-left font-sans font-bold text-slate-900">Siti Rahma</td>
              <td className="p-1">
                <span className="block py-1 rounded bg-emerald-100 text-emerald-900 font-bold">H</span>
              </td>
              <td className="p-1">
                <span className="block py-1 rounded bg-blue-100 text-blue-900 font-bold">I</span>
              </td>
              <td className="p-1">
                <span className="block py-1 rounded bg-emerald-100 text-emerald-900 font-bold">H</span>
              </td>
              <td className="p-1">
                <span className="block py-1 rounded bg-slate-200 text-slate-700 font-bold">L</span>
              </td>
              <td className="font-bold text-slate-900">21</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </VisualBox>
);

/* 5.2 UBAH WARNA MATRIKS LANGSUNG, KALENDER LIBUR & EKSPOR */
export const FigureMatrixColorAndExport: React.FC = () => (
  <VisualBox
    title="Ubah Warna di Keterangan, Ikon Kalender Libur Nasional, Log Bukti Foto, & Ekspor"
    caption="Gambar 5.2 — Klik status di Keterangan (1) untuk ganti warna, buka ikon Kalender (3) untuk cek libur nasional, dan lihat foto bukti di Log (4)."
    legends={[
      {
        num: 1,
        text: 'Klik baris status di panel Keterangan (termasuk Terlambat T & Pulang Cepat P) untuk ganti warna.',
      },
      {
        num: 2,
        text: 'Pilih warna kotak dan huruf pada jendela warna (2), lalu Simpan untuk layar, cetak, & Excel.',
        tone: 'amber',
      },
      {
        num: 3,
        text: 'Klik ikon Kalender di atas Matriks untuk melihat kalender penuh beserta Hari Libur Nasional.',
        tone: 'emerald',
      },
      {
        num: 4,
        text: 'Tab Log menampilkan Foto Bukti Telat; Cetak & Ekspor Excel menyertakan Rekapan Uang Makan 1 Bulan.',
      },
    ]}
  >
    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-stretch text-[10px]">
      <div className="sm:col-span-6 rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-1">
        <div className="flex items-center justify-between font-bold text-slate-900 pb-1 border-b border-slate-200">
          <span className="flex items-center gap-1.5">
            <Palette className="w-3.5 h-3.5 text-blue-700" /> Panel Keterangan
          </span>
          <PinBadge num={1} />
        </div>
        {[
          { code: 'H', label: 'Hadir Tepat Waktu', bg: '#DCFCE7', fg: '#166534' },
          { code: 'T', label: 'Terlambat (+Alasan/Foto)', bg: '#FEF3C7', fg: '#92400E' },
          { code: 'P', label: 'Pulang Cepat', bg: '#FFEDD5', fg: '#9A3412' },
          { code: 'L', label: 'Libur Karyawan', bg: '#E2E8F0', fg: '#334155' },
        ].map((item, idx) => (
          <div
            key={item.code}
            className={`flex items-center justify-between px-2 py-1 rounded bg-white border ${
              idx === 0 ? 'border-blue-500 ring-1 ring-blue-300' : 'border-slate-200'
            }`}
          >
            <span className="flex items-center gap-2">
              <span
                className="w-5 h-5 rounded font-mono font-bold flex items-center justify-center"
                style={{ backgroundColor: item.bg, color: item.fg }}
              >
                {item.code}
              </span>
              <span className="font-semibold text-slate-800">{item.label}</span>
            </span>
            <span className="text-[9px] font-bold text-blue-700">Ubah Warna</span>
          </div>
        ))}
      </div>

      <div className="sm:col-span-6 flex flex-col justify-between gap-2">
        <div className="rounded-lg border border-amber-300 bg-amber-50/70 p-2 space-y-1.5">
          <div className="flex items-center justify-between font-bold text-amber-950">
            <span>Pemilih Warna Status</span>
            <PinBadge num={2} tone="amber" />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-5 h-5 rounded bg-emerald-500 border border-white shadow-2xs" />
            <span className="w-5 h-5 rounded bg-amber-400 border border-white shadow-2xs" />
            <span className="w-5 h-5 rounded bg-orange-500 border border-white shadow-2xs" />
            <span className="w-5 h-5 rounded bg-sky-500 border border-white shadow-2xs" />
            <span className="ml-auto px-2 py-0.5 rounded bg-slate-900 text-white font-semibold text-[9px]">
              Simpan
            </span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-2 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="px-2 py-1 rounded bg-emerald-50 border border-emerald-200 text-emerald-900 font-semibold inline-flex items-center gap-1">
              <CalendarDays className="w-3 h-3" /> Kalender Libur <PinBadge num={3} tone="emerald" />
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-900 text-white font-semibold">
              <Printer className="w-3 h-3" /> Cetak + Uang Makan <PinBadge num={4} />
            </span>
          </div>
          <div className="text-[9.5px] text-slate-600 leading-snug">
            Ikon Kalender menampilkan libur nasional lengkap; Cetak &amp; Excel otomatis memuat Rekapan Uang Makan 1 Bulan.
          </div>
        </div>
      </div>
    </div>
  </VisualBox>
);

/* 6.1 JADWAL SHIFT, KARYAWAN SAKIT TERPISAH, PORTRAIT JPG & SHARE WA */
export const FigureShiftAndMoveOff: React.FC = () => (
  <VisualBox
    title="Jadwal Shift, Panel Karyawan Sakit Terpisah, & Ekspor Portrait JPG ke WhatsApp"
    caption="Gambar 6.1 — Pindah Libur (1), panel Karyawan Sakit terpisah di bawah Karyawan Libur beserta Atur Karyawan Sakit (2), dan Unduh Portrait JPG / Share WA langsung tanpa teks pengantar (3)."
    legends={[
      {
        num: 1,
        text: 'Karyawan yang sedang libur terkunci. Gunakan tombol Pindah Libur untuk menggeser libur rutin atau tanggal khusus.',
        tone: 'amber',
      },
      {
        num: 2,
        text: 'Klik Atur Karyawan Sakit untuk mencatat anggota yang sakit; daftar tampil di panel Karyawan Sakit terpisah di bawah panel Libur.',
        tone: 'rose',
      },
      {
        num: 3,
        text: 'Klik Unduh JPG (Portrait Ultra-Tajam) atau Share WA untuk mengirim gambar jadwal ke WhatsApp langsung tanpa teks pengantar.',
        tone: 'emerald',
      },
    ]}
  >
    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-stretch text-[10px]">
      <div className="sm:col-span-6 rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-2">
        <div className="flex items-center justify-between font-bold text-slate-900 border-b border-slate-200 pb-1">
          <span>Jadwal Hari Senin</span>
          <span className="text-[9px] text-blue-700 font-semibold">Anti Double Shift</span>
        </div>
        <div className="p-2 rounded-lg bg-white border border-slate-200">
          <div className="flex items-center justify-between font-bold text-slate-800">
            <span>Shift Pagi (08:00–16:00)</span>
            <span className="px-2 py-0.5 rounded bg-blue-600 text-white text-[9px]">Atur</span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1">
            <span className="px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-900 font-semibold">
              Andi P.
            </span>
            <span className="px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-900 font-semibold">
              Dina K.
            </span>
          </div>
        </div>
        <div className="p-2 rounded-lg bg-amber-50 border border-amber-300 space-y-1">
          <div className="flex items-center justify-between font-bold text-amber-950">
            <span>Karyawan Libur / OFF</span>
            <PinBadge num={1} tone="amber" />
          </div>
          <div className="flex items-center justify-between bg-white px-2 py-1 rounded border border-amber-200">
            <span className="font-semibold text-slate-800">Rizal F. (Libur Senin)</span>
            <span className="px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 font-bold text-[8.5px]">
              Pindah Libur
            </span>
          </div>
        </div>
      </div>

      <div className="sm:col-span-6 rounded-lg border border-slate-300 bg-white p-2.5 flex flex-col justify-between space-y-2">
        <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 space-y-1.5">
          <div className="flex items-center justify-between font-bold text-rose-950">
            <span className="inline-flex items-center gap-1">
              <HeartPulse className="w-3.5 h-3.5 text-rose-600" /> Karyawan Sakit (Terpisah)
            </span>
            <PinBadge num={2} tone="rose" />
          </div>
          <div className="flex items-center justify-between bg-white px-2 py-1 rounded border border-rose-200">
            <span className="font-semibold text-slate-800">Siti Rahma · Istirahat</span>
            <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-bold text-[8.5px]">
              Atur Karyawan Sakit
            </span>
          </div>
        </div>

        <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 space-y-1.5">
          <div className="flex items-center justify-between font-bold text-emerald-950">
            <span>Portrait JPG &amp; Share WhatsApp</span>
            <PinBadge num={3} tone="emerald" />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="px-2 py-1 rounded bg-sky-100 border border-sky-300 text-sky-900 font-bold inline-flex items-center gap-1 text-[9px]">
              <FileImage className="w-3 h-3" /> Unduh JPG Portrait
            </span>
            <span className="px-2 py-1 rounded bg-[#16A34A] text-white font-bold inline-flex items-center gap-1 text-[9px]">
              <MessageCircle className="w-3 h-3" /> Share WA (Gambar)
            </span>
          </div>
          <div className="text-[9px] text-emerald-900 leading-snug">
            Hasil JPG beresolusi tinggi (Portrait), dikirim langsung ke WhatsApp tanpa pesan pengantar teks.
          </div>
        </div>
      </div>
    </div>
  </VisualBox>
);

/* 7.1 JADWAL LIBUR, KALENDER BULANAN & MASTER KARYAWAN */
export const FigureDayOffAndCalendar: React.FC = () => (
  <VisualBox
    title="Mengatur Hari Libur Rutin, Tanggal Libur Khusus, dan Data Karyawan"
    caption="Gambar 7.1 — Pengaturan libur per individu, penambahan karyawan baru (1), serta kalender jumlah personel masuk dan libur (3)."
    legends={[
      {
        num: 1,
        text: 'Klik Tambah Karyawan (saat Admin Absensi aktif) untuk mendaftarkan pegawai baru.',
        tone: 'amber',
      },
      {
        num: 2,
        text: 'Klik hari libur rutin atau ikon tanggal khusus untuk mengubah jadwal libur tiap orang.',
      },
      {
        num: 3,
        text: 'Buka tab Kalender Bulanan untuk melihat jumlah karyawan yang masuk dan libur setiap tanggal.',
        tone: 'emerald',
      },
    ]}
  >
    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-stretch text-[10px]">
      <div className="sm:col-span-7 rounded-lg border border-slate-200 overflow-hidden">
        <div className="bg-slate-900 text-white px-2.5 py-1.5 flex items-center justify-between font-bold">
          <span>Daftar Karyawan &amp; Hari Libur</span>
          <span className="px-2 py-0.5 rounded bg-blue-600 text-white text-[9px] inline-flex items-center gap-1">
            <UserPlus className="w-3 h-3" /> Tambah Karyawan <PinBadge num={1} tone="amber" />
          </span>
        </div>
        <div className="p-2 space-y-1.5 bg-white">
          {[
            { name: 'Andi Pratama · Kasir', rutin: 'Minggu', khusus: '12 Nov' },
            { name: 'Rizal F. · Gudang', rutin: 'Rabu', khusus: '—' },
          ].map((emp, idx) => (
            <div
              key={emp.name}
              className="flex flex-wrap items-center justify-between gap-1 px-2.5 py-1.5 rounded bg-slate-50 border border-slate-200"
            >
              <span className="font-bold text-slate-900">{emp.name}</span>
              <span className="flex items-center gap-1.5 font-mono text-[9.5px]">
                <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-900 font-semibold">
                  Rutin: {emp.rutin}
                </span>
                <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-950 font-semibold inline-flex items-center gap-1">
                  Khusus: {emp.khusus}
                  {idx === 0 && <PinBadge num={2} />}
                </span>
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="sm:col-span-5 rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-2">
        <div className="flex items-center justify-between font-bold text-slate-900">
          <span className="flex items-center gap-1.5">
            <CalendarRange className="w-3.5 h-3.5 text-emerald-700" /> Kalender Bulanan
          </span>
          <PinBadge num={3} tone="emerald" />
        </div>
        <div className="grid grid-cols-2 gap-1.5 text-center font-mono text-[9.5px]">
          {[
            { day: 'Tgl 1', inCount: 24, offCount: 2 },
            { day: 'Tgl 2', inCount: 23, offCount: 3 },
            { day: 'Tgl 3', inCount: 25, offCount: 1 },
            { day: 'Tgl 4', inCount: 22, offCount: 4 },
          ].map((d) => (
            <div key={d.day} className="p-1.5 rounded bg-white border border-slate-200">
              <div className="font-bold text-slate-900">{d.day}</div>
              <div className="text-emerald-700 font-semibold">
                {d.inCount} Masuk · {d.offCount} Off
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  </VisualBox>
);

/* 8.1 REKAP BULANAN, PULANG CEPAT & GANTI KEKURANGAN JAM */
export const FigureRecapAndLateSettlement: React.FC = () => (
  <VisualBox
    title="Hitung Telat & Pulang Cepat, Alasan + Foto Bukti, dan Ganti Jam (Awal / Akhir Shift)"
    caption="Gambar 8.1 — Sistem menghitung total menit kurang jam (1), menampilkan alasan & foto bukti telat, serta menyediakan ganti jam awal/akhir shift (2) atau potong gaji (3)."
    legends={[
      {
        num: 1,
        text: 'Total kurang jam menggabungkan menit terlambat (setelah toleransi) dan menit pulang lebih awal + bukti foto.',
      },
      {
        num: 2,
        text: 'Tambahan Jam Kerja dapat ditempatkan di Awal Shift (datang lebih awal) atau Akhir Shift (pulang lebih lama).',
      },
      {
        num: 3,
        text: 'Potongan Gaji: sisa menit kekurangan dikonversi ke rupiah dan langsung masuk ke Rekap Gaji.',
        tone: 'emerald',
      },
    ]}
  >
    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-stretch text-[10px]">
      <div className="sm:col-span-4 p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-col justify-between">
        <div className="flex items-center justify-between font-bold text-slate-900">
          <span>Kurang Jam + Bukti</span>
          <PinBadge num={1} />
        </div>
        <div className="mt-1 space-y-0.5 text-[9.5px] text-slate-700">
          <div>
            Telat: <strong>08:25</strong> (+15 mnt) · Foto
          </div>
          <div>
            Plg Cepat: <strong>16:30</strong> (-30 mnt)
          </div>
          <div className="pt-0.5 font-bold text-amber-800">Total Kurang: 45 Menit</div>
        </div>
      </div>

      <div className="hidden sm:flex sm:col-span-1 items-center justify-center">
        <ArrowRight className="w-4 h-4 text-slate-500" />
      </div>

      <div className="sm:col-span-7 grid grid-cols-2 gap-2.5">
        <div className="p-2.5 rounded-lg bg-blue-50 border border-blue-200 flex flex-col justify-between">
          <div className="flex items-center justify-between font-bold text-blue-950">
            <span>Ganti Jam Kerja</span>
            <PinBadge num={2} />
          </div>
          <div className="text-[9px] text-blue-900 mt-1 leading-snug">
            Pilih <strong>Awal Shift</strong> (07:15–08:00) atau <strong>Akhir Shift</strong>{' '}
            (17:00–17:45) untuk melunasi kekurangan.
          </div>
        </div>

        <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 flex flex-col justify-between">
          <div className="flex items-center justify-between font-bold text-emerald-950">
            <span>Potongan Gaji</span>
            <PinBadge num={3} tone="emerald" />
          </div>
          <div className="text-[9px] text-emerald-900 mt-1 leading-snug">
            Nominal potongan (Rp) otomatis terbaca oleh modul Rekap Gaji bulan berjalan.
          </div>
        </div>
      </div>
    </div>
  </VisualBox>
);

/* 9.1 SURAT PERINGATAN (SP) — KHUSUS MODE ADMIN */
export const FigureWarningLetter: React.FC = () => (
  <VisualBox
    title="Generator Surat Peringatan (SP) Khusus Mode Admin — Pencarian & Pilih Kertas"
    caption="Gambar 9.1 — Pilih karyawan dengan pencarian (1), atur ukuran kertas A4/F4/lainnya (2), cek pratinjau kop SIPA & TTD rata tengah (3), lalu cetak/PDF/arsip (4)."
    legends={[
      {
        num: 1,
        text: 'Cari nama, jabatan, NIK, atau divisi karyawan (atau pilih Input Manual) lalu tarik poin pelanggaran absensi.',
      },
      {
        num: 2,
        text: 'Pilih ukuran kertas cetak & PDF: A4, F4/Folio, Letter, Legal, A5, atau Ukuran Lainnya (mm).',
        tone: 'amber',
      },
      {
        num: 3,
        text: 'Pratinjau surat resmi menampilkan SIPA (tanpa NIB & tanpa Divisi) serta tanda tangan Penerima & Pembuat rata tengah.',
      },
      {
        num: 4,
        text: 'Simpan ke Arsip SP, Cetak langsung sesuai kertas, atau Export PDF (menu SP khusus Mode Admin Absensi).',
        tone: 'emerald',
      },
    ]}
  >
    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-stretch text-[10px]">
      <div className="sm:col-span-5 rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-2 flex flex-col justify-between">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between font-bold text-slate-900">
            <span className="flex items-center gap-1">
              <FileWarning className="w-3.5 h-3.5 text-amber-600" /> Editor SP (Admin)
            </span>
            <PinBadge num={1} />
          </div>
          <div className="px-2 py-1 rounded bg-white border border-blue-300 text-slate-700 flex items-center gap-1.5 text-[9.5px]">
            <Search className="w-3 h-3 text-blue-600 shrink-0" />
            <span>Cari nama / NIK / jabatan...</span>
          </div>
          <div className="p-1.5 rounded bg-blue-50 border border-blue-200 text-blue-900 text-[9px] font-semibold">
            Tarik Alpha, Terlambat, &amp; Pulang Cepat
          </div>
        </div>

        <div className="space-y-1 pt-1 border-t border-slate-200">
          <div className="flex items-center justify-between font-bold text-slate-800">
            <span>Pilih Ukuran Kertas</span>
            <PinBadge num={2} tone="amber" />
          </div>
          <div className="flex flex-wrap gap-1 font-mono text-[9px]">
            <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white font-bold">A4</span>
            <span className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-950 font-bold">
              F4
            </span>
            <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
              Letter
            </span>
            <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
              Kustom
            </span>
          </div>
        </div>
      </div>

      <div className="sm:col-span-7 rounded-lg border border-slate-300 bg-white p-2.5 flex flex-col justify-between">
        <div className="flex items-center justify-between border-b-2 border-slate-800 pb-1.5">
          <div className="text-center flex-1">
            <div className="font-bold text-slate-900 text-[10.5px] uppercase">Kop Perusahaan</div>
            <div className="text-[8.5px] text-slate-600">Alamat · SIPA (NIB &amp; Divisi disembunyikan)</div>
          </div>
          <PinBadge num={3} />
        </div>
        <div className="py-1.5 space-y-1 text-[9px] text-slate-700">
          <div className="text-center font-bold underline">SURAT PERINGATAN · No. 1/SP-1/XII/2026</div>
          <div>
            Kepada: <strong>Nama Karyawan</strong> · Jabatan: Staf
          </div>
          <div>1. Poin pelanggaran otomatis / manual</div>
          <div className="grid grid-cols-2 gap-2 pt-1 text-center font-semibold text-[8.5px] text-slate-800">
            <div>Penerima SP (Rata Tengah)</div>
            <div>Pembuat SP (Rata Tengah)</div>
          </div>
        </div>
        <div className="pt-1.5 border-t border-slate-200 flex items-center justify-between gap-1.5">
          <span className="px-2 py-0.5 rounded bg-emerald-700 text-white font-bold text-[9px]">
            Cetak / Export PDF / Simpan
          </span>
          <PinBadge num={4} tone="emerald" />
        </div>
      </div>
    </div>
  </VisualBox>
);

/* 10.1 KEUANGAN PERUSAHAAN + CATAT TRANSAKSI (BAYAR GAJI & REKAPAN OBOS) */
export const FigureFinanceDashboard: React.FC = () => (
  <VisualBox
    title="Kas Tunai/Bank, Rekapan OBOS, dan Bayar Gaji Terpadu dalam Catat Transaksi Keuangan"
    caption="Gambar 10.1 — Saldo Kas & Bank per akun (1), pusat Catat Transaksi Keuangan yang mencakup Bayar Gaji & Rekapan OBOS (2), dan Ekspor Excel Kas (3)."
    legends={[
      {
        num: 1,
        text: 'Pantau saldo Kas Tunai & Bank milik Akun Keuangan 1 atau Akun Keuangan 2 (data terisolasi penuh).',
        tone: 'emerald',
      },
      {
        num: 2,
        text: 'Klik + Catat Transaksi Keuangan untuk mencatat Pemasukan, Pengeluaran, Bayar Gaji Karyawan, Kasbon, maupun Rekapan OBOS.',
      },
      {
        num: 3,
        text: 'Gunakan tab Rekapan OBOS untuk pantau total PINJAMAN OBOS, angsuran, & unduh laporan Excel kas.',
        tone: 'amber',
      },
    ]}
  >
    <div className="space-y-2.5 text-[10px]">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200">
          <div className="flex items-center justify-between font-bold text-emerald-950">
            <span>Kas Tunai (Cash)</span>
            <PinBadge num={1} tone="emerald" />
          </div>
          <div className="font-mono font-bold text-xs text-emerald-800 mt-1">Rp 18.500.000</div>
        </div>
        <div className="p-2 rounded-lg bg-blue-50 border border-blue-200">
          <div className="font-bold text-blue-950">Rekening Bank</div>
          <div className="font-mono font-bold text-xs text-blue-800 mt-1">Rp 64.250.000</div>
        </div>
        <div className="p-2 rounded-lg bg-slate-900 text-white flex flex-col justify-between">
          <div className="flex items-center justify-between font-bold">
            <span>Catat Transaksi</span>
            <PinBadge num={2} />
          </div>
          <div className="text-[9px] text-sky-300 mt-1">
            Masuk · Keluar · Bayar Gaji · OBOS
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-slate-800">
          Pembayaran Gaji &amp; Catatan Pinjaman OBOS tersambung otomatis ke Arus Kas &amp; Tab OBOS
        </span>
        <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-slate-900 text-white font-bold text-[9.5px]">
          <FileSpreadsheet className="w-3 h-3" /> Ekspor Excel &amp; OBOS <PinBadge num={3} tone="amber" />
        </span>
      </div>
    </div>
  </VisualBox>
);

/* 11.1 REKAP GAJI & SLIP GAJI */
export const FigurePayrollAndSlip: React.FC = () => (
  <VisualBox
    title="Alur Perhitungan Rekap Gaji, Bayar Lewat Catat Transaksi Keuangan, dan Slip Gaji"
    caption="Gambar 11.1 — Rekap Gaji menggabungkan profil gaji (1), data hadir & telat (2), lalu pembayaran dieksekusi melalui Catat Transaksi Keuangan & cetak Slip Gaji (3)."
    legends={[
      { num: 1, text: 'Atur gaji pokok, tunjangan, tarif lembur, dan potongan BPJS di Profil Gaji Karyawan.' },
      { num: 2, text: 'Sistem otomatis menghitung lembur & potongan telat/alpha dari data absensi bulan ini.' },
      {
        num: 3,
        text: 'Setujui gaji, bayar melalui Catat Transaksi Keuangan → Bayar Gaji, lalu cetak Slip Gaji resmi.',
        tone: 'emerald',
      },
    ]}
  >
    <div className="grid grid-cols-1 sm:grid-cols-11 gap-2 items-stretch text-[10px]">
      <div className="sm:col-span-3 p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
        <div className="flex items-center justify-between font-bold text-slate-900">
          <span>Profil Gaji</span>
          <PinBadge num={1} />
        </div>
        <div className="text-[9.5px] text-slate-600">
          Gaji Pokok + Tunjangan + Tarif Lembur + BPJS
        </div>
      </div>

      <div className="hidden sm:flex sm:col-span-1 items-center justify-center">
        <ArrowRight className="w-4 h-4 text-slate-400" />
      </div>

      <div className="sm:col-span-3 p-2.5 rounded-lg bg-blue-50 border border-blue-200 space-y-1">
        <div className="flex items-center justify-between font-bold text-blue-950">
          <span>Hitung Otomatis</span>
          <PinBadge num={2} />
        </div>
        <div className="text-[9.5px] text-blue-900">
          (+) Lembur &amp; Bonus (−) Telat, Alpha, &amp; Kasbon
        </div>
      </div>

      <div className="hidden sm:flex sm:col-span-1 items-center justify-center">
        <ArrowRight className="w-4 h-4 text-slate-400" />
      </div>

      <div className="sm:col-span-3 p-2.5 rounded-lg bg-emerald-900 text-white space-y-1">
        <div className="flex items-center justify-between font-bold">
          <span>Bayar &amp; Slip Gaji</span>
          <PinBadge num={3} tone="emerald" />
        </div>
        <div className="text-[9.5px] text-emerald-100">
          Bayar via Catat Transaksi + Cetak Slip Satuan/Massal
        </div>
      </div>
    </div>
  </VisualBox>
);

/* 12.1 PROFIL PERUSAHAAN, PENGATURAN, VOUCHER AKTIVASI & BACKUP */
export const FigureSettingsDualPin: React.FC = () => (
  <VisualBox
    title="Pengaturan Shift & Uang Makan, PIN Terpisah, Voucher Aktivasi Berjangka, & Backup"
    caption="Gambar 12.1 — Pengaturan Shift & Uang Makan (1), PIN Terpisah (2), Aktivasi Voucher Berjangka bila fitur terkunci (3), serta Backup JSON."
    legends={[
      {
        num: 1,
        text: 'Atur jam shift, tarif denda telat, serta Tarif Uang Makan Karyawan per Hari (bawaan Rp 10.000).',
      },
      {
        num: 2,
        text: 'Ubah PIN Absensi, PIN Keuangan Akun 1, dan PIN Keuangan Akun 2 secara terpisah dan wajib berbeda.',
        tone: 'emerald',
      },
      {
        num: 3,
        text: 'Jika fitur dikunci, muncul pesan "Hubungi Develover untuk mendapatkan Kode Aktivasi". Masukkan voucher sekali pakai (per detik, menit, jam s/d permanen) & pantau Masa Aktif Aplikasi.',
        tone: 'amber',
      },
    ]}
  >
    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-stretch text-[10px]">
      <div className="sm:col-span-4 p-2.5 rounded-lg border border-blue-300 bg-blue-50/75 space-y-1.5">
        <div className="flex items-center justify-between font-bold text-blue-950">
          <span>Shift &amp; Uang Makan</span>
          <PinBadge num={1} />
        </div>
        <div className="px-2 py-1 rounded bg-white border border-blue-200 font-mono text-[9.5px] text-blue-900">
          Uang Makan: Rp 10.000/hr
        </div>
        <div className="text-[9px] text-blue-900 leading-snug">
          Otomatis dihitung pada Rekapan Uang Makan 1 Bulan di Matriks &amp; Excel.
        </div>
      </div>

      <div className="sm:col-span-4 p-2.5 rounded-lg border border-emerald-300 bg-emerald-50/75 space-y-1.5">
        <div className="flex items-center justify-between font-bold text-emerald-950">
          <span>PIN Ganda &amp; Backup</span>
          <PinBadge num={2} tone="emerald" />
        </div>
        <div className="px-2 py-1 rounded bg-white border border-emerald-200 font-mono text-[9.5px] text-emerald-900 inline-flex items-center gap-1">
          <Download className="w-3 h-3" /> Unduh Backup JSON
        </div>
        <div className="text-[9px] text-emerald-900 leading-snug">
          Ubah PIN Absensi vs PIN Keuangan (4–12 digit) &amp; cadangkan data JSON berkala.
        </div>
      </div>

      <div className="sm:col-span-4 p-2.5 rounded-lg border border-amber-300 bg-amber-50/80 flex flex-col justify-between space-y-1.5">
        <div className="flex items-center justify-between font-bold text-amber-950">
          <span className="inline-flex items-center gap-1">
            <Lock className="w-3 h-3" /> Gerbang Voucher
          </span>
          <PinBadge num={3} tone="amber" />
        </div>
        <div className="px-2 py-1 rounded bg-slate-900 text-amber-300 font-mono font-bold inline-flex items-center justify-center gap-1.5 text-[9.5px]">
          <Ticket className="w-3 h-3" /> KP-XXXX-XXXX-XXXX
        </div>
        <div className="text-[9px] text-amber-950 leading-snug">
          1x pakai: detik, menit, jam, hari, minggu, bulan, tahun, atau permanen + indikator Masa Aktif.
        </div>
      </div>
    </div>
  </VisualBox>
);
