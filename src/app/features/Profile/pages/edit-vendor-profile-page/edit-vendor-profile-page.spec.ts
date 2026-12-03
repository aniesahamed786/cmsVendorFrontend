import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { MessageService } from 'primeng/api';
import { of, Subject } from 'rxjs';
import { vi } from 'vitest';
import { App } from '../../../../app';
import { AuthService } from '../../../../core/services/auth.service';
import { I18nService } from '../../../../shared/i18n/i18n.service';
import { ThemeService } from '../../../../shared/services/theme.service';
import { ProfileSettingsService } from '../../../Profile-settings/services/profile-settings.service';
import { RequestCenterApiService } from '../../../request-center/services/request-center-api.service';
import { VendorProfileService } from '../vendor-profile.service';
import { EditVendorProfilePage } from './edit-vendor-profile-page';

// This test omits the editor form and only renders PrimeNG's toast.
vi.mock('primeng/cascadeselect', () => ({ CascadeSelectModule: class {} }));

@Component({ template: '' })
class RequestCenterStub {}

describe('EditVendorProfilePage', () => {
  it('shows the draft success toast after navigating to Request Center', async () => {
    const savedRequest = new Subject<{ requestId: string; status: string }>();
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([
          { path: 'profile/edit', component: EditVendorProfilePage },
          { path: 'request-center', component: RequestCenterStub },
        ]),
        MessageService,
        { provide: ThemeService, useValue: {} },
        { provide: ProfileSettingsService, useValue: {} },
        { provide: RequestCenterApiService, useValue: { create: () => savedRequest } },
        {
          provide: I18nService,
          useValue: {
            t: (key: string) =>
              key === 'profile.toast.requestDraftedSummary' ? 'Draft saved' : key,
          },
        },
        {
          provide: AuthService,
          useValue: {
            isOnboardingSetup: signal(false),
            isAdmin: () => false,
            recordProfileRequest: () => {},
            refreshOnboarding: () => of(null),
          },
        },
        {
          provide: VendorProfileService,
          useValue: {
            getVendorProfile: () => of({ vendorName: 'Original vendor' }),
            getClassifications: () => of(null),
          },
        },
      ],
    })
      .overrideComponent(EditVendorProfilePage, { set: { template: '' } })
      .compileComponents();

    const fixture = TestBed.createComponent(App);
    const router = TestBed.inject(Router);
    fixture.detectChanges();
    await router.navigateByUrl('/profile/edit');
    fixture.detectChanges();

    const editor = fixture.debugElement.query(By.directive(EditVendorProfilePage))
      .injector.get(EditVendorProfilePage);
    editor.onSaveDraft({ ...editor.initialData(), nameEn: 'Updated vendor' });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();

    savedRequest.next({ requestId: 'request-1', status: 'DRAFT' });
    savedRequest.complete();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(router.url).toBe('/request-center');
    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent).toContain(
      'Draft saved',
    );
  });
});
