import { CommonModule } from '@angular/common';
import {
  Component,
  EventEmitter,
  OnInit,
  Output,
  computed,
  inject,
  signal
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  HEALTH_CATEGORIES,
  HealthLogItem,
  HealthResponse,
  MEAL_TYPES,
  PeriodType
} from '../../models/tracker.models';
import { TrackerApiService } from '../../services/tracker-api.service';
import {
  SPEECH_LANGUAGES,
  SpeechLangCode,
  VoiceRecognitionService
} from '../../services/voice-recognition.service';
import { ResizableTableDirective } from '../../directives/resizable-table.directive';
import { formatReadableDate, getLocalToday, shiftLocalDate } from '../../utils/date-format';

@Component({
  selector: 'app-health-tracker',
  standalone: true,
  imports: [CommonModule, FormsModule, ResizableTableDirective],
  templateUrl: './health-tracker.component.html',
  styleUrl: './health-tracker.component.scss'
})
export class HealthTrackerComponent implements OnInit {
  private readonly api = inject(TrackerApiService);
  readonly voice = inject(VoiceRecognitionService);

  @Output() summaryUpdated = new EventEmitter<{ dayCount: number }>();

  readonly categories = HEALTH_CATEGORIES;
  readonly mealTypes = MEAL_TYPES;
  readonly speechLanguages = SPEECH_LANGUAGES;
  readonly samplePhrasesEn = [
    'I eaten fish today',
    'Iniku meen sapten',
    'Had 2 boiled eggs for breakfast',
    'Walked 30 minutes today'
  ];
  readonly samplePhrasesTa = [
    'நான் இன்னைக்கு மீன் சாப்பிட்டேன்',
    'Iniku meen sapten',
    'காலையில் 2 இட்லி சாப்பிட்டேன்',
    '3 லிட்டர் தண்ணி குடிச்சேன்'
  ];

  readonly period = signal<PeriodType>('day');
  readonly selectedDate = signal<string>(getLocalToday());
  readonly categoryFilter = signal<string>('All');
  readonly searchQuery = signal<string>('');

  readonly speechLang = signal<SpeechLangCode>(this.loadSavedSpeechLang());
  readonly voiceInputText = signal<string>('');
  readonly heardAlternatives = signal<string[]>([]);
  readonly autoSaveVoice = signal<boolean>(true);
  readonly showManualForm = signal<boolean>(false);
  readonly loading = signal<boolean>(false);
  readonly saving = signal<boolean>(false);
  readonly lastSavedItem = signal<HealthLogItem | null>(null);
  readonly statusMessage = signal<{
    type: 'success' | 'error' | 'info';
    text: string;
    canUndo?: boolean;
    canFix?: boolean;
  } | null>(null);

  readonly data = signal<HealthResponse | null>(null);
  readonly editingId = signal<number | null>(null);

  // Manual / Review / Edit form fields
  readonly formTitle = signal<string>('');
  readonly formCategory = signal<string>('Meal');
  readonly formMealType = signal<string>('General');
  readonly formQuantity = signal<string>('');
  readonly formDate = signal<string>(getLocalToday());
  readonly formNotes = signal<string>('');
  readonly formRawTranscript = signal<string>('');
  readonly formInputMethod = signal<'voice' | 'manual'>('manual');

  readonly activeSamplePhrases = computed(() =>
    this.speechLang() === 'ta-IN' ? this.samplePhrasesTa : this.samplePhrasesEn
  );
  readonly items = computed(() => this.data()?.items ?? []);

  ngOnInit(): void {
    void this.loadHealthLogs();
  }

  async loadHealthLogs(): Promise<void> {
    this.loading.set(true);
    try {
      const response = await this.api.getHealthLogs({
        period: this.period(),
        date: this.selectedDate(),
        category: this.categoryFilter(),
        search: this.searchQuery()
      });
      this.data.set(response);
      this.summaryUpdated.emit({ dayCount: response.summary.day.count });
    } catch {
      this.statusMessage.set({
        type: 'error',
        text: 'Could not reach the Node.js API server. Check your backend connection.'
      });
    } finally {
      this.loading.set(false);
    }
  }

  setPeriod(p: PeriodType): void {
    this.period.set(p);
    void this.loadHealthLogs();
  }

  onDateChange(newDate: string): void {
    if (!newDate) return;
    this.selectedDate.set(newDate);
    this.formDate.set(newDate);
    void this.loadHealthLogs();
  }

  stepDate(direction: -1 | 1): void {
    const p = this.period();
    const current = this.selectedDate();
    if (p === 'week') {
      this.onDateChange(shiftLocalDate(current, direction * 7));
    } else if (p === 'month') {
      const [y, m, d] = current.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1 + direction, Math.min(d, 28)));
      const next = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
      this.onDateChange(next);
    } else {
      this.onDateChange(shiftLocalDate(current, direction));
    }
  }

  jumpToToday(): void {
    this.onDateChange(getLocalToday());
  }

  onCategoryFilterChange(category: string): void {
    this.categoryFilter.set(category);
    void this.loadHealthLogs();
  }

  onSearchChange(query: string): void {
    this.searchQuery.set(query);
    void this.loadHealthLogs();
  }

  private loadSavedSpeechLang(): SpeechLangCode {
    if (typeof window === 'undefined') return 'en-IN';
    return window.localStorage?.getItem('anand_speech_lang') === 'ta-IN' ? 'ta-IN' : 'en-IN';
  }

  setSpeechLang(lang: SpeechLangCode): void {
    this.speechLang.set(lang);
    if (typeof window !== 'undefined') {
      window.localStorage?.setItem('anand_speech_lang', lang);
    }
    this.voice.refreshWakeLanguage();
  }

  toggleVoice(): void {
    if (this.voice.isListening()) {
      this.voice.stopListening();
      return;
    }
    this.statusMessage.set(null);
    this.heardAlternatives.set([]);
    this.voiceInputText.set('');
    this.voice.startListening(
      (transcript, alternatives) => {
        if (this.voice.handleNavigationCommandIfPresent(transcript, alternatives, 'health')) {
          return;
        }
        this.voiceInputText.set(transcript);
        this.heardAlternatives.set(alternatives);
        void this.processNaturalInput(transcript, 'voice', alternatives);
      },
      {
        lang: this.speechLang(),
        target: 'health',
        onInterim: (interim) => this.voiceInputText.set(interim)
      }
    );
  }

  showWakeActivatedNotice(): void {
    this.heardAlternatives.set([]);
    this.voiceInputText.set('');
    this.statusMessage.set({
      type: 'info',
      text: 'Heard "Record health" — microphone is ON, speak now (e.g. "I eaten fish today")!'
    });
  }

  updateWakeInterim(text: string): void {
    this.voiceInputText.set(text);
  }

  handleWakeCapturedResult(transcript: string, alternatives: string[]): void {
    this.voiceInputText.set(transcript);
    this.heardAlternatives.set(alternatives);
    void this.processNaturalInput(transcript, 'voice', alternatives);
  }

  useSamplePhrase(phrase: string): void {
    this.voiceInputText.set(phrase);
    this.heardAlternatives.set([]);
    void this.processNaturalInput(phrase, 'voice');
  }

  async selectAlternative(alt: string): Promise<void> {
    this.voiceInputText.set(alt);
    const prev = this.lastSavedItem();
    if (prev) {
      try {
        await this.api.deleteHealthLog(prev.id);
        this.lastSavedItem.set(null);
      } catch {
        // ignore if already removed
      }
    }
    await this.processNaturalInput(alt, 'voice', []);
  }

  async undoLastSaved(): Promise<void> {
    const item = this.lastSavedItem();
    if (!item) return;
    this.lastSavedItem.set(null);
    await this.deleteLog(item);
  }

  fixLastSaved(): void {
    const item = this.lastSavedItem();
    if (!item) return;
    this.startEdit(item);
    this.voiceInputText.set(item.raw_transcript || item.title);
  }

  submitQuickText(): void {
    const text = this.voiceInputText().trim();
    if (!text) return;
    void this.processNaturalInput(text, 'manual');
  }

  private async processNaturalInput(
    text: string,
    source: 'voice' | 'manual',
    alternatives: string[] = []
  ): Promise<void> {
    this.saving.set(true);
    this.statusMessage.set(null);

    try {
      if (source === 'voice' && !this.autoSaveVoice()) {
        const parsed = await this.api.parseHealth(text, this.selectedDate(), alternatives);
        this.editingId.set(null);
        this.formTitle.set(parsed.title || text);
        this.formCategory.set(parsed.category || 'Meal');
        this.formMealType.set(parsed.meal_type || 'General');
        this.formQuantity.set(parsed.quantity || '');
        this.formDate.set(parsed.entry_date || this.selectedDate());
        this.formNotes.set('');
        this.formRawTranscript.set(parsed.raw_transcript || text);
        this.formInputMethod.set(source);
        this.showManualForm.set(true);
        this.statusMessage.set({
          type: 'info',
          text: `Heard "${parsed.raw_transcript || text}". Review and click Save Health Log.`
        });
        return;
      }

      const created = await this.api.createHealthLog({
        text,
        alternatives,
        reference_date: this.selectedDate(),
        input_method: source
      });

      this.lastSavedItem.set(created);
      this.voiceInputText.set('');
      this.selectedDate.set(created.entry_date);
      await this.loadHealthLogs();
      this.statusMessage.set({
        type: 'success',
        text: `Saved "${created.title}" (${created.category}) from "${created.raw_transcript || text}" for ${formatReadableDate(created.entry_date)}.`,
        canUndo: true,
        canFix: true
      });
    } catch {
      this.statusMessage.set({
        type: 'error',
        text: 'Failed to save health entry. Please check the backend connection or use the manual form.'
      });
    } finally {
      this.saving.set(false);
    }
  }

  openManualAdd(): void {
    this.editingId.set(null);
    this.formTitle.set('');
    this.formCategory.set('Meal');
    this.formMealType.set('General');
    this.formQuantity.set('');
    this.formDate.set(this.selectedDate());
    this.formNotes.set('');
    this.formRawTranscript.set('');
    this.formInputMethod.set('manual');
    this.showManualForm.set(!this.showManualForm());
  }

  startEdit(item: HealthLogItem): void {
    this.editingId.set(item.id);
    this.formTitle.set(item.title);
    this.formCategory.set(item.category);
    this.formMealType.set(item.meal_type || 'General');
    this.formQuantity.set(item.quantity || '');
    this.formDate.set(item.entry_date);
    this.formNotes.set(item.notes || '');
    this.formRawTranscript.set(item.raw_transcript || '');
    this.formInputMethod.set(item.input_method);
    this.showManualForm.set(true);
    this.statusMessage.set(null);
  }

  cancelForm(): void {
    this.editingId.set(null);
    this.showManualForm.set(false);
  }

  async saveForm(): Promise<void> {
    const title = this.formTitle().trim();
    if (!title) {
      this.statusMessage.set({ type: 'error', text: 'Please describe what you ate or did.' });
      return;
    }

    this.saving.set(true);
    this.statusMessage.set(null);

    try {
      const editId = this.editingId();
      if (editId !== null) {
        const updated = await this.api.updateHealthLog(editId, {
          title,
          category: this.formCategory(),
          meal_type: this.formMealType(),
          quantity: this.formQuantity(),
          entry_date: this.formDate(),
          notes: this.formNotes()
        });
        this.statusMessage.set({
          type: 'success',
          text: `Updated "${updated.title}" on ${formatReadableDate(updated.entry_date)}.`
        });
      } else {
        const created = await this.api.createHealthLog({
          title,
          category: this.formCategory(),
          meal_type: this.formMealType(),
          quantity: this.formQuantity(),
          entry_date: this.formDate(),
          notes: this.formNotes(),
          raw_transcript: this.formRawTranscript(),
          input_method: this.formInputMethod()
        });
        this.selectedDate.set(created.entry_date);
        this.voiceInputText.set('');
        this.heardAlternatives.set([]);
        this.statusMessage.set({
          type: 'success',
          text: `Saved "${created.title}" on ${formatReadableDate(created.entry_date)}.`
        });
      }

      this.editingId.set(null);
      this.showManualForm.set(false);
      await this.loadHealthLogs();
    } catch {
      this.statusMessage.set({ type: 'error', text: 'Failed to save health log.' });
    } finally {
      this.saving.set(false);
    }
  }

  async deleteLog(item: HealthLogItem): Promise<void> {
    try {
      await this.api.deleteHealthLog(item.id);
      if (this.editingId() === item.id) {
        this.cancelForm();
      }
      if (this.lastSavedItem()?.id === item.id) {
        this.lastSavedItem.set(null);
      }
      await this.loadHealthLogs();
      this.statusMessage.set({
        type: 'info',
        text: `Removed "${item.title}" from ${formatReadableDate(item.entry_date)}.`
      });
    } catch {
      this.statusMessage.set({ type: 'error', text: 'Could not delete health log.' });
    }
  }

  selectDateFromHistory(dateStr: string): void {
    this.selectedDate.set(dateStr);
    this.period.set('day');
    void this.loadHealthLogs();
  }

  formatDateLabel(dateStr: string): string {
    return formatReadableDate(dateStr);
  }

  categoryBadgeClass(category: string): string {
    switch (category) {
      case 'Meal':
        return 'badge-cat-meal';
      case 'Hydration':
        return 'badge-cat-hydration';
      case 'Exercise':
        return 'badge-cat-exercise';
      case 'Wellness':
        return 'badge-cat-wellness';
      default:
        return '';
    }
  }

  periodHeading(): string {
    const s = this.data()?.summary;
    const p = this.period();
    if (p === 'day') return `Health Logs — ${formatReadableDate(this.selectedDate())}`;
    if (p === 'week') return `Week Health Logs (${s?.week.label || ''})`;
    if (p === 'month') return `Month Health Logs (${s?.month.label || ''})`;
    return 'All Saved Health Logs';
  }
}
