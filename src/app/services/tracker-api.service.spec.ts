import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../environments/environment';
import { TrackerApiService } from './tracker-api.service';

describe('TrackerApiService', () => {
  let service: TrackerApiService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()]
    });
    service = TestBed.inject(TrackerApiService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('uses configured environment apiBaseUrl for expenses endpoint', async () => {
    expect(environment.apiBaseUrl).toBe('https://anathappbackend.onrender.com/api');
    const promise = service.getExpenses({ period: 'day', date: '2026-12-28' });
    const req = httpMock.expectOne(
      'https://anathappbackend.onrender.com/api/expenses?period=day&date=2026-12-28'
    );
    expect(req.request.method).toBe('GET');
    req.flush({
      period: 'day',
      date: '2026-12-28',
      items: [],
      summary: {
        day: { total: 0, count: 0, date: '2026-12-28' },
        week: { total: 0, count: 0 },
        month: { total: 0, count: 0 },
        all: { total: 0, count: 0 }
      },
      breakdown: { byDay: [], byWeek: [], byMonth: [], byCategory: [] }
    });
    await promise;
  });
});
