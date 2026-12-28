import { Injectable, NgZone, inject, signal } from '@angular/core';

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

  startListening(
    onFinalTranscript: (transcript: string) => void,
    options?: { lang?: string; onInterim?: (text: string) => void }
  ): void {
    const Ctor = this.getConstructor();
    if (!Ctor) {
      this.errorMessage.set(
        'Voice input is not supported in this browser. Use Chrome or Edge, or type in the box.'
      );
      return;
    }

    this.stopListening();

    const token = ++this.activeToken;
    const recognition = new Ctor();
    recognition.lang = options?.lang || 'en-IN';
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    this.errorMessage.set('');
    this.interimTranscript.set('');

    let finalBuffer = '';

    recognition.onstart = () => {
      this.ngZone.run(() => {
        if (token !== this.activeToken) return;
        this.isListening.set(true);
      });
    };

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      this.ngZone.run(() => {
        if (token !== this.activeToken) return;
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res[0]?.transcript ?? '';
          if (res.isFinal) {
            finalBuffer += (finalBuffer ? ' ' : '') + text.trim();
          } else {
            interim += text;
          }
        }
        const combinedPreview = [finalBuffer, interim.trim()].filter(Boolean).join(' ');
        this.interimTranscript.set(combinedPreview);
        options?.onInterim?.(combinedPreview);
      });
    };

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      this.ngZone.run(() => {
        if (token !== this.activeToken) return;
        this.isListening.set(false);
        this.errorMessage.set(this.mapErrorMessage(event.error));
      });
    };

    recognition.onend = () => {
      this.ngZone.run(() => {
        if (token !== this.activeToken) return;
        this.isListening.set(false);
        const resultText = (finalBuffer || this.interimTranscript()).trim();
        this.interimTranscript.set('');
        if (resultText) {
          onFinalTranscript(resultText);
        }
      });
    };

    this.recognition = recognition;
    try {
      recognition.start();
    } catch {
      this.isListening.set(false);
      this.errorMessage.set('Could not start microphone. Check browser permissions or type below.');
    }
  }

  stopListening(): void {
    this.activeToken++;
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

  private mapErrorMessage(code: string): string {
    switch (code) {
      case 'not-allowed':
      case 'service-not-allowed':
        return 'Microphone permission denied. Allow microphone access or type your entry below.';
      case 'no-speech':
        return 'No speech detected. Click the mic and try speaking again, or type below.';
      case 'audio-capture':
        return 'No microphone detected on this device. You can type your entry in the box below.';
      case 'network':
        return 'Browser speech service unavailable offline/network error. Type your entry below.';
      case 'aborted':
        return '';
      default:
        return `Voice error (${code}). You can type your entry directly below.`;
    }
  }
}
