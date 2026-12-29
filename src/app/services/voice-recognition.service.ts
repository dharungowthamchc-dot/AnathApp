import { Injectable, NgZone, inject, signal } from '@angular/core';

export type SpeechLangCode = 'ta-IN' | 'en-IN';

export const SPEECH_LANGUAGES: Array<{ code: SpeechLangCode; label: string }> = [
  { code: 'ta-IN', label: 'தமிழ் + Tanglish' },
  { code: 'en-IN', label: 'English / Tanglish' }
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

export type WakeTarget = 'expenses' | 'health';

@Injectable({
  providedIn: 'root'
})
export class VoiceRecognitionService {
  private readonly ngZone = inject(NgZone);
  private recognition: SpeechRecognitionInstanceLike | null = null;
  private wakeRecognition: SpeechRecognitionInstanceLike | null = null;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;
  private wakeRestartTimer: ReturnType<typeof setTimeout> | null = null;
  private activeToken = 0;
  private wakeToken = 0;

  private wakeCallback: ((target: WakeTarget, trailingText: string) => void) | null = null;
  private wakeLangGetter: () => SpeechLangCode = () => 'ta-IN';

  readonly isSupported = signal<boolean>(this.detectSupport());
  readonly isListening = signal<boolean>(false);
  readonly interimTranscript = signal<string>('');
  readonly errorMessage = signal<string>('');

  readonly wakeWordEnabled = signal<boolean>(false);
  readonly wakeWordListening = signal<boolean>(false);
  readonly wakeStatusText = signal<string>('');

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

  private clearWakeRestartTimer(): void {
    if (this.wakeRestartTimer !== null) {
      clearTimeout(this.wakeRestartTimer);
      this.wakeRestartTimer = null;
    }
  }

  /**
   * Starts hands-free wake-word detection for "Record expense" (and "Record health").
   * Matches English and Tamil ASR transliterations seamlessly.
   */
  startWakeWordListener(
    onWakeTrigger: (target: WakeTarget, trailingText: string) => void,
    langGetter: () => SpeechLangCode = () => 'ta-IN'
  ): void {
    const Ctor = this.getConstructor();
    if (!Ctor) {
      this.errorMessage.set(
        'Voice wake-word requires Chrome or Edge browser with microphone access.'
      );
      return;
    }

    this.wakeCallback = onWakeTrigger;
    this.wakeLangGetter = langGetter;
    this.wakeWordEnabled.set(true);
    this.wakeStatusText.set('Listening for "Record expense"...');
    this.errorMessage.set('');

    if (!this.isListening()) {
      this.launchWakeRecognizer();
    }
  }

  stopWakeWordListener(): void {
    this.wakeWordEnabled.set(false);
    this.wakeStatusText.set('');
    this.teardownWakeRecognizer();
  }

  resumeWakeWordIfEnabled(delayMs = 450): void {
    if (!this.wakeWordEnabled() || !this.wakeCallback || this.isListening()) return;
    this.clearWakeRestartTimer();
    this.wakeRestartTimer = setTimeout(() => {
      if (this.wakeWordEnabled() && !this.isListening()) {
        this.launchWakeRecognizer();
      }
    }, delayMs);
  }

  private teardownWakeRecognizer(): void {
    this.wakeToken++;
    this.clearWakeRestartTimer();
    if (this.wakeRecognition) {
      try {
        this.wakeRecognition.onstart = null;
        this.wakeRecognition.onresult = null;
        this.wakeRecognition.onerror = null;
        this.wakeRecognition.onend = null;
        this.wakeRecognition.stop();
      } catch {
        // ignore stop errors
      }
      this.wakeRecognition = null;
    }
    this.wakeWordListening.set(false);
  }

  private launchWakeRecognizer(): void {
    const Ctor = this.getConstructor();
    if (!Ctor || !this.wakeWordEnabled() || this.isListening()) return;

    this.teardownWakeRecognizer();

    const token = ++this.wakeToken;
    const rec = new Ctor();
    rec.lang = this.wakeLangGetter();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 5;

    let triggered = false;

    rec.onstart = () => {
      this.ngZone.run(() => {
        if (token !== this.wakeToken) return;
        this.wakeWordListening.set(true);
        this.wakeStatusText.set('Say "Record expense" to open mic');
      });
    };

    rec.onresult = (event: SpeechRecognitionEventLike) => {
      this.ngZone.run(() => {
        if (triggered || token !== this.wakeToken) return;

        const candidates: string[] = [];
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          for (let a = 0; a < res.length; a++) {
            const t = res[a]?.transcript?.trim();
            if (t) candidates.push(t);
          }
        }

        const match = this.detectWakeKeyword(candidates);
        if (match) {
          triggered = true;
          this.wakeStatusText.set(
            match.target === 'expenses'
              ? 'Keyword "Record expense" detected — mic ON!'
              : 'Keyword "Record health" detected — mic ON!'
          );
          this.playActivationChime();
          this.teardownWakeRecognizer();

          // Brief handoff delay so Chrome releases the audio channel cleanly before opening dictation
          setTimeout(() => {
            this.wakeCallback?.(match.target, match.trailingText);
          }, 180);
        }
      });
    };

    rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
      this.ngZone.run(() => {
        if (token !== this.wakeToken) return;
        this.wakeWordListening.set(false);
        this.wakeRecognition = null;

        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          this.wakeWordEnabled.set(false);
          this.wakeStatusText.set('');
          this.errorMessage.set(this.mapErrorMessage(event.error));
          return;
        }
        if (event.error === 'audio-capture') {
          this.wakeWordEnabled.set(false);
          this.wakeStatusText.set('');
          this.errorMessage.set(this.mapErrorMessage(event.error));
          return;
        }
        // For "no-speech" or transient errors, restart gently if still enabled
        if (this.wakeWordEnabled() && !this.isListening() && event.error !== 'aborted') {
          this.resumeWakeWordIfEnabled(500);
        }
      });
    };

    rec.onend = () => {
      this.ngZone.run(() => {
        if (token !== this.wakeToken) return;
        this.wakeWordListening.set(false);
        this.wakeRecognition = null;
        if (!triggered && this.wakeWordEnabled() && !this.isListening()) {
          this.resumeWakeWordIfEnabled(350);
        }
      });
    };

    this.wakeRecognition = rec;
    try {
      rec.start();
    } catch {
      this.wakeWordListening.set(false);
      this.wakeRecognition = null;
    }
  }

  detectWakeKeyword(candidates: string[]): { target: WakeTarget; trailingText: string } | null {
    const expensePatterns = [
      /\brecord\s+(?:my\s+|an?\s+)?expenses?\b(.*)$/i,
      /\bstart\s+(?:recording\s+)?expenses?\b(.*)$/i,
      /(?:ரிக்கார்ட்|ரெக்கார்ட்|ரிக்கார்டு)\s*(?:எக்ஸ்பென்ஸ்|எக்ஸ்பென்ஸஸ்)(.*)$/u,
      /செலவு\s*(?:பதிவு|ரெக்கார்ட்)(.*)$/u
    ];

    const healthPatterns = [
      /\brecord\s+(?:my\s+)?health\b(.*)$/i,
      /\bstart\s+(?:recording\s+)?health\b(.*)$/i,
      /(?:ரிக்கார்ட்|ரெக்கார்ட்|ரிக்கார்டு)\s*ஹெல்த்(.*)$/u
    ];

    for (const text of candidates) {
      for (const regex of expensePatterns) {
        const m = text.match(regex);
        if (m) {
          return {
            target: 'expenses',
            trailingText: (m[1] || '').replace(/^[,.\-:\s]+/, '').trim()
          };
        }
      }
      for (const regex of healthPatterns) {
        const m = text.match(regex);
        if (m) {
          return {
            target: 'health',
            trailingText: (m[1] || '').replace(/^[,.\-:\s]+/, '').trim()
          };
        }
      }
    }
    return null;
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

    // Pause wake-word listener cleanly while active dictation runs
    this.teardownWakeRecognizer();
    this.abortListening();

    const token = ++this.activeToken;
    const recognition = new Ctor();
    recognition.lang = options?.lang || 'ta-IN';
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
      this.resumeWakeWordIfEnabled(600);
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
        this.resumeWakeWordIfEnabled(600);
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
      this.resumeWakeWordIfEnabled(800);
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

  private playActivationChime(): void {
    if (typeof window === 'undefined') return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.16);
      setTimeout(() => {
        void ctx.close().catch(() => undefined);
      }, 250);
    } catch {
      // ignore audio context errors
    }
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
