import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { App } from './app';
import { VoiceRecognitionService } from './services/voice-recognition.service';
import { parseExpenseListLocal } from './utils/expense-parser';
import { normalizeSpokenCurrencyAndNumbers } from './utils/speech-normalize';

interface MockSpeechInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: unknown) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideHttpClient(), provideHttpClientTesting()]
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render both Daily Expenses and Health segments', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('h1')?.textContent).toContain('Daily Expense & Health Tracker');
    expect(compiled.textContent).toContain('Daily Expenses');
    expect(compiled.textContent).toContain('Health');
    expect(compiled.textContent).toContain('Record expense');
  });

  it('should default speech language to English + Tanglish (en-IN) for accurate English & Tanglish recognition', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    const app = fixture.componentInstance;
    expect(app.expensesComp?.speechLang()).toBe('en-IN');
    expect(app.healthComp?.speechLang()).toBe('en-IN');
  });

  it('should detect "record expense" and "record health" wake keywords', () => {
    const voice = TestBed.inject(VoiceRecognitionService);
    const expOnly = voice.detectWakeKeyword(['record expense']);
    expect(expOnly).toEqual({ target: 'expenses', trailingText: '' });

    const expWithTrail = voice.detectWakeKeyword(['record expense, I drank tea for 10 rs']);
    expect(expWithTrail).toEqual({
      target: 'expenses',
      trailingText: 'I drank tea for 10 rs'
    });

    const tamilWake = voice.detectWakeKeyword(['ரிக்கார்ட் எக்ஸ்பென்ஸ்']);
    expect(tamilWake).toEqual({ target: 'expenses', trailingText: '' });

    const healthWake = voice.detectWakeKeyword(['record health']);
    expect(healthWake).toEqual({ target: 'health', trailingText: '' });
  });

  it('should normalize spoken word-numbers and rupee text into clean digits', () => {
    expect(normalizeSpokenCurrencyAndNumbers('tea five rupee')).toBe('tea 5 rs');
    expect(normalizeSpokenCurrencyAndNumbers('rupees five for tea')).toBe('5 rs for tea');
    expect(normalizeSpokenCurrencyAndNumbers('five hundred rupees product and five rupee chocolate')).toBe(
      '500 rs product and 5 rs chocolate'
    );
    expect(normalizeSpokenCurrencyAndNumbers('two plates idli for forty rupees')).toBe(
      'two plates idli for 40 rs'
    );
  });

  it('should split multi-item expense phrases cleanly without mixing amounts and items', () => {
    const res1 = parseExpenseListLocal('5 rs dairy milk and chocolate for 10', '2026-12-29');
    expect(res1.ok).toBe(true);
    expect(res1.items.length).toBe(2);
    expect(res1.items[0].title).toBe('Dairy milk');
    expect(res1.items[0].amount).toBe(5);
    expect(res1.items[1].title).toBe('Chocolate');
    expect(res1.items[1].amount).toBe(10);

    const res2 = parseExpenseListLocal('10 rs chocolate and five deri milk', '2026-12-29');
    expect(res2.ok).toBe(true);
    expect(res2.items.length).toBe(2);
    expect(res2.items[0].title).toBe('Chocolate');
    expect(res2.items[0].amount).toBe(10);
    expect(res2.items[1].title).toBe('Dairy milk');
    expect(res2.items[1].amount).toBe(5);
  });

  it('should switch between Daily Expenses and Health segments', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app.activeSegment()).toBe('expenses');
    app.switchSegment('health');
    expect(app.activeSegment()).toBe('health');
  });

  it('should clear previous content in the voice input box when turning mic on', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    const app = fixture.componentInstance;
    const voice = TestBed.inject(VoiceRecognitionService);

    app.expensesComp!.voiceInputText.set('previous expense text');
    app.expensesComp!.heardAlternatives.set(['alt 1', 'alt 2']);
    app.expensesComp!.toggleVoice();
    expect(app.expensesComp!.voiceInputText()).toBe('');
    expect(app.expensesComp!.heardAlternatives()).toEqual([]);

    app.healthComp!.voiceInputText.set('previous health text');
    app.healthComp!.heardAlternatives.set(['h1', 'h2']);
    app.healthComp!.toggleVoice();
    expect(app.healthComp!.voiceInputText()).toBe('');
    expect(app.healthComp!.heardAlternatives()).toEqual([]);

    // Stopping an active mic session should keep the captured text in the box
    voice.isListening.set(true);
    app.expensesComp!.voiceInputText.set('Tea for 10 rs');
    app.expensesComp!.toggleVoice();
    expect(app.expensesComp!.voiceInputText()).toBe('Tea for 10 rs');
    expect(voice.isListening()).toBe(false);
  });
});

describe('VoiceRecognitionService wake-word re-arm lifecycle', () => {
  const originalSpeech = (window as unknown as Record<string, unknown>)['SpeechRecognition'];
  const originalWebkitSpeech = (window as unknown as Record<string, unknown>)['webkitSpeechRecognition'];
  let instances: MockSpeechInstance[] = [];
  let failNextStarts = 0;
  let throwOnStop = false;

  beforeEach(async () => {
    vi.useFakeTimers();
    instances = [];
    failNextStarts = 0;
    throwOnStop = false;

    class FakeSpeechRecognition implements MockSpeechInstance {
      lang = 'en-IN';
      continuous = false;
      interimResults = true;
      maxAlternatives = 5;
      onstart: (() => void) | null = null;
      onresult: ((event: unknown) => void) | null = null;
      onerror: ((event: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;

      constructor() {
        instances.push(this);
      }

      start(): void {
        if (failNextStarts > 0) {
          failNextStarts--;
          throw new Error('InvalidStateError');
        }
        this.onstart?.();
      }

      stop(): void {
        if (throwOnStop) {
          throw new Error('AlreadyStopped');
        }
        this.onend?.();
      }

      abort(): void {
        this.onend?.();
      }
    }

    (window as unknown as Record<string, unknown>)['SpeechRecognition'] = FakeSpeechRecognition;
    await TestBed.configureTestingModule({
      providers: [VoiceRecognitionService]
    }).compileComponents();
  });

  afterEach(() => {
    TestBed.inject(VoiceRecognitionService).stopWakeWordListener();
    (window as unknown as Record<string, unknown>)['SpeechRecognition'] = originalSpeech;
    (window as unknown as Record<string, unknown>)['webkitSpeechRecognition'] = originalWebkitSpeech;
    vi.useRealTimers();
  });

  it('should re-arm "Record expense" after closing the first wake capture via stopListening()', () => {
    const voice = TestBed.inject(VoiceRecognitionService);
    const results: string[] = [];
    let activatedCount = 0;

    voice.startWakeWordListener({
      onWakeActivated: () => {
        activatedCount++;
      },
      onWakeInterim: () => undefined,
      onWakeResult: (_target, transcript) => {
        results.push(transcript);
      }
    });

    expect(instances.length).toBe(1);
    expect(voice.wakeWordListening()).toBe(true);

    // 1st "Record expense" without trailing speech
    const firstWake = instances[0];
    firstWake.onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: { isFinal: true, length: 1, 0: { transcript: 'record expense', confidence: 0.9 } }
      }
    });
    expect(activatedCount).toBe(1);
    expect(voice.isListening()).toBe(true);

    // User immediately closes/stops the mic before speaking an item
    voice.stopListening();
    expect(voice.isListening()).toBe(false);

    // Should NOT start phantom single-utterance dictation; should cleanly re-arm wake recognizer
    vi.advanceTimersByTime(700);
    expect(voice.isListening()).toBe(false);
    expect(instances.length).toBe(2);
    expect(voice.wakeWordListening()).toBe(true);

    // 2nd "Record expense" with trailing item works
    const secondWake = instances[1];
    secondWake.onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: {
          isFinal: true,
          length: 1,
          0: { transcript: 'record expense I drank tea for 10 rs', confidence: 0.95 }
        }
      }
    });
    expect(activatedCount).toBe(2);
    vi.advanceTimersByTime(1700);
    expect(results).toEqual(['I drank tea for 10 rs']);

    // Re-arms again cleanly for a 3rd time
    vi.advanceTimersByTime(750);
    expect(instances.length).toBe(3);
    expect(voice.wakeWordListening()).toBe(true);
  });

  it('should recover wake listener even if handoff dictation throws on stop() or wake start() transiently fails', () => {
    const voice = TestBed.inject(VoiceRecognitionService);
    let activatedCount = 0;

    voice.startWakeWordListener({
      onWakeActivated: () => {
        activatedCount++;
      },
      onWakeInterim: () => undefined,
      onWakeResult: () => undefined
    });

    // 1st "Record expense" hands off to dictation after silence timeout
    instances[0].onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: { isFinal: true, length: 1, 0: { transcript: 'record expense', confidence: 0.9 } }
      }
    });
    expect(activatedCount).toBe(1);
    vi.advanceTimersByTime(2700);
    expect(instances.length).toBe(2); // single-utterance dictation started
    expect(voice.isListening()).toBe(true);

    // Simulate Chrome throwing on stop() when closing dictation AND transient start failure on 1st wake retry
    throwOnStop = true;
    failNextStarts = 1;
    voice.stopListening();
    expect(voice.isListening()).toBe(false);

    vi.advanceTimersByTime(700);
    expect(voice.wakeWordListening()).toBe(false);

    // Automatic retry kicks in and succeeds
    vi.advanceTimersByTime(800);
    expect(voice.wakeWordListening()).toBe(true);

    // 2nd "Record expense" activates cleanly
    instances[instances.length - 1].onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: { isFinal: true, length: 1, 0: { transcript: 'record expense', confidence: 0.9 } }
      }
    });
    expect(activatedCount).toBe(2);
    expect(voice.isListening()).toBe(true);
  });

  it('should switch tabs and set red recording state on "Record health" and "Record expenses"', async () => {
    await TestBed.resetTestingModule()
      .configureTestingModule({
        imports: [App],
        providers: [provideHttpClient(), provideHttpClientTesting()]
      })
      .compileComponents();

    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const app = fixture.componentInstance;
    const voice = TestBed.inject(VoiceRecognitionService);

    app.toggleWakeWordMode();
    fixture.detectChanges();
    expect(app.activeSegment()).toBe('expenses');

    // Speak "Record health" -> switches to Health tab and turns recording state red
    instances[0].onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: { isFinal: true, length: 1, 0: { transcript: 'record health', confidence: 0.95 } }
      }
    });
    fixture.detectChanges();

    expect(app.activeSegment()).toBe('health');
    expect(voice.isListening()).toBe(true);
    expect(voice.activeTarget()).toBe('health');

    const rootEl = fixture.nativeElement as HTMLElement;
    expect(rootEl.querySelector('.wake-btn')?.classList.contains('wake-recording')).toBe(true);
    const tabs = rootEl.querySelectorAll('.segment-tab');
    expect(tabs[0]?.classList.contains('recording-tab')).toBe(false);
    expect(tabs[1]?.classList.contains('recording-tab')).toBe(true);
    expect(rootEl.querySelector('.voice-mic-btn.health-mic')?.classList.contains('listening')).toBe(
      true
    );

    // Hands off to Health dictation after pause
    vi.advanceTimersByTime(2700);
    fixture.detectChanges();
    expect(voice.isListening()).toBe(true);
    expect(voice.activeTarget()).toBe('health');

    // Saying "Record expenses" during Health dictation switches back to Daily Expenses & records red there
    const activeDictation = instances[instances.length - 1];
    activeDictation.onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: { isFinal: true, length: 1, 0: { transcript: 'record expenses', confidence: 0.95 } }
      }
    });
    activeDictation.stop();
    fixture.detectChanges();
    vi.advanceTimersByTime(150);
    fixture.detectChanges();

    expect(app.activeSegment()).toBe('expenses');
    expect(voice.isListening()).toBe(true);
    expect(voice.activeTarget()).toBe('expenses');
    expect(tabs[0]?.classList.contains('recording-tab')).toBe(true);
    expect(tabs[1]?.classList.contains('recording-tab')).toBe(false);
  });
});

describe('ResizableTableDirective', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideHttpClient(), provideHttpClientTesting()]
    }).compileComponents();
  });

  it('should attach column resize handles to tables and resize columns in percentages cleanly', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();

    const rootEl = fixture.nativeElement as HTMLElement;
    const table = rootEl.querySelector('table.data-table') as HTMLTableElement;
    expect(table).toBeTruthy();
    expect(table.classList.contains('resizable-data-table')).toBe(true);

    const ths = Array.from(table.querySelectorAll('thead th')) as HTMLTableCellElement[];
    expect(ths.length).toBe(6);
    const handles = Array.from(table.querySelectorAll('.col-resize-handle')) as HTMLElement[];
    expect(handles.length).toBe(5);

    vi.spyOn(table, 'getBoundingClientRect').mockReturnValue({ width: 600 } as DOMRect);
    ths.forEach((th) => {
      vi.spyOn(th, 'getBoundingClientRect').mockReturnValue({ width: 100 } as DOMRect);
    });

    const downEvt = new MouseEvent('pointerdown', { bubbles: true, clientX: 100 });
    Object.defineProperty(downEvt, 'button', { value: 0 });
    handles[0].dispatchEvent(downEvt);

    const moveEvt = new MouseEvent('pointermove', { bubbles: true, clientX: 160 });
    document.dispatchEvent(moveEvt);
    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));

    expect(table.style.tableLayout).toBe('fixed');
    expect(parseFloat(ths[0].style.width)).toBeGreaterThan(20);
    expect(ths[0].style.width.endsWith('%')).toBe(true);
    expect(ths[1].style.width.endsWith('%')).toBe(true);

    handles[0].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(table.style.tableLayout).toBe('');
    expect(ths[0].style.width).toBe('');
  });
});
