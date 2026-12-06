import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';
import { EMPTY, Subject } from 'rxjs';
import { vi } from 'vitest';
import { AuthService } from '../../../../core/services/auth.service';
import { I18nService } from '../../../../shared/i18n/i18n.service';
import { RequestRow } from '../../models/request.model';
import { RequestCenterApiService } from '../../services/request-center-api.service';
import { RequestCenterList } from './request-center-list';

// The confirmation handler can be tested without rendering the PrimeNG table or dialogs.
vi.mock('primeng/cascadeselect', () => ({ CascadeSelectModule: class {} }));

describe('RequestCenterList draft discard', () => {
  const draft: RequestRow = {
    id: 'draft-1',
    rowKey: 'draft-1',
    type: 'Offer',
    actionType: 'Created',
    targetEntity: 'Example offer',
    targetEntityAr: null,
    timestamp: '',
    date: new Date('2026-01-01'),
    status: 'DRAFT',
    completed: false,
  };
  let confirmation: Subject<void>;
  const showToast = vi.fn();

  beforeEach(() => {
    confirmation = new Subject<void>();
    showToast.mockClear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: MessageService, useValue: { add: showToast } },
        { provide: I18nService, useValue: { t: (key: string) => key } },
        { provide: AuthService, useValue: { isOnboarding: () => false } },
        {
          provide: RequestCenterApiService,
          useValue: {
            discardDraft: () => confirmation,
            getMetrics: () => EMPTY,
            list: () => EMPTY,
          },
        },
      ],
    }).overrideComponent(RequestCenterList, { set: { template: '', imports: [] } });
    const page = TestBed.createComponent(RequestCenterList).componentInstance;
    page.discardTarget.set(draft);
    page.onDiscardConfirmed();
  });

  it('confirms the discard once the server succeeds', () => {
    expect(showToast).not.toHaveBeenCalled();

    confirmation.next();
    confirmation.complete();

    expect(showToast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        severity: 'success',
        summary: 'requestCenter.detail.discardSuccessSummary',
      }),
    );
  });

  it('shows the server error if the discard fails', () => {
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      confirmation.error(
        new HttpErrorResponse({
          status: 409,
          error: { message: 'This request is no longer a draft.' },
        }),
      );
    } finally {
      logError.mockRestore();
    }

    expect(showToast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        severity: 'error',
        summary: 'requestCenter.detail.discardFailedSummary',
        detail: 'This request is no longer a draft.',
      }),
    );
  });
});

describe('RequestCenterList target name', () => {
  const lang = signal<'en' | 'ar'>('ar');
  const row = (type: RequestRow['type'], targetEntityAr: string | null): RequestRow => ({
    id: 'r', rowKey: 'r', type, actionType: 'Updated', targetEntity: 'English', targetEntityAr,
    timestamp: '', date: new Date(), status: 'SUBMITTED', completed: false,
  });
  let page: RequestCenterList;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: MessageService, useValue: { add: () => {} } },
        { provide: I18nService, useValue: { t: (key: string) => key, lang } },
        { provide: AuthService, useValue: { isOnboarding: () => false } },
        { provide: RequestCenterApiService, useValue: { getMetrics: () => EMPTY, list: () => EMPTY } },
      ],
    }).overrideComponent(RequestCenterList, { set: { template: '', imports: [] } });
    page = TestBed.createComponent(RequestCenterList).componentInstance;
  });

  it('shows the Arabic name in Arabic, falling back to the title', () => {
    lang.set('ar');
    expect(page.targetName(row('Offer', 'عرض'))).toBe('عرض');
    expect(page.targetName(row('Store', null))).toBe('English');
    expect(page.targetName(row('Profile', null))).toBe('requestCenter.profileEditTitle');
    lang.set('en');
    expect(page.targetName(row('Offer', 'عرض'))).toBe('English');
  });
});
