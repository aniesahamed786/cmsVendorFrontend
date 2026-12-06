import { Component, computed, inject, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { PrimeUIModules } from '../../../../core/prime.import';
import {
  SortOrder,
  Ticket,
  TicketCategory,
  TicketStatus,
  TicketTabKey,
  TICKET_CATEGORY_KEYS,
  TICKET_STATUS_KEYS,
} from '../../models/messaging-center.model';
import {
  TICKET_SORT_OPTIONS,
  TICKET_STATUS_OPTIONS,
  TICKET_TYPE_OPTIONS,
} from '../../data/mock-messaging-center';
import { MessagingCenterStore } from '../../services/messaging-center-store';
import { I18nService } from '../../../../shared/i18n/i18n.service';
import { TranslatePipe } from '../../../../shared/i18n/translate.pipe';
import { AppSearch } from '../../../../shared/Components/app-search/app-search';
import { AppBottomSheet } from '../../../../shared/Components/app-bottom-sheet/app-bottom-sheet';
import { Button } from '../../../../shared/Components/button/button';
import { AuthService } from '../../../../core/services/auth.service';
import { Router } from '@angular/router';

@Component({
  selector: 'app-messaging-center-list',
  standalone: true,
  imports: [CommonModule, FormsModule, PrimeUIModules, TranslatePipe, AppSearch, AppBottomSheet, Button],
  templateUrl: './messaging-center-list.html',
  styleUrl: './messaging-center-list.scss',
})
export class MessagingCenterList {
  readonly store = inject(MessagingCenterStore);
  readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18nService);
  private readonly arabicRelativeTime = new Intl.RelativeTimeFormat('ar-u-nu-latn', {
    numeric: 'always',
  });
  createTicket = output<void>();

  showMobileFilters = signal(false);

  readonly activeFilterCount = computed(() => {
    let count = 0;
    if (this.selectedType()) count++;
    if (this.selectedStatus()) count++;
    return count;
  });

  clearFilters(): void {
    this.store.clearFilters();
  }

  onScroll(event: Event): void {
    const target = event.target as HTMLElement;
    if (!target) return;

    const threshold = 100;
    const isAtBottom = target.scrollTop + target.clientHeight >= target.scrollHeight - threshold;
    if (isAtBottom) {
      this.store.loadMoreTickets();
    }
  }

  // p-select renders plain strings, so the labels have to be recomputed on a
  // language switch — the pipe never sees them.
  readonly typeOptions = computed(() =>
    TICKET_TYPE_OPTIONS.map((o) => ({
      ...o,
      label: this.i18n.t(
        o.value ? TICKET_CATEGORY_KEYS[o.value as TicketCategory] : 'messaging.all',
      ),
    })),
  );

  readonly statusOptions = computed(() =>
    TICKET_STATUS_OPTIONS.map((o) => ({
      ...o,
      label: this.i18n.t(
        o.value ? TICKET_STATUS_KEYS[o.value as TicketStatus] : 'messaging.all',
      ),
    })),
  );

  // ponytail: never rendered — no sort control in the template. Left untranslated.
  readonly sortOptions = TICKET_SORT_OPTIONS;

  readonly tickets = this.store.filteredTickets;
  readonly selectedTicketId = this.store.selectedTicketId;
  readonly selectedType = this.store.selectedType;
  readonly selectedStatus = this.store.selectedStatus;
  readonly selectedSort = this.store.selectedSort;
  readonly activeTab = this.store.activeTab;
  readonly searchText = this.store.searchQuery;

  onTypeChange(value: string | null): void {
    this.store.setType(value);
  }

  onStatusChange(value: string | null): void {
    this.store.setStatus(value);
  }

  onSortChange(value: SortOrder | null): void {
    this.store.setSort(value);
  }

  onSearchChange(value: string): void {
    this.store.setSearch(value);
  }

  setTab(tab: TicketTabKey): void {
    this.store.setTab(tab);
  }

  onSelectTicket(ticket: Ticket): void {
    void this.router.navigate(['/messaging-center', ticket.reference || ticket.id]);
  }

  onCreateTicket(): void {
    this.createTicket.emit();
  }

  formatLastActivity(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';

    const minutes = Math.floor((Date.now() - date.getTime()) / 60_000);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);

    if (this.i18n.isRtl()) {
      if (minutes < 1) return 'الآن';
      if (minutes < 60) return this.arabicRelativeTime.format(-minutes, 'minute');
      if (hours < 24) return this.arabicRelativeTime.format(-hours, 'hour');
      if (days < 30) return this.arabicRelativeTime.format(-days, 'day');
      return date.toLocaleDateString('ar-SA-u-ca-gregory-nu-latn');
    }

    if (minutes < 1) return 'Just now';
    if (minutes < 60) return `${minutes} min ago`;
    if (hours < 24) return `${hours} hr ago`;
    if (days < 30) return `${days} day${days > 1 ? 's' : ''} ago`;
    return date.toLocaleDateString();
  }

  statusKey(status: string): string {
    return TICKET_STATUS_KEYS[status] ?? 'messaging.status.new';
  }

  categoryKey(category: TicketCategory): string {
    return TICKET_CATEGORY_KEYS[category];
  }

  statusBadgeClass(status: string): string {
    switch (status?.toLowerCase()) {
      case 'in progress':
      case 'inprogress':
        return 'mc-list__badge--progress';
      case 'closed':
        return 'mc-list__badge--closed';
      case 'new':
      default:
        return 'mc-list__badge--new';
    }
  }
}
