import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, ViewChild, inject, signal } from '@angular/core';
import { DailyExpensesComponent } from './components/daily-expenses/daily-expenses.component';
import { HealthTrackerComponent } from './components/health-tracker/health-tracker.component';
import { AppSegment } from './models/tracker.models';
import { VoiceRecognitionService } from './services/voice-recognition.service';
import { formatCurrencyINR, formatReadableDate, getLocalToday } from './utils/date-format';

const WAKE_PREF_KEY = 'anand_wake_word_enabled';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, DailyExpensesComponent, HealthTrackerComponent],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App implements OnInit, OnDestroy {
  readonly voice = inject(VoiceRecognitionService);

  @ViewChild(DailyExpensesComponent) expensesComp?: DailyExpensesComponent;
  @ViewChild(HealthTrackerComponent) healthComp?: HealthTrackerComponent;

  readonly activeSegment = signal<AppSegment>('expenses');
  readonly todayLabel = formatReadableDate(getLocalToday());

  readonly expenseDayTotal = signal<number>(0);
  readonly expenseDayCount = signal<number>(0);
  readonly healthDayCount = signal<number>(0);

  ngOnInit(): void {
    this.voice.setSegmentHandlers(
      {
        onWakeActivated: (target) => {
          this.activeSegment.set(target);
          if (target === 'expenses') {
            this.expensesComp?.showWakeActivatedNotice();
          } else {
            this.healthComp?.showWakeActivatedNotice();
          }
        },
        onWakeInterim: (target, text) => {
          if (target === 'expenses') {
            this.expensesComp?.updateWakeInterim(text);
          } else {
            this.healthComp?.updateWakeInterim(text);
          }
        },
        onWakeResult: (target, transcript, alternatives) => {
          if (target === 'expenses') {
            this.expensesComp?.handleWakeCapturedResult(transcript, alternatives);
          } else {
            this.healthComp?.handleWakeCapturedResult(transcript, alternatives);
          }
        }
      },
      () =>
        this.activeSegment() === 'health'
          ? this.healthComp?.speechLang() ?? 'en-IN'
          : this.expensesComp?.speechLang() ?? 'en-IN'
    );
    void this.tryAutoStartWakeWordIfPermitted();
  }

  ngOnDestroy(): void {
    this.voice.stopWakeWordListener();
  }

  private async tryAutoStartWakeWordIfPermitted(): Promise<void> {
    if (typeof window === 'undefined' || !this.voice.isSupported()) return;
    const savedPref = window.localStorage?.getItem(WAKE_PREF_KEY);
    if (savedPref === 'false') return;
    try {
      if (navigator.permissions?.query) {
        const status = await navigator.permissions.query({
          name: 'microphone' as PermissionName
        });
        if (status.state === 'granted') {
          this.enableWakeWordMode();
        }
      }
    } catch {
      // Browsers without permissions.query require user click
    }
  }

  toggleWakeWordMode(): void {
    if (this.voice.wakeWordEnabled()) {
      this.voice.stopWakeWordListener();
      if (typeof window !== 'undefined') {
        window.localStorage?.setItem(WAKE_PREF_KEY, 'false');
      }
      return;
    }
    this.enableWakeWordMode();
  }

  private enableWakeWordMode(): void {
    if (typeof window !== 'undefined') {
      window.localStorage?.setItem(WAKE_PREF_KEY, 'true');
    }
    this.voice.startWakeWordListener();
  }

  switchSegment(segment: AppSegment): void {
    if (this.activeSegment() === segment) return;
    this.voice.abortListening();
    this.activeSegment.set(segment);
    this.voice.resumeWakeWordIfEnabled(350);
  }

  onExpenseSummary(summary: { dayTotal: number; dayCount: number }): void {
    this.expenseDayTotal.set(summary.dayTotal);
    this.expenseDayCount.set(summary.dayCount);
  }

  onHealthSummary(summary: { dayCount: number }): void {
    this.healthDayCount.set(summary.dayCount);
  }

  formatCurrency(val: number): string {
    return formatCurrencyINR(val);
  }
}
