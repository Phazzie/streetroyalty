import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { copy } from "@/lib/copy";
import { compressDataUrl, frameToDataUrl, readFileAsDataUrl } from "@/lib/images";
import { useLab } from "@/lib/store";
import { REQUIRED_SLOTS, type CharacterRef, type Slot } from "@/lib/types";

const WORDS = {
  title: "Your face",
  lead: "Three photos: straight on, from the side, and a half turn. Good light, nothing over your face.",
  stay: "They stay on this phone. When you try a piece on, they go to the picture maker for that one picture.",
  openCamera: "Open the camera",
  closeCamera: "Close the camera",
  takePhoto: "Take photo",
  usePhoto: "Upload a photo",
  usePhotos: "Use these photos",
  notNow: "Not now",
  allIn: "All three are in.",
  cameraBlocked: "The camera is blocked. Upload a photo instead.",
  cameraWait: "The camera isn't ready yet. Try again.",
  notPhoto: "That file isn't a photo. Choose a picture.",
  notSaved: "The photos didn't save on this phone. Try again.",
  saving: "Saving…",
} as const;

const SLOT_NAME: Record<Slot, string> = {
  front: "Front",
  side: "Side",
  threequarter: "Half turn",
  extra: "Extra",
};

/**
 * Locks the visitor's face for try-on: three photos, by camera or upload. The photos are
 * shrunk and held here until "Use these photos". Only then are they written to the store on
 * this device, which is where try-on reads them from. "Not now" leaves nothing behind.
 */
export function FaceLock({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const titleId = useId();
  const fileId = useId();
  const saved = useLab((state) => state.refs);
  /** The photos being taken. They start from any saved ones and are only saved on "Use these photos". */
  const [refs, setRefs] = useState<CharacterRef[]>(() =>
    saved.filter((ref) => REQUIRED_SLOTS.includes(ref.id)),
  );
  const latest = useRef(refs);
  const lockIn = useLab((state) => state.lockIn);
  const status = useLab((state) => state.status);
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [live, setLive] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [slot, setSlot] = useState<Slot>(
    () => REQUIRED_SLOTS.find((id) => !refs.some((ref) => ref.id === id)) ?? "front",
  );

  useEffect(() => () => stopCamera(), []);

  useEffect(() => {
    if (!live || !videoRef.current || !streamRef.current) return;
    videoRef.current.srcObject = streamRef.current;
    void videoRef.current.play().catch(() => undefined);
  }, [live]);

  const have = (id: Slot) => refs.some((ref) => ref.id === id);
  const ready = REQUIRED_SLOTS.every(have);
  const got = REQUIRED_SLOTS.filter(have).length;
  const missing = REQUIRED_SLOTS.filter((id) => !have(id)).map((id) => SLOT_NAME[id]);
  const message = note || (status === copy.storageFull ? status : "");

  function stopCamera() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setLive(false);
  }

  async function openCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      setNote(WORDS.cameraBlocked);
      return;
    }
    try {
      streamRef.current = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user" },
        audio: false,
      });
      setLive(true);
      setNote("");
    } catch {
      setNote(WORDS.cameraBlocked);
    }
  }

  async function savePhoto(dataUrl: string, target: Slot) {
    const image = await compressDataUrl(dataUrl);
    const photo: CharacterRef = { id: target, dataUrl: image, createdAt: Date.now() };
    // Two quick photos must not drop one, so the list is built from the latest copy, not a render's.
    const after = [...latest.current.filter((ref) => ref.id !== target), photo];
    latest.current = after;
    setRefs(after);
    const next = REQUIRED_SLOTS.find((id) => !after.some((ref) => ref.id === id));
    if (next) setSlot(next);
  }

  function shoot() {
    const video = videoRef.current;
    if (!video) return;
    const frame = frameToDataUrl(video, 800, 0.72, true);
    if (!frame) {
      setNote(WORDS.cameraWait);
      return;
    }
    setNote("");
    void savePhoto(frame, slot);
  }

  async function onFile(file: File | undefined) {
    if (!file || !file.type.startsWith("image/")) {
      setNote(WORDS.notPhoto);
      return;
    }
    try {
      await savePhoto(await readFileAsDataUrl(file), slot);
      setNote("");
    } catch {
      setNote(WORDS.notPhoto);
    }
  }

  async function finish() {
    if (!ready || saving) return;
    stopCamera();
    const before = useLab.getState().refs;
    setSaving(true);
    // One write for the whole set, so a refused write can't leave half a face on the device.
    useLab.setState({
      refs: [...before.filter((ref) => !refs.some((item) => item.id === ref.id)), ...refs],
    });
    const ok = await lockIn();
    setSaving(false);
    if (ok) {
      onDone();
      return;
    }
    // Not on the device, so the fitting room must not claim it is. Keep the photos here to retry.
    useLab.setState({ refs: before });
    if (useLab.getState().status !== copy.storageFull) setNote(WORDS.notSaved);
  }

  function cancel() {
    stopCamera();
    onCancel();
  }

  return (
    <div
      role="group"
      aria-labelledby={titleId}
      className="flex w-full max-w-md flex-col gap-3 border-2 border-ink bg-surface p-4"
    >
      <h3 id={titleId} className="font-display text-2xl leading-none uppercase">
        {WORDS.title}
      </h3>
      <p className="text-sm text-fg">{WORDS.lead}</p>

      {live ? (
        <div className="relative aspect-3/4 w-full max-w-xs self-center overflow-hidden border-2 border-ink bg-accent-deco">
          <video
            ref={videoRef}
            className="absolute inset-0 h-full w-full -scale-x-100 object-cover"
            playsInline
            muted
            autoPlay
            aria-label={`Camera, for the ${SLOT_NAME[slot].toLowerCase()} photo`}
          />
        </div>
      ) : null}

      <div className="grid grid-cols-3 gap-2">
        {REQUIRED_SLOTS.map((id) => {
          const photo = refs.find((ref) => ref.id === id);
          return (
            <button
              key={id}
              type="button"
              onClick={() => setSlot(id)}
              aria-pressed={slot === id}
              aria-label={`${SLOT_NAME[id]}, ${photo ? "photo added" : "empty"}`}
              className={cn(
                "min-w-0 overflow-hidden border-2 bg-sunk text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg focus-visible:outline-solid",
                slot === id ? "border-accent" : "border-line",
              )}
            >
              {photo ? (
                <img src={photo.dataUrl} alt="" className="aspect-square w-full object-cover" />
              ) : (
                <span className="block aspect-square bg-accent-deco" />
              )}
              <span className="block truncate px-1 py-1 text-center text-xs font-bold text-ink">
                {SLOT_NAME[id]}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap gap-2">
        {live ? (
          <>
            <Button onClick={shoot}>
              {WORDS.takePhoto}: {SLOT_NAME[slot]}
            </Button>
            <Button variant="ghost" onClick={stopCamera}>
              {WORDS.closeCamera}
            </Button>
          </>
        ) : (
          <Button variant="ghost" onClick={() => void openCamera()}>
            {WORDS.openCamera}
          </Button>
        )}
        <Button variant="ghost" onClick={() => fileRef.current?.click()}>
          {WORDS.usePhoto}
        </Button>
        <input
          id={fileId}
          ref={fileRef}
          type="file"
          accept="image/*"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="face-photo"
          className="sr-only"
          onChange={(event) => {
            void onFile(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
      </div>

      <p role="status" aria-live="polite" className="text-sm text-fg">
        {message || (ready ? WORDS.allIn : `${got} of 3. Still need ${missing.join(", ")}.`)}
      </p>
      <p className="text-sm text-muted">{WORDS.stay}</p>

      <div className="flex flex-wrap gap-2">
        <Button disabled={!ready || saving} onClick={() => void finish()}>
          {saving ? WORDS.saving : WORDS.usePhotos}
        </Button>
        <Button variant="quiet" onClick={cancel}>
          {WORDS.notNow}
        </Button>
      </div>
    </div>
  );
}
