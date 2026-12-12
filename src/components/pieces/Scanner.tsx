"use client";

import { useEffect, useRef, useState } from "react";
import { parseScannedPiece } from "@/app/lib/pieces/labels";
import { createScanGate } from "@/app/lib/pieces/scan-gate";
import { ErrorMessage } from "./ErrorMessage";

const FRAME_MS = 125;
// What the gate calls any QR code that is not one of our labels. Never a piece.
const UNKNOWN_CODE = 0;

let audio: AudioContext | undefined;

/** A short high note when a piece is saved, two low ones for an alert. */
export function playSound(kind: "ok" | "alert") {
  // Phones only allow sound that starts with a tap: scanning does.
  audio ??= new AudioContext();
  void audio.resume();

  for (const [delay, pitch] of kind === "ok" ? [[0, 1200]] : [[0, 320], [0.25, 240]]) {
    const start = audio.currentTime + delay;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = pitch;
    tone.type = kind === "ok" ? "sine" : "square";
    volume.gain.setValueAtTime(0.3, start);
    volume.gain.exponentialRampToValueAtTime(0.001, start + 0.2);
    tone.connect(volume).connect(audio.destination);
    tone.start(start);
    tone.stop(start + 0.2);
  }
  if (kind === "alert") navigator.vibrate?.([120, 80, 120]);
}

/** The browser's own detector is missing on iPhones, so every phone uses this one. */
async function loadDetector() {
  const { BarcodeDetector, ZXING_WASM_VERSION, prepareZXingModule, purgeZXingModule } = await import(
    "barcode-detector/ponyfill"
  );
  try {
    await prepareZXingModule({
      overrides: {
        locateFile: (path: string, prefix: string) =>
          path.endsWith(".wasm") ? `/zxing_reader.wasm?v=${ZXING_WASM_VERSION}` : prefix + path,
      },
      fireImmediately: true,
    });
  } catch (error) {
    purgeZXingModule(); // or the next try gets the same failure back
    throw error;
  }
  return new BarcodeDetector({ formats: ["qr_code"] });
}

interface ScannerProps {
  /** While an alert is open. The camera stays on, but nothing is scanned. */
  paused: boolean;
  onScan: (pieceId: number) => void;
  /** A QR code that is not one of our labels. */
  onUnknown: () => void;
}

export function Scanner({ paused, onScan, onUnknown }: ScannerProps) {
  const [state, setState] = useState<"off" | "on" | "failed">("off");
  const videoRef = useRef<HTMLVideoElement>(null);

  const props = useRef({ paused, onScan, onUnknown });
  useEffect(() => {
    props.current = { paused, onScan, onUnknown };
  });

  useEffect(() => {
    if (state !== "on") return;

    const video = videoRef.current!;
    const gate = createScanGate();
    let stream: MediaStream | undefined;
    let isOpening = false;
    let isStopped = false;

    const closeCamera = () => stream?.getTracks().forEach((track) => track.stop());

    async function openCamera() {
      const next = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      closeCamera();
      stream = next;
      if (isStopped) return closeCamera();
      next.getVideoTracks()[0].addEventListener("ended", ensureCamera);
      video.srcObject = next;
      await video.play();
    }

    // Phones stop the camera when they lock or another app opens. Called when
    // the page is shown again, and when the camera ends by itself.
    async function ensureCamera() {
      if (document.hidden || isOpening || isStopped) return;
      isOpening = true;
      try {
        if (stream?.getVideoTracks()[0].readyState !== "live") await openCamera();
        else if (video.paused) await video.play();
      } catch (error) {
        console.error("Camera error:", error);
        if (!isStopped) setState("failed");
      } finally {
        isOpening = false;
      }
    }

    async function readFrames() {
      const detector = await loadDetector();
      while (!isStopped) {
        if (!document.hidden && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
          // A frame can fail while the camera restarts; the next one will do.
          const codes = await detector.detect(video).catch(() => []);
          if (isStopped) return;
          const ids = codes.map(({ rawValue }) => parseScannedPiece(rawValue) ?? UNKNOWN_CODE);
          const now = performance.now();

          if (props.current.paused) gate.hold(ids, now);
          else for (const id of gate.see(ids, now)) {
            if (id === UNKNOWN_CODE) props.current.onUnknown();
            else props.current.onScan(id);
          }
        }
        await new Promise((resolve) => setTimeout(resolve, FRAME_MS));
      }
    }

    void ensureCamera();
    readFrames().catch((error) => {
      console.error("QR reader error:", error);
      if (!isStopped) setState("failed");
    });
    document.addEventListener("visibilitychange", ensureCamera);

    return () => {
      isStopped = true;
      document.removeEventListener("visibilitychange", ensureCamera);
      closeCamera();
    };
  }, [state]);

  if (state === "on") {
    return (
      <div className="relative overflow-hidden rounded-lg bg-black aspect-[4/3] max-h-[50vh] w-full">
        <video ref={videoRef} muted playsInline className="h-full w-full object-cover" />
        <div className="pointer-events-none absolute inset-[18%] rounded-lg border-2 border-white/80" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {state === "failed" && (
        <ErrorMessage>
          No se pudo usar la cámara
          <span className="mt-1 block text-sm font-normal">
            Permite el acceso a la cámara para este sitio en los ajustes del navegador y vuelve a intentar. Mientras
            tanto puedes escribir el número de la etiqueta.
          </span>
        </ErrorMessage>
      )}
      <button
        type="button"
        onClick={() => {
          audio ??= new AudioContext();
          void audio.resume();
          setState("on");
        }}
        className="btn btn-primary btn-md w-full"
      >
        {state === "failed" ? "Intentar de nuevo" : "Empezar a escanear"}
      </button>
    </div>
  );
}
