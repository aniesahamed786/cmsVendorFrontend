import { Component, inject, input, model } from '@angular/core';
import { CommonModule } from '@angular/common';
import { I18nService } from '../../i18n/i18n.service';
import { TranslatePipe } from '../../i18n/translate.pipe';

@Component({
  selector: 'app-mobile-preview',
  imports: [CommonModule, TranslatePipe],
  templateUrl: './mobile-preview.html',
  styleUrl: './mobile-preview.scss',
})
export class MobilePreview {
  loading = input<boolean>(false);
  language = model(inject(I18nService).lang());
  activeNav = input<'home' | 'near-you' | 'search' | 'profile'>('home');
  showStatusBar = input<boolean>(true);
  showTopBar = input<boolean>(true);
  showBottomNav = input<boolean>(true);
  showLanguageToggle = input<boolean>(true);
  ariaLabel = input<string>('Mobile preview');
  time = input<string>('9:41');

  toggleLanguage(): void {
    this.language.set(this.language() === 'en' ? 'ar' : 'en');
  }
}
