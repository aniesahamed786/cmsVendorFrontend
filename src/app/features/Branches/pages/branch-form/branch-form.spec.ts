import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MessageService } from 'primeng/api';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { I18nService, AppLang } from '../../../../shared/i18n/i18n.service';
import { LocationSettingsService } from '../../../setting/services/location-settings.service';
import { MapUrlCoordinatesService } from '../../../vendors/services/map-url-coordinates.service';
import { BranchForm } from './branch-form';

vi.mock('primeng/cascadeselect', () => ({ CascadeSelectModule: class {} }));

describe('BranchForm', () => {
  let component: BranchForm;
  const lang = signal<AppLang>('en');

  beforeEach(() => {
    lang.set('en');
    TestBed.configureTestingModule({
      providers: [
        { provide: I18nService, useValue: { lang } },
        { provide: MessageService, useValue: { add: vi.fn() } },
        { provide: MapUrlCoordinatesService, useValue: {} },
        {
          provide: LocationSettingsService,
          useValue: {
            list: () => of([
              { _id: '1', country: 'Saudi Arabia', region: 'Eastern Region', city: 'Dhahran' },
              { _id: '2', country: 'Saudi Arabia', country_ar: 'المملكة العربية السعودية', region: 'Eastern Region', region_ar: 'المنطقة الشرقية', city: 'Khobar', city_ar: 'الخبر' },
              { _id: '3', country: 'Saudi Arabia', region: 'Riyadh Region', region_ar: 'منطقة الرياض', city: 'Riyadh', city_ar: 'الرياض' },
              { _id: '4', country: 'Bahrain', region: 'Capital', city: 'Manama' },
            ]),
          },
        },
      ],
    }).overrideComponent(BranchForm, { set: { template: '', imports: [] } });

    component = TestBed.createComponent(BranchForm).componentInstance;
  });

  it('localizes country and region labels and keeps one option per location', () => {
    expect(component.regionOptions()).toEqual([
      { value: 'Eastern Region', label: 'Eastern Region' },
      { value: 'Riyadh Region', label: 'Riyadh Region' },
    ]);

    lang.set('ar');
    expect(component.countryOptions()).toHaveLength(2);
    expect(component.countryOptions()).toContainEqual({ value: 'Saudi Arabia', label: 'المملكة العربية السعودية' });
    expect(component.countryOptions()).toContainEqual({ value: 'Bahrain', label: 'Bahrain' });
    expect(component.branchForm.value.country).toBe('Saudi Arabia');
    expect(component.regionOptions()).toHaveLength(2);
    expect(component.regionOptions()).toContainEqual({ value: 'Eastern Region', label: 'المنطقة الشرقية' });
  });

  it('localizes the selected region’s cities and preserves form values when language changes', () => {
    component.branchForm.patchValue({ region: 'Eastern Region', city: 'Khobar' });
    lang.set('ar');

    expect(component.cityOptions()).toHaveLength(2);
    expect(component.cityOptions()).toContainEqual({ value: 'Khobar', label: 'الخبر' });
    expect(component.cityOptions()).toContainEqual({ value: 'Dhahran', label: 'Dhahran' });
    expect(component.branchForm.value).toMatchObject({ region: 'Eastern Region', city: 'Khobar' });

    lang.set('en');
    expect(component.cityOptions()).toContainEqual({ value: 'Khobar', label: 'Khobar' });
  });
});
