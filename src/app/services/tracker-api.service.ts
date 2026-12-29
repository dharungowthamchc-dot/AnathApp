import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  CreateExpenseResult,
  ExpenseItem,
  ExpenseResponse,
  HealthLogItem,
  HealthResponse,
  ParsedExpense,
  ParsedHealth,
  PeriodType
} from '../models/tracker.models';

@Injectable({
  providedIn: 'root'
})
export class TrackerApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = environment.apiBaseUrl.replace(/\/+$/, '');

  // ---- Expenses ----
  getExpenses(options: {
    period: PeriodType;
    date: string;
    category?: string;
    search?: string;
  }): Promise<ExpenseResponse> {
    let params = new HttpParams()
      .set('period', options.period)
      .set('date', options.date);
    if (options.category && options.category !== 'All') {
      params = params.set('category', options.category);
    }
    if (options.search?.trim()) {
      params = params.set('search', options.search.trim());
    }
    return firstValueFrom(this.http.get<ExpenseResponse>(`${this.baseUrl}/expenses`, { params }));
  }

  parseExpense(
    text: string,
    referenceDate: string,
    alternatives?: string[]
  ): Promise<ParsedExpense> {
    return firstValueFrom(
      this.http.post<ParsedExpense>(`${this.baseUrl}/expenses/parse`, {
        text,
        alternatives,
        reference_date: referenceDate
      })
    );
  }

  createExpense(payload: {
    title?: string;
    amount?: number;
    category?: string;
    expense_date?: string;
    input_method?: 'voice' | 'manual';
    raw_transcript?: string;
    notes?: string;
    text?: string;
    alternatives?: string[];
    reference_date?: string;
  }): Promise<CreateExpenseResult> {
    return firstValueFrom(this.http.post<CreateExpenseResult>(`${this.baseUrl}/expenses`, payload));
  }

  updateExpense(
    id: number,
    payload: Partial<Pick<ExpenseItem, 'title' | 'amount' | 'category' | 'expense_date' | 'notes'>>
  ): Promise<ExpenseItem> {
    return firstValueFrom(this.http.put<ExpenseItem>(`${this.baseUrl}/expenses/${id}`, payload));
  }

  deleteExpense(id: number): Promise<{ deleted: boolean; id: number }> {
    return firstValueFrom(
      this.http.delete<{ deleted: boolean; id: number }>(`${this.baseUrl}/expenses/${id}`)
    );
  }

  // ---- Health ----
  getHealthLogs(options: {
    period: PeriodType;
    date: string;
    category?: string;
    search?: string;
  }): Promise<HealthResponse> {
    let params = new HttpParams()
      .set('period', options.period)
      .set('date', options.date);
    if (options.category && options.category !== 'All') {
      params = params.set('category', options.category);
    }
    if (options.search?.trim()) {
      params = params.set('search', options.search.trim());
    }
    return firstValueFrom(this.http.get<HealthResponse>(`${this.baseUrl}/health`, { params }));
  }

  parseHealth(
    text: string,
    referenceDate: string,
    alternatives?: string[]
  ): Promise<ParsedHealth> {
    return firstValueFrom(
      this.http.post<ParsedHealth>(`${this.baseUrl}/health/parse`, {
        text,
        alternatives,
        reference_date: referenceDate
      })
    );
  }

  createHealthLog(payload: {
    title?: string;
    category?: string;
    meal_type?: string;
    quantity?: string;
    entry_date?: string;
    input_method?: 'voice' | 'manual';
    raw_transcript?: string;
    notes?: string;
    text?: string;
    alternatives?: string[];
    reference_date?: string;
  }): Promise<HealthLogItem> {
    return firstValueFrom(this.http.post<HealthLogItem>(`${this.baseUrl}/health`, payload));
  }

  updateHealthLog(
    id: number,
    payload: Partial<
      Pick<HealthLogItem, 'title' | 'category' | 'meal_type' | 'quantity' | 'entry_date' | 'notes'>
    >
  ): Promise<HealthLogItem> {
    return firstValueFrom(this.http.put<HealthLogItem>(`${this.baseUrl}/health/${id}`, payload));
  }

  deleteHealthLog(id: number): Promise<{ deleted: boolean; id: number }> {
    return firstValueFrom(
      this.http.delete<{ deleted: boolean; id: number }>(`${this.baseUrl}/health/${id}`)
    );
  }
}
