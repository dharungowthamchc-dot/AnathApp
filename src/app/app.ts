import { CommonModule } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { DailyExpensesComponent } from './components/daily-expenses/daily-expenses.component';
import { HealthTrackerComponent } from './components/health-tracker/health-tracker.component';
import { AppSegment } from './models/tracker.models';
import { VoiceRecognitionService } from './services/voice-recognition.service';
import { formatCurrencyINR, formatReadableDate, getLocalToday } from './utils/date-format';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, DailyExpensesComponent, HealthTrackerComponent],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App {
  private readonly voice = inject(VoiceRecognitionService);

  readonly activeSegment = signal<AppSegment>('expenses');
  readonly todayLabel = formatReadableDate(getLocalToday());

  readonly expenseDayTotal = signal<number>(0);
  readonly expenseDayCount = signal<number>(0);
  readonly healthDayCount = signal<number>(0);

  switchSegment(segment: AppSegment): void {
    if (this.activeSegment() === segment) return;
    this.voice.abortListening();
    this.activeSegment.set(segment);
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
