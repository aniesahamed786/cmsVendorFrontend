import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AppLang, I18nService } from '../../../../shared/i18n/i18n.service';
import { VendorPreview } from './vendor-preview';

describe('VendorPreview', () => {
  it.each([
    { language: 'ar', direction: 'rtl', name: 'متجر تجريبي' },
    { language: 'en', direction: 'ltr', name: 'Test Vendor' },
  ] as const)('starts in $language when selected in the app', ({ language, direction, name }) => {
    const lang = signal<AppLang>(language);
    TestBed.configureTestingModule({
      imports: [VendorPreview],
      providers: [{ provide: I18nService, useValue: { lang, loadSeq: signal(0), t: (key: string) => key } }],
    });

    const fixture = TestBed.createComponent(VendorPreview);
    fixture.componentRef.setInput('name', 'Test Vendor');
    fixture.componentRef.setInput('nameAr', 'متجر تجريبي');
    fixture.detectChanges();

    const preview: HTMLElement = fixture.nativeElement;
    expect(preview.querySelector('.mobile-preview__screen')?.getAttribute('dir')).toBe(direction);
    expect(preview.querySelector('h1')?.textContent?.trim()).toBe(name);

    preview.querySelector<HTMLButtonElement>('.toggle-button')?.click();
    fixture.detectChanges();

    expect(preview.querySelector('.mobile-preview__screen')?.getAttribute('dir')).toBe(
      direction === 'rtl' ? 'ltr' : 'rtl',
    );
    expect(lang()).toBe(language);
  });
});
