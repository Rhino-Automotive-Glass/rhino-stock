"use client";

import { useEffect, useRef, useState } from "react";
import { installation } from "@/app/lib/deployment";
import { readScannedCode } from "@/app/lib/pieces/qr";
import { createScanGate } from "@/app/lib/pieces/scan-gate";
import { FRAME_INSET, isInFrame } from "@/app/lib/pieces/viewfinder";
import { ErrorMessage } from "./ErrorMessage";

const FRAME_MS = 125;
// What the gate calls any QR code that is not one of our labels. Never a piece.
const UNKNOWN_CODE = 0;
// A label of another installation (another Stock origin), whatever its number.
// Never a piece either: it is refused here, before any lookup or change.
const FOREIGN_CODE = -1;

/** The gate's id for a scanned text: a piece of this installation, or one of the two refusals. */
function toGateId(rawValue: string): number {
  const code = readScannedCode(rawValue, installation);
  return code.kind === "piece" ? code.pieceId : code.kind === "foreign" ? FOREIGN_CODE : UNKNOWN_CODE;
}

let audio: AudioContext | undefined;

// High enough for a phone's small speaker, which can hardly play a low note.
const scanned = [1500, 2250];
const saved = [1500, 2250, 3000];

/** The pitches of each sound. Up is into the rack, and the same backwards is out of it. */
const sounds = {
  scannedIn: scanned,
  savedIn: saved,
  scannedOut: [...scanned].reverse(),
  savedOut: [...saved].reverse(),
  // Low, and neither up nor down.
  alert: [320, 320],
};

/** Phones only allow sound that starts with a tap: scanning does. */
function wakeAudio() {
  // An iPhone with its ringer on silent mutes a web page, unless the page says
  // that its sound is the point. Only Safari has this.
  const { audioSession } = navigator as Navigator & { audioSession?: { type: string } };
  if (audioSession) audioSession.type = "playback";

  audio ??= new AudioContext();
  void audio.resume();
  return audio;
}

export function playSound(kind: keyof typeof sounds) {
  const audio = wakeAudio();
  const isAlert = kind === "alert";
  const seconds = isAlert ? 0.22 : 0.12;

  for (const [index, pitch] of sounds[kind].entries()) {
    const start = audio.currentTime + index * (seconds + (isAlert ? 0.06 : 0));
    const end = start + seconds;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = pitch;
    // The loudest shape there is, at almost full volume: a warehouse is noisy.
    tone.type = "square";
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(0.9, start + 0.005);
    volume.gain.setValueAtTime(0.9, end - 0.01);
    volume.gain.linearRampToValueAtTime(0, end);
    tone.connect(volume).connect(audio.destination);
    tone.start(start);
    tone.stop(end);
  }
  if (isAlert) navigator.vibrate?.([120, 80, 120]);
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
  /** While an alert or a question is open. The camera stays on, but nothing is scanned. */
  paused: boolean;
  onScan: (pieceId: number) => void;
  /**
   * A QR code that is not one of this installation's labels: `foreign` for a
   * Stock label of another installation, `unknown` for anything else.
   */
  onUnknown: (kind: "unknown" | "foreign") => void;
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

    // Phones stop the camera when they lock or another app opens. Called when
    // the page is shown again, and when the camera ends by itself. It always
    // starts again: a stopped camera can still say it is live.
    async function openCamera() {
      if (document.hidden || isOpening || isStopped) return;
      isOpening = true;
      try {
        closeCamera();
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
        });
        if (isStopped) return closeCamera();
        stream.getVideoTracks()[0].addEventListener("ended", openCamera);
        video.srcObject = stream;
        await video.play();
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
          const picture = { width: video.videoWidth, height: video.videoHeight };
          const preview = { width: video.clientWidth, height: video.clientHeight };
          const aimed: number[] = [];
          const around: number[] = [];
          for (const { rawValue, boundingBox } of codes) {
            const ids = isInFrame(boundingBox, picture, preview) ? aimed : around;
            ids.push(toGateId(rawValue));
          }
          const now = performance.now();

          // A scanned label that only moved out of the white frame did not leave.
          gate.hold(around, now);
          if (props.current.paused) gate.hold(aimed, now);
          else for (const id of gate.see(aimed, now)) {
            if (id === UNKNOWN_CODE) props.current.onUnknown("unknown");
            else if (id === FOREIGN_CODE) props.current.onUnknown("foreign");
            else props.current.onScan(id);
          }
        }
        await new Promise((resolve) => setTimeout(resolve, FRAME_MS));
      }
    }

    void openCamera();
    readFrames().catch((error) => {
      console.error("QR reader error:", error);
      if (!isStopped) setState("failed");
    });
    document.addEventListener("visibilitychange", openCamera);

    return () => {
      isStopped = true;
      document.removeEventListener("visibilitychange", openCamera);
      closeCamera();
    };
  }, [state]);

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
          if (state === "on") {
            setState("off");
            return;
          }
          wakeAudio();
          setState("on");
        }}
        className={`btn btn-md w-full ${state === "on" ? "btn-secondary" : "btn-primary"}`}
      >
        {state === "on" ? "Cancelar escaneo" : state === "failed" ? "Intentar de nuevo" : "Empezar a escanear"}
      </button>
      {state === "on" && (
        <div className="relative overflow-hidden rounded-lg bg-black aspect-[4/3] max-h-[50vh] w-full">
          <video ref={videoRef} muted playsInline className="h-full w-full object-cover" />
          <div
            style={{ inset: `${FRAME_INSET * 100}%` }}
            className="pointer-events-none absolute rounded-lg border-2 border-white/80"
          />
        </div>
      )}
    </div>
  );
}
