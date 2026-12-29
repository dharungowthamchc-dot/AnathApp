import { Injectable, NgZone, inject, signal } from '@angular/core';
import { normalizeSpokenCurrencyAndNumbers } from '../utils/speech-normalize';

export type SpeechLangCode = 'en-IN' | 'ta-IN';

export const SPEECH_LANGUAGES: Array<{ code: SpeechLangCode; label: string }> = [
  { code: 'en-IN', label: 'English + Tanglish' },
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

export type WakeTarget = 'expenses' | 'health';

export interface WakeWordHandlers {
  onWakeActivated: (target: WakeTarget) => void;
  onWakeInterim: (target: WakeTarget, text: string) => void;
  onWakeResult: (target: WakeTarget, transcript: string, alternatives: string[]) => void;
}

@Injectable({
  providedIn: 'root'
})
export class VoiceRecognitionService {
  private readonly ngZone = inject(NgZone);
  private recognition: SpeechRecognitionInstanceLike | null = null;
  private wakeRecognition: SpeechRecognitionInstanceLike | null = null;
  private wakeMode: 'idle' | 'waiting_wake' | 'capturing_after_wake' = 'idle';
  private wakeSilenceTimer: ReturnType<typeof setTimeout> | null = null;
  private wakeRestartTimer: ReturnType<typeof setTimeout> | null = null;
  private wakeHandoffTimer: ReturnType<typeof setTimeout> | null = null;
  private stopFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private wakeUserStopped = false;
  private wakeRetryCount = 0;
  private activeToken = 0;
  private wakeToken = 0;

  private wakeHandlers: WakeWordHandlers | null = null;
  private wakeLangGetter: () => SpeechLangCode = () => 'en-IN';

  readonly isSupported = signal<boolean>(this.detectSupport());
  readonly isListening = signal<boolean>(false);
  readonly interimTranscript = signal<string>('');
  readonly errorMessage = signal<string>('');

  readonly wakeWordEnabled = signal<boolean>(false);
  readonly wakeWordListening = signal<boolean>(false);
  readonly wakeStatusText = signal<string>('');
  readonly activeTarget = signal<WakeTarget | null>(null);

  private getConstructor(): SpeechRecognitionCtor | null {
    if (typeof window === 'undefined') return null;
    const win = window as unknown as Record<string, unknown>;
    const ctor = win['SpeechRecognition'] ?? win['webkitSpeechRecognition'];
    return typeof ctor === 'function' ? (ctor as SpeechRecognitionCtor) : null;
  }

  private detectSupport(): boolean {
    return this.getConstructor() !== null;
  }

  private clearWakeTimers(): void {
    if (this.wakeSilenceTimer !== null) {
      clearTimeout(this.wakeSilenceTimer);
      this.wakeSilenceTimer = null;
    }
    if (this.wakeRestartTimer !== null) {
      clearTimeout(this.wakeRestartTimer);
      this.wakeRestartTimer = null;
    }
    if (this.wakeHandoffTimer !== null) {
      clearTimeout(this.wakeHandoffTimer);
      this.wakeHandoffTimer = null;
    }
  }

  private clearStopFallbackTimer(): void {
    if (this.stopFallbackTimer !== null) {
      clearTimeout(this.stopFallbackTimer);
      this.stopFallbackTimer = null;
    }
  }

  private stopInstanceImmediately(instance: SpeechRecognitionInstanceLike | null): void {
    if (!instance) return;
    try {
      instance.onstart = null;
      instance.onresult = null;
      instance.onerror = null;
      instance.onend = null;
      if (typeof instance.abort === 'function') {
        instance.abort();
      } else {
        instance.stop();
      }
    } catch {
      // ignore stop/abort errors on already-ended instances
    }
  }

  setSegmentHandlers(
    handlers: WakeWordHandlers,
    langGetter: () => SpeechLangCode = () => 'en-IN'
  ): void {
    this.wakeHandlers = handlers;
    this.wakeLangGetter = langGetter;
  }

  /**
   * Starts continuous hands-free wake-word detection for "Record expense" / "Record health".
   */
  startWakeWordListener(
    handlers?: WakeWordHandlers,
    langGetter?: () => SpeechLangCode
  ): void {
    const Ctor = this.getConstructor();
    if (!Ctor) {
      this.errorMessage.set(
        'Voice wake-word requires Chrome or Edge browser with microphone access.'
      );
      return;
    }

    if (handlers) {
      this.wakeHandlers = handlers;
    }
    if (langGetter) {
      this.wakeLangGetter = langGetter;
    }
    this.wakeWordEnabled.set(true);
    this.wakeStatusText.set('Say "Record expense" or "Record health" to start mic');
    this.errorMessage.set('');

    if (!this.isListening()) {
      this.launchWakeRecognizer();
    }
  }

  /**
   * Restarts the wake recognizer immediately when the user switches speech language.
   */
  refreshWakeLanguage(): void {
    if (this.wakeWordEnabled() && !this.isListening()) {
      this.teardownWakeRecognizer();
      this.resumeWakeWordIfEnabled(200);
    }
  }

  stopWakeWordListener(): void {
    this.wakeWordEnabled.set(false);
    this.wakeRetryCount = 0;
    this.wakeStatusText.set('');
    this.teardownWakeRecognizer();
  }

  resumeWakeWordIfEnabled(delayMs = 550): void {
    if (!this.wakeWordEnabled() || !this.wakeHandlers || this.isListening()) return;
    if (this.wakeRestartTimer !== null) {
      clearTimeout(this.wakeRestartTimer);
      this.wakeRestartTimer = null;
    }
    this.wakeRestartTimer = setTimeout(() => {
      this.wakeRestartTimer = null;
      if (this.wakeWordEnabled() && !this.isListening()) {
        this.launchWakeRecognizer();
      }
    }, delayMs);
  }

  private teardownWakeRecognizer(): void {
    this.wakeToken++;
    this.wakeMode = 'idle';
    this.wakeUserStopped = false;
    this.clearWakeTimers();
    this.clearStopFallbackTimer();
    this.stopInstanceImmediately(this.wakeRecognition);
    this.wakeRecognition = null;
    this.wakeWordListening.set(false);
  }

  private launchWakeRecognizer(): void {
    const Ctor = this.getConstructor();
    if (!Ctor || !this.wakeWordEnabled() || this.isListening()) return;

    this.teardownWakeRecognizer();
    if (this.recognition) {
      this.stopInstanceImmediately(this.recognition);
      this.recognition = null;
    }

    const token = ++this.wakeToken;
    const rec = new Ctor();
    rec.lang = this.wakeLangGetter();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 5;

    this.wakeMode = 'waiting_wake';
    let wakeTarget: WakeTarget = 'expenses';
    let wakeResultIndex = -1;
    let capturedPrimary = '';
    let capturedAlternatives: string[] = [];
    let delivered = false;

    const deliverWakeCapture = () => {
      if (delivered || token !== this.wakeToken) return;
      delivered = true;
      const stoppedByUser = this.wakeUserStopped;
      this.wakeUserStopped = false;
      this.clearStopFallbackTimer();
      this.clearWakeTimers();
      this.wakeMode = 'idle';
      this.wakeRecognition = null;
      this.wakeWordListening.set(false);
      this.isListening.set(false);
      this.activeTarget.set(null);
      this.interimTranscript.set('');

      let targetToUse = wakeTarget;
      let finalText = normalizeSpokenCurrencyAndNumbers(capturedPrimary);
      const redirected = finalText ? this.detectWakeKeyword([finalText]) : null;
      if (redirected) {
        if (redirected.target !== targetToUse) {
          targetToUse = redirected.target;
          this.wakeHandlers?.onWakeActivated(targetToUse);
        }
        finalText = normalizeSpokenCurrencyAndNumbers(redirected.trailingText);
      }

      if (finalText) {
        const cleanAlts = capturedAlternatives.filter((alt) => !this.detectWakeKeyword([alt]));
        const uniqueAlts = this.dedupeCandidates([finalText, ...cleanAlts]);
        this.wakeHandlers?.onWakeResult(targetToUse, finalText, uniqueAlts);
        this.resumeWakeWordIfEnabled(650);
      } else if (!stoppedByUser && (this.wakeWordEnabled() || redirected !== null)) {
        this.scheduleDictationHandoff(targetToUse, token);
      } else {
        this.resumeWakeWordIfEnabled(500);
      }
    };

    rec.onstart = () => {
      this.ngZone.run(() => {
        if (token !== this.wakeToken) return;
        this.wakeRetryCount = 0;
        this.wakeWordListening.set(true);
        this.wakeStatusText.set('Say "Record expense" or "Record health" to open mic');
      });
    };

    rec.onresult = (event: SpeechRecognitionEventLike) => {
      this.ngZone.run(() => {
        if (delivered || token !== this.wakeToken) return;

        if (this.wakeMode === 'waiting_wake') {
          for (let i = 0; i < event.results.length; i++) {
            const res = event.results[i];
            const candidates: string[] = [];
            for (let a = 0; a < res.length; a++) {
              const t = res[a]?.transcript?.trim();
              if (t) candidates.push(t);
            }
            const match = this.detectWakeKeyword(candidates);
            if (match) {
              this.wakeMode = 'capturing_after_wake';
              wakeTarget = match.target;
              wakeResultIndex = i;
              this.wakeWordListening.set(false);
              this.isListening.set(true);
              this.activeTarget.set(wakeTarget);
              this.wakeStatusText.set(
                wakeTarget === 'expenses'
                  ? 'Recording Expense — Speak now...'
                  : 'Recording Health — Speak now...'
              );
              this.playActivationChime();
              this.wakeHandlers?.onWakeActivated(wakeTarget);
              break;
            }
          }
        }

        if (this.wakeMode === 'capturing_after_wake' && wakeResultIndex >= 0) {
          const parts: string[] = [];
          const tailAlts: string[] = [];

          const wakeRes = event.results[wakeResultIndex];
          if (wakeRes) {
            const wakeCandidates: string[] = [];
            for (let a = 0; a < wakeRes.length; a++) {
              const t = wakeRes[a]?.transcript?.trim();
              if (t) wakeCandidates.push(t);
            }
            const wakeMatch = this.detectWakeKeyword(wakeCandidates);
            if (wakeMatch?.trailingText) {
              parts.push(wakeMatch.trailingText);
            }
          }

          for (let i = wakeResultIndex + 1; i < event.results.length; i++) {
            const res = event.results[i];
            const top = res[0]?.transcript?.trim() ?? '';
            if (!top) continue;
            const prevPrefix = parts.join(' ').trim();
            parts.push(top);

            if (res.isFinal) {
              for (let a = 0; a < res.length; a++) {
                const alt = res[a]?.transcript?.trim();
                if (alt) {
                  tailAlts.push(prevPrefix ? `${prevPrefix} ${alt}` : alt);
                }
              }
            }
          }

          capturedPrimary = parts.join(' ').trim();
          if (tailAlts.length > 0) {
            capturedAlternatives = tailAlts;
          }

          if (capturedPrimary) {
            this.interimTranscript.set(capturedPrimary);
            this.wakeHandlers?.onWakeInterim(wakeTarget, capturedPrimary);
          }

          if (this.wakeSilenceTimer !== null) {
            clearTimeout(this.wakeSilenceTimer);
          }
          // Wait 1.6s after trailing words, or 2.5s if user paused right after "Record expense"
          const delay = capturedPrimary ? 1600 : 2500;
          this.wakeSilenceTimer = setTimeout(() => {
            try {
              rec.stop();
            } catch {
              this.ngZone.run(() => deliverWakeCapture());
            }
          }, delay);
        }
      });
    };

    rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
      this.ngZone.run(() => {
        if (token !== this.wakeToken) return;
        this.clearWakeTimers();
        this.wakeWordListening.set(false);
        this.wakeRecognition = null;

        if (this.wakeMode === 'capturing_after_wake') {
          deliverWakeCapture();
          return;
        }

        this.wakeMode = 'idle';

        if (
          event.error === 'not-allowed' ||
          event.error === 'service-not-allowed' ||
          (event.error === 'audio-capture' && this.wakeRetryCount >= 2)
        ) {
          this.wakeWordEnabled.set(false);
          this.wakeStatusText.set('');
          this.errorMessage.set(this.mapErrorMessage(event.error));
          return;
        }

        if (this.wakeWordEnabled() && !this.isListening()) {
          if (event.error === 'audio-capture' || event.error === 'network') {
            this.wakeRetryCount++;
          }
          const delay = event.error === 'aborted' || event.error === 'audio-capture' ? 750 : 500;
          this.resumeWakeWordIfEnabled(delay);
        }
      });
    };

    rec.onend = () => {
      this.ngZone.run(() => {
        if (token !== this.wakeToken) return;
        this.wakeWordListening.set(false);
        this.wakeRecognition = null;

        if (this.wakeMode === 'capturing_after_wake') {
          deliverWakeCapture();
          return;
        }

        this.wakeMode = 'idle';
        if (this.wakeWordEnabled() && !this.isListening()) {
          this.resumeWakeWordIfEnabled(450);
        }
      });
    };

    this.wakeRecognition = rec;
    try {
      rec.start();
    } catch {
      this.wakeMode = 'idle';
      this.wakeWordListening.set(false);
      this.wakeRecognition = null;
      if (this.wakeWordEnabled() && !this.isListening() && this.wakeRetryCount < 5) {
        const retryDelay = 550 + this.wakeRetryCount * 350;
        this.wakeRetryCount++;
        this.resumeWakeWordIfEnabled(retryDelay);
      } else if (this.wakeWordEnabled()) {
        this.wakeWordEnabled.set(false);
        this.wakeStatusText.set('');
        this.errorMessage.set(
          'Auto-Mic could not restart in this browser. Click "Enable Record expense Auto-Mic" to resume.'
        );
      }
    }
  }

  detectWakeKeyword(candidates: string[]): { target: WakeTarget; trailingText: string } | null {
    const expensePatterns = [
      /\b(?:record|rec)\s+(?:my\s+|an?\s+|daily\s+)?(?:expenses?|exp)\b(.*)$/i,
      /\bstart\s+(?:recording\s+)?(?:daily\s+)?(?:expenses?|exp)\b(.*)$/i,
      /\b(?:go\s+to|open|switch\s+to)\s+(?:the\s+)?(?:daily\s+)?(?:expenses?|exp)(?:\s+tab)?\b(.*)$/i,
      /(?:ரிக்கார்ட்|ரெக்கார்ட்|ரிக்கார்டு|கோ\s*டு)\s*(?:டெய்லி\s*)?(?:எக்ஸ்பென்ஸ்|எக்ஸ்பென்ஸஸ்)(.*)$/u,
      /செலவு\s*(?:பதிவு|ரெக்கார்ட்)(.*)$/u
    ];

    const healthPatterns = [
      /\b(?:record|rec)\s+(?:my\s+|daily\s+)?(?:health(?:\s+logs?)?|healths|healt|held|help|wealth)\b(.*)$/i,
      /\bstart\s+(?:recording\s+)?(?:daily\s+)?health(?:\s+logs?)?\b(.*)$/i,
      /\b(?:go\s+to|open|switch\s+to)\s+(?:the\s+)?health(?:\s+tab|\s+logs?)?\b(.*)$/i,
      /\bhealth\s+record\b(.*)$/i,
      /(?:ரிக்கார்ட்|ரெக்கார்ட்|ரிக்கார்டு|கோ\s*டு)\s*ஹெல்த்(?:\s*லாக்)?(.*)$/u,
      /ஹெல்த்\s*(?:பதிவு|ரெக்கார்ட்|லாக்)(.*)$/u
    ];

    for (const text of candidates) {
      for (const regex of healthPatterns) {
        const m = text.match(regex);
        if (m) {
          return {
            target: 'health',
            trailingText: (m[1] || '').replace(/^[,.\-:\s]+/, '').trim()
          };
        }
      }
      for (const regex of expensePatterns) {
        const m = text.match(regex);
        if (m) {
          return {
            target: 'expenses',
            trailingText: (m[1] || '').replace(/^[,.\-:\s]+/, '').trim()
          };
        }
      }
    }
    return null;
  }

  /**
   * Routes a voice command (like "Record health" while on Daily Expenses) to the target tab
   * and either saves trailing words there or opens dictation on that tab.
   */
  handleNavigationCommandIfPresent(
    transcript: string,
    alternatives: string[],
    currentTarget: WakeTarget
  ): boolean {
    const match = this.detectWakeKeyword([transcript, ...alternatives]);
    if (!match || !this.wakeHandlers) return false;

    const cleanAlts = alternatives.filter((alt) => !this.detectWakeKeyword([alt]));
    if (match.trailingText) {
      const normalizedTrail = normalizeSpokenCurrencyAndNumbers(match.trailingText);
      this.wakeHandlers.onWakeActivated(match.target);
      this.wakeHandlers.onWakeResult(
        match.target,
        normalizedTrail,
        this.dedupeCandidates([normalizedTrail, ...cleanAlts])
      );
      return true;
    }

    if (match.target !== currentTarget) {
      this.playActivationChime();
      this.wakeHandlers.onWakeActivated(match.target);
      this.scheduleDictationHandoff(match.target, this.wakeToken);
      return true;
    }
    return false;
  }

  private scheduleDictationHandoff(target: WakeTarget, tokenSnapshot: number): void {
    this.clearWakeTimers();
    this.activeTarget.set(target);
    this.isListening.set(true);
    this.wakeStatusText.set(
      target === 'expenses' ? 'Recording Expense — Speak now...' : 'Recording Health — Speak now...'
    );
    this.wakeHandoffTimer = setTimeout(() => {
      this.wakeHandoffTimer = null;
      if (tokenSnapshot !== this.wakeToken) {
        this.isListening.set(false);
        this.activeTarget.set(null);
        return;
      }
      this.startListening(
        (transcript, alts) => {
          const repeatedWake = this.detectWakeKeyword([transcript, ...alts]);
          if (repeatedWake) {
            if (repeatedWake.target !== target) {
              this.wakeHandlers?.onWakeActivated(repeatedWake.target);
            }
            if (repeatedWake.trailingText) {
              const normalized = normalizeSpokenCurrencyAndNumbers(repeatedWake.trailingText);
              const cleanAlts = alts.filter((alt) => !this.detectWakeKeyword([alt]));
              this.wakeHandlers?.onWakeResult(
                repeatedWake.target,
                normalized,
                this.dedupeCandidates([normalized, ...cleanAlts])
              );
              return;
            }
            if (repeatedWake.target !== target) {
              this.playActivationChime();
              this.wakeHandlers?.onWakeActivated(repeatedWake.target);
              this.scheduleDictationHandoff(repeatedWake.target, this.wakeToken);
            }
            return;
          }
          this.wakeHandlers?.onWakeResult(target, transcript, alts);
        },
        {
          lang: this.wakeLangGetter(),
          target,
          onInterim: (interim) => this.wakeHandlers?.onWakeInterim(target, interim)
        }
      );
    }, 120);
  }

  /**
   * Starts single-utterance dictation (`continuous = false`) for full-sentence neural rescoring
   * and maximum English & Tamil accuracy.
   */
  startListening(
    onFinalTranscript: (transcript: string, alternatives: string[]) => void,
    options?: { lang?: SpeechLangCode; target?: WakeTarget; onInterim?: (text: string) => void }
  ): void {
    const Ctor = this.getConstructor();
    if (!Ctor) {
      this.errorMessage.set(
        'Voice input is not supported in this browser. Use Chrome or Edge, or type in the box.'
      );
      return;
    }

    this.teardownWakeRecognizer();
    this.abortListening();

    const token = ++this.activeToken;
    const targetForSession = options?.target ?? null;
    const recognition = new Ctor();
    recognition.lang = options?.lang || 'en-IN';
    // Single-utterance mode enables full-sentence rescoring in Chrome for much higher accuracy
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 5;

    this.errorMessage.set('');
    this.interimTranscript.set('');
    this.activeTarget.set(targetForSession);

    const finalSegments: string[] = [];
    let lastInterim = '';
    let collectedAlternatives: string[] = [];
    let delivered = false;

    const finishCapture = () => {
      if (delivered || token !== this.activeToken) return;
      delivered = true;
      this.clearStopFallbackTimer();
      this.isListening.set(false);
      this.activeTarget.set(null);
      this.recognition = null;

      // Always retain both finalized segments and any unfinalized tail
      const rawPrimary = [...finalSegments, lastInterim.trim()].filter(Boolean).join(' ').trim();
      const primary = normalizeSpokenCurrencyAndNumbers(rawPrimary);
      const uniqueAlts = this.dedupeCandidates([primary, ...collectedAlternatives]);
      this.interimTranscript.set('');
      if (primary) {
        onFinalTranscript(primary, uniqueAlts);
      }
      this.resumeWakeWordIfEnabled(650);
    };

    recognition.onstart = () => {
      this.ngZone.run(() => {
        if (token !== this.activeToken) return;
        this.isListening.set(true);
        this.activeTarget.set(targetForSession);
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
      });
    };

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      this.ngZone.run(() => {
        if (token !== this.activeToken) return;
        this.clearStopFallbackTimer();
        this.isListening.set(false);
        this.activeTarget.set(null);
        this.recognition = null;
        if (event.error !== 'aborted') {
          this.errorMessage.set(this.mapErrorMessage(event.error));
        }
        this.resumeWakeWordIfEnabled(650);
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
      this.isListening.set(true);
    } catch {
      this.isListening.set(false);
      this.activeTarget.set(null);
      this.recognition = null;
      this.errorMessage.set('Could not start microphone. Check browser permissions or type below.');
      this.resumeWakeWordIfEnabled(800);
    }
  }

  /**
   * Stops active capture gracefully (manual or post-wake) so captured speech is delivered.
   */
  stopListening(): void {
    if (this.wakeHandoffTimer !== null) {
      this.wakeToken++;
      this.clearWakeTimers();
      this.isListening.set(false);
      this.activeTarget.set(null);
      this.interimTranscript.set('');
      this.resumeWakeWordIfEnabled(450);
      return;
    }

    if (this.wakeRecognition && this.wakeMode === 'capturing_after_wake') {
      this.wakeUserStopped = true;
      this.clearWakeTimers();
      this.clearStopFallbackTimer();
      this.isListening.set(false);
      this.activeTarget.set(null);
      this.stopFallbackTimer = setTimeout(() => {
        this.stopFallbackTimer = null;
        if (this.wakeMode === 'capturing_after_wake') {
          this.teardownWakeRecognizer();
          this.resumeWakeWordIfEnabled(450);
        }
      }, 900);
      try {
        this.wakeRecognition.stop();
      } catch {
        this.clearStopFallbackTimer();
        this.teardownWakeRecognizer();
        this.resumeWakeWordIfEnabled(450);
      }
      return;
    }

    if (this.recognition) {
      const rec = this.recognition;
      this.recognition = null;
      this.clearStopFallbackTimer();
      this.isListening.set(false);
      this.activeTarget.set(null);
      const tokenSnapshot = this.activeToken;
      this.stopFallbackTimer = setTimeout(() => {
        this.stopFallbackTimer = null;
        if (this.activeToken === tokenSnapshot && !this.isListening()) {
          this.activeToken++;
          this.stopInstanceImmediately(rec);
          this.interimTranscript.set('');
          this.resumeWakeWordIfEnabled(450);
        }
      }, 950);
      try {
        rec.stop();
      } catch {
        this.clearStopFallbackTimer();
        this.activeToken++;
        this.resumeWakeWordIfEnabled(500);
      }
      return;
    }
    this.activeToken++;
    this.isListening.set(false);
    this.activeTarget.set(null);
    this.interimTranscript.set('');
    this.resumeWakeWordIfEnabled(450);
  }

  /**
   * Cancels active dictation without firing transcript callback.
   */
  abortListening(): void {
    this.activeToken++;
    this.clearStopFallbackTimer();
    this.stopInstanceImmediately(this.recognition);
    this.recognition = null;
    if (this.wakeMode === 'capturing_after_wake' || this.wakeHandoffTimer !== null) {
      this.teardownWakeRecognizer();
    }
    this.isListening.set(false);
    this.activeTarget.set(null);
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
      const trimmed = normalizeSpokenCurrencyAndNumbers(item);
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
