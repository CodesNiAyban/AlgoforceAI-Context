"use client";
export type TranscriptHandler = (text: string, isFinal: boolean) => void;

interface StartOpts {
  /** BCP-47 language tag */
  lang?: string;
  /** If true, ignore all results until wake-phrase is heard. */
  waitForWake?: boolean;
  /** Custom wake phrase (string or RegExp) */
  wakePhrase?: RegExp | string;
}

class Assistant {
  private recognition: SpeechRecognition | null = null;
  private handlers = new Set<TranscriptHandler>();
  private active = false;
  private lang = "en-US";
  private waiting = false;
  private wakePhrase: RegExp = /\bhey\s+assistant\b/i;

  private createRecognition(lang: string): SpeechRecognition {
    interface SpeechRecognitionWindow extends Window {
      SpeechRecognition?: typeof SpeechRecognition;
      webkitSpeechRecognition?: typeof SpeechRecognition;
    }
    const win = window as SpeechRecognitionWindow;
    const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SR) return null as unknown as SpeechRecognition

    let rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = lang;

    rec.onresult = (evt) => {
      for (let i = evt.resultIndex; i < evt.results.length; i++) {
        const { transcript } = evt.results[i][0];
        const txt = transcript.trim();
        const final = evt.results[i].isFinal;

        if (this.waiting) {
          if (this.wakePhrase.test(txt)) {
            this.waiting = false;
          }
          continue;
        }

        this.handlers.forEach((h) => h(txt, final));
      }
    };

    rec.onspeechstart = () => {
      window.dispatchEvent(new Event("assistant-user-speech"));
    };

    rec.onend = () => {
      if (this.active) {
        // auto-restart on benign stops
        try {
          rec.start();
        } catch {}
      }
    };

    rec.onerror = (evt) => {
      switch (evt.error) {
        case "no-speech":
          return;
        case "network":
          this.dispatchError("Network issue—paused until you're back online.");
          window.addEventListener(
            "online",
            () => {
              if (this.active)
                try {
                  rec.start();
                } catch {}
            },
            { once: true },
          );
          return;
        case "language-not-supported":
          this.dispatchError(
            `Language "${rec.lang}" not supported, falling back to en-US.`,
          );
          rec.abort();
          this.recognition = this.createRecognition((this.lang = "en-US"));
          rec = this.recognition!;
          break;
        case "audio-capture":
        case "not-allowed":
        case "service-not-allowed":
          // mic blocked or absent
          this.dispatchError("Microphone access is blocked or unavailable.");
          this.stop();
          return;
        default:
          this.dispatchError(`Speech recognition error: ${evt.error}`);
          this.stop();
      }
    };

    return rec;
  }

  private dispatchError(message: string) {
    window.dispatchEvent(
      new CustomEvent("service-status-assistant-error", { detail: message }),
    );
  }

  start(handler: TranscriptHandler, opts: StartOpts = {}): () => void {
    const { lang = "en-US", waitForWake = false, wakePhrase } = opts;
    if (wakePhrase) {
      this.wakePhrase =
        typeof wakePhrase === "string"
          ? new RegExp(wakePhrase, "i")
          : wakePhrase;
    }

    if (!this.recognition || lang !== this.lang) {
      this.recognition?.abort();
      this.recognition = this.createRecognition((this.lang = lang));
    }

    this.waiting = waitForWake;
    this.handlers.add(handler);

    if (!this.active) {
      this.active = true;
      // ask for permission first; if denied, we do nothing and will re-ask on next load
      navigator.permissions
        .query({ name: "microphone" as PermissionName })
        .then((status) => {
          if (status.state === "granted") {
            this.recognition!.start();
          } else {
            // prompt the user
            navigator.mediaDevices
              .getUserMedia({
                audio: {
                  echoCancellation: true,
                  noiseSuppression: true,
                  autoGainControl: true,
                },
              })
              .then(() => this.recognition!.start())
              .catch(() => {
                console.warn(
                  "User denied mic access; recognition will remain inactive.",
                );
              });
          }
        })
        .catch(() => {
          // fallback if Permissions API isn't supported
          navigator.mediaDevices
            .getUserMedia({
              audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              },
            })
            .then(() => this.recognition!.start())
            .catch(() => {
              console.warn(
                "User denied mic access; recognition will remain inactive.",
              );
            });
        });
    }

    // disposer
    return () => {
      this.handlers.delete(handler);
      if (this.handlers.size === 0) this.stop();
    };
  }

  stop(): void {
    this.active = false;
    this.waiting = false;
    this.handlers.clear();
    this.recognition?.stop();
  }

  /** Temporarily halt speech recognition without clearing handlers. */
  stopRecognition() {
    this.recognition?.stop();
  }

  /** Resume speech recognition if it was active. */
  startRecognition() {
    if (this.active && this.recognition) {
      try {
        this.recognition.start();
      } catch {}
    }
  }
}

const assistant = new Assistant();
export default assistant;
