import { useRef, useState } from "react";
import { isUnauthorized } from "@/lib/ai/access";
import { studioErrorText } from "@/lib/studio/notes";
import { createSingleFlight } from "@/lib/ui/single-flight";

/**
 * What the studio is telling the designer and whether it is busy. One single-flight lane
 * is shared by photos, save, publish and cart, so none of them can run over another.
 */
export function useStudioStatus() {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [needSignIn, setNeedSignIn] = useState(false);
  const flight = useRef(createSingleFlight());

  /** Says what went wrong, and asks for sign-in when that was the reason. */
  function failed(error: unknown) {
    if (isUnauthorized(error)) setNeedSignIn(true);
    setNote(studioErrorText(error));
  }

  return { note, setNote, busy, setBusy, needSignIn, setNeedSignIn, flight, failed };
}

export type StudioStatus = ReturnType<typeof useStudioStatus>;
