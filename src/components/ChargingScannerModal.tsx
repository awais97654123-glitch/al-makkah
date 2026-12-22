import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, X, RefreshCw, AlertCircle, ScanLine, ZoomIn } from 'lucide-react';
import { createFrameDecoder, type ScannerMode } from '../utils/barcodeScanner';

interface ChargingScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (rawText: string) => void;
  onSwitchToPhysical: () => void;
  title?: string;
  subtitle?: string;
  scanMode?: ScannerMode;
}

interface ExtendedTrackCapabilities extends MediaTrackCapabilities {
  focusMode?: string[];
  exposureMode?: string[];
  zoom?: { min: number; max: number; step?: number };
}

const ZOOM_STEPS = [1, 1.5, 2, 3] as const;

function playScanBeep() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1180, ctx.currentTime);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 220);
  } catch {
    // Ignore audio context blocks
  }
}

export function ChargingScannerModal({
  open,
  onClose,
  onDetected,
  onSwitchToPhysical,
  title = 'Camera Barcode & Bill Scanner',
  subtitle = 'Hold a 1D Shop Barcode or printed Bill QR inside the frame',
  scanMode = 'barcode_and_qr',
}: ChargingScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number>(0);
  const detectedRef = useRef(false);
  const nativeZoomRangeRef = useRef<{ min: number; max: number } | null>(null);
  const zoomLevelRef = useRef<number>(1);
  const appliedHardwareZoomRef = useRef<number>(1);

  const [cameraError, setCameraError] = useState('');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraReady, setCameraReady] = useState(false);
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [appliedHardwareZoom, setAppliedHardwareZoom] = useState<number>(1);

  zoomLevelRef.current = zoomLevel;
  appliedHardwareZoomRef.current = appliedHardwareZoom;

  const applyTrackZoom = useCallback(async (targetZoom: number) => {
    const track = streamRef.current?.getVideoTracks()[0];
    const range = nativeZoomRangeRef.current;
    if (!track || !range) {
      setAppliedHardwareZoom(1);
      return;
    }
    const clamped = Math.max(range.min, Math.min(range.max, targetZoom));
    try {
      await track.applyConstraints({
        advanced: [{ zoom: clamped } as MediaTrackConstraintSet],
      });
      setAppliedHardwareZoom(clamped);
    } catch {
      setAppliedHardwareZoom(1);
    }
  }, []);

  const handleSelectZoom = useCallback(
    (level: number) => {
      setZoomLevel(level);
      void applyTrackZoom(level);
    },
    [applyTrackZoom]
  );

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    detectedRef.current = false;
    setCameraError('');
    setCameraReady(false);
    nativeZoomRangeRef.current = null;
    setAppliedHardwareZoom(1);

    const stopStream = () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };

    const startCamera = async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          'Camera API is not available in this browser. Connect a physical USB Barcode scanner instead.'
        );
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: facingMode },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
              frameRate: { ideal: 30 },
            },
            audio: false,
          });
        } catch {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: {
                facingMode: { ideal: facingMode },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
              audio: false,
            });
          } catch {
            stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          }
        }

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as ExtendedTrackCapabilities;
          const adv: Record<string, unknown> = {};
          if (Array.isArray(caps?.focusMode) && caps.focusMode.includes('continuous')) {
            adv.focusMode = 'continuous';
          }
          if (Array.isArray(caps?.exposureMode) && caps.exposureMode.includes('continuous')) {
            adv.exposureMode = 'continuous';
          }
          if (caps?.zoom && typeof caps.zoom.max === 'number' && caps.zoom.max > 1) {
            nativeZoomRangeRef.current = {
              min: caps.zoom.min ?? 1,
              max: caps.zoom.max,
            };
            const initialZoom = Math.max(
              nativeZoomRangeRef.current.min,
              Math.min(nativeZoomRangeRef.current.max, zoomLevelRef.current)
            );
            adv.zoom = initialZoom;
            setAppliedHardwareZoom(initialZoom);
          }
          if (Object.keys(adv).length > 0) {
            void track
              .applyConstraints({ advanced: [adv as MediaTrackConstraintSet] })
              .catch(() => {
                // Ignore unsupported advanced camera constraints
              });
          }
        }

        const video = videoRef.current;
        if (!video) return;

        video.srcObject = stream;
        video.setAttribute('playsinline', 'true');
        await video.play();
        if (cancelled) return;
        setCameraReady(true);

        const decoder = createFrameDecoder(scanMode);
        await decoder.initNative();
        if (cancelled) return;

        const scanFrame = async (ts: number) => {
          if (cancelled || detectedRef.current) return;

          const v = videoRef.current;
          const c = canvasRef.current;

          if (v && c && v.readyState >= v.HAVE_CURRENT_DATA && v.videoWidth > 0 && v.videoHeight > 0) {
            const digitalZoom = Math.max(
              1,
              zoomLevelRef.current / Math.max(1, appliedHardwareZoomRef.current)
            );
            const foundData = await decoder.decodeVideoFrame(v, c, digitalZoom, ts);

            if (foundData && !cancelled && !detectedRef.current) {
              detectedRef.current = true;
              playScanBeep();
              stopStream();
              onDetected(foundData);
              return;
            }
          }

          if (!cancelled && !detectedRef.current) {
            rafRef.current = requestAnimationFrame((nextTs) => {
              void scanFrame(nextTs);
            });
          }
        };

        rafRef.current = requestAnimationFrame((ts) => {
          void scanFrame(ts);
        });
      } catch (err) {
        if (cancelled) return;
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Camera permission was denied. Please allow camera access in browser settings or use Physical USB Barcode Scanner.'
            : 'No camera detected or camera is busy in another app. You can switch to Physical USB Barcode Scanner.';
        setCameraError(msg);
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [open, facingMode, scanMode, onDetected]);

  if (!open) return null;

  const cssDigitalScale = Math.max(1, zoomLevel / Math.max(1, appliedHardwareZoom));
  const isBarcodeOnly = scanMode === 'barcode_only';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl shadow-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50">
          <div className="flex items-center gap-2.5 min-w-0">
            <Camera className="w-4 h-4 text-blue-700 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 font-display truncate">{title}</h3>
              <p className="text-[11px] text-slate-500 truncate">{subtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
              title="Switch Camera"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Flip
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close scanner"
              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-5">
          {cameraError ? (
            <div className="p-5 bg-red-50 border border-red-200 rounded-xl text-center space-y-3">
              <AlertCircle className="w-7 h-7 text-red-600 mx-auto" />
              <p className="text-sm font-bold text-red-900">Camera Unavailable</p>
              <p className="text-xs text-red-700 leading-relaxed">{cameraError}</p>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={onSwitchToPhysical}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                >
                  <ScanLine className="w-3.5 h-3.5" />
                  Use Physical USB Scanner
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          ) : (
            <div className="relative rounded-xl overflow-hidden bg-slate-950 aspect-[4/3] sm:aspect-video w-full">
              <video
                ref={videoRef}
                autoPlay
                muted
                playsInline
                style={
                  cssDigitalScale > 1
                    ? { transform: `scale(${cssDigitalScale.toFixed(2)})` }
                    : undefined
                }
                className="absolute inset-0 w-full h-full object-cover object-center origin-center transition-transform duration-150"
              />
              <canvas ref={canvasRef} className="hidden" />

              {/* Wide Horizontal 1D Barcode Targeting Reticle with Center Laser Guide */}
              <div className="pointer-events-none absolute inset-0 z-[5] flex items-center justify-center p-6">
                <div
                  className={`${
                    isBarcodeOnly
                      ? 'w-72 sm:w-80 h-32 sm:h-36'
                      : 'w-64 sm:w-76 h-40 sm:h-44'
                  } max-w-full max-h-full border-2 border-white/80 rounded-xl shadow-[0_0_0_9999px_rgba(15,23,42,0.45)] relative flex items-center justify-center`}
                >
                  <span className="absolute -top-0.5 -left-0.5 w-6 h-6 border-t-4 border-l-4 border-emerald-400 rounded-tl-lg" />
                  <span className="absolute -top-0.5 -right-0.5 w-6 h-6 border-t-4 border-r-4 border-emerald-400 rounded-tr-lg" />
                  <span className="absolute -bottom-0.5 -left-0.5 w-6 h-6 border-b-4 border-l-4 border-emerald-400 rounded-bl-lg" />
                  <span className="absolute -bottom-0.5 -right-0.5 w-6 h-6 border-b-4 border-r-4 border-emerald-400 rounded-br-lg" />
                  <span className="w-[88%] h-[2px] bg-emerald-400/85 rounded-full" />
                </div>
              </div>

              {/* Zoom Selector */}
              <div className="absolute top-2.5 left-2.5 z-10 flex items-center gap-1 bg-slate-950/85 border border-slate-700/80 rounded-lg p-1">
                <ZoomIn className="w-3.5 h-3.5 text-slate-300 ml-1 mr-0.5 shrink-0" />
                {ZOOM_STEPS.map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => handleSelectZoom(z)}
                    className={`px-2 py-0.5 text-[11px] font-mono-num font-bold rounded cursor-pointer transition-colors ${
                      zoomLevel === z
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    {z}x
                  </button>
                ))}
              </div>

              <div className="absolute bottom-2.5 inset-x-3 z-10 text-center">
                <span className="inline-block px-3 py-1 rounded-lg bg-slate-950/80 text-[11px] font-semibold text-slate-200">
                  {isBarcodeOnly
                    ? 'Align 1D Barcode lines horizontally along the green line'
                    : 'Supports 1D Shop Barcodes & Printed Bill QR Codes'}
                </span>
              </div>

              {!cameraReady && (
                <div className="absolute inset-0 z-20 bg-slate-900/80 flex items-center justify-center">
                  <p className="text-xs font-semibold text-white">Starting HD Camera...</p>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onSwitchToPhysical}
            className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
          >
            Switch to Physical USB Scanner
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
