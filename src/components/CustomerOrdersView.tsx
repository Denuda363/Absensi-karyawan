import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Camera,
  Check,
  ClipboardCopy,
  Copy,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Mic,
  Pencil,
  Pin,
  Plus,
  Printer,
  RotateCcw,
  RotateCw,
  Save,
  ScanText,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { getTodayDateStr } from '../types';
import {
  createOrderId,
  createOrderItemId,
  CustomerOrderItem,
  CustomerOrderPicHistory,
  CustomerOrderRecord,
  CustomerOrderSheetImage,
  loadLocalCustomerOrders,
  loadPicHistory,
  OrderSheetImageEnhanceMode,
  recordPicHistoryFromOrder,
  saveLocalCustomerOrders,
} from '../utils/customerOrdersStorage';
import {
  formatItemsToCleanText,
  formatOrderDateProfessional,
  formatOrderDateShort,
  OrderTextCaseMode,
  parseMessyOrderInput,
} from '../utils/orderTextParser';
import {
  enhanceOrderImageForSheet,
  formatFileSize,
  MAX_ORDER_ATTACHMENTS,
  ORDER_UPLOAD_ACCEPT,
  OrderDocumentType,
  OrderExtractScope,
  OrderVisionMode,
  prepareOrderAttachment,
  PreparedOrderAttachment,
  requestSmartOrderParse,
  rotateOrderImageAttachment,
} from '../utils/orderFileExtractor';
import {
  buildSavedOrdersDupIndex,
  checkDraftDuplicateAgainstSaved,
  detectDuplicateItemsInList,
  detectDuplicateSavedOrders,
  mergeDuplicateOrderItems,
  normalizeCompareKey,
} from '../utils/orderDuplicateDetector';
import { CustomerOrderSheet } from './CustomerOrderSheet';

const DOCUMENT_TYPE_LABELS: Record<OrderDocumentType, string> = {
  'foto-tabel': 'Foto Tabel / Excel',
  'tulisan-tangan': 'Tulisan Tangan',
  'chat-wa': 'Screenshot Chat WA',
  'nota-faktur': 'Nota / Faktur',
  pdf: 'Dokumen PDF',
  suara: 'Voice Note',
  teks: 'Teks Orderan',
  campuran: 'Multi Lampiran',
};

type PrintPaperMode = 'a4' | 'a4-2up' | 'a5';

const MAX_SHEET_IMAGES = 4;

const SHEET_ENHANCE_LABELS: Record<OrderSheetImageEnhanceMode, string> = {
  document: 'Jelas Dokumen',
  'crisp-color': 'Tajam Warna',
  original: 'Asli',
};

const SAMPLE_MESSY_TEXT = `Tanggal: 31.12.26
Konsumen: klinik medika jtw
Dispen: ega
Tolong siapkan pesanan ya:
1. 2 box Paracetamol 500mg
2. Amoxicillin 500mg 3 strip
3. x5 botol Vitamin C 1000mg, Masker Medis 3 ply (5 box)
4. tiga fls Betadine 30ml - 4 pack Kasa Steril`;

export const CustomerOrdersView: React.FC = () => {
  const [savedOrders, setSavedOrders] = useState<CustomerOrderRecord[]>(() =>
    loadLocalCustomerOrders()
  );
  const [picHistory, setPicHistory] = useState<CustomerOrderPicHistory>(() =>
    loadPicHistory()
  );

  // Active editor state
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [orderDate, setOrderDate] = useState<string>(() => getTodayDateStr());
  const [consumer, setConsumer] = useState<string>('');
  const [leader, setLeader] = useState<string>('');
  const [dispen, setDispen] = useState<string>('');
  const [packaging, setPackaging] = useState<string>('');
  const [qc, setQc] = useState<string>('');
  const [delivery, setDelivery] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [rawInput, setRawInput] = useState<string>('');
  const [items, setItems] = useState<CustomerOrderItem[]>([]);

  // Parser & display controls
  const [autoParse, setAutoParse] = useState<boolean>(true);
  const [caseMode, setCaseMode] = useState<OrderTextCaseMode>('original');
  const [mergeDuplicates, setMergeDuplicates] = useState<boolean>(false);
  const [showQtyColumn, setShowQtyColumn] = useState<boolean>(true);
  const [minRows, setMinRows] = useState<number>(4);
  const [printPaper, setPrintPaper] = useState<PrintPaperMode>('a4');

  // Smart upload & AI extraction state
  const [attachments, setAttachments] = useState<PreparedOrderAttachment[]>([]);
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const [isSmartParsing, setIsSmartParsing] = useState<boolean>(false);
  const [visionMode, setVisionMode] = useState<OrderVisionMode>('fast');
  const [extractScope, setExtractScope] = useState<OrderExtractScope>('full');
  const [detectedDocType, setDetectedDocType] = useState<OrderDocumentType | null>(null);
  const [flaggedItemReasons, setFlaggedItemReasons] = useState<Map<string, string>>(
    () => new Map()
  );
  const [previewImageAtt, setPreviewImageAtt] = useState<{
    name: string;
    url: string;
  } | null>(null);
  const [rotatingAttId, setRotatingAttId] = useState<string | null>(null);
  const [sheetImages, setSheetImages] = useState<CustomerOrderSheetImage[]>([]);
  const [sheetImageEnhanceMode, setSheetImageEnhanceMode] =
    useState<OrderSheetImageEnhanceMode>('document');
  const [enhancingAttId, setEnhancingAttId] = useState<string | null>(null);
  const [isUpdatingSheetEnhance, setIsUpdatingSheetEnhance] = useState<boolean>(false);
  const [appendMode, setAppendMode] = useState<boolean>(false);
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);
  const [voiceTranscript, setVoiceTranscript] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const smartParseAbortRef = useRef<AbortController | null>(null);
  const attachmentsRef = useRef<PreparedOrderAttachment[]>([]);
  attachmentsRef.current = attachments;
  const itemsRef = useRef<CustomerOrderItem[]>([]);
  itemsRef.current = items;
  const sheetImagesRef = useRef<CustomerOrderSheetImage[]>([]);
  sheetImagesRef.current = sheetImages;

  // Status feedback
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [copiedNotice, setCopiedNotice] = useState<boolean>(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Saved list filter & multi-print selection
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterDate, setFilterDate] = useState<string>('');
  const [showOnlyDuplicates, setShowOnlyDuplicates] = useState<boolean>(false);
  const [selectedPrintIds, setSelectedPrintIds] = useState<Set<string>>(new Set());
  const [printQueueOrders, setPrintQueueOrders] = useState<CustomerOrderRecord[] | null>(null);
  const printResetTimerRef = useRef<number | null>(null);

  // Close image zoom modal on Escape
  useEffect(() => {
    if (!previewImageAtt) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreviewImageAtt(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewImageAtt]);

  // Persist helper (returns false when localStorage fails e.g. quota exceeded)
  const persistOrders = (nextOrders: CustomerOrderRecord[]): boolean => {
    const ok = saveLocalCustomerOrders(nextOrders);
    if (!ok) {
      setErrorNotice(
        'Gagal menyimpan ke penyimpanan lokal browser (ruang penyimpanan penuh atau diblokir).'
      );
      return false;
    }
    setSavedOrders(nextOrders);
    return true;
  };

  const showTempNotice = (msg: string) => {
    setStatusNotice(msg);
    window.setTimeout(() => {
      setStatusNotice((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  // Auto-parse when rawInput changes and autoParse is enabled
  // Instant (0ms) for short inputs/pastes, light 75ms debounce for large text so typing stays 60fps
  useEffect(() => {
    if (!autoParse) return;
    if (!rawInput.trim()) {
      setItems([]);
      return;
    }
    const runParse = () => {
      const result = parseMessyOrderInput(rawInput, { caseMode, mergeDuplicates });
      setItems((prev) =>
        result.items.map((parsed, idx) => ({
          id: prev[idx]?.id ?? createOrderItemId(),
          name: parsed.name,
          qty: parsed.qty,
        }))
      );
    };
    if (rawInput.length <= 320) {
      runParse();
      return;
    }
    const timer = window.setTimeout(runParse, 75);
    return () => window.clearTimeout(timer);
  }, [rawInput, autoParse, caseMode, mergeDuplicates]);

  // Cleanup print listener, blob URLs, and in-flight requests on unmount
  useEffect(() => {
    const handleAfterPrint = () => {
      setPrintQueueOrders(null);
    };
    window.addEventListener('afterprint', handleAfterPrint);
    return () => {
      window.removeEventListener('afterprint', handleAfterPrint);
      if (printResetTimerRef.current !== null) {
        window.clearTimeout(printResetTimerRef.current);
      }
      smartParseAbortRef.current?.abort();
      for (const att of attachmentsRef.current) {
        if (att.audioUrl?.startsWith('blob:')) URL.revokeObjectURL(att.audioUrl);
        if (att.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(att.previewUrl);
      }
    };
  }, []);

  const applyDetectedMeta = (meta: {
    date?: string;
    consumer?: string;
    leader?: string;
    dispen?: string;
    packaging?: string;
    qc?: string;
    delivery?: string;
    notes?: string;
  }) => {
    if (meta.date) setOrderDate(meta.date);
    if (meta.consumer) setConsumer(meta.consumer);
    if (meta.leader) setLeader(meta.leader);
    if (meta.dispen) setDispen(meta.dispen);
    if (meta.packaging) setPackaging(meta.packaging);
    if (meta.qc) setQc(meta.qc);
    if (meta.delivery) setDelivery(meta.delivery);
    if (meta.notes) {
      setNotes((prev) => (prev.trim() ? prev : meta.notes || ''));
    }
  };

  const handleTidyAndApply = (sourceText?: string) => {
    const currentAttachments = attachmentsRef.current;
    const spreadsheetTexts = currentAttachments
      .filter((a) => a.extractedText)
      .map((a) => a.extractedText || '')
      .join('\n');
    const text = (sourceText ?? [rawInput, spreadsheetTexts].filter(Boolean).join('\n')).trim();
    if (!text) {
      if (currentAttachments.length > 0) {
        void handleSmartAiParse();
        return;
      }
      showTempNotice('Tempel teks orderan atau unggah foto/PDF/dokumen terlebih dahulu.');
      return;
    }
    setErrorNotice(null);
    setParseWarnings([]);
    setDetectedDocType(null);
    setFlaggedItemReasons(new Map());
    const result = parseMessyOrderInput(text, { caseMode, mergeDuplicates });
    applyDetectedMeta(result.detectedMeta);

    const newRows = result.items.map((parsed) => ({
      id: createOrderItemId(),
      name: parsed.name,
      qty: parsed.qty,
    }));

    if (appendMode && itemsRef.current.length > 0 && !sourceText) {
      setAutoParse(false);
      setItems((prev) => [...prev, ...newRows]);
    } else {
      setItems(newRows);
    }
    showTempNotice(result.cleanedSummary);
  };

  const handleSmartAiParse = async (
    overrideAttachments?: PreparedOrderAttachment[],
    overrideOptions?: { visionMode?: OrderVisionMode; extractScope?: OrderExtractScope }
  ) => {
    const activeAttachments = overrideAttachments ?? attachmentsRef.current;
    const activeVisionMode = overrideOptions?.visionMode ?? visionMode;
    const activeExtractScope = overrideOptions?.extractScope ?? extractScope;
    if (!rawInput.trim() && activeAttachments.length === 0) {
      setErrorNotice('Tempel teks orderan atau unggah foto/PDF/dokumen/voice note terlebih dahulu.');
      return;
    }

    // Cancel any previous in-flight request before starting a new one
    smartParseAbortRef.current?.abort();
    const requestController = new AbortController();
    smartParseAbortRef.current = requestController;

    setErrorNotice(null);
    setParseWarnings([]);
    setIsSmartParsing(true);
    try {
      const result = await requestSmartOrderParse({
        rawText: rawInput,
        attachments: activeAttachments,
        caseMode,
        mergeDuplicates,
        visionMode: activeVisionMode,
        extractScope: activeExtractScope,
        signal: requestController.signal,
      });

      if (requestController.signal.aborted) return;

      setAutoParse(false);
      if (activeExtractScope === 'full') {
        applyDetectedMeta(result.detectedMeta);
      } else if (result.detectedMeta.notes) {
        setNotes((prev) => (prev.trim() ? prev : result.detectedMeta.notes || ''));
      }

      const nextFlagMap = new Map<string, string>();
      const newRows = result.items.map((parsed) => {
        const id = createOrderItemId();
        if (parsed.needsCheck) {
          nextFlagMap.set(id, parsed.checkReason || 'Perlu dicek ulang');
        }
        return {
          id,
          name: parsed.name,
          qty: parsed.qty,
        };
      });

      if (appendMode && itemsRef.current.length > 0) {
        setItems((prev) => [...prev, ...newRows]);
        setFlaggedItemReasons((prev) => {
          const merged = new Map(prev);
          for (const [k, v] of nextFlagMap.entries()) merged.set(k, v);
          return merged;
        });
      } else {
        setItems(newRows);
        setFlaggedItemReasons(nextFlagMap);
      }
      setDetectedDocType(result.documentType || null);
      setParseWarnings(result.warnings);
      setVoiceTranscript(result.transcript || null);
      showTempNotice(result.cleanedSummary);
    } catch (err) {
      if (requestController.signal.aborted) return;
      setErrorNotice(
        err instanceof Error
          ? err.message
          : 'Gagal menganalisa orderan secara pintar.'
      );
    } finally {
      if (smartParseAbortRef.current === requestController) {
        smartParseAbortRef.current = null;
        setIsSmartParsing(false);
      }
    }
  };

  const handleIncomingFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const remainingSlots = MAX_ORDER_ATTACHMENTS - attachmentsRef.current.length;
    if (remainingSlots <= 0) {
      setErrorNotice(`Maksimal ${MAX_ORDER_ATTACHMENTS} file per analisa.`);
      return;
    }

    const slice = files.slice(0, remainingSlots);
    setErrorNotice(null);
    const prepared: PreparedOrderAttachment[] = [];
    const errors: string[] = [];

    // Process/compress all selected files in parallel for maximum speed
    const settled = await Promise.allSettled(
      slice.map((file) => prepareOrderAttachment(file, visionMode))
    );
    settled.forEach((outcome, idx) => {
      if (outcome.status === 'fulfilled') {
        prepared.push(outcome.value);
      } else {
        const err = outcome.reason;
        errors.push(
          err instanceof Error
            ? err.message
            : `Gagal memproses file "${slice[idx].name}".`
        );
      }
    });

    const limitNotice =
      files.length > remainingSlots
        ? `Hanya ${remainingSlots} file pertama yang ditambahkan (maks. ${MAX_ORDER_ATTACHMENTS} file).`
        : null;
    const noticeParts = [...errors, ...(limitNotice ? [limitNotice] : [])];
    if (noticeParts.length > 0) {
      setErrorNotice(noticeParts.join(' '));
    }

    if (prepared.length > 0) {
      const latestAttachments = attachmentsRef.current;
      const availableAfterAwait = Math.max(0, MAX_ORDER_ATTACHMENTS - latestAttachments.length);
      const accepted = prepared.slice(0, availableAfterAwait);
      const dropped = prepared.slice(availableAfterAwait);
      if (dropped.length > 0) {
        revokeAttachmentUrls(dropped);
      }
      if (accepted.length > 0) {
        const nextAttachments = [...latestAttachments, ...accepted];
        setAttachments(nextAttachments);
        // Automatically run intelligent AI extraction on newly uploaded files
        void handleSmartAiParse(nextAttachments);
      }
    }
  };

  const handleRotateAttachment = async (id: string) => {
    const target = attachmentsRef.current.find((a) => a.id === id);
    if (!target || target.kind !== 'image') return;
    setRotatingAttId(id);
    setErrorNotice(null);
    try {
      const rotated = await rotateOrderImageAttachment(target, 90);
      const latestAttachments = attachmentsRef.current;
      if (!latestAttachments.some((a) => a.id === id)) {
        revokeAttachmentUrls([rotated]);
        return;
      }
      if (target.previewUrl) {
        setPreviewImageAtt((prev) =>
          prev && prev.url === target.previewUrl
            ? rotated.previewUrl
              ? { name: rotated.name, url: rotated.previewUrl }
              : null
            : prev
        );
      }
      if (target.previewUrl?.startsWith('blob:')) {
        URL.revokeObjectURL(target.previewUrl);
      }
      const nextAttachments = latestAttachments.map((a) => (a.id === id ? rotated : a));
      setAttachments(nextAttachments);

      // Keep any image already embedded on the order sheet rotated in sync
      const embeddedMatch = sheetImagesRef.current.find(
        (img) => img.sourceAttachmentId === id
      );
      if (embeddedMatch && rotated.dataBase64) {
        try {
          const refreshedUrl = await enhanceOrderImageForSheet(
            rotated.dataBase64,
            rotated.mimeType,
            embeddedMatch.enhanceMode
          );
          setSheetImages((prev) =>
            prev.map((img) =>
              img.id === embeddedMatch.id ? { ...img, dataUrl: refreshedUrl } : img
            )
          );
        } catch {
          // Keep previous sheet image if re-enhance fails
        }
      }

      showTempNotice('Gambar diputar 90°. Membaca ulang dengan AI...');
      void handleSmartAiParse(nextAttachments);
    } catch (err) {
      setErrorNotice(
        err instanceof Error ? err.message : 'Gagal memutar gambar.'
      );
    } finally {
      setRotatingAttId(null);
    }
  };

  const handleToggleAttachImageToSheet = async (att: PreparedOrderAttachment) => {
    if (att.kind !== 'image' || !att.dataBase64) return;
    const existing = sheetImagesRef.current.find(
      (img) => img.sourceAttachmentId === att.id
    );
    if (existing) {
      setSheetImages((prev) => prev.filter((img) => img.id !== existing.id));
      showTempNotice(`Foto "${att.name}" dilepas dari lembar pesanan.`);
      return;
    }
    if (sheetImagesRef.current.length >= MAX_SHEET_IMAGES) {
      setErrorNotice(`Maksimal ${MAX_SHEET_IMAGES} foto yang dapat ditempel di lembar pesanan.`);
      return;
    }
    setEnhancingAttId(att.id);
    setErrorNotice(null);
    try {
      const enhancedDataUrl = await enhanceOrderImageForSheet(
        att.dataBase64,
        att.mimeType,
        sheetImageEnhanceMode
      );
      const nextImg: CustomerOrderSheetImage = {
        id: `simg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        name: att.name,
        dataUrl: enhancedDataUrl,
        enhanceMode: sheetImageEnhanceMode,
        sourceAttachmentId: att.id,
      };
      setSheetImages((prev) => {
        if (prev.length >= MAX_SHEET_IMAGES) return prev;
        if (prev.some((img) => img.sourceAttachmentId === att.id)) return prev;
        return [...prev, nextImg];
      });
      showTempNotice(
        `Foto "${att.name}" dipertajam (${SHEET_ENHANCE_LABELS[sheetImageEnhanceMode]}) & ditempel ke lembar.`
      );
    } catch (err) {
      setErrorNotice(
        err instanceof Error ? err.message : 'Gagal menempel foto ke lembar pesanan.'
      );
    } finally {
      setEnhancingAttId(null);
    }
  };

  const handleChangeSheetEnhanceMode = async (nextMode: OrderSheetImageEnhanceMode) => {
    setSheetImageEnhanceMode(nextMode);
    const current = sheetImagesRef.current;
    if (current.length === 0) return;
    setIsUpdatingSheetEnhance(true);
    setErrorNotice(null);
    try {
      const updated = await Promise.all(
        current.map(async (img) => {
          const srcAtt = img.sourceAttachmentId
            ? attachmentsRef.current.find((a) => a.id === img.sourceAttachmentId)
            : undefined;
          let base64 = srcAtt?.dataBase64 || '';
          let mime = srcAtt?.mimeType || 'image/jpeg';
          if (!base64 && img.dataUrl.startsWith('data:image/')) {
            const match = img.dataUrl.match(/^data:(image\/[^;]+);base64,(.+)$/);
            if (match) {
              mime = match[1];
              base64 = match[2];
            }
          }
          if (!base64) return { ...img, enhanceMode: nextMode };
          const nextDataUrl = await enhanceOrderImageForSheet(base64, mime, nextMode);
          return { ...img, dataUrl: nextDataUrl, enhanceMode: nextMode };
        })
      );
      setSheetImages(updated);
      showTempNotice(`Kualitas foto lembar diubah ke "${SHEET_ENHANCE_LABELS[nextMode]}".`);
    } catch (err) {
      setErrorNotice(
        err instanceof Error ? err.message : 'Gagal memperbarui kejernihan foto lembar.'
      );
    } finally {
      setIsUpdatingSheetEnhance(false);
    }
  };

  const handleRemoveSheetImage = (id: string) => {
    setSheetImages((prev) => prev.filter((img) => img.id !== id));
  };

  const revokeAttachmentUrls = (list: PreparedOrderAttachment[]) => {
    for (const att of list) {
      if (att.audioUrl?.startsWith('blob:')) {
        URL.revokeObjectURL(att.audioUrl);
      }
      if (att.previewUrl?.startsWith('blob:')) {
        URL.revokeObjectURL(att.previewUrl);
      }
    }
  };

  const removeAttachment = (id: string) => {
    smartParseAbortRef.current?.abort();
    smartParseAbortRef.current = null;
    setIsSmartParsing(false);
    const removedUrls = attachmentsRef.current
      .filter((a) => a.id === id && a.previewUrl)
      .map((a) => a.previewUrl);
    if (removedUrls.length > 0) {
      setPreviewImageAtt((prev) => (prev && removedUrls.includes(prev.url) ? null : prev));
    }
    setAttachments((prev) => {
      const removed = prev.filter((a) => a.id === id);
      revokeAttachmentUrls(removed);
      const next = prev.filter((a) => a.id !== id);
      if (next.length === 0) setDetectedDocType(null);
      return next;
    });
  };

  const handlePasteInTextarea = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const clipItems = e.clipboardData?.items;
    if (!clipItems) return;
    const imageFiles: File[] = [];
    for (let i = 0; i < clipItems.length; i++) {
      const item = clipItems[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const blob = item.getAsFile();
        if (blob) {
          const ext = item.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
          imageFiles.push(
            new File([blob], `tangkapan-order-${Date.now()}.${ext}`, {
              type: item.type,
            })
          );
        }
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      void handleIncomingFiles(imageFiles);
    }
  };

  const handleLoadSample = () => {
    smartParseAbortRef.current?.abort();
    smartParseAbortRef.current = null;
    setIsSmartParsing(false);
    setAutoParse(false);
    revokeAttachmentUrls(attachmentsRef.current);
    setAttachments([]);
    setSheetImages([]);
    setDetectedDocType(null);
    setFlaggedItemReasons(new Map());
    setPreviewImageAtt(null);
    setParseWarnings([]);
    setVoiceTranscript(null);
    setErrorNotice(null);
    setRawInput(SAMPLE_MESSY_TEXT);
    handleTidyAndApply(SAMPLE_MESSY_TEXT);
    window.setTimeout(() => setAutoParse(true), 0);
  };

  const handleClearForm = () => {
    smartParseAbortRef.current?.abort();
    smartParseAbortRef.current = null;
    setIsSmartParsing(false);
    setEditingOrderId(null);
    setOrderDate(getTodayDateStr());
    setConsumer('');
    setLeader('');
    setDispen('');
    setPackaging('');
    setQc('');
    setDelivery('');
    setNotes('');
    setRawInput('');
    setItems([]);
    revokeAttachmentUrls(attachments);
    setAttachments([]);
    setSheetImages([]);
    setDetectedDocType(null);
    setFlaggedItemReasons(new Map());
    setPreviewImageAtt(null);
    setParseWarnings([]);
    setVoiceTranscript(null);
    setErrorNotice(null);
    setStatusNotice(null);
    setAutoParse(true);
  };

  const updateItemField = (id: string, field: 'name' | 'qty', value: string) => {
    setAutoParse(false);
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, [field]: value } : it)));
    setFlaggedItemReasons((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  };

  const addBlankRow = () => {
    setAutoParse(false);
    setItems((prev) => [...prev, { id: createOrderItemId(), name: '', qty: '' }]);
  };

  const removeItemRow = (id: string) => {
    setAutoParse(false);
    setItems((prev) => prev.filter((it) => it.id !== id));
    setFlaggedItemReasons((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  };

  const moveItemRow = (index: number, direction: -1 | 1) => {
    setAutoParse(false);
    setItems((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const temp = copy[index];
      copy[index] = copy[target];
      copy[target] = temp;
      return copy;
    });
  };

  const buildCurrentDraftRecord = (): CustomerOrderRecord => {
    const now = new Date().toISOString();
    return {
      id: editingOrderId || createOrderId(),
      date: orderDate || getTodayDateStr(),
      consumer: consumer.trim(),
      leader: leader.trim(),
      dispen: dispen.trim(),
      packaging: packaging.trim(),
      qc: qc.trim(),
      delivery: delivery.trim(),
      items: items
        .map((it) => ({ ...it, name: it.name.trim(), qty: it.qty.trim() }))
        .filter((it) => it.name.length > 0),
      rawInput,
      notes: notes.trim(),
      sheetImages: sheetImages.length > 0 ? sheetImages : undefined,
      createdAt: now,
      updatedAt: now,
    };
  };

  const handleSaveOrder = () => {
    const cleanItems = items
      .map((it) => ({ ...it, name: it.name.trim(), qty: it.qty.trim() }))
      .filter((it) => it.name.length > 0);
    if (!consumer.trim() && cleanItems.length === 0) {
      showTempNotice('Isi minimal nama konsumen atau daftar produk terlebih dahulu.');
      return;
    }

    const now = new Date().toISOString();
    let nextOrders: CustomerOrderRecord[];
    let isUpdate = false;

    if (editingOrderId) {
      const existing = savedOrders.find((o) => o.id === editingOrderId);
      if (existing) {
        isUpdate = true;
        const updated: CustomerOrderRecord = {
          ...existing,
          date: orderDate || getTodayDateStr(),
          consumer: consumer.trim(),
          leader: leader.trim(),
          dispen: dispen.trim(),
          packaging: packaging.trim(),
          qc: qc.trim(),
          delivery: delivery.trim(),
          items: cleanItems,
          rawInput,
          notes: notes.trim(),
          sheetImages: sheetImages.length > 0 ? sheetImages : undefined,
          updatedAt: now,
        };
        nextOrders = [updated, ...savedOrders.filter((o) => o.id !== editingOrderId)];
      } else {
        nextOrders = [buildCurrentDraftRecord(), ...savedOrders];
      }
    } else {
      nextOrders = [buildCurrentDraftRecord(), ...savedOrders];
    }

    if (!persistOrders(nextOrders)) {
      return;
    }
    const updatedHistory = recordPicHistoryFromOrder(
      {
        consumer: consumer.trim(),
        leader: leader.trim(),
        dispen: dispen.trim(),
        packaging: packaging.trim(),
        qc: qc.trim(),
        delivery: delivery.trim(),
      },
      picHistory
    );
    setPicHistory(updatedHistory);
    showTempNotice(
      isUpdate
        ? 'Orderan berhasil diperbarui di penyimpanan lokal.'
        : 'Orderan berhasil disimpan di perangkat ini.'
    );
    if (!isUpdate) {
      setEditingOrderId(nextOrders[0].id);
    }
  };

  const handleEditSavedOrder = (order: CustomerOrderRecord) => {
    smartParseAbortRef.current?.abort();
    smartParseAbortRef.current = null;
    setIsSmartParsing(false);
    setAutoParse(false);
    revokeAttachmentUrls(attachmentsRef.current);
    setAttachments([]);
    setDetectedDocType(null);
    setFlaggedItemReasons(new Map());
    setPreviewImageAtt(null);
    setParseWarnings([]);
    setVoiceTranscript(null);
    setErrorNotice(null);
    setEditingOrderId(order.id);
    setOrderDate(order.date || getTodayDateStr());
    setConsumer(order.consumer);
    setLeader(order.leader);
    setDispen(order.dispen);
    setPackaging(order.packaging);
    setQc(order.qc);
    setDelivery(order.delivery);
    setNotes(order.notes || '');
    setSheetImages(
      order.sheetImages
        ? order.sheetImages.map((img) => ({ ...img }))
        : []
    );
    setRawInput(order.rawInput || formatItemsToCleanText(order.items));
    setItems(order.items.map((it) => ({ ...it })));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDuplicateSavedOrder = (order: CustomerOrderRecord) => {
    const now = new Date().toISOString();
    const copy: CustomerOrderRecord = {
      ...order,
      id: createOrderId(),
      items: order.items.map((it) => ({ ...it, id: createOrderItemId() })),
      sheetImages: order.sheetImages
        ? order.sheetImages.map((img) => ({ ...img, id: `simg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}` }))
        : undefined,
      createdAt: now,
      updatedAt: now,
    };
    if (!persistOrders([copy, ...savedOrders])) {
      return;
    }
    showTempNotice(`Orderan "${order.consumer || 'Tanpa Nama'}" berhasil diduplikat.`);
  };

  const handleDeleteSavedOrder = (id: string) => {
    const nextOrders = savedOrders.filter((o) => o.id !== id);
    if (!persistOrders(nextOrders)) {
      setConfirmDeleteId(null);
      return;
    }
    setSelectedPrintIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    if (editingOrderId === id) {
      setEditingOrderId(null);
    }
    setConfirmDeleteId(null);
    showTempNotice('Orderan dihapus dari penyimpanan lokal.');
  };

  const triggerPrintOrders = (ordersToPrint: CustomerOrderRecord[]) => {
    if (ordersToPrint.length === 0) {
      showTempNotice('Tidak ada data orderan untuk dicetak.');
      return;
    }
    setPrintQueueOrders(ordersToPrint);
    if (printResetTimerRef.current !== null) {
      window.clearTimeout(printResetTimerRef.current);
    }
    // Open print dialog on the exact frame after React commits the print surface
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        window.print();
        // Fallback cleanup in case browser does not fire afterprint
        printResetTimerRef.current = window.setTimeout(() => {
          setPrintQueueOrders(null);
        }, 3000);
      });
    });
  };

  const handleCopyCleanText = async () => {
    const activeItems = items
      .map((it) => ({ name: it.name.trim(), qty: it.qty.trim() }))
      .filter((it) => it.name.length > 0);
    const headerLines = [
      `Tanggal: ${formatOrderDateProfessional(orderDate)}`,
      `Konsumen: ${consumer.trim() || '-'}`,
      `LEADER: ${leader.trim() || '-'} | DISPEN: ${dispen.trim() || '-'} | PACKAGING: ${packaging.trim() || '-'} | QC: ${qc.trim() || '-'} | DELIVERY: ${delivery.trim() || '-'}`,
      '',
      ...activeItems.map((it, i) =>
        it.qty ? `${i + 1}. ${it.name} (${it.qty})` : `${i + 1}. ${it.name}`
      ),
    ];
    if (notes.trim()) headerLines.push('', `Catatan: ${notes.trim()}`);
    try {
      await navigator.clipboard.writeText(headerLines.join('\n'));
      setCopiedNotice(true);
      window.setTimeout(() => setCopiedNotice(false), 2000);
    } catch {
      showTempNotice('Gagal menyalin teks ke clipboard.');
    }
  };

  const handleExportCsv = () => {
    const targetOrders =
      selectedPrintIds.size > 0
        ? savedOrders.filter((o) => selectedPrintIds.has(o.id))
        : filteredSavedOrders;
    if (targetOrders.length === 0) {
      showTempNotice('Belum ada orderan tersimpan untuk diekspor.');
      return;
    }
    const header = [
      'Tanggal',
      'Konsumen',
      'LEADER',
      'DISPEN',
      'PACKAGING',
      'QC',
      'DELIVERY',
      'No',
      'PRODUK',
      'QTY',
      'Catatan',
    ];
    const rows: (string | number)[][] = [];
    for (const ord of targetOrders) {
      if (ord.items.length === 0) {
        rows.push([
          formatOrderDateShort(ord.date),
          ord.consumer,
          ord.leader,
          ord.dispen,
          ord.packaging,
          ord.qc,
          ord.delivery,
          1,
          '',
          '',
          ord.notes || '',
        ]);
      } else {
        ord.items.forEach((it, idx) => {
          rows.push([
            formatOrderDateShort(ord.date),
            ord.consumer,
            ord.leader,
            ord.dispen,
            ord.packaging,
            ord.qc,
            ord.delivery,
            idx + 1,
            it.name,
            it.qty,
            idx === 0 ? ord.notes || '' : '',
          ]);
        });
      }
    }
    const csv = [header, ...rows]
      .map((r) => r.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Data-Orderan-Konsumen-${getTodayDateStr()}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const itemDuplicates = useMemo(() => detectDuplicateItemsInList(items), [items]);

  const savedOrdersDuplicates = useMemo(
    () => detectDuplicateSavedOrders(savedOrders),
    [savedOrders]
  );

  const savedOrdersDupIndex = useMemo(
    () => buildSavedOrdersDupIndex(savedOrders),
    [savedOrders]
  );

  const savedOrdersSearchIndex = useMemo(() => {
    const map = new Map<string, string>();
    for (const ord of savedOrders) {
      map.set(
        ord.id,
        [
          ord.consumer,
          ord.leader,
          ord.dispen,
          ord.packaging,
          ord.qc,
          ord.delivery,
          ord.notes || '',
          formatOrderDateShort(ord.date),
          ...ord.items.map((i) => `${i.name} ${i.qty}`),
        ]
          .join(' ')
          .toLowerCase()
      );
    }
    return map;
  }, [savedOrders]);

  useEffect(() => {
    if (showOnlyDuplicates && savedOrdersDuplicates.flaggedOrderCount === 0) {
      setShowOnlyDuplicates(false);
    }
  }, [showOnlyDuplicates, savedOrdersDuplicates.flaggedOrderCount]);

  const draftDuplicateMatch = useMemo(
    () =>
      checkDraftDuplicateAgainstSaved(
        { id: editingOrderId, date: orderDate, consumer, items },
        savedOrders,
        savedOrdersDupIndex
      ),
    [editingOrderId, orderDate, consumer, items, savedOrders, savedOrdersDupIndex]
  );

  const handleMergeDuplicateRows = () => {
    setAutoParse(false);
    const prevItems = itemsRef.current;
    const merged = mergeDuplicateOrderItems(prevItems);
    setItems(merged.items);
    setFlaggedItemReasons((prevFlags) => {
      if (prevFlags.size === 0) return prevFlags;
      const reasonByKey = new Map<string, string[]>();
      for (const item of prevItems) {
        const reason = prevFlags.get(item.id);
        if (!reason) continue;
        const key = normalizeCompareKey(item.name);
        if (!key) continue;
        const list = reasonByKey.get(key) ?? [];
        if (!list.includes(reason)) list.push(reason);
        reasonByKey.set(key, list);
      }
      const nextFlags = new Map<string, string>();
      for (const item of merged.items) {
        const direct = prevFlags.get(item.id);
        const key = normalizeCompareKey(item.name);
        const aggregated = key ? reasonByKey.get(key) : undefined;
        if (aggregated && aggregated.length > 0) {
          nextFlags.set(item.id, aggregated.join('; '));
        } else if (direct) {
          nextFlags.set(item.id, direct);
        }
      }
      return nextFlags;
    });
    showTempNotice(
      merged.mergedCount > 0
        ? `${merged.mergedCount} produk yang sama berhasil digabung.`
        : 'Tidak ada produk yang sama untuk digabung.'
    );
  };

  const filteredSavedOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return savedOrders.filter((ord) => {
      if (filterDate && ord.date !== filterDate) return false;
      if (showOnlyDuplicates && !savedOrdersDuplicates.flags.has(ord.id)) return false;
      if (!q) return true;
      return (savedOrdersSearchIndex.get(ord.id) ?? '').includes(q);
    });
  }, [
    savedOrders,
    searchQuery,
    filterDate,
    showOnlyDuplicates,
    savedOrdersDuplicates,
    savedOrdersSearchIndex,
  ]);

  const totalSavedItems = useMemo(
    () => savedOrders.reduce((sum, ord) => sum + ord.items.length, 0),
    [savedOrders]
  );

  const toggleSelectPrint = (id: string) => {
    setSelectedPrintIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allFilteredSelected =
    filteredSavedOrders.length > 0 &&
    filteredSavedOrders.every((ord) => selectedPrintIds.has(ord.id));

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      setSelectedPrintIds((prev) => {
        const next = new Set(prev);
        for (const o of filteredSavedOrders) next.delete(o.id);
        return next;
      });
    } else {
      setSelectedPrintIds((prev) => {
        const next = new Set(prev);
        for (const o of filteredSavedOrders) next.add(o.id);
        return next;
      });
    }
  };

  const activePrintOrders = printQueueOrders ?? [buildCurrentDraftRecord()];

  return (
    <div className="space-y-5">
      {/* Dynamic @page sizing for Orderan Konsumen */}
      <style>{`
        @media print {
          @page {
            size: ${printPaper === 'a5' ? 'A5 portrait' : 'A4 portrait'};
            margin: ${printPaper === 'a5' ? '8mm' : '10mm'};
          }
          body {
            background: #ffffff !important;
          }
          .order-print-surface {
            display: block !important;
            width: 100% !important;
          }
        }
      `}</style>

      {/* SCREEN UI (hidden on print) */}
      <div className="space-y-5 no-print">
        {/* Local Storage Notice + Quick Stats */}
        <div className="surface-3d rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200/80 text-blue-700 flex items-center justify-center shrink-0">
              <HardDrive className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-sm font-bold text-slate-900 truncate">
                Input &amp; Rapihkan Orderan Konsumen
              </h2>
              <p className="text-[11.5px] text-slate-500">
                Terbuka untuk semua pengguna · AI membaca gambar secara stateless · Data tersimpan lokal di browser ini.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0 text-xs">
            <div className="px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-center">
              <span className="block font-mono font-bold text-slate-900 tabular-nums leading-tight">
                {savedOrders.length}
              </span>
              <span className="block text-[10px] text-slate-500">Orderan</span>
            </div>
            <div className="px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-center">
              <span className="block font-mono font-bold text-slate-900 tabular-nums leading-tight">
                {totalSavedItems}
              </span>
              <span className="block text-[10px] text-slate-500">Total Item</span>
            </div>
          </div>
        </div>

        {/* Status / Warning / Error Notices Inline */}
        {statusNotice && (
          <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-800 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2">
              <Check className="w-3.5 h-3.5 shrink-0" />
              {statusNotice}
            </span>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
              aria-label="Tutup notifikasi"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {errorNotice && (
          <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 min-w-0">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{errorNotice}</span>
            </span>
            <div className="flex items-center gap-2 shrink-0">
              {(rawInput.trim() || attachments.some((a) => a.extractedText)) && (
                <button
                  type="button"
                  onClick={() => handleTidyAndApply()}
                  className="px-2 py-0.5 text-[10.5px] font-semibold bg-white hover:bg-rose-100 text-rose-800 border border-rose-300 rounded cursor-pointer transition-colors"
                >
                  Pakai Cepat (Lokal)
                </button>
              )}
              <button
                type="button"
                onClick={() => setErrorNotice(null)}
                className="text-rose-700 hover:text-rose-900 cursor-pointer"
                aria-label="Tutup pesan error"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {parseWarnings.length > 0 && (
          <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
            <div className="flex items-center justify-between gap-2 font-semibold">
              <span className="inline-flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                Perlu dicek ulang:
              </span>
              <button
                type="button"
                onClick={() => setParseWarnings([])}
                className="text-amber-700 hover:text-amber-900 cursor-pointer"
                aria-label="Tutup catatan"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
              {parseWarnings.map((warn, i) => (
                <li key={i}>{warn}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Main 2-Column Workspace */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* LEFT: Form & Smart Bulk Input */}
          <section className="xl:col-span-5 surface-3d rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">
                  {editingOrderId ? 'Edit Orderan Konsumen' : 'Input Orderan Baru'}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Tempel data berantakan/menyatu — otomatis jadi list rapi.
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleLoadSample}
                  className="px-2.5 py-1.5 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer transition-colors"
                >
                  Contoh
                </button>
                <button
                  type="button"
                  onClick={handleClearForm}
                  title="Kosongkan formulir untuk orderan baru"
                  className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Tanggal & Konsumen */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-5">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Tanggal
                </label>
                <input
                  type="date"
                  value={orderDate}
                  onChange={(e) => setOrderDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div className="sm:col-span-7">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Konsumen
                </label>
                <input
                  type="text"
                  list="order-consumer-history"
                  value={consumer}
                  onChange={(e) => setConsumer(e.target.value)}
                  placeholder="cth: klinik medika jtw"
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
            </div>

            {/* PIC Columns matching Excel template */}
            <div>
              <div className="text-[11px] font-semibold text-slate-700 mb-1.5">
                Petugas Penanggung Jawab
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {(
                  [
                    { key: 'leader', label: 'LEADER', val: leader, set: setLeader },
                    { key: 'dispen', label: 'DISPEN', val: dispen, set: setDispen },
                    { key: 'packaging', label: 'PACKAGING', val: packaging, set: setPackaging },
                    { key: 'qc', label: 'QC', val: qc, set: setQc },
                    { key: 'delivery', label: 'DELIVERY', val: delivery, set: setDelivery },
                  ] as const
                ).map((field) => (
                  <div key={field.key}>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-0.5 truncate">
                      {field.label}
                    </label>
                    <input
                      type="text"
                      list={`order-pic-${field.key}`}
                      value={field.val}
                      onChange={(e) => field.set(e.target.value)}
                      placeholder="-"
                      className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Upload Foto / Kamera / PDF / Dokumen / Voice Note Orderan (AI Vision) */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-800">
                  <ScanText className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  Scan Gambar &amp; Dokumen (AI)
                </span>
                {attachments.length > 0 && (
                  <span className="text-[10.5px] font-mono text-slate-500 tabular-nums">
                    {attachments.length}/{MAX_ORDER_ATTACHMENTS} file
                  </span>
                )}
              </div>

              {/* Compact AI Reading Mode & Scope Controls */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[10.5px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setVisionMode('fast')}
                    className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                      visionMode === 'fast'
                        ? 'bg-white text-blue-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Cepat
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisionMode('accurate')}
                    title="Lebih teliti untuk tulisan tangan, foto buram/miring, dan revisi coretan"
                    className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                      visionMode === 'accurate'
                        ? 'bg-white text-blue-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Akurasi Tinggi
                  </button>
                </div>

                <select
                  aria-label="Target ekstraksi AI"
                  value={extractScope}
                  onChange={(e) => setExtractScope(e.target.value as OrderExtractScope)}
                  className="px-2 py-1 text-[10.5px] font-medium border border-slate-200 rounded-lg bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                >
                  <option value="full">Baca: Header + Produk</option>
                  <option value="items_only">Baca: Produk Saja</option>
                </select>
              </div>

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(true);
                }}
                onDragLeave={() => setIsDraggingFile(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(false);
                  if (e.dataTransfer.files?.length) {
                    void handleIncomingFiles(e.dataTransfer.files);
                  }
                }}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`rounded-xl border border-dashed px-3 py-3 text-center cursor-pointer transition-colors ${
                  isDraggingFile
                    ? 'border-blue-500 bg-blue-50/70'
                    : 'border-slate-300 bg-slate-50/60 hover:border-blue-400 hover:bg-blue-50/30'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept={ORDER_UPLOAD_ACCEPT}
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      void handleIncomingFiles(e.target.files);
                    }
                    e.target.value = '';
                  }}
                />
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      void handleIncomingFiles(e.target.files);
                    }
                    e.target.value = '';
                  }}
                />
                <div className="flex flex-col gap-2">
                  <div className="flex flex-col sm:flex-row items-center justify-center gap-2 text-xs">
                    <div className="w-7 h-7 rounded-lg bg-white border border-slate-200 text-blue-600 flex items-center justify-center shrink-0">
                      {isSmartParsing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                    </div>
                    <div className="text-center sm:text-left">
                      <span className="font-semibold text-slate-800 block leading-tight">
                        {isSmartParsing
                          ? visionMode === 'accurate'
                            ? 'AI membaca gambar (Akurasi Tinggi)...'
                            : 'AI sedang membaca & merapihkan orderan...'
                          : 'Seret foto, dokumen, atau voice note ke sini'}
                      </span>
                      <span className="text-[10.5px] text-slate-500">
                        Tulisan tangan, foto tabel Excel, chat WA, nota, PDF, DOCX, XLSX, CSV, TXT, atau voice note
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-1.5">
                    <button
                      type="button"
                      disabled={isSmartParsing}
                      onClick={(e) => {
                        e.stopPropagation();
                        fileInputRef.current?.click();
                      }}
                      className="px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-white hover:bg-blue-50 border border-blue-200 rounded-lg inline-flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <Upload className="w-3 h-3" />
                      <span>Pilih File</span>
                    </button>
                    <button
                      type="button"
                      disabled={isSmartParsing}
                      onClick={(e) => {
                        e.stopPropagation();
                        cameraInputRef.current?.click();
                      }}
                      className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg inline-flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <Camera className="w-3 h-3" />
                      <span>Ambil Foto</span>
                    </button>
                  </div>
                </div>
              </div>

              {attachments.length > 0 && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
                    <span className="text-slate-500">
                      {detectedDocType
                        ? `Terdeteksi: ${DOCUMENT_TYPE_LABELS[detectedDocType]}`
                        : `${attachments.length} lampiran siap dibaca AI`}
                    </span>
                    <button
                      type="button"
                      disabled={isSmartParsing}
                      onClick={() => void handleSmartAiParse()}
                      className="px-2 py-0.5 font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>
                        {visionMode === 'accurate' ? 'Baca Ulang (Akurasi)' : 'Baca Ulang AI'}
                      </span>
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {attachments.map((att) => (
                      <div
                        key={att.id}
                        className="inline-flex items-center gap-1.5 pl-1.5 pr-1 py-1 rounded-lg bg-white border border-slate-200 text-[11px] max-w-full"
                      >
                        {att.kind === 'image' && att.previewUrl ? (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewImageAtt({ name: att.name, url: att.previewUrl! })
                            }
                            title="Klik untuk perbesar foto"
                            className="relative group shrink-0 cursor-zoom-in"
                          >
                            <img
                              src={att.previewUrl}
                              alt={att.name}
                              className="w-7 h-7 rounded object-cover border border-slate-200"
                            />
                            <span className="absolute inset-0 bg-slate-900/40 rounded opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                              <Eye className="w-3 h-3 text-white" />
                            </span>
                          </button>
                        ) : att.kind === 'image' ? (
                          <ImageIcon className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        ) : att.kind === 'audio' ? (
                          <Mic className="w-3.5 h-3.5 text-violet-600 shrink-0" />
                        ) : att.kind === 'spreadsheet' ? (
                          <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <FileText className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                        )}
                        <span className="truncate max-w-[120px] font-medium text-slate-700">
                          {att.name}
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono shrink-0">
                          {formatFileSize(att.sizeBytes)}
                        </span>
                        {att.kind === 'image' && att.dataBase64 && (
                          <button
                            type="button"
                            disabled={enhancingAttId === att.id || rotatingAttId === att.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleToggleAttachImageToSheet(att);
                            }}
                            title={
                              sheetImages.some((img) => img.sourceAttachmentId === att.id)
                                ? 'Lepas foto dari lembar pesanan'
                                : 'Pertajam & tempel foto langsung di lembar pesanan'
                            }
                            className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border inline-flex items-center gap-0.5 shrink-0 cursor-pointer disabled:opacity-50 transition-colors ${
                              sheetImages.some((img) => img.sourceAttachmentId === att.id)
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                                : 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100'
                            }`}
                          >
                            {enhancingAttId === att.id ? (
                              <Loader2 className="w-2.5 h-2.5 animate-spin" />
                            ) : sheetImages.some((img) => img.sourceAttachmentId === att.id) ? (
                              <Check className="w-2.5 h-2.5" />
                            ) : (
                              <Pin className="w-2.5 h-2.5" />
                            )}
                            <span>
                              {sheetImages.some((img) => img.sourceAttachmentId === att.id)
                                ? 'Di Lembar'
                                : 'Tempel'}
                            </span>
                          </button>
                        )}
                        {att.kind === 'image' && att.previewUrl && (
                          <button
                            type="button"
                            disabled={rotatingAttId === att.id || isSmartParsing}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleRotateAttachment(att.id);
                            }}
                            title="Putar foto 90° lalu baca ulang"
                            aria-label={`Putar foto ${att.name}`}
                            className="p-0.5 text-slate-400 hover:text-blue-600 disabled:opacity-40 cursor-pointer shrink-0"
                          >
                            <RotateCw
                              className={`w-3 h-3 ${rotatingAttId === att.id ? 'animate-spin' : ''}`}
                            />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeAttachment(att.id);
                          }}
                          aria-label={`Hapus file ${att.name}`}
                          className="p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>

                  {attachments
                    .filter((att) => att.kind === 'audio' && att.audioUrl)
                    .map((att) => (
                      <div
                        key={`player_${att.id}`}
                        className="rounded-lg bg-violet-50/60 border border-violet-200/80 px-2.5 py-2 space-y-1"
                      >
                        <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-violet-800 truncate">
                          <Mic className="w-3 h-3 shrink-0" />
                          <span className="truncate">{att.name}</span>
                        </div>
                        <audio
                          controls
                          preload="metadata"
                          src={att.audioUrl}
                          className="w-full h-8"
                        />
                      </div>
                    ))}
                </div>
              )}

              {sheetImages.length > 0 && (
                <div className="rounded-lg bg-emerald-50/60 border border-emerald-200 px-2.5 py-2 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-900">
                      <Pin className="w-3 h-3 shrink-0" />
                      <span>Foto Ditempel di Lembar ({sheetImages.length}/{MAX_SHEET_IMAGES})</span>
                    </span>
                    <div className="inline-flex items-center gap-1">
                      {isUpdatingSheetEnhance && (
                        <Loader2 className="w-3 h-3 animate-spin text-emerald-700" />
                      )}
                      <select
                        aria-label="Mode kejernihan foto lembar"
                        value={sheetImageEnhanceMode}
                        disabled={isUpdatingSheetEnhance}
                        onChange={(e) =>
                          void handleChangeSheetEnhanceMode(
                            e.target.value as OrderSheetImageEnhanceMode
                          )
                        }
                        className="px-1.5 py-0.5 text-[10.5px] font-semibold border border-emerald-300 rounded bg-white text-emerald-900 disabled:opacity-50"
                      >
                        <option value="document">Jelas Dokumen</option>
                        <option value="crisp-color">Tajam Warna</option>
                        <option value="original">Asli</option>
                      </select>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {sheetImages.map((img) => (
                      <div
                        key={img.id}
                        className="inline-flex items-center gap-1.5 pl-1 pr-1 py-0.5 rounded-md bg-white border border-emerald-200 text-[10.5px] max-w-full"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewImageAtt({ name: img.name, url: img.dataUrl })
                          }
                          title="Klik untuk melihat hasil foto jernih"
                          className="relative group shrink-0 cursor-zoom-in"
                        >
                          <img
                            src={img.dataUrl}
                            alt={img.name}
                            className="w-7 h-7 rounded object-cover border border-slate-200"
                          />
                        </button>
                        <span className="truncate max-w-[115px] font-medium text-slate-700">
                          {img.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveSheetImage(img.id)}
                          aria-label={`Lepas foto ${img.name} dari lembar`}
                          className="p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {voiceTranscript && (
                <div className="rounded-lg bg-violet-50/70 border border-violet-200 px-3 py-2 text-[11px] text-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-violet-800">
                      <Mic className="w-3 h-3 shrink-0" />
                      Hasil Transkrip Voice Note
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setRawInput((prev) =>
                            prev.trim() ? `${prev.trim()}\n${voiceTranscript}` : voiceTranscript
                          );
                          showTempNotice('Transkrip disalin ke kotak input teks.');
                        }}
                        className="px-2 py-0.5 text-[10.5px] font-semibold text-violet-800 bg-white hover:bg-violet-100 border border-violet-200 rounded cursor-pointer"
                      >
                        Salin ke Input
                      </button>
                      <button
                        type="button"
                        onClick={() => setVoiceTranscript(null)}
                        aria-label="Tutup transkrip"
                        className="text-violet-600 hover:text-violet-900 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-700 whitespace-pre-wrap">
                    {voiceTranscript}
                  </p>
                </div>
              )}
            </div>

            {/* Bulk Messy Input Textarea */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-[11px] font-semibold text-slate-700">
                  Data Orderan Sekaligus (bebas / tempel chat atau screenshot)
                </label>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoParse}
                    onChange={(e) => setAutoParse(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Otomatis jadi list</span>
                </label>
              </div>

              <textarea
                rows={5}
                value={rawInput}
                onPaste={handlePasteInTextarea}
                onChange={(e) => {
                  setRawInput(e.target.value);
                }}
                placeholder={
                  'Tempel daftar produk sekaligus (qty boleh di awal, tengah, atau akhir) atau tekan Ctrl+V screenshot orderan...\nContoh: 2 box Paracetamol 500mg, Amoxicillin 3 strip, x5 botol Vit C 1000mg'
                }
                className="w-full px-3 py-2.5 text-xs leading-relaxed border border-slate-200 rounded-xl bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 font-mono"
              />

              {/* Smart Tidy Controls */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isSmartParsing}
                  onClick={() => void handleSmartAiParse()}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  {isSmartParsing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>{isSmartParsing ? 'Menganalisa...' : 'Rapihkan Pintar'}</span>
                </button>

                <button
                  type="button"
                  disabled={isSmartParsing}
                  onClick={() => handleTidyAndApply()}
                  title="Rapihkan cepat di perangkat tanpa koneksi AI"
                  className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Wand2 className="w-3.5 h-3.5 text-slate-500" />
                  <span>Cepat (Lokal)</span>
                </button>

                <select
                  aria-label="Format huruf produk"
                  value={caseMode}
                  onChange={(e) => setCaseMode(e.target.value as OrderTextCaseMode)}
                  className="px-2.5 py-1.5 text-[11px] font-medium border border-slate-200 rounded-lg bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                >
                  <option value="original">Huruf: Asli</option>
                  <option value="upper">Huruf: KAPITAL</option>
                  <option value="title">Huruf: Kapital Awal</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5">
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={mergeDuplicates}
                    onChange={(e) => setMergeDuplicates(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Gabung duplikat</span>
                </label>

                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={appendMode}
                    onChange={(e) => setAppendMode(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Tambahkan ke list yang ada</span>
                </label>
              </div>
            </div>

            {/* Optional Notes */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Catatan Tambahan (Opsional)
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="cth: Kirim sebelum jam 15.00"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            {/* Quick Inline Row Editor */}
            <div className="border-t border-slate-200 pt-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-700">
                  Daftar Produk Terdeteksi ({items.length})
                </span>
                <button
                  type="button"
                  onClick={addBlankRow}
                  className="px-2 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Tambah Baris</span>
                </button>
              </div>

              {itemDuplicates.groups.length > 0 && (
                <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 min-w-0">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span className="truncate">
                      <strong>{itemDuplicates.groups.length} produk sama</strong>:{' '}
                      {itemDuplicates.groups
                        .slice(0, 3)
                        .map((g) => `${g.label} (×${g.count})`)
                        .join(', ')}
                      {itemDuplicates.groups.length > 3
                        ? ` +${itemDuplicates.groups.length - 3} lainnya`
                        : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleMergeDuplicateRows}
                    className="px-2 py-0.5 text-[10.5px] font-semibold text-amber-900 bg-amber-200/80 hover:bg-amber-300/80 rounded cursor-pointer shrink-0 transition-colors"
                  >
                    Gabung Sekarang
                  </button>
                </div>
              )}

              {flaggedItemReasons.size > 0 && (
                <div className="px-3 py-1.5 rounded-lg bg-sky-50 border border-sky-200 text-[11px] text-sky-900 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                    <span>
                      <strong>{flaggedItemReasons.size} baris</strong> ditandai AI untuk dicek ulang (edit baris untuk menghapus tanda).
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setFlaggedItemReasons(new Map())}
                    className="text-[10.5px] font-semibold text-sky-700 hover:text-sky-900 cursor-pointer shrink-0"
                  >
                    Tandai OK
                  </button>
                </div>
              )}

              {items.length === 0 ? (
                <p className="text-[11px] text-slate-400 italic py-2 text-center border border-dashed border-slate-200 rounded-lg">
                  Belum ada produk. Tempel data di atas atau klik &ldquo;Tambah Baris&rdquo;.
                </p>
              ) : (
                <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
                  {items.map((item, idx) => {
                    const dupMeta = itemDuplicates.rowMeta.get(item.id);
                    const isDup = Boolean(dupMeta);
                    const checkReason = flaggedItemReasons.get(item.id);
                    const needsCheck = Boolean(checkReason);
                    return (
                      <div
                        key={item.id}
                        className={`flex items-center gap-1.5 text-xs border rounded-lg p-1.5 transition-colors ${
                          isDup
                            ? 'bg-amber-50/90 border-amber-300'
                            : needsCheck
                              ? 'bg-sky-50/80 border-sky-300'
                              : 'bg-slate-50/80 border-slate-200/80'
                        }`}
                      >
                        <span
                          className={`w-6 text-center font-mono text-[11px] font-bold shrink-0 tabular-nums ${
                            isDup
                              ? 'text-amber-800'
                              : needsCheck
                                ? 'text-sky-800'
                                : 'text-slate-500'
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <input
                          type="text"
                          value={item.name}
                          onChange={(e) => updateItemField(item.id, 'name', e.target.value)}
                          placeholder="Nama produk"
                          className={`flex-1 min-w-0 px-2 py-1 text-xs border rounded bg-white text-slate-900 focus:outline-none focus:border-blue-500 ${
                            isDup
                              ? 'border-amber-300'
                              : needsCheck
                                ? 'border-sky-300'
                                : 'border-slate-200'
                          }`}
                        />
                        {dupMeta && (
                          <span
                            title={`Sama dengan baris ${dupMeta.otherRowNumbers.map((n) => `#${n}`).join(', ')}`}
                            className="shrink-0 text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-amber-200/80 text-amber-900 whitespace-nowrap"
                          >
                            Sama {dupMeta.otherRowNumbers.map((n) => `#${n}`).join(',')}
                          </span>
                        )}
                        {needsCheck && !dupMeta && (
                          <span
                            title={checkReason}
                            className="shrink-0 text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-sky-200/80 text-sky-900 whitespace-nowrap"
                          >
                            Cek
                          </span>
                        )}
                        <input
                          type="text"
                          value={item.qty}
                          onChange={(e) => updateItemField(item.id, 'qty', e.target.value)}
                          placeholder="Qty"
                          className={`w-20 shrink-0 px-2 py-1 text-xs border rounded bg-white text-slate-900 text-center focus:outline-none focus:border-blue-500 ${
                            isDup
                              ? 'border-amber-300'
                              : needsCheck
                                ? 'border-sky-300'
                                : 'border-slate-200'
                          }`}
                        />
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => moveItemRow(idx, -1)}
                            disabled={idx === 0}
                            aria-label="Naikkan baris"
                            className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveItemRow(idx, 1)}
                            disabled={idx === items.length - 1}
                            aria-label="Turunkan baris"
                            className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeItemRow(item.id)}
                            aria-label="Hapus baris"
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {draftDuplicateMatch && (
              <div
                className={`px-3 py-2 rounded-lg border text-[11px] flex items-start gap-2 ${
                  draftDuplicateMatch.level === 'exact'
                    ? 'bg-rose-50 border-rose-200 text-rose-800'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                <AlertCircle
                  className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                    draftDuplicateMatch.level === 'exact' ? 'text-rose-600' : 'text-amber-600'
                  }`}
                />
                <div className="min-w-0">
                  <span className="font-bold">
                    {draftDuplicateMatch.level === 'exact'
                      ? 'Orderan ini sudah ada yang sama persis:'
                      : 'Terdapat orderan lain di tanggal & konsumen yang sama:'}
                  </span>{' '}
                  <span>
                    {draftDuplicateMatch.matchedOrder.consumer || 'Tanpa Nama Konsumen'} (
                    {formatOrderDateShort(draftDuplicateMatch.matchedOrder.date)} ·{' '}
                    {draftDuplicateMatch.matchedOrder.items.length} item)
                  </span>
                </div>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={handleSaveOrder}
                className="flex-1 min-w-[140px] px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{editingOrderId ? 'Perbarui Lokal' : 'Simpan ke Lokal'}</span>
              </button>
              <button
                type="button"
                onClick={() => triggerPrintOrders([buildCurrentDraftRecord()])}
                className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Cetak</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCopyCleanText()}
                title="Salin hasil list rapi ke clipboard"
                className="px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                {copiedNotice ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <ClipboardCopy className="w-3.5 h-3.5" />
                )}
                <span>{copiedNotice ? 'Disalin' : 'Salin'}</span>
              </button>
            </div>
          </section>

          {/* RIGHT: Live Printable Template Preview */}
          <section className="xl:col-span-7 surface-3d rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-slate-200">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Pratinjau Lembar Pesanan (Siap Cetak)
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Tampilan mengikuti format template pesanan Excel.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showQtyColumn}
                    onChange={(e) => setShowQtyColumn(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Tampilkan Qty</span>
                </label>

                <select
                  aria-label="Jumlah baris minimal"
                  value={minRows}
                  onChange={(e) => setMinRows(Number(e.target.value))}
                  className="px-2 py-1.5 text-[11px] font-medium border border-slate-200 rounded-lg bg-white text-slate-700"
                >
                  <option value={0}>Baris: Sesuai Isi</option>
                  <option value={4}>Min. 4 Baris</option>
                  <option value={10}>Min. 10 Baris</option>
                  <option value={15}>Min. 15 Baris</option>
                </select>

                <select
                  aria-label="Ukuran cetak kertas"
                  value={printPaper}
                  onChange={(e) => setPrintPaper(e.target.value as PrintPaperMode)}
                  className="px-2 py-1.5 text-[11px] font-medium border border-slate-200 rounded-lg bg-white text-slate-700"
                >
                  <option value="a4">A4 (1 / hal)</option>
                  <option value="a4-2up">A4 (2 / hal)</option>
                  <option value="a5">A5 (Ringkas)</option>
                </select>

                <button
                  type="button"
                  onClick={() => triggerPrintOrders([buildCurrentDraftRecord()])}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Cetak Lembar Ini</span>
                </button>
              </div>
            </div>

            {/* Paper Frame */}
            <div className="bg-slate-100/80 border border-slate-200 rounded-xl p-3 sm:p-5 overflow-x-auto">
              <div className="min-w-[460px] max-w-[780px] mx-auto shadow-sm">
                <CustomerOrderSheet
                  date={orderDate}
                  consumer={consumer}
                  leader={leader}
                  dispen={dispen}
                  packaging={packaging}
                  qc={qc}
                  delivery={delivery}
                  items={items}
                  showQtyColumn={showQtyColumn}
                  minRows={minRows}
                  notes={notes}
                  sheetImages={sheetImages}
                  duplicateRowIds={itemDuplicates.duplicateRowIds}
                />
              </div>
            </div>
          </section>
        </div>

        {/* BOTTOM: Saved Local Orders History */}
        <section className="surface-3d rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900">
                Daftar Orderan Tersimpan Lokal ({savedOrders.length})
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Centang beberapa orderan untuk mencetak sekaligus dalam satu proses print.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari konsumen / produk..."
                  className="pl-8 pr-7 py-1.5 text-xs border border-slate-200 rounded-lg bg-white w-48 sm:w-56 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Hapus pencarian"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <input
                type="date"
                aria-label="Filter tanggal orderan tersimpan"
                value={filterDate}
                onChange={(e) => setFilterDate(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-white text-slate-700"
              />
              {filterDate && (
                <button
                  type="button"
                  onClick={() => setFilterDate('')}
                  className="px-2 py-1.5 text-[11px] font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg cursor-pointer"
                >
                  Semua Tgl
                </button>
              )}

              {savedOrdersDuplicates.flaggedOrderCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowOnlyDuplicates((prev) => !prev)}
                  className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    showOnlyDuplicates
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                  }`}
                >
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>Duplikat ({savedOrdersDuplicates.flaggedOrderCount})</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const list =
                    selectedPrintIds.size > 0
                      ? savedOrders.filter((o) => selectedPrintIds.has(o.id))
                      : filteredSavedOrders;
                  triggerPrintOrders(list);
                }}
                disabled={filteredSavedOrders.length === 0 && selectedPrintIds.size === 0}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>
                  {selectedPrintIds.size > 0
                    ? `Cetak Terpilih (${selectedPrintIds.size})`
                    : 'Cetak Semua'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleExportCsv}
                disabled={filteredSavedOrders.length === 0 && selectedPrintIds.size === 0}
                className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 disabled:opacity-40 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>
          </div>

          {filteredSavedOrders.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-2 border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
              <p className="text-xs font-semibold text-slate-700">
                Belum ada orderan tersimpan pada filter ini
              </p>
              <p className="text-[11px] text-slate-500">
                Input daftar orderan konsumen di atas lalu klik &ldquo;Simpan ke Lokal&rdquo;.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none px-1">
                <input
                  type="checkbox"
                  checked={allFilteredSelected}
                  onChange={toggleSelectAllFiltered}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>Pilih semua yang tampil ({filteredSavedOrders.length})</span>
              </label>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredSavedOrders.map((ord) => {
                  const isSelected = selectedPrintIds.has(ord.id);
                  const isEditingThis = editingOrderId === ord.id;
                  const dupFlag = savedOrdersDuplicates.flags.get(ord.id);
                  const picTags = [
                    ord.leader ? `L: ${ord.leader}` : '',
                    ord.dispen ? `D: ${ord.dispen}` : '',
                    ord.packaging ? `P: ${ord.packaging}` : '',
                    ord.qc ? `QC: ${ord.qc}` : '',
                    ord.delivery ? `DLV: ${ord.delivery}` : '',
                  ].filter(Boolean);

                  return (
                    <div
                      key={ord.id}
                      className={`p-3.5 rounded-xl border transition-colors ${
                        isEditingThis
                          ? 'bg-blue-50/60 border-blue-300'
                          : dupFlag?.level === 'exact'
                            ? 'bg-rose-50/50 border-rose-300 hover:border-rose-400'
                            : dupFlag?.level === 'same-consumer-date'
                              ? 'bg-amber-50/50 border-amber-300 hover:border-amber-400'
                              : isSelected
                                ? 'bg-slate-50 border-slate-400'
                                : 'bg-white border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <label className="flex items-start gap-2.5 min-w-0 cursor-pointer flex-1">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectPrint(ord.id)}
                            className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 tabular-nums">
                                {formatOrderDateShort(ord.date)}
                              </span>
                              <span className="text-xs font-bold text-slate-900 truncate">
                                {ord.consumer || 'Tanpa Nama Konsumen'}
                              </span>
                              {dupFlag && (
                                <span
                                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded border inline-flex items-center gap-1 whitespace-nowrap ${
                                    dupFlag.level === 'exact'
                                      ? 'bg-rose-100 text-rose-800 border-rose-300'
                                      : 'bg-amber-100 text-amber-800 border-amber-300'
                                  }`}
                                >
                                  <AlertCircle className="w-2.5 h-2.5" />
                                  {dupFlag.level === 'exact'
                                    ? `Duplikat ×${dupFlag.count}`
                                    : 'Tgl & konsumen sama'}
                                </span>
                              )}
                            </div>
                            {picTags.length > 0 && (
                              <div className="text-[10.5px] text-slate-500 mt-1 truncate">
                                {picTags.join(' · ')}
                              </div>
                            )}
                          </div>
                        </label>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {ord.sheetImages && ord.sheetImages.length > 0 && (
                            <span className="text-[10.5px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md inline-flex items-center gap-1 tabular-nums">
                              <Pin className="w-2.5 h-2.5" />
                              {ord.sheetImages.length} foto
                            </span>
                          )}
                          <span className="text-[10.5px] font-mono font-semibold text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-md tabular-nums">
                            {ord.items.length} item
                          </span>
                        </div>
                      </div>

                      {ord.items.length > 0 && (
                        <p className="text-[11px] text-slate-600 mt-2 pl-6 line-clamp-2">
                          {ord.items
                            .map((i, idx) => `${idx + 1}. ${i.name}${i.qty ? ` (${i.qty})` : ''}`)
                            .join(', ')}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center justify-end gap-1.5 mt-3 pt-2.5 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() => handleEditSavedOrder(ord)}
                          className="px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDuplicateSavedOrder(ord)}
                          className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                          <span>Duplikat</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => triggerPrintOrders([ord])}
                          className="px-2.5 py-1 text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Printer className="w-3 h-3" />
                          <span>Cetak</span>
                        </button>

                        {confirmDeleteId === ord.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDeleteSavedOrder(ord.id)}
                              className="px-2 py-1 text-[11px] font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-md cursor-pointer"
                            >
                              Yakin?
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(ord.id)}
                            aria-label="Hapus orderan"
                            className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-md cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Autocomplete Datalists from Local History */}
        <datalist id="order-consumer-history">
          {picHistory.consumers.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <datalist id="order-pic-leader">
          {picHistory.leader.map((v) => (
            <option key={v} value={v} />
          ))}
        </datalist>
        <datalist id="order-pic-dispen">
          {picHistory.dispen.map((v) => (
            <option key={v} value={v} />
          ))}
        </datalist>
        <datalist id="order-pic-packaging">
          {picHistory.packaging.map((v) => (
            <option key={v} value={v} />
          ))}
        </datalist>
        <datalist id="order-pic-qc">
          {picHistory.qc.map((v) => (
            <option key={v} value={v} />
          ))}
        </datalist>
        <datalist id="order-pic-delivery">
          {picHistory.delivery.map((v) => (
            <option key={v} value={v} />
          ))}
        </datalist>

        {/* Image Zoom Preview Modal */}
        {previewImageAtt && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Pratinjau ${previewImageAtt.name}`}
            onClick={() => setPreviewImageAtt(null)}
            className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden"
            >
              <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-200">
                <span className="text-xs font-semibold text-slate-800 truncate">
                  {previewImageAtt.name}
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewImageAtt(null)}
                  aria-label="Tutup pratinjau"
                  className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 overflow-auto bg-slate-100 p-3 flex items-center justify-center">
                <img
                  src={previewImageAtt.url}
                  alt={previewImageAtt.name}
                  className="max-w-full max-h-[75vh] object-contain rounded-lg border border-slate-200 bg-white"
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* PRINT-ONLY SURFACE (clean exact Excel-like sheet output) */}
      <div className="hidden print:block order-print-surface">
        <div
          className={
            printPaper === 'a4-2up' ? 'space-y-6' : 'space-y-0'
          }
        >
          {activePrintOrders.map((ord, idx) => (
            <div
              key={ord.id}
              style={
                printPaper === 'a4-2up'
                  ? idx > 0 && idx % 2 === 0
                    ? { pageBreakBefore: 'always', breakBefore: 'page' }
                    : undefined
                  : idx > 0
                    ? { pageBreakBefore: 'always', breakBefore: 'page' }
                    : undefined
              }
            >
              <CustomerOrderSheet
                date={ord.date}
                consumer={ord.consumer}
                leader={ord.leader}
                dispen={ord.dispen}
                packaging={ord.packaging}
                qc={ord.qc}
                delivery={ord.delivery}
                items={ord.items}
                showQtyColumn={showQtyColumn}
                minRows={minRows}
                notes={ord.notes}
                sheetImages={ord.sheetImages}
                compact={printPaper === 'a4-2up' || printPaper === 'a5'}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
