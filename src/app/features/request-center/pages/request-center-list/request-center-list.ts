import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Subject, debounceTime, distinctUntilChanged, finalize } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MessageService } from 'primeng/api';
import { TableLazyLoadEvent } from 'primeng/table';
import { PrimeUIModules } from '../../../../core/prime.import';
import { I18nService } from '../../../../shared/i18n/i18n.service';
import { TranslatePipe } from '../../../../shared/i18n/translate.pipe';
import { formatTableTimestamp } from '../../../../shared/i18n/format-table-timestamp';
import { ConfirmationPopUp } from '../../../../shared/Components/confirmation-pop-up/confirmation-pop-up';
import { Button } from '../../../../shared/Components/button/button';
import { AppBottomSheet } from '../../../../shared/Components/app-bottom-sheet/app-bottom-sheet';
import { AppSearch } from '../../../../shared/Components/app-search/app-search';
import { OfferTile } from '../../../../shared/Components/offer-tile/offer-tile';
import { RequestCenterService } from '../../services/request-center.service';
import { RequestCenterApiService } from '../../services/request-center-api.service';
import {
  COMPLETED_STATUSES,
  INCOMPLETE_STATUSES,
  RequestRow,
  RequestStats,
  RequestStatus,
} from '../../models/request.model';
import { ApiRequestStatus } from '../../models/request-api.model';
import { toRequestRow } from '../../models/request.mapper';
import { createCountUp } from '../../../../shared/animation/count-up';
import { extractApiErrorMessage } from '../../../../shared/utils/api-error-message';
import { AuthService } from '../../../../core/services/auth.service';

type TabKey = 'all' | 'completed' | 'incomplete';

@Component({
  selector: 'app-request-center-list',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, PrimeUIModules, TranslatePipe, ConfirmationPopUp, AppBottomSheet, AppSearch, OfferTile, Button],
  templateUrl: './request-center-list.html',
  styleUrl: './request-center-list.scss',
})
export class RequestCenterList {
  private readonly router = inject(Router);
  private readonly i18n = inject(I18nService);
  private readonly messageService = inject(MessageService);
  private readonly requestCenterService = inject(RequestCenterService);
  private readonly api = inject(RequestCenterApiService);
  private readonly auth = inject(AuthService);

  showMobileFilters = signal(false);

  // KPI cards are fed by GET /cmsVendor/requests/metrics; the cards skeleton while it loads.
  readonly stats = signal<RequestStats>({ pendingOffer: 0, pendingStore: 0, pendingProfile: 0, rejected: 0 });
  readonly statsLoading = signal(true);

  readonly tabCounts = this.requestCenterService.tabCounts;
  readonly rows = this.requestCenterService.getRows();

  // ---- Count-up stats (shared/animation/count-up.ts) -----------------------
  private readonly countUp = createCountUp();
  readonly animatedCount = this.countUp.animatedCount;
  private readonly animateTo = this.countUp.animateTo;

  private revealStats(): void {
    const s = this.stats();
    this.animateTo('pendingOffer', s.pendingOffer);
    this.animateTo('pendingStore', s.pendingStore);
    this.animateTo('pendingProfile', s.pendingProfile);
    this.animateTo('rejected', s.rejected);
  }

  // The table skeletons while the list request is in flight.
  readonly tableLoading = signal(true);
  readonly loadFailed = signal(false);

  // ---- Pagination / Sorting / Filtering state ------------------------------
  readonly activeTab = signal<TabKey>('incomplete');
  readonly statusFilter = signal<RequestStatus | null>(null);
  readonly sortBy = signal<'requestId' | 'entityType' | 'requestType' | 'title' | 'status' | 'updatedOn'>('updatedOn');
  readonly sortOrder = signal<'asc' | 'desc'>('desc');
  readonly first = signal(0);
  readonly pageSize = signal(10);
  readonly totalRecords = signal(0);

  // Server-side search (backend matches request id, title, category and action).
  readonly search = signal('');
  private readonly searchInput = new Subject<string>();

  constructor() {
    this.loadMetrics();
    this.searchInput
      .pipe(debounceTime(350), distinctUntilChanged(), takeUntilDestroyed())
      .subscribe((value) => {
        this.search.set(value);
        this.first.set(0);
        this.loadRequests();
      });
  }

  onSearchInput(value: string): void {
    this.searchInput.next(value);
  }

  /**
   * Fetch the KPI counts and tab totals from GET /cmsVendor/requests/metrics.
   */
  private loadMetrics(): void {
    this.statsLoading.set(true);
    this.api
      .getMetrics()
      .pipe(finalize(() => this.statsLoading.set(false)))
      .subscribe({
        next: (metrics) => {
          this.stats.set(metrics);
          this.revealStats();
          this.requestCenterService.setTabCounts({
            incomplete: metrics.pendingRequests,
            completed: metrics.completedRequests,
            all: metrics.totalRequests,
          });
        },
        error: (err) => console.error('Failed to load request metrics', err),
      });
  }

  /**
   * Fetch paginated requests from GET /api/v1/cmsVendor/requests according to the active tab,
   * status filter, sort field, sort order, and page offset.
   */
  loadRequests(): void {
    this.tableLoading.set(true);
    this.loadFailed.set(false);

    const tab = this.activeTab();
    const filter = this.statusFilter();

    let statusQuery: ApiRequestStatus[] | ApiRequestStatus | undefined;
    if (filter) {
      statusQuery = filter;
    } else if (tab === 'incomplete') {
      statusQuery = INCOMPLETE_STATUSES;
    } else if (tab === 'completed') {
      statusQuery = COMPLETED_STATUSES;
    } else {
      statusQuery = undefined;
    }

    const page = Math.floor(this.first() / this.pageSize()) + 1;

    this.api
      .list({
        page,
        pageSize: this.pageSize(),
        sortBy: this.sortBy(),
        sortOrder: this.sortOrder(),
        status: statusQuery,
        search: this.search().trim() || undefined,
      })
      .pipe(finalize(() => this.tableLoading.set(false)))
      .subscribe({
        next: (res) => {
          const mapped = res.data.map(toRequestRow);
          this.requestCenterService.setRows(mapped);
          this.totalRecords.set(res.total);

          // If no sub-filter or search is applied, synchronize active tab count
          if (!filter && !this.search().trim()) {
            this.tabCounts.update((counts) => {
              if (tab === 'incomplete') return { ...counts, incomplete: res.total };
              if (tab === 'completed') return { ...counts, completed: res.total };
              if (tab === 'all') return { ...counts, all: res.total };
              return counts;
            });
          }
        },
        error: (err) => {
          console.error('Failed to load requests', err);
          this.requestCenterService.setRows([]);
          this.totalRecords.set(0);
          this.loadFailed.set(true);
        },
      });
  }

  setTab(tab: TabKey): void {
    this.activeTab.set(tab);
    this.statusFilter.set(null);
    this.first.set(0);
    this.loadRequests();
  }

  onStatusFilterChange(val: RequestStatus | null): void {
    this.statusFilter.set(val);
    this.first.set(0);
    this.loadRequests();
  }


  readonly statusOptions = computed(() => {
    this.i18n.loadSeq();
    const tab = this.activeTab();
    const entries: [key: string, value: RequestStatus | null][] = [
      ['requestCenter.filter.allStatuses', null],
    ];

    if (tab === 'incomplete') {
      entries.push(
        ['requestCenter.value.draft', 'DRAFT'],
        ['requestCenter.value.submitted', 'SUBMITTED'],
        ['requestCenter.value.returned', 'RETURNED'],
      );
    } else if (tab === 'completed') {
      entries.push(
        ['requestCenter.value.approved', 'APPROVED'],
        ['requestCenter.value.rejected', 'REJECTED'],
        ['requestCenter.value.recalled', 'RECALLED'],
        ['requestCenter.value.cancelled', 'CANCELLED'],
      );
    } else {
      entries.push(
        ['requestCenter.value.draft', 'DRAFT'],
        ['requestCenter.value.submitted', 'SUBMITTED'],
        ['requestCenter.value.returned', 'RETURNED'],
        ['requestCenter.value.approved', 'APPROVED'],
        ['requestCenter.value.rejected', 'REJECTED'],
        ['requestCenter.value.recalled', 'RECALLED'],
        ['requestCenter.value.cancelled', 'CANCELLED'],
      );
    }

    return entries.map(([key, value]) => ({ label: this.i18n.t(key), value }));
  });

  readonly activeFilterCount = computed(() => {
    let count = 0;
    if (this.statusFilter()) count++;
    return count;
  });

  readonly activeFilterChips = computed(() => {
    this.i18n.loadSeq();
    const chips: { key: string; label: string }[] = [];

    if (this.statusFilter()) {
      const opt = this.statusOptions().find((o) => o.value === this.statusFilter());
      chips.push({
        key: 'status',
        label: `${this.i18n.t('requestCenter.filter.status')}: ${opt?.label ?? this.statusFilter()}`,
      });
    }

    return chips;
  });

  removeFilterChip(chip: { key: string; label: string }): void {
    if (chip.key === 'status') {
      this.onStatusFilterChange(null);
    }
  }

  clearFilters(): void {
    this.statusFilter.set(null);
    this.sortBy.set('updatedOn');
    this.sortOrder.set('desc');
    this.first.set(0);
    this.loadRequests();
  }

  onLazyLoad(event: TableLazyLoadEvent): void {
    const rows = event.rows ?? this.pageSize();
    const first = event.first ?? 0;
    this.pageSize.set(rows);
    this.first.set(first);

    if (event.sortField) {
      const sortFieldKey = Array.isArray(event.sortField) ? event.sortField[0] : event.sortField;
      const fieldMap: Record<string, 'requestId' | 'entityType' | 'requestType' | 'title' | 'status' | 'updatedOn'> = {
        requestId: 'requestId',
        entityType: 'entityType',
        requestType: 'requestType',
        actionType: 'requestType',
        title: 'title',
        targetEntity: 'title',
        status: 'status',
        updatedOn: 'updatedOn',
        date: 'updatedOn',
      };
      this.sortBy.set(fieldMap[sortFieldKey] ?? 'updatedOn');
      this.sortOrder.set(event.sortOrder === 1 ? 'asc' : 'desc');
    }

    this.loadRequests();
  }

  onMobilePageChange(event: { first?: number; rows?: number }): void {
    this.first.set(event.first ?? 0);
    this.pageSize.set(event.rows ?? 10);
    this.loadRequests();
  }

  /** While loading, feed the desktop table 5 falsy rows so PrimeNG renders the skeleton body. */
  readonly tableRows = computed(() => (this.tableLoading() ? new Array(5).fill(null) : this.rows()));

  // ---- Row actions (3-dot menu) ---------------------------------------------
  readonly activeRow = signal<RequestRow | null>(null);

  readonly rowActions = computed(() => {
    this.i18n.loadSeq();
    const activeRow = this.activeRow();
    return [
      {
        label: this.i18n.t('requestCenter.action.view'),
        icon: 'pi pi-eye',
        command: () => {
          if (activeRow) this.router.navigate(['/request-center', activeRow.rowKey]);
        },
      },

      ...(activeRow?.status === 'DRAFT'
        ? [{
            label: this.i18n.t('requestCenter.detail.editRequest'),
            icon: 'pi pi-pencil',
            command: () => {
              if (activeRow) this.router.navigate(['/request-center', activeRow.rowKey, 'edit']);
            },
          }]
        : []),
      ...(activeRow?.status === 'SUBMITTED'
        ? [{
            label: this.i18n.t('requestCenter.action.recall'),
            icon: 'pi pi-replay',
            command: () => this.confirmRecall(activeRow),
          }]
        : []),
      // Mirrors request-detail: discard only from DRAFT, cancel only from RETURNED.
      ...(activeRow?.status === 'DRAFT'
        ? [{
            label: this.i18n.t('requestCenter.action.discard'),
            icon: 'pi pi-trash',
            styleClass: 'p-menuitem-danger',
            command: () => this.discardTarget.set(activeRow),
          }]
        : []),
      ...(activeRow?.status === 'RETURNED'
        ? [{
            label: this.i18n.t('requestCenter.action.cancel'),
            icon: 'pi pi-times',
            styleClass: 'p-menuitem-danger',
            command: () => this.cancelTarget.set(activeRow),
          }]
        : []),
    ];
  });

  // The confirm button on dialogs spins while its endpoint is in flight.
  readonly actionLoading = signal(false);

  // ---- Recall confirmation (POST /cmsVendor/requests/{id}/recall) -----------
  readonly recallTarget = signal<RequestRow | null>(null);

  confirmRecall(row: RequestRow): void {
    this.recallTarget.set(row);
  }

  onRecallConfirmed(): void {
    const row = this.recallTarget();
    if (!row) return;
    const wasOnboardingProfile = row.type === 'Profile' && this.auth.isOnboarding();
    this.actionLoading.set(true);
    this.api
      .recall(row.id)
      .pipe(finalize(() => this.actionLoading.set(false)))
      .subscribe({
        next: () => {
          if (wasOnboardingProfile) {
            this.recallTarget.set(null);
            this.auth.reopenOnboardingProfile();
            return;
          }
          this.afterMutation();
        },
        error: (err) => {
          console.error('Recall request failed', err);
          this.afterMutation();
        },
      });
  }

  // ---- Cancel confirmation (POST /cmsVendor/requests/{id}/cancel) -----------
  readonly cancelTarget = signal<RequestRow | null>(null);

  onCancelConfirmed(): void {
    const row = this.cancelTarget();
    if (!row) return;
    this.actionLoading.set(true);
    this.api
      .cancel(row.id)
      .pipe(finalize(() => this.actionLoading.set(false)))
      .subscribe({
        next: () => this.afterMutation(),
        error: (err) => {
          console.error('Cancel request failed', err);
          this.afterMutation();
        },
      });
  }

  // ---- Discard confirmation (DELETE /cmsVendor/requests/{id}/draft) ---------
  readonly discardTarget = signal<RequestRow | null>(null);

  onDiscardConfirmed(): void {
    const row = this.discardTarget();
    if (!row) return;
    const wasOnboardingProfileDraft =
      row.type === 'Profile' && this.auth.isOnboarding();
    this.actionLoading.set(true);
    this.api
      .discardDraft(row.id)
      .pipe(finalize(() => this.actionLoading.set(false)))
      .subscribe({
        next: () => {
          this.messageService.add({
            severity: 'success',
            summary: this.i18n.t('requestCenter.detail.discardSuccessSummary'),
            detail: this.i18n.t('requestCenter.detail.discardSuccessDetail'),
            life: 5000,
            closable: true,
          });
          if (wasOnboardingProfileDraft) {
            this.discardTarget.set(null);
            this.requestCenterService.remove(row.rowKey);
            this.auth.reopenOnboardingProfile();
            return;
          }
          this.afterMutation();
        },
        error: (err: HttpErrorResponse) => {
          console.error('Discard draft request failed', err);
          this.messageService.add({
            severity: 'error',
            summary: this.i18n.t('requestCenter.detail.discardFailedSummary'),
            detail:
              extractApiErrorMessage(err) ?? this.i18n.t('requestCenter.detail.discardFailedDetail'),
            life: 8000,
            closable: true,
          });
          this.afterMutation();
        },
      });
  }

  /** Close whichever dialog was open and refresh once its call settles. */
  private afterMutation(): void {
    this.recallTarget.set(null);
    this.cancelTarget.set(null);
    this.discardTarget.set(null);
    this.loadRequests();
    this.loadMetrics();
  }

  statusClass(status: RequestStatus): string {
    return `request-center__status request-center__status--${status.toLowerCase()}`;
  }

  statusKey(status: RequestStatus): string {
    return `requestCenter.value.${status.toLowerCase()}`;
  }

  formatTimestamp(row: RequestRow): string {
    return this.i18n.lang() === 'ar' ? formatTableTimestamp(row.date, 'ar') : row.timestamp;
  }

  /** The "Target Entity" cell: the Arabic name in Arabic, else the request title. */
  targetName(row: RequestRow): string {
    if (this.i18n.lang() !== 'ar') return row.targetEntity;
    // PROFILE requests carry a fixed English label (PROFILE_REQUEST_TITLE), not an entity name.
    if (row.type === 'Profile') return this.i18n.t('requestCenter.profileEditTitle');
    return row.targetEntityAr || row.targetEntity;
  }

  typeKey(type: RequestRow['type']): string {
    return `requestCenter.type.${type.toLowerCase()}`;
  }

  actionTypeKey(actionType: RequestRow['actionType']): string {
    return `requestCenter.actionType.${actionType.toLowerCase()}`;
  }
}
