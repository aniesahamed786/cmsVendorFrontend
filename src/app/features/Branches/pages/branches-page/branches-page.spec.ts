import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MessageService } from 'primeng/api';
import { vi } from 'vitest';
import { AuthService } from '../../../../core/services/auth.service';
import { AppLang, I18nService } from '../../../../shared/i18n/i18n.service';
import { ThemeService } from '../../../../shared/services/theme.service';
import { RequestCenterApiService } from '../../../request-center/services/request-center-api.service';
import { BranchRow, BranchesService } from '../../services/branches.service';
import { BranchesPage } from './branches-page';

vi.mock('primeng/cascadeselect', () => ({ CascadeSelectModule: class {} }));

describe('BranchesPage filters', () => {
  let page: BranchesPage;
  const lang = signal<AppLang>('en');

  function branch(locationId: string, values: Partial<BranchRow>): BranchRow {
    return {
      locationId,
      locationName: locationId,
      locationNameAr: '',
      city: '',
      cityAr: '',
      totalOffers: 0,
      totalRedemptions: 0,
      representativeName: '',
      representativeNameAr: '',
      latitude: '',
      longitude: '',
      ...values,
    };
  }

  beforeEach(() => {
    lang.set('en');
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: I18nService, useValue: { lang, loadSeq: () => 0, t: (key: string) => key } },
        { provide: AuthService, useValue: {} },
        { provide: ThemeService, useValue: { isDarkMode: () => false } },
        { provide: BranchesService, useValue: {} },
        { provide: RequestCenterApiService, useValue: {} },
        { provide: MessageService, useValue: {} },
      ],
    }).overrideComponent(BranchesPage, { set: { template: '', imports: [] } });

    page = TestBed.createComponent(BranchesPage).componentInstance;
    page.allBranches.set([
      branch('khobar', { country: 'Saudi Arabia', countryAr: 'السعودية', region: 'Eastern', city: 'Khobar', cityAr: 'الخبر', isPwdAvailable: true }),
      branch('dammam', { country: 'Saudi Arabia', region: 'Eastern', city: 'Dammam', isPwdAvailable: false }),
      branch('riyadh', { country: 'Saudi Arabia', region: 'Riyadh', city: 'Riyadh' }),
      branch('ankara', { country: 'Turkey', region: 'Ankara', city: 'Ankara' }),
    ]);
  });

  it('narrows regions and cities and clears dependent selections when the country changes', () => {
    page.first.set(20);
    page.setFilter('country', 'Saudi Arabia');
    expect(page.first()).toBe(0);
    expect(page.filterControls().find(({ key }) => key === 'region')?.options.map(({ value }) => value)).toEqual([
      null, 'Eastern', 'Riyadh',
    ]);

    page.setFilter('region', 'Eastern');
    expect(page.filterControls().find(({ key }) => key === 'city')?.options.map(({ value }) => value)).toEqual([
      null, 'Dammam', 'Khobar',
    ]);
    page.setFilter('city', 'Khobar');
    expect(page.filteredBranches().map(({ locationId }) => locationId)).toEqual(['khobar']);

    page.setFilter('country', 'Turkey');
    expect(page.selectedFilters()).toEqual({ country: 'Turkey', region: null, city: null, accessibility: null });
    expect(page.filteredBranches().map(({ locationId }) => locationId)).toEqual(['ankara']);
  });

  it('combines accessibility with location filters and keeps selections when language changes', () => {
    page.setFilter('country', 'Saudi Arabia');
    page.setFilter('accessibility', 'not-marked');
    expect(page.filteredBranches().map(({ locationId }) => locationId)).toEqual(['riyadh', 'dammam']);
    page.setFilter('accessibility', 'friendly');
    expect(page.filteredBranches().map(({ locationId }) => locationId)).toEqual(['khobar']);
    expect(page.filterControls().find(({ key }) => key === 'city')?.options).toContainEqual({ value: 'Khobar', label: 'Khobar', nameAr: 'الخبر' });

    lang.set('ar');
    expect(page.activeFilterChips()).toContainEqual({ key: 'country', label: 'branches.filter.country: السعودية' });
    expect(page.filterControls().find(({ key }) => key === 'city')?.options).toContainEqual({ value: 'Khobar', label: 'الخبر', nameAr: 'الخبر' });
    page.clearFilters();
    expect(page.activeFilterCount()).toBe(0);
    expect(page.filteredBranches()).toHaveLength(4);
  });
});
