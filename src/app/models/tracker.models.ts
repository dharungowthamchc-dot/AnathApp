export type PeriodType = 'day' | 'week' | 'month' | 'all';
export type AppSegment = 'expenses' | 'health';

export const EXPENSE_CATEGORIES = [
  'Food & Drinks',
  'Groceries',
  'Transport',
  'Bills & Utilities',
  'Healthcare',
  'Shopping',
  'Entertainment',
  'Other'
] as const;

export const HEALTH_CATEGORIES = [
  'Meal',
  'Hydration',
  'Exercise',
  'Wellness'
] as const;

export const MEAL_TYPES = [
  'General',
  'Breakfast',
  'Lunch',
  'Dinner',
  'Snack'
] as const;

export interface ExpenseItem {
  id: number;
  title: string;
  amount: number;
  category: string;
  expense_date: string;
  input_method: 'voice' | 'manual';
  raw_transcript: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

export type CreateExpenseResult = ExpenseItem & {
  multiple?: boolean;
  count?: number;
  items?: ExpenseItem[];
};

export interface ExpensePeriodSummary {
  date?: string;
  startDate?: string;
  endDate?: string;
  weekKey?: string;
  monthKey?: string;
  label?: string;
  total: number;
  count: number;
}

export interface ExpenseResponse {
  period: PeriodType;
  date: string;
  items: ExpenseItem[];
  summary: {
    day: ExpensePeriodSummary;
    week: ExpensePeriodSummary;
    month: ExpensePeriodSummary;
    all: { total: number; count: number };
  };
  breakdown: {
    byDay: Array<{ date: string; total: number; count: number }>;
    byWeek: Array<{
      weekKey: string;
      startDate: string;
      endDate: string;
      label: string;
      total: number;
      count: number;
    }>;
    byMonth: Array<{ month: string; label: string; total: number; count: number }>;
    byCategory: Array<{
      category: string;
      total: number;
      count: number;
      percentage: number;
    }>;
  };
}

export interface ParsedExpense {
  ok: boolean;
  title: string;
  amount: number | null;
  category: string;
  expense_date: string;
  raw_transcript: string;
  candidates?: string[];
  confidence: 'high' | 'low';
  reason: string;
}

export interface HealthLogItem {
  id: number;
  title: string;
  category: string;
  meal_type: string;
  quantity: string;
  entry_date: string;
  input_method: 'voice' | 'manual';
  raw_transcript: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface HealthResponse {
  period: PeriodType;
  date: string;
  items: HealthLogItem[];
  summary: {
    day: { date: string; count: number };
    week: { startDate: string; endDate: string; weekKey: string; label: string; count: number };
    month: { startDate: string; endDate: string; monthKey: string; label: string; count: number };
    all: { count: number };
    byCategory: Array<{ category: string; count: number }>;
  };
  byDate: Array<{
    date: string;
    count: number;
    meals: number;
    hydration: number;
    exercise: number;
    wellness: number;
  }>;
}

export interface ParsedHealth {
  ok: boolean;
  title: string;
  category: string;
  meal_type: string;
  quantity: string;
  entry_date: string;
  raw_transcript: string;
  candidates?: string[];
  confidence: 'high' | 'low';
  reason: string;
}
