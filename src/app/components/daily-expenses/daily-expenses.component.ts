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
  EXPENSE_CATEGORIES,
  ExpenseItem,
  ExpenseResponse,
  PeriodType
} from '../../models/tracker.models';
import { TrackerApiService } from '../../services/tracker-api.service';
import {
  SPEECH_LANGUAGES,
  SpeechLangCode,
  VoiceRecognitionService
} from '../../services/voice-recognition.service';
import { ResizableTableDirective } from '../../directives/resizable-table.directive';
import { formatCurrencyINR, formatReadableDate, getLocalToday, shiftLocalDate } from '../../utils/date-format';
import { parseBestExpenseCandidateLocal } from '../../utils/expense-parser';

@Component({
  selector: 'app-daily-expenses',
  standalone: true,
  imports: [CommonModule, FormsModule, ResizableTableDirective],
  templateUrl: './daily-expenses.component.html',
  styleUrl: './daily-expenses.component.scss'
})
export class DailyExpensesComponent implements OnInit {
  private readonly api = inject(TrackerApiService);
  readonly voice = inject(VoiceRecognitionService);

  @Output() summaryUpdated = new EventEmitter<{ dayTotal: number; dayCount: number }>();

  readonly categories = EXPENSE_CATEGORIES;
  readonly speechLanguages = SPEECH_LANGUAGES;
  readonly samplePhrasesEn = [
    'I drank tea for 10 rs',
    'Tea kudichen 10 rs',
    'Auto fare 45 ruba',
    'Lunch sapten 120 rs yesterday'
  ];
  readonly samplePhrasesTa = [
    'டீ குடிச்சேன் 10 ரூபாய்',
    'Tea kudichen 10 rs',
    'ஆட்டோ 50 ரூபா',
    'நேற்று பஸ் 20 ரூபா'
  ];

  readonly period = signal<PeriodType>('day');
  readonly selectedDate = signal<string>(getLocalToday());
  readonly categoryFilter = signal<string>('All');
  readonly searchQuery = signal<string>('');
  readonly breakdownTab = signal<'day' | 'week' | 'month' | 'category'>('day');

  readonly speechLang = signal<SpeechLangCode>(this.loadSavedSpeechLang());
  readonly voiceInputText = signal<string>('');
  readonly heardAlternatives = signal<string[]>([]);
  readonly autoSaveVoice = signal<boolean>(true);
  readonly showManualForm = signal<boolean>(false);
  readonly loading = signal<boolean>(false);
  readonly saving = signal<boolean>(false);
  readonly lastSavedItem = signal<ExpenseItem | null>(null);
  readonly lastSavedBatch = signal<ExpenseItem[]>([]);
  readonly statusMessage = signal<{
    type: 'success' | 'error' | 'info';
    text: string;
    canUndo?: boolean;
    canFix?: boolean;
  } | null>(null);

  readonly data = signal<ExpenseResponse | null>(null);
  readonly editingId = signal<number | null>(null);

  // Manual / Review / Edit form fields
  readonly formTitle = signal<string>('');
  readonly formAmount = signal<string>('');
  readonly formCategory = signal<string>('Food & Drinks');
  readonly formDate = signal<string>(getLocalToday());
  readonly formNotes = signal<string>('');
  readonly formRawTranscript = signal<string>('');
  readonly formInputMethod = signal<'voice' | 'manual'>('manual');

  readonly activeSamplePhrases = computed(() =>
    this.speechLang() === 'ta-IN' ? this.samplePhrasesTa : this.samplePhrasesEn
  );
  readonly items = computed(() => this.data()?.items ?? []);
  readonly filteredTotal = computed(() =>
    this.items().reduce((sum, item) => sum + Number(item.amount || 0), 0)
  );
  readonly maxDayBreakdown = computed(() =>
    Math.max(...(this.data()?.breakdown.byDay.map((d) => d.total) ?? [0]), 1)
  );
  readonly maxWeekBreakdown = computed(() =>
    Math.max(...(this.data()?.breakdown.byWeek.map((w) => w.total) ?? [0]), 1)
  );
  readonly maxMonthBreakdown = computed(() =>
    Math.max(...(this.data()?.breakdown.byMonth.map((m) => m.total) ?? [0]), 1)
  );

  ngOnInit(): void {
    void this.loadExpenses();
  }

  async loadExpenses(): Promise<void> {
    this.loading.set(true);
    try {
      const response = await this.api.getExpenses({
        period: this.period(),
        date: this.selectedDate(),
        category: this.categoryFilter(),
        search: this.searchQuery()
      });
      this.data.set(response);
      this.summaryUpdated.emit({
        dayTotal: response.summary.day.total,
        dayCount: response.summary.day.count
      });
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
    if (p === 'day' || p === 'week' || p === 'month') {
      this.breakdownTab.set(p);
    }
    void this.loadExpenses();
  }

  onDateChange(newDate: string): void {
    if (!newDate) return;
    this.selectedDate.set(newDate);
    this.formDate.set(newDate);
    void this.loadExpenses();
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
    void this.loadExpenses();
  }

  onSearchChange(query: string): void {
    this.searchQuery.set(query);
    void this.loadExpenses();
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
        if (this.voice.handleNavigationCommandIfPresent(transcript, alternatives, 'expenses')) {
          return;
        }
        this.voiceInputText.set(transcript);
        this.heardAlternatives.set(alternatives);
        void this.processNaturalInput(transcript, 'voice', alternatives);
      },
      {
        lang: this.speechLang(),
        target: 'expenses',
        onInterim: (interim) => this.voiceInputText.set(interim)
      }
    );
  }

  showWakeActivatedNotice(): void {
    this.heardAlternatives.set([]);
    this.voiceInputText.set('');
    this.statusMessage.set({
      type: 'info',
      text: 'Heard "Record expense" — microphone is ON, speak now (e.g. "I drank tea for 10 rs")!'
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
    const batch = this.lastSavedBatch();
    const toRemove = batch.length > 0 ? batch : this.lastSavedItem() ? [this.lastSavedItem()!] : [];
    for (const prev of toRemove) {
      try {
        await this.api.deleteExpense(prev.id);
      } catch {
        // ignore if already removed
      }
    }
    this.lastSavedItem.set(null);
    this.lastSavedBatch.set([]);
    await this.processNaturalInput(alt, 'voice', []);
  }

  async undoLastSaved(): Promise<void> {
    const batch = this.lastSavedBatch();
    if (batch.length > 1) {
      this.lastSavedBatch.set([]);
      this.lastSavedItem.set(null);
      for (const item of batch) {
        try {
          await this.api.deleteExpense(item.id);
        } catch {
          // ignore
        }
      }
      await this.loadExpenses();
      this.statusMessage.set({
        type: 'info',
        text: `Undid ${batch.length} saved expenses.`
      });
      return;
    }
    const item = this.lastSavedItem();
    if (!item) return;
    this.lastSavedItem.set(null);
    this.lastSavedBatch.set([]);
    await this.deleteExpense(item);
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
      const localResult = parseBestExpenseCandidateLocal(text, alternatives, this.selectedDate());

      if (source === 'voice' && !this.autoSaveVoice()) {
        const parsed = localResult.ok
          ? localResult.primary
          : await this.api.parseExpense(text, this.selectedDate(), alternatives);
        this.prefillFormFromParsed(parsed, source);
        this.showManualForm.set(true);
        this.statusMessage.set({
          type: 'info',
          text: `Heard "${parsed.raw_transcript || text}". Review the details below or pick another heard option.`
        });
        return;
      }

      let savedList: ExpenseItem[];
      if (localResult.ok && localResult.items.length > 0) {
        savedList = [];
        for (const item of localResult.items) {
          const created = await this.api.createExpense({
            title: item.title,
            amount: item.amount ?? undefined,
            category: item.category,
            expense_date: item.expense_date,
            input_method: source,
            raw_transcript: item.raw_transcript || text
          });
          savedList.push(created);
        }
      } else {
        const created = await this.api.createExpense({
          text,
          alternatives,
          reference_date: this.selectedDate(),
          input_method: source
        });
        savedList =
          Array.isArray(created.items) && created.items.length > 0 ? created.items : [created];
      }

      this.lastSavedBatch.set(savedList);
      this.lastSavedItem.set(savedList[0]);
      this.voiceInputText.set('');
      this.selectedDate.set(savedList[0].expense_date);

      await this.loadExpenses();
      if (savedList.length > 1) {
        const summaryParts = savedList
          .map((item) => `${item.title} (${formatCurrencyINR(item.amount)})`)
          .join(', ');
        this.statusMessage.set({
          type: 'success',
          text: `Saved ${savedList.length} expenses: ${summaryParts} on ${formatReadableDate(savedList[0].expense_date)}.`,
          canUndo: true,
          canFix: false
        });
      } else {
        const single = savedList[0];
        this.statusMessage.set({
          type: 'success',
          text: `Saved ${single.title} (${formatCurrencyINR(single.amount)}) on ${formatReadableDate(single.expense_date)}.`,
          canUndo: true,
          canFix: true
        });
      }
    } catch (err: unknown) {
      const httpErr = err as { error?: { error?: string; parsed?: Record<string, unknown> } };
      const parsed = httpErr?.error?.parsed as
        | {
            title?: string;
            amount?: number | null;
            category?: string;
            expense_date?: string;
            raw_transcript?: string;
          }
        | undefined;
      if (parsed) {
        this.prefillFormFromParsed(parsed, source);
      } else {
        this.formTitle.set(text);
        this.formAmount.set('');
        this.formDate.set(this.selectedDate());
        this.formRawTranscript.set(text);
        this.formInputMethod.set(source);
      }
      this.editingId.set(null);
      this.showManualForm.set(true);
      this.statusMessage.set({
        type: 'error',
        text:
          httpErr?.error?.error ||
          `Could not auto-detect amount from "${text}". Enter the amount below and click Save.`
      });
    } finally {
      this.saving.set(false);
    }
  }

  private prefillFormFromParsed(
    parsed: {
      title?: string;
      amount?: number | null;
      category?: string;
      expense_date?: string;
      raw_transcript?: string;
    },
    source: 'voice' | 'manual'
  ): void {
    this.editingId.set(null);
    this.formTitle.set(parsed.title || '');
    this.formAmount.set(parsed.amount !== null && parsed.amount !== undefined ? String(parsed.amount) : '');
    this.formCategory.set(parsed.category || 'Food & Drinks');
    this.formDate.set(parsed.expense_date || this.selectedDate());
    this.formNotes.set('');
    this.formRawTranscript.set(parsed.raw_transcript || '');
    this.formInputMethod.set(source);
  }

  openManualAdd(): void {
    this.editingId.set(null);
    this.formTitle.set('');
    this.formAmount.set('');
    this.formCategory.set('Food & Drinks');
    this.formDate.set(this.selectedDate());
    this.formNotes.set('');
    this.formRawTranscript.set('');
    this.formInputMethod.set('manual');
    this.showManualForm.set(!this.showManualForm());
  }

  startEdit(item: ExpenseItem): void {
    this.editingId.set(item.id);
    this.formTitle.set(item.title);
    this.formAmount.set(String(item.amount));
    this.formCategory.set(item.category);
    this.formDate.set(item.expense_date);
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
    const amount = Number(this.formAmount());
    if (!title) {
      this.statusMessage.set({ type: 'error', text: 'Please enter an expense item name.' });
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      this.statusMessage.set({ type: 'error', text: 'Please enter a valid positive amount.' });
      return;
    }

    this.saving.set(true);
    this.statusMessage.set(null);

    try {
      const editId = this.editingId();
      if (editId !== null) {
        const updated = await this.api.updateExpense(editId, {
          title,
          amount,
          category: this.formCategory(),
          expense_date: this.formDate(),
          notes: this.formNotes()
        });
        this.statusMessage.set({
          type: 'success',
          text: `Updated ${updated.title} (${formatCurrencyINR(updated.amount)}).`
        });
      } else {
        const created = await this.api.createExpense({
          title,
          amount,
          category: this.formCategory(),
          expense_date: this.formDate(),
          notes: this.formNotes(),
          raw_transcript: this.formRawTranscript(),
          input_method: this.formInputMethod()
        });
        this.selectedDate.set(created.expense_date);
        this.voiceInputText.set('');
        this.heardAlternatives.set([]);
        this.statusMessage.set({
          type: 'success',
          text: `Saved ${created.title} (${formatCurrencyINR(created.amount)}).`
        });
      }

      this.editingId.set(null);
      this.showManualForm.set(false);
      await this.loadExpenses();
    } catch {
      this.statusMessage.set({ type: 'error', text: 'Failed to save expense. Please try again.' });
    } finally {
      this.saving.set(false);
    }
  }

  async deleteExpense(item: ExpenseItem): Promise<void> {
    try {
      await this.api.deleteExpense(item.id);
      if (this.editingId() === item.id) {
        this.cancelForm();
      }
      if (this.lastSavedItem()?.id === item.id) {
        this.lastSavedItem.set(null);
      }
      await this.loadExpenses();
      this.statusMessage.set({
        type: 'info',
        text: `Deleted "${item.title}" (${formatCurrencyINR(item.amount)}).`
      });
    } catch {
      this.statusMessage.set({ type: 'error', text: 'Could not delete expense.' });
    }
  }

  selectPeriodFromBreakdown(period: 'day' | 'week' | 'month', dateStr: string): void {
    this.selectedDate.set(dateStr);
    this.period.set(period);
    void this.loadExpenses();
  }

  formatCurrency(val: number): string {
    return formatCurrencyINR(val);
  }

  formatDateLabel(dateStr: string): string {
    return formatReadableDate(dateStr);
  }

  categoryBadgeClass(category: string): string {
    switch (category) {
      case 'Food & Drinks':
        return 'badge-cat-food';
      case 'Groceries':
        return 'badge-cat-groceries';
      case 'Transport':
        return 'badge-cat-transport';
      case 'Bills & Utilities':
        return 'badge-cat-bills';
      case 'Healthcare':
        return 'badge-cat-health';
      default:
        return '';
    }
  }

  periodHeading(): string {
    const s = this.data()?.summary;
    const p = this.period();
    if (p === 'day') return `Day Expenses — ${formatReadableDate(this.selectedDate())}`;
    if (p === 'week') return `Week Expenses (${s?.week.label || ''})`;
    if (p === 'month') return `Month Expenses (${s?.month.label || ''})`;
    return 'All Recorded Expenses';
  }
}
