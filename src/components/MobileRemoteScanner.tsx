import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createFrameDecoder } from '../utils/barcodeScanner';
import {
  Camera,
  RefreshCw,
  Flashlight,
  CheckCircle2,
  AlertCircle,
  Send,
  Smartphone,
  Wifi,
  WifiOff,
  ZoomIn,
  Unlink,
} from 'lucide-react';
import {
  clearPhonePairParams,
  claimRemoteScannerSession,
  getOrCreatePhoneScannerDeviceId,
  playScannerBeep,
  pushRemoteScanEvent,
  savePhonePairParams,
  type RemotePairParams,
} from '../utils/remoteScanner';
import { extractReceiptNoFromScan } from '../utils/qrBill';

interface MobileRemoteScannerProps {
  params: RemotePairParams;
  onExit: () => void;
}

interface SentScanItem {
  id: string;
  label: string;
  time: string;
}

interface ExtendedTrackCapabilities extends MediaTrackCapabilities {
  torch?: boolean;
  focusMode?: string[];
  exposureMode?: string[];
  zoom?: { min: number; max: number; step?: number };
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

const ZOOM_STEPS = [1, 1.5, 2, 3] as const;

export function MobileRemoteScanner({ params, onExit }: MobileRemoteScannerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number>(0);
  const lastCodeRef = useRef<{ value: string; at: number }>({ value: '', at: 0 });
  const sendingRef = useRef(false);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const nativeZoomRangeRef = useRef<{ min: number; max: number } | null>(null);
  const zoomLevelRef = useRef<number>(1);
  const appliedHardwareZoomRef = useRef<number>(1);

  const [connectionState, setConnectionState] = useState<
    'connecting' | 'connected' | 'reconnecting' | 'expired'
  >('connecting');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraRestartKey, setCameraRestartKey] = useState(0);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [appliedHardwareZoom, setAppliedHardwareZoom] = useState<number>(1);

  const [lastSentBanner, setLastSentBanner] = useState<string | null>(null);
  const [sendError, setSendError] = useState('');
  const [recentScans, setRecentScans] = useState<SentScanItem[]>([]);
  const [manualCode, setManualCode] = useState('');
  const [manualSending, setManualSending] = useState(false);
  const [pairClaimed, setPairClaimed] = useState(false);
  const [claimDeviceId] = useState(() => getOrCreatePhoneScannerDeviceId(params.sessionId));
  const claimedRef = useRef(false);

  zoomLevelRef.current = zoomLevel;
  appliedHardwareZoomRef.current = appliedHardwareZoom;

  // Persist pairing credentials so switching apps / reopening browser keeps the same day-long PC link
  useEffect(() => {
    savePhonePairParams(params);
  }, [params]);

  // Ping PC to establish or verify live connection
  const pingPcConnection = useCallback(
    async (silent = false) => {
      if (!silent) {
        setConnectionState((prev) => (prev === 'connected' ? 'connected' : 'connecting'));
      }
      if (!claimedRef.current) {
        const claim = await claimRemoteScannerSession(params, claimDeviceId);
        if (!claim.ok) {
          if (claim.reason === 'session_closed') {
            setConnectionState('expired');
          } else {
            setConnectionState('reconnecting');
          }
          setSendError(claim.message);
          return;
        }
        claimedRef.current = true;
        setPairClaimed(true);
      }
      const res = await pushRemoteScanEvent(params, 'connect', '', claimDeviceId);
      if (res.ok) {
        setConnectionState('connected');
        setSendError('');
      } else if (res.reason === 'session_closed') {
        setConnectionState('expired');
        claimedRef.current = false;
        setPairClaimed(false);
        setSendError(res.message);
      } else {
        setConnectionState('reconnecting');
        setSendError(res.message);
      }
    },
    [params, claimDeviceId]
  );

  // 1. Announce phone connection to PC immediately on mount
  useEffect(() => {
    void pingPcConnection(false);
  }, [pingPcConnection]);

  // 2. Keep Screen Awake while scanner is active (prevents auto-lock interrupting scanning)
  useEffect(() => {
    let active = true;

    const acquireWakeLock = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
        };
        if (!nav.wakeLock || document.visibilityState !== 'visible') return;
        const sentinel = await nav.wakeLock.request('screen');
        if (!active) {
          void sentinel.release().catch(() => {});
          return;
        }
        wakeLockRef.current = sentinel;
      } catch {
        // Ignore unsupported wakeLock browsers
      }
    };

    const releaseWakeLock = () => {
      if (wakeLockRef.current) {
        void wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
    };

    void acquireWakeLock();

    const onVisibilityForWake = () => {
      if (document.visibilityState === 'visible') {
        void acquireWakeLock();
      } else {
        releaseWakeLock();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityForWake);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibilityForWake);
      releaseWakeLock();
    };
  }, []);

  // 3. Auto-Heal Camera + PC Link whenever user returns from another mobile app, screen lock, or offline blip
  useEffect(() => {
    const resumeScanner = () => {
      if (document.visibilityState === 'hidden') return;

      // Clear any stale in-flight lock from before app was suspended
      sendingRef.current = false;

      // Check whether OS killed/muted/paused the camera track while backgrounded
      const track = streamRef.current?.getVideoTracks()[0];
      const video = videoRef.current;
      const trackDead =
        !track ||
        track.readyState !== 'live' ||
        track.muted ||
        !video ||
        video.readyState < 2;

      if (trackDead) {
        setCameraRestartKey((k) => k + 1);
      } else if (video.paused) {
        void video.play().catch(() => {
          setCameraRestartKey((k) => k + 1);
        });
      }

      // Silently re-verify PC link so first scan after returning opens instantaneously
      void pingPcConnection(true);
    };

    const handleOnline = () => {
      sendingRef.current = false;
      void pingPcConnection(false);
    };

    document.addEventListener('visibilitychange', resumeScanner);
    window.addEventListener('focus', resumeScanner);
    window.addEventListener('pageshow', resumeScanner);
    window.addEventListener('online', handleOnline);

    return () => {
      document.removeEventListener('visibilitychange', resumeScanner);
      window.removeEventListener('focus', resumeScanner);
      window.removeEventListener('pageshow', resumeScanner);
      window.removeEventListener('online', handleOnline);
    };
  }, [pingPcConnection]);

  // 4. Auto-retry every 15s while in 'reconnecting' state
  useEffect(() => {
    if (connectionState !== 'reconnecting') return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine !== false) {
        void pingPcConnection(true);
      }
    }, 15000);
    return () => window.clearInterval(id);
  }, [connectionState, pingPcConnection]);

  // Apply optical/sensor zoom whenever zoomLevel changes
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

  const handleManualReconnect = useCallback(() => {
    sendingRef.current = false;
    lastCodeRef.current = { value: '', at: 0 };
    setCameraRestartKey((k) => k + 1);
    void pingPcConnection(false);
  }, [pingPcConnection]);

  const handleUnpairExit = useCallback(() => {
    clearPhonePairParams();
    onExit();
  }, [onExit]);

  const sendCodeToPc = useCallback(
    async (rawCode: string) => {
      const cleaned = rawCode.trim();
      if (!cleaned || sendingRef.current) return;

      const now = Date.now();
      // Fast 1.4s same-code debounce (different bills scan with 0ms delay!)
      if (
        lastCodeRef.current.value === cleaned &&
        now - lastCodeRef.current.at < 1400
      ) {
        return;
      }

      lastCodeRef.current = { value: cleaned, at: now };
      sendingRef.current = true;
      setSendError('');

      const shortLabel = extractReceiptNoFromScan(cleaned) || cleaned.slice(0, 32);

      playScannerBeep(1260);
      try {
        navigator.vibrate?.(60);
      } catch {
        // Ignore unsupported vibration API
      }

      try {
        const res = await pushRemoteScanEvent(params, 'scan', cleaned, claimDeviceId);
        if (res.ok) {
          setConnectionState('connected');
          setLastSentBanner(`Opened ${shortLabel} on PC!`);
          const timeStr = new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          });
          setRecentScans((prev) =>
            [{ id: `${now}`, label: shortLabel, time: timeStr }, ...prev].slice(0, 6)
          );
          setTimeout(() => {
            setLastSentBanner((curr) => (curr === `Opened ${shortLabel} on PC!` ? null : curr));
          }, 2400);
        } else if (res.reason === 'session_closed') {
          setConnectionState('expired');
          claimedRef.current = false;
          setPairClaimed(false);
          setSendError(res.message);
        } else {
          // Transient internet blip — keep pairing intact and let user rescan immediately!
          lastCodeRef.current = { value: '', at: 0 };
          setConnectionState('reconnecting');
          setSendError(res.message);
        }
      } finally {
        sendingRef.current = false;
      }
    },
    [params, claimDeviceId]
  );

  // 5. High-Speed Long-Range Camera QR Engine (Full HD + Continuous AF + Zoom + Dual-Pass ROI & Full Frame)
  useEffect(() => {
    if (!pairClaimed) return;
    let cancelled = false;
    setCameraReady(false);
    setCameraError('');
    setTorchSupported(false);
    setTorchOn(false);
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
          'Camera access requires HTTPS or a modern mobile browser. You can still type a receipt # below to open it on your PC.'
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
          if (caps?.torch) {
            setTorchSupported(true);
          }

          const advConstraints: Record<string, unknown> = {};
          if (Array.isArray(caps?.focusMode) && caps.focusMode.includes('continuous')) {
            advConstraints.focusMode = 'continuous';
          }
          if (Array.isArray(caps?.exposureMode) && caps.exposureMode.includes('continuous')) {
            advConstraints.exposureMode = 'continuous';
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
            advConstraints.zoom = initialZoom;
            setAppliedHardwareZoom(initialZoom);
          }

          if (Object.keys(advConstraints).length > 0) {
            void track
              .applyConstraints({
                advanced: [advConstraints as MediaTrackConstraintSet],
              })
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

        // Universal 1D Barcode (Code-128, Code-39, EAN, UPC) + Bill QR Engine
        const decoder = createFrameDecoder('barcode_and_qr');
        await decoder.initNative();
        if (cancelled) return;

        const scanLoop = async (ts: number) => {
          if (cancelled) return;

          const v = videoRef.current;
          const c = canvasRef.current;

          if (
            v &&
            c &&
            v.readyState >= v.HAVE_CURRENT_DATA &&
            v.videoWidth > 0 &&
            v.videoHeight > 0 &&
            !sendingRef.current
          ) {
            const digitalZoom = Math.max(
              1,
              zoomLevelRef.current / Math.max(1, appliedHardwareZoomRef.current)
            );
            const foundText = await decoder.decodeVideoFrame(v, c, digitalZoom, ts);

            if (foundText && !cancelled) {
              void sendCodeToPc(foundText);
            }
          }

          if (!cancelled) {
            rafRef.current = requestAnimationFrame((nextTs) => {
              void scanLoop(nextTs);
            });
          }
        };

        rafRef.current = requestAnimationFrame((nextTs) => {
          void scanLoop(nextTs);
        });
      } catch (err) {
        if (cancelled) return;
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Camera permission was blocked. Please allow Camera access in your phone browser and tap Reconnect.'
            : 'Unable to open phone camera. Make sure no other app is using the camera and tap Reconnect.';
        setCameraError(msg);
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [pairClaimed, facingMode, cameraRestartKey, sendCodeToPc]);

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim() || manualSending) return;
    setManualSending(true);
    try {
      lastCodeRef.current = { value: '', at: 0 };
      await sendCodeToPc(manualCode.trim());
      setManualCode('');
    } finally {
      setManualSending(false);
    }
  };

  // Visual preview digital magnification when requested zoom exceeds native hardware zoom
  const cssDigitalScale = Math.max(1, zoomLevel / Math.max(1, appliedHardwareZoom));

  return (
    <div className="min-h-[100dvh] bg-slate-950 text-white flex flex-col">
      {/* Top Status Header */}
      <header className="px-3.5 py-3 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
            <Smartphone className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-extrabold font-display truncate">
              {params.shopName} · Scanner
            </h1>
            <div className="flex items-center gap-1.5 text-[11px]">
              {connectionState === 'connected' ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                  <span className="text-emerald-400 font-bold truncate">
                    Connected to PC — Live All Day
                  </span>
                </>
              ) : connectionState === 'connecting' ? (
                <>
                  <Wifi className="w-3 h-3 text-blue-400 shrink-0" />
                  <span className="text-blue-300 font-semibold">Connecting to PC...</span>
                </>
              ) : connectionState === 'reconnecting' ? (
                <>
                  <WifiOff className="w-3 h-3 text-amber-400 shrink-0" />
                  <span className="text-amber-300 font-bold">Reconnecting to PC...</span>
                </>
              ) : (
                <>
                  <AlertCircle className="w-3 h-3 text-red-400 shrink-0" />
                  <span className="text-red-400 font-bold">Disconnected by PC</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleManualReconnect}
            title="Refresh camera & PC link"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span className="hidden xs:inline">Reconnect</span>
          </button>
          <button
            type="button"
            onClick={handleUnpairExit}
            title="Unpair this phone from PC"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold text-red-300 bg-red-950/60 hover:bg-red-900/70 border border-red-800/80 rounded-lg cursor-pointer"
          >
            <Unlink className="w-3.5 h-3.5" />
            <span>Unpair</span>
          </button>
        </div>
      </header>

      {/* Live Camera Viewfinder */}
      <div className="flex-1 flex flex-col p-3 sm:p-4 gap-3 max-w-lg w-full mx-auto">
        {connectionState === 'expired' && (
          <div className="p-3.5 bg-red-950/85 border border-red-700 rounded-xl flex items-start gap-2.5 text-xs text-red-100 shrink-0">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Disconnected From PC</p>
              <p className="text-red-200 mt-0.5">
                {sendError ||
                  'PC clicked Disconnect. Open Scan → Mobile Phone Camera on your PC and scan the new Pairing QR.'}
              </p>
            </div>
          </div>
        )}

        {connectionState === 'reconnecting' && (
          <div className="p-3 bg-amber-950/75 border border-amber-700/80 rounded-xl flex items-center justify-between gap-2 text-xs text-amber-100 shrink-0">
            <div className="flex items-start gap-2 min-w-0">
              <WifiOff className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <p className="leading-snug">
                {sendError || 'Network paused — stays paired and reconnects automatically.'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleManualReconnect}
              className="px-2.5 py-1 text-[11px] font-bold bg-amber-400 text-slate-950 rounded-md shrink-0 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        <div className="relative w-full h-[56dvh] min-h-[340px] max-h-[540px] rounded-2xl overflow-hidden bg-black border border-slate-800 shrink-0">
          {cameraError ? (
            <div className="absolute inset-0 flex items-center justify-center p-6 text-center">
              <div className="space-y-3 max-w-xs">
                <Camera className="w-8 h-8 text-red-400 mx-auto" />
                <p className="text-sm font-bold text-white">Camera Unavailable</p>
                <p className="text-xs text-slate-300 leading-relaxed">{cameraError}</p>
                <button
                  type="button"
                  onClick={handleManualReconnect}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Restart Camera
                </button>
              </div>
            </div>
          ) : (
            <>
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

              {/* Wide Horizontal 1D Barcode & Bill QR Viewfinder Reticle */}
              <div className="pointer-events-none absolute inset-0 z-[5] flex items-center justify-center px-5 py-14">
                <div className="w-72 sm:w-80 h-44 sm:h-48 max-w-full max-h-full border-2 border-white/80 rounded-2xl shadow-[0_0_0_9999px_rgba(2,6,23,0.46)] relative flex items-center justify-center">
                  <span className="absolute -top-0.5 -left-0.5 w-7 h-7 border-t-4 border-l-4 border-emerald-400 rounded-tl-xl" />
                  <span className="absolute -top-0.5 -right-0.5 w-7 h-7 border-t-4 border-r-4 border-emerald-400 rounded-tr-xl" />
                  <span className="absolute -bottom-0.5 -left-0.5 w-7 h-7 border-b-4 border-l-4 border-emerald-400 rounded-bl-xl" />
                  <span className="absolute -bottom-0.5 -right-0.5 w-7 h-7 border-b-4 border-r-4 border-emerald-400 rounded-br-xl" />
                  <span className="w-[88%] h-[2px] bg-emerald-400/85 rounded-full" />
                </div>
              </div>

              {/* Top-Left Long-Range Zoom Selector */}
              <div className="absolute top-3 left-3 z-10 flex items-center gap-1 bg-slate-950/85 border border-slate-700/90 rounded-lg p-1">
                <ZoomIn className="w-3.5 h-3.5 text-slate-300 ml-1 mr-0.5 shrink-0" />
                {ZOOM_STEPS.map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => handleSelectZoom(z)}
                    className={`px-2 py-1 text-[11px] font-mono-num font-bold rounded-md cursor-pointer transition-colors ${
                      zoomLevel === z
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    {z}x
                  </button>
                ))}
              </div>

              {/* Top-Right Camera Controls (Flash + Flip) */}
              <div className="absolute top-3 right-3 z-10 flex items-center gap-1.5">
                {torchSupported && (
                  <button
                    type="button"
                    onClick={() => void handleToggleTorch()}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                      torchOn
                        ? 'bg-amber-400 text-slate-950 border-amber-300'
                        : 'bg-slate-900/90 text-white border-slate-700'
                    }`}
                  >
                    <Flashlight className="w-3.5 h-3.5" />
                    {torchOn ? 'On' : 'Flash'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-slate-900/90 text-white border border-slate-700 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Flip
                </button>
              </div>

              {/* Bottom Hint Inside Camera */}
              <div className="absolute bottom-3 inset-x-3 z-10 text-center">
                {lastSentBanner ? (
                  <div className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold shadow-lg">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{lastSentBanner}</span>
                  </div>
                ) : (
                  <span className="inline-block px-3 py-1 rounded-lg bg-slate-950/80 text-[11px] font-semibold text-slate-200">
                    Hold 1D Shop Barcode horizontally across green line · Also scans Bill QRs
                  </span>
                )}
              </div>

              {!cameraReady && (
                <div className="absolute inset-0 z-20 bg-slate-950/85 flex items-center justify-center">
                  <p className="text-xs font-bold text-slate-200">Starting HD Mobile Camera...</p>
                </div>
              )}
            </>
          )}
        </div>

        {/* Manual Receipt Number / Shop Barcode Fallback */}
        <form onSubmit={handleManualSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            placeholder="Type Shop Barcode (BC-...) or Bill # (POS-/CHG-/AMB-...)"
            className="flex-1 h-11 px-3.5 text-sm font-mono-num bg-slate-900 border border-slate-700 rounded-xl text-white placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
          />
          <button
            type="submit"
            disabled={manualSending || !manualCode.trim()}
            className="h-11 px-4 inline-flex items-center gap-1.5 text-xs font-extrabold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-xl cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            Send
          </button>
        </form>

        {/* Recent Scans Pushed to PC */}
        {recentScans.length > 0 && (
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-1.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Sent to PC ({recentScans.length})
            </p>
            <div className="space-y-1">
              {recentScans.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between text-xs py-1 border-b border-slate-800/80 last:border-b-0"
                >
                  <span className="font-mono-num font-bold text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {item.label}
                  </span>
                  <span className="font-mono-num text-[11px] text-slate-400">{item.time}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
