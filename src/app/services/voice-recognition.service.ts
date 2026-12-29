import { Injectable, NgZone, inject, signal } from '@angular/core';

export type SpeechLangCode = 'en-IN' | 'ta-IN';

export const SPEECH_LANGUAGES: Array<{ code: SpeechLangCode; label: string }> = [
  { code: 'en-IN', label: 'English' },
  { code: 'ta-IN', label: 'தமிழ் (Tamil)' }
];

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

interface SpeechRecognitionInstanceLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

@Injectable({
  providedIn: 'root'
})
export class VoiceRecognitionService {
  private readonly ngZone = inject(NgZone);
  private recognition: SpeechRecognitionInstanceLike | null = null;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;
  private activeToken = 0;

  readonly isSupported = signal<boolean>(this.detectSupport());
  readonly isListening = signal<boolean>(false);
  readonly interimTranscript = signal<string>('');
  readonly errorMessage = signal<string>('');

  private getConstructor(): SpeechRecognitionCtor | null {
    if (typeof window === 'undefined') return null;
    const win = window as unknown as Record<string, unknown>;
    const ctor = win['SpeechRecognition'] ?? win['webkitSpeechRecognition'];
    return typeof ctor === 'function' ? (ctor as SpeechRecognitionCtor) : null;
  }

  private detectSupport(): boolean {
    return this.getConstructor() !== null;
  }

  private clearSilenceTimer(): void {
    if (this.silenceTimer !== null) {
      clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
    }
  }

  startListening(
    onFinalTranscript: (transcript: string, alternatives: string[]) => void,
    options?: { lang?: SpeechLangCode; onInterim?: (text: string) => void }
  ): void {
    const Ctor = this.getConstructor();
    if (!Ctor) {
      this.errorMessage.set(
        'Voice input is not supported in this browser. Use Chrome or Edge, or type in the box.'
      );
      return;
    }

    this.abortListening();

    const token = ++this.activeToken;
    const recognition = new Ctor();
    recognition.lang = options?.lang || 'en-IN';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 5;

    this.errorMessage.set('');
    this.interimTranscript.set('');

    const finalSegments: string[] = [];
    let lastInterim = '';
    let collectedAlternatives: string[] = [];
    let delivered = false;

    const finishCapture = () => {
      if (delivered || token !== this.activeToken) return;
      delivered = true;
      this.clearSilenceTimer();
      this.isListening.set(false);
      this.recognition = null;

      const primary =
        finalSegments.length > 0 ? finalSegments.join(' ').trim() : lastInterim.trim();
      const uniqueAlts = this.dedupeCandidates([primary, ...collectedAlternatives]);
      this.interimTranscript.set('');
      if (primary) {
        onFinalTranscript(primary, uniqueAlts);
      }
    };

    recognition.onstart = () => {
      this.ngZone.run(() => {
        if (token !== this.activeToken) return;
        this.isListening.set(true);
      });
    };

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      this.ngZone.run(() => {
        if (token !== this.activeToken) return;
        finalSegments.length = 0;
        lastInterim = '';
        const currentAlts: string[] = [];

        for (let i = 0; i < event.results.length; i++) {
          const res = event.results[i];
          const topText = res[0]?.transcript?.trim() ?? '';
          if (!topText) continue;

          if (res.isFinal) {
            finalSegments.push(topText);
            for (let a = 0; a < res.length; a++) {
              const altText = res[a]?.transcript?.trim();
              if (altText) {
                const prefix = finalSegments.slice(0, -1).join(' ');
                currentAlts.push(prefix ? `${prefix} ${altText}` : altText);
              }
            }
          } else {
            lastInterim += (lastInterim ? ' ' : '') + topText;
          }
        }

        if (currentAlts.length > 0) {
          collectedAlternatives = currentAlts;
        }

        const combinedPreview = [...finalSegments, lastInterim.trim()].filter(Boolean).join(' ');
        this.interimTranscript.set(combinedPreview);
        options?.onInterim?.(combinedPreview);

        if (combinedPreview) {
          this.clearSilenceTimer();
          this.silenceTimer = setTimeout(() => {
            try {
              recognition.stop();
            } catch {
              this.ngZone.run(() => finishCapture());
            }
          }, 2200);
        }
      });
    };

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      this.ngZone.run(() => {
        if (token !== this.activeToken) return;
        this.clearSilenceTimer();
        this.isListening.set(false);
        this.recognition = null;
        if (event.error !== 'aborted') {
          this.errorMessage.set(this.mapErrorMessage(event.error));
        }
      });
    };

    recognition.onend = () => {
      this.ngZone.run(() => {
        finishCapture();
      });
    };

    this.recognition = recognition;
    try {
      recognition.start();
    } catch {
      this.clearSilenceTimer();
      this.isListening.set(false);
      this.errorMessage.set('Could not start microphone. Check browser permissions or type below.');
    }
  }

  /**
   * Stops active capture gracefully so `onend` delivers captured speech.
   */
  stopListening(): void {
    this.clearSilenceTimer();
    if (this.recognition) {
      const rec = this.recognition;
      this.recognition = null;
      try {
        rec.stop();
      } catch {
        this.activeToken++;
      }
      this.isListening.set(false);
      return;
    }
    this.activeToken++;
    this.isListening.set(false);
    this.interimTranscript.set('');
  }

  /**
   * Cancels capture without firing transcript callback (e.g., on tab switch).
   */
  abortListening(): void {
    this.activeToken++;
    this.clearSilenceTimer();
    if (this.recognition) {
      try {
        this.recognition.onstart = null;
        this.recognition.onresult = null;
        this.recognition.onerror = null;
        this.recognition.onend = null;
        this.recognition.stop();
      } catch {
        // Ignore stop errors if already stopped
      }
      this.recognition = null;
    }
    this.isListening.set(false);
    this.interimTranscript.set('');
  }

  clearError(): void {
    this.errorMessage.set('');
  }

  private dedupeCandidates(items: string[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of items) {
      const trimmed = item.replace(/\s+/g, ' ').trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(trimmed);
      }
    }
    return out;
  }

  private mapErrorMessage(code: string): string {
    switch (code) {
      case 'not-allowed':
      case 'service-not-allowed':
        return 'Microphone permission denied. Allow microphone access or type your entry below.';
      case 'no-speech':
        return 'No speech detected. Click the mic and speak clearly, or type below.';
      case 'audio-capture':
        return 'No microphone detected on this device. You can type your entry in the box below.';
      case 'language-not-supported':
        return 'Selected speech language is unavailable here. Switch language or type in Tamil/English below.';
      case 'network':
        return 'Browser speech service unavailable offline/network error. Type your entry below.';
      case 'aborted':
        return '';
      default:
        return `Voice error (${code}). You can type your entry directly below.`;
    }
  }
}
