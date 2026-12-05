import { useEffect, useRef, useState } from 'react';
import {
  Download,
  Printer,
  Share2,
  CheckCircle2,
  ArrowLeft,
  MessageCircle,
} from 'lucide-react';
import { QRCodeCanvas } from 'qrcode.react';
import type { PublicBillPayload } from '../utils/qrBill';
import {
  buildWhatsAppWebUrl,
  renderBillToPngBlob,
  renderBillToPngDataUrl,
} from '../utils/qrBill';

interface PublicBillViewerProps {
  payload: PublicBillPayload;
  onExitToApp: () => void;
}

export function PublicBillViewer({ payload, onExitToApp }: PublicBillViewerProps) {
  const qrHostRef = useRef<HTMLDivElement | null>(null);
  const [billImgUrl, setBillImgUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const currentUrl = typeof window !== 'undefined' ? window.location.href : '';

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const qrCanvas = qrHostRef.current?.querySelector('canvas') || null;
      const dataUrl = renderBillToPngDataUrl(payload, qrCanvas);
      if (dataUrl) {
        setBillImgUrl(dataUrl);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [payload]);

  const handleDownloadImage = () => {
    if (!billImgUrl) return;
    const link = document.createElement('a');
    link.href = billImgUrl;
    link.download = `${payload.s.replace(/[^a-z0-9]+/gi, '-')}-${payload.no}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleWhatsAppImage = async () => {
    try {
      const qrCanvas = qrHostRef.current?.querySelector('canvas') || null;
      const blob = await renderBillToPngBlob(payload, qrCanvas);
      if (blob && typeof File !== 'undefined' && typeof navigator.share === 'function') {
        const file = new File(
          [blob],
          `${payload.s.replace(/[^a-z0-9]+/gi, '-')}-${payload.no}.png`,
          { type: 'image/png' }
        );
        const navWithCanShare = navigator as Navigator & {
          canShare?: (data: ShareData) => boolean;
        };
        if (!navWithCanShare.canShare || navWithCanShare.canShare({ files: [file] })) {
          await navigator.share({
            title: `${payload.s} — Bill ${payload.no}`,
            files: [file],
          });
          return;
        }
      }
      if (
        blob &&
        typeof ClipboardItem !== 'undefined' &&
        navigator.clipboard &&
        typeof navigator.clipboard.write === 'function'
      ) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      } else {
        handleDownloadImage();
      }
      window.open(buildWhatsAppWebUrl(payload.m || ''), '_blank', 'noopener,noreferrer');
    } catch {
      handleDownloadImage();
      window.open(buildWhatsAppWebUrl(payload.m || ''), '_blank', 'noopener,noreferrer');
    }
  };

  const handleShare = async () => {
    try {
      if (navigator.share) {
        await navigator.share({
          title: `${payload.s} — Bill ${payload.no}`,
          text: `${payload.s} Digital Bill (${payload.no}) for ${payload.cn}`,
          url: currentUrl,
        });
        return;
      }
      await navigator.clipboard.writeText(currentUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // User canceled share dialog
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col">
      {/* Hidden QR canvas used to embed crisp ultra-clean Version 1 QR inside the rendered PNG bill image */}
      <div ref={qrHostRef} className="hidden" aria-hidden="true">
        <QRCodeCanvas
          value={payload.no.trim().toUpperCase()}
          size={360}
          level={payload.no.trim().length <= 20 ? 'M' : 'L'}
          marginSize={2}
          bgColor="#FFFFFF"
          fgColor="#000000"
        />
      </div>

      {/* Top Action Bar */}
      <header className="no-print sticky top-0 z-20 bg-white border-b border-slate-200 px-4 py-3">
        <div className="max-w-2xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-sm sm:text-base font-extrabold text-slate-900 font-display truncate">
              {payload.s}
            </h1>
            <p className="text-xs font-mono-num text-slate-500">
              Digital Bill · {payload.no}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleWhatsAppImage()}
              disabled={!billImgUrl}
              title="Send Bill PNG Image (with QR) on WhatsApp"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              WhatsApp Image
            </button>

            <button
              type="button"
              onClick={handleDownloadImage}
              disabled={!billImgUrl}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Save Image
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print
            </button>

            <button
              type="button"
              onClick={() => void handleShare()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
            >
              {copied ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  Copied
                </>
              ) : (
                <>
                  <Share2 className="w-3.5 h-3.5" />
                  Share
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Direct Bill Image Viewport */}
      <main className="flex-1 px-3 sm:px-6 py-5 sm:py-8 flex flex-col items-center">
        <div className="w-full max-w-[560px]">
          {billImgUrl ? (
            <div className="bg-white rounded-xl shadow-md border border-slate-200 overflow-hidden">
              <img
                src={billImgUrl}
                alt={`${payload.s} Bill ${payload.no}`}
                className="w-full h-auto block select-auto"
              />
            </div>
          ) : (
            <div className="bg-white rounded-xl border border-slate-200 p-8 text-center">
              <p className="text-sm font-semibold text-slate-700">
                Preparing bill image...
              </p>
            </div>
          )}

          <div className="no-print mt-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500 px-1">
            <span>Tip: Right-click or long-press the bill image to save directly.</span>
            <button
              type="button"
              onClick={onExitToApp}
              className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Open Shop POS
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
