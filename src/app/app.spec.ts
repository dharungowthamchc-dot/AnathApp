import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { App } from './app';
import { VoiceRecognitionService } from './services/voice-recognition.service';
import { normalizeSpokenCurrencyAndNumbers } from './utils/speech-normalize';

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

  it('should switch between Daily Expenses and Health segments', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app.activeSegment()).toBe('expenses');
    app.switchSegment('health');
    expect(app.activeSegment()).toBe('health');
  });
});
