// File: app/components/AIAssistantWakeRedirect.tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import assistant, { TranscriptHandler } from "@/app/utils/transcript-handler";

type MicState = "granted" | "denied" | "prompt" | "unknown";

export default function AIAssistantWakeRedirect({
  wakePhrase = /\bhey\s+homer\b/i,
}: {
  wakePhrase?: RegExp | string;
}) {
  const router = useRouter();
  const pathname = usePathname();

  // 1) Track mic permission
  const [micPermission, setMicPermission] = useState<MicState>("unknown");
  useEffect(() => {
    if (!navigator.permissions?.query) {
      setMicPermission("unknown");
      return;
    }
    navigator.permissions
      .query({ name: "microphone" as PermissionName })
      .then((status) => {
        setMicPermission(status.state as MicState);
        status.onchange = () => setMicPermission(status.state as MicState);
      })
      .catch(() => setMicPermission("unknown"));
  }, []);

  // 2) Prepare your wake‐phrase regex
  const wakeRx = useRef<RegExp>(
    typeof wakePhrase === "string"
      ? new RegExp(`\\b${wakePhrase}\\b`, "i")
      : wakePhrase,
  );

  // 3) Listen for first user gesture to unlock audio
  useEffect(() => {
    const unlock = async () => {};
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  // 4) Start / stop the assistant based on mic + route
  useEffect(() => {
    // only run if:
    //  - mic is granted
    //  - we’re not already on /voice
    if (micPermission !== "granted" || pathname === "/watchdog") {
      return; // ensure existing listener is torn down
    }

    let navigating = false;
    const transcriptHandler: TranscriptHandler = (txt, isFinal) => {
      if (!isFinal) return;
      if (!wakeRx.current.test(txt)) return;

      // if user never tapped, tell them to do so
      if (document.readyState === "complete" && !document.hasFocus()) {
        window.dispatchEvent(
          new CustomEvent("service-status-assistant-error", {
            detail:
              "Please click or press a key to activate Homer before speaking.",
          }),
        );
        return;
      }

      // dispose and navigate (original)
      // dispose();
      // router.push(`/voice?initial=${encodeURIComponent(txt)}`);

      if (navigating) return; // guard against double‑fires
      navigating = true;
      dispose(); // stop recognition cleanly
      router.push(`/watchdog?initial=${encodeURIComponent(txt)}`);
    };

    // start listening
    const dispose = assistant.start(transcriptHandler, {
      lang: "en-US",
      waitForWake: false,
      wakePhrase: wakeRx.current,
    });

    // cleanup on unmount or deps change
    return () => dispose();
  }, [micPermission, pathname, router]);

  return null;
}
