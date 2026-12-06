import { CommonModule } from '@angular/common';
import { AuthService } from '../../../../core/services/auth.service';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, ViewChild, computed, inject, signal } from '@angular/core';
import {
  FormBuilder,
  FormGroup,
  ReactiveFormsModule,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MessageService } from 'primeng/api';
import { Table, TableLazyLoadEvent } from 'primeng/table';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, Subject, debounceTime, distinctUntilChanged, finalize, merge, of, switchMap } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { PrimeUIModules } from '../../../../core/prime.import';
import { AppSearch } from '../../../../shared/Components/app-search/app-search';
import { Button } from '../../../../shared/Components/button/button';
import { I18nService } from '../../../../shared/i18n/i18n.service';
import { TranslatePipe } from '../../../../shared/i18n/translate.pipe';
import { extractApiErrorMessage } from '../../../../shared/utils/api-error-message';
import {
  ActiveStoreOffer,
  OfferLocation,
  OffersForRedemptionPayload,
  RecordRedemptionPayload,
  RedemptionRow,
  RedemptionTransactionType,
  redemptionTransactionTypeKeys,
} from '../../models/redemption.model';
import {
  RedemptionCatalogueService,
  asLocationArray,
  asOfferArray,
  toTemplateOffer,
} from '../../services/redemption-catalogue.service';
import { RedemptionService } from '../../services/redemption.service';
import {
  TemplateOffer,
  branchLabel,
  buildRedemptionTemplate,
  downloadBlob,
} from '../../utils/redemption-template';

interface SelectOption {
  label: string;
  value: string;
}

function endOfToday(): Date {
  const today = new Date();
  today.setHours(23, 59, 59, 999);
  return today;
}

const notFutureDateValidator: ValidatorFn = (control) => {
  if (!control.value) return null;
  const date = control.value instanceof Date ? control.value : new Date(control.value);
  return !Number.isNaN(date.getTime()) && date > endOfToday() ? { futureDate: true } : null;
};

@Component({
  selector: 'app-redemption',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink, PrimeUIModules, AppSearch, Button, TranslatePipe],
  templateUrl: './redemption.html',
  styleUrl: './redemption.scss',
})
export class Redemption {
  readonly auth = inject(AuthService);
  private readonly fb = inject(FormBuilder);
  private readonly api = inject(RedemptionService);
  private readonly messageService = inject(MessageService);
  private readonly i18n = inject(I18nService);
  private readonly catalogueApi = inject(RedemptionCatalogueService);

  redemptionForm: FormGroup;

  readonly transactionTypes = computed<SelectOption[]>(() => {
    this.i18n.loadSeq();
    return Object.entries(redemptionTransactionTypeKeys).map(([value, key]) => ({
      value,
      label: this.i18n.t(key),
    }));
  });

  private readonly activeOffers = signal<ActiveStoreOffer[]>([]);
  private readonly offerLocations = signal<OfferLocation[]>([]);

  readonly offersLoading = signal(false);
  readonly branchesLoading = signal(false);
  readonly maxTransactionDate = endOfToday();
  readonly submitting = signal(false);
  readonly downloadingTemplate = signal(false);

  readonly offerOptions = computed<SelectOption[]>(() =>
    this.activeOffers().map((o) => ({
      value: o.offerId,
      label: this.catalogueApi.localized(o.offerTitle, o.offerTitleAr),
    })),
  );

  readonly branchOptions = computed<SelectOption[]>(() =>
    this.offerLocations()
      .map((l) => {
        const raw = l as unknown as Record<string, unknown>;
        const id = String(l.locationId ?? raw['_id'] ?? raw['id'] ?? '');
        const name = this.catalogueApi.localized(
          l.locationName ?? (raw['name'] as string),
          l.locationNameAr ?? (raw['nameAr'] as string),
        );
        const city = this.catalogueApi.localized(l.city, l.cityAr);
        return { value: id, label: branchLabel(name, city) || id };
      })
      .filter((o) => !!o.value),
  );

  readonly redemptions = signal<RedemptionRow[]>([]);
  readonly totalRecords = signal(0);
  readonly listLoading = signal(this.auth.canRead('redemptions'));
  readonly loadFailed = signal(false);
  readonly pageSize = signal(10);

  /** Which transaction type the list is filtered to. */
  readonly listType = signal<RedemptionTransactionType>('SINGLE');
  @ViewChild(Table) private listTable!: Table;

  // Server-side search: offer title (EN/AR), badge, mobile, membershipId. API caps it at 120 chars.
  readonly search = signal('');
  private readonly searchInput = new Subject<string>();

  onSearchInput(value: string): void {
    this.searchInput.next(value.trim().slice(0, 120));
  }

  /** One skeleton-width modifier per column, so the loading row can't drift out of
   *  step with the header. COLLECTIVE drops membership ID and splits the date column. */
  get skeletonCells(): string[] {
    const collective = this.listType() === 'COLLECTIVE';
    return [
      ...(collective ? [] : ['id']),
      'text', // transaction type
      'wide', // offer
      'text', // total amount (inc. VAT)
      'text', // total amount paid
      'text', // discount amount
      ...(collective ? ['text', 'text'] : ['text']), // dates
    ];
  }

  get columnCount(): number {
    return this.skeletonCells.length;
  }

  selectListType(value: RedemptionTransactionType): void {
    if (this.listType() === value) return;
    this.listType.set(value);
    // reset() sends the paginator back to page 1 and re-emits onLazyLoad.
    this.listTable.reset();
  }

  /** While loading, feed the table falsy rows so PrimeNG renders the skeleton body. */
  readonly redemptionRows = computed(() =>
    this.listLoading()
      ? new Array(this.pageSize()).fill(null)
      : this.redemptions().map((r) => ({
          ...r,
          offer: this.catalogueApi.localized(r.offerTitle, r.offerTitleAr),
          type: this.transactionTypes().find((t) => t.value === r.transactionType)?.label ?? '—',
          transactionDate: this.formatDate(r.transactionDate),
          startDate: this.formatDate(r.startDate),
          endDate: this.formatDate(r.endDate),
        })),
  );

  /** Read in UTC: the API sends day boundaries (00:00:00Z / 23:59:59Z), so a local
   *  offset would drag the end date onto the next day. */
  private formatDate(value: string | undefined): string {
    if (!value) return '—';
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return '—';
    return parsed.toLocaleDateString(this.i18n.lang() === 'ar' ? 'ar' : 'en-US', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
  }

  constructor() {
    this.redemptionForm = this.fb.group({
      transactionType: ['SINGLE', Validators.required],
      membershipId: ['', [Validators.required, Validators.pattern(/^\d+$/)]],
      mobileNumber: ['', Validators.pattern(/^\d+$/)],
      badgeNumber: ['', Validators.pattern(/^\d+$/)],
      transactionDate: ['', [Validators.required, notFutureDateValidator]],
      startDate: [''],
      endDate: [''],
      offer: [null, Validators.required],
      branch: [null],
      totalInvoiceAmount: ['', [Validators.required, Validators.pattern(/^\d+(?:\.\d+)?$/)]],
      totalAmountPaid: ['', [Validators.required, Validators.pattern(/^\d+(?:\.\d+)?$/)]],
      currency: ['', Validators.required],
      // Derived from the two amounts below, never typed in.
      discountAmount: [{ value: '', disabled: true }],
    });

    merge(
      this.redemptionForm.get('totalInvoiceAmount')!.valueChanges,
      this.redemptionForm.get('totalAmountPaid')!.valueChanges,
    ).subscribe(() => this.updateDiscountAmount());

    this.redemptionForm
      .get('transactionType')!
      .valueChanges.subscribe(() => this.updateTransactionValidators());

    this.redemptionForm.get('offer')!.valueChanges.subscribe((offerId: string | null) => {
      this.redemptionForm.get('branch')!.reset(null, { emitEvent: false });
      this.offerLocations.set([]);
      if (offerId) this.loadOfferLocations(offerId);
    });

    // Offers depend on the dates: only offers active then can be redeemed.
    // transactionType is in here because updateTransactionValidators clears the dates
    // silently — without it, an in-flight request would land in the other mode.
    merge(
      this.redemptionForm.get('transactionType')!.valueChanges,
      this.redemptionForm.get('transactionDate')!.valueChanges,
      this.redemptionForm.get('startDate')!.valueChanges,
      this.redemptionForm.get('endDate')!.valueChanges,
    )
      .pipe(switchMap(() => this.offersForDates()))
      .subscribe((offers) => this.activeOffers.set(asOfferArray(offers)));

    this.searchInput
      .pipe(debounceTime(350), distinctUntilChanged(), takeUntilDestroyed())
      .subscribe((value) => {
        this.search.set(value);
        // reset() sends the paginator back to page 1 and re-emits onLazyLoad.
        this.listTable.reset();
      });
  }

  /** Re-reads the form, so one stream covers both SINGLE and COLLECTIVE. */
  private offersForDates(): Observable<ActiveStoreOffer[]> {
    this.redemptionForm.get('offer')!.reset(null);
    this.activeOffers.set([]);

    const payload = this.offersPayload();
    if (!payload) return of<ActiveStoreOffer[]>([]);

    this.offersLoading.set(true);
    return this.api.getOffersForRedemption(payload).pipe(
      catchError((err: HttpErrorResponse) => {
        console.error('Failed to load offers for the selected dates', err);
        this.showError('redemption.toast.offersFailed', err);
        return of<ActiveStoreOffer[]>([]);
      }),
      finalize(() => this.offersLoading.set(false)),
    );
  }

  /** null while the dates needed for a lookup are missing or contradictory. */
  private offersPayload(): OffersForRedemptionPayload | null {
    const { transactionDate, startDate, endDate } = this.redemptionForm.getRawValue();

    if (!this.isCollectiveTransaction) {
      return transactionDate && !this.redemptionForm.get('transactionDate')?.hasError('futureDate')
        ? { transactionType: 'SINGLE', transactionDate: this.toIsoDate(transactionDate) }
        : null;
    }

    if (
      !startDate ||
      !endDate ||
      this.isDateRangeInvalid ||
      this.redemptionForm.get('startDate')?.hasError('futureDate') ||
      this.redemptionForm.get('endDate')?.hasError('futureDate')
    ) return null;
    return {
      transactionType: 'COLLECTIVE',
      startDate: this.toIsoDate(startDate),
      endDate: this.toIsoDate(endDate, true),
    };
  }

  // The list loads itself: p-table is lazy, so it emits onLazyLoad on init.

  get isCollectiveTransaction(): boolean {
    return this.redemptionForm.get('transactionType')?.value === 'COLLECTIVE';
  }

  get canSubmit(): boolean {
    return !this.submitting();
  }

  /** Offers come from the dates, so the select stays shut until they are picked. */
  get isOfferLocked(): boolean {
    return !this.offersPayload();
  }

  get isBranchLocked(): boolean {
    return !this.redemptionForm.get('offer')?.value;
  }

  warnOfferNeedsDate(): void {
    if (!this.isOfferLocked) return;
    const range = this.isCollectiveTransaction;
    this.messageService.add({
      severity: 'warn',
      summary: this.i18n.t(
        range ? 'redemption.toast.offerNeedsRangeSummary' : 'redemption.toast.offerNeedsDateSummary',
      ),
      detail: this.i18n.t(
        range ? 'redemption.toast.offerNeedsRangeDetail' : 'redemption.toast.offerNeedsDateDetail',
      ),
      life: 4000,
    });
  }

  warnBranchNeedsOffer(): void {
    if (!this.isBranchLocked) return;
    this.messageService.add({
      severity: 'warn',
      summary: this.i18n.t('redemption.toast.branchNeedsOfferSummary'),
      detail: this.i18n.t('redemption.toast.branchNeedsOfferDetail'),
      life: 4000,
    });
  }

  private updateTransactionValidators(): void {
    const collective = this.isCollectiveTransaction;

    const rules: Record<string, ValidatorFn[]> = {
      membershipId: collective ? [] : [Validators.required, Validators.pattern(/^\d+$/)],
      transactionDate: collective ? [] : [Validators.required, notFutureDateValidator],
      startDate: collective ? [Validators.required, notFutureDateValidator] : [],
      endDate: collective ? [Validators.required, notFutureDateValidator] : [],
      offer: collective ? [] : [Validators.required],
    };

    for (const [field, validators] of Object.entries(rules)) {
      const control = this.redemptionForm.get(field)!;
      control.setValidators(validators);
      control.updateValueAndValidity({ emitEvent: false });
    }

    const toClear = collective
      ? ['transactionDate', 'membershipId', 'mobileNumber', 'badgeNumber']
      : ['startDate', 'endDate'];
    for (const field of toClear) {
      this.redemptionForm.get(field)!.reset('', { emitEvent: false });
    }
  }

  /** Paid more than the invoice — same rule the bulk upload applies per row. */
  get isDiscountNegative(): boolean {
    const { totalInvoiceAmount, totalAmountPaid } = this.redemptionForm.getRawValue();
    return this.discountFor(totalInvoiceAmount, totalAmountPaid) < 0;
  }

  get discountNegativeMessage(): string {
    return this.i18n.t('redemption.upload.negativeAmount', {
      field: this.i18n.t('redemption.label.discountAmount'),
    });
  }

  get isDateRangeInvalid(): boolean {
    if (!this.isCollectiveTransaction) return false;
    const { startDate, endDate } = this.redemptionForm.getRawValue();
    if (!startDate || !endDate) return false;
    return new Date(startDate).getTime() > new Date(endDate).getTime();
  }

  private loadOfferLocations(offerId: string): void {
    this.branchesLoading.set(true);
    this.api
      .getOfferLocations(offerId)
      .pipe(finalize(() => this.branchesLoading.set(false)))
      .subscribe({
        next: (locations) => {
          const list = asLocationArray(locations);
          this.offerLocations.set(list);
          if (!list.length) {
            console.warn('[redemption] No branches returned for offer', offerId, locations);
          }
        },
        error: (err: HttpErrorResponse) => {
          console.error('Failed to load offer locations', err);
          this.offerLocations.set([]);
          this.showError('redemption.toast.branchesFailed', err);
        },
      });
  }

  private loadRedemptions(page: number, pageSize: number): void {
    if (!this.auth.canRead('redemptions')) {
      this.listLoading.set(false);
      return;
    }

    this.listLoading.set(true);
    this.loadFailed.set(false);
    this.api
      .getRedemptions(page, pageSize, this.listType(), this.search() || undefined)
      .pipe(finalize(() => this.listLoading.set(false)))
      .subscribe({
        next: (res) => {
          this.redemptions.set(res?.data ?? []);
          this.totalRecords.set(res?.total ?? 0);
        },
        error: (err: HttpErrorResponse) => {
          console.error('Failed to load redemptions', err);
          this.redemptions.set([]);
          this.totalRecords.set(0);
          this.loadFailed.set(true);
        },
      });
  }

  onLazyLoad(event: TableLazyLoadEvent): void {
    const rows = event.rows ?? this.pageSize();
    const page = Math.floor((event.first ?? 0) / rows) + 1;
    this.pageSize.set(rows);
    this.loadRedemptions(page, rows);
  }

  downloadTemplate(): void {
    if (this.downloadingTemplate()) return;
    this.downloadingTemplate.set(true);

    this.catalogueApi.loadOfferCatalogue(true)
      .pipe(finalize(() => this.downloadingTemplate.set(false)))
      .subscribe({
        next: (catalogue) => this.generateTemplateFile(catalogue.map(toTemplateOffer)),
        error: (err: HttpErrorResponse) => {
          console.error('Failed to build redemption template', err);
          this.showError('redemption.toast.templateFailed', err);
        },
      });
  }

  private async generateTemplateFile(offers: TemplateOffer[]): Promise<void> {
    try {
      const blob = await buildRedemptionTemplate(offers, {
        sheetName: this.i18n.t('redemption.template.sheetName'),
        listsSheetName: this.i18n.t('redemption.template.listsSheetName'),
        membershipId: this.i18n.t('redemption.label.membershipId'),
        mobileNumber: this.i18n.t('redemption.label.mobileNumber'),
        badgeNumber: this.i18n.t('redemption.label.badgeNumber'),
        transactionType: this.i18n.t('redemption.label.transactionType'),
        offer: this.i18n.t('redemption.label.offer'),
        branch: this.i18n.t('redemption.label.branch'),
        transactionDate: this.i18n.t('redemption.label.transactionDate'),
        startDate: this.i18n.t('redemption.label.startDate'),
        endDate: this.i18n.t('redemption.label.endDate'),
        totalInvoiceAmount: this.i18n.t('redemption.label.totalInvoiceAmount'),
        totalAmountPaid: this.i18n.t('redemption.label.totalAmountPaid'),
        currency: this.i18n.t('redemption.label.currency'),
        discountAmount: this.i18n.t('redemption.label.discountAmount'),
        discountAmountPrompt: this.i18n.t('redemption.label.discountAmountHint'),
        listsOfferHeader: this.i18n.t('redemption.label.offer'),
        listsRefHeader: this.i18n.t('redemption.template.reference'),
        listsStartHeader: this.i18n.t('redemption.template.offerStart'),
        listsEndHeader: this.i18n.t('redemption.template.offerEnd'),
        membershipIdPrompt: this.i18n.t('redemption.template.membershipIdPrompt'),
        mobileNumberPrompt: this.i18n.t('redemption.template.mobileNumberPrompt'),
        badgeNumberPrompt: this.i18n.t('redemption.template.badgeNumberPrompt'),
        transactionDatePrompt: this.i18n.t('redemption.template.transactionDatePrompt'),
        startDatePrompt: this.i18n.t('redemption.template.startDatePrompt'),
        endDatePrompt: this.i18n.t('redemption.template.endDatePrompt'),
        dateInvalidTitle: this.i18n.t('redemption.template.dateInvalidTitle'),
        dateInvalidMessage: this.i18n.t('redemption.template.dateInvalidMessage'),
        noBranches: this.i18n.t('redemption.template.noBranches'),
        invalidValueTitle: this.i18n.t('redemption.template.invalidTitle'),
        invalidValueMessage: this.i18n.t('redemption.template.invalidMessage'),
      });

      const stamp = new Date().toISOString().slice(0, 10);
      downloadBlob(blob, `${this.i18n.t('redemption.template.fileName')}-${stamp}.xlsx`);
    } catch (err) {
      console.error('Failed to generate redemption template file', err);
      this.messageService.add({
        severity: 'error',
        summary: this.i18n.t('redemption.toast.templateFailed'),
        detail: this.i18n.t('redemption.toast.genericErrorDetail'),
        life: 6000,
        closable: true,
      });
    }
  }

  submit(): void {
    if (this.redemptionForm.invalid || this.isDateRangeInvalid || this.isDiscountNegative) {
      this.redemptionForm.markAllAsTouched();
      const invalidNumber = [
        'membershipId',
        'mobileNumber',
        'badgeNumber',
        'totalInvoiceAmount',
        'totalAmountPaid',
      ].some((field) =>
        this.redemptionForm.get(field)?.hasError('pattern'),
      );
      const futureDate = ['transactionDate', 'startDate', 'endDate'].some((field) =>
        this.redemptionForm.get(field)?.hasError('futureDate'),
      );
      this.messageService.add({
        severity: 'warn',
        summary: this.i18n.t(
          futureDate
            ? 'redemption.toast.futureDateSummary'
            : invalidNumber
              ? 'redemption.toast.invalidNumberSummary'
              : 'redemption.toast.invalidSummary',
        ),
        detail: this.redemptionForm.invalid
          ? this.i18n.t(
              futureDate
                ? 'redemption.toast.futureDateDetail'
                : invalidNumber
                  ? 'redemption.toast.invalidNumberDetail'
                  : 'redemption.toast.invalidDetail',
            )
          : this.isDateRangeInvalid
            ? this.i18n.t('redemption.toast.dateRangeInvalidDetail')
            : this.discountNegativeMessage,
        life: 4000,
      });
      return;
    }

    const v = this.redemptionForm.getRawValue();
    const mobileNumber = String(v.mobileNumber ?? '').trim();
    const badgeNumber = String(v.badgeNumber ?? '').trim();
    const branchId = String(v.branch ?? '').trim();
    const membershipRaw = String(v.membershipId ?? '').trim();

    const common = {
      totalAmountIncVat: this.toNumber(v.totalInvoiceAmount),
      totalAmountPaid: this.toNumber(v.totalAmountPaid),
      currency: String(v.currency ?? '')
        .trim()
        .toUpperCase(),
      discountAmount: this.discountFor(v.totalInvoiceAmount, v.totalAmountPaid),
      ...(branchId ? { branchId } : {}),
    };

    const payload: RecordRedemptionPayload = this.isCollectiveTransaction
      ? {
          ...common,
          transactionType: 'COLLECTIVE',
          ...(v.offer ? { offerId: String(v.offer) } : {}),
          startDate: this.toIsoDate(v.startDate),
          endDate: this.toIsoDate(v.endDate, true),
        }
      : {
          ...common,
          transactionType: 'SINGLE',
          offerId: String(v.offer),
          membershipId: Number(membershipRaw),
          transactionDate: this.toIsoDate(v.transactionDate),
          ...(mobileNumber ? { mobileNumber } : {}),
          ...(badgeNumber ? { badgeNumber } : {}),
        };

    this.submitting.set(true);
    this.api
      .recordRedemption(payload)
      .pipe(finalize(() => this.submitting.set(false)))
      .subscribe({
        next: () => {
          this.messageService.add({
            severity: 'success',
            summary: this.i18n.t('redemption.toast.successSummary'),
            detail: this.i18n.t('redemption.toast.successDetail'),
            life: 3000,
          });
          this.resetForm();
          this.loadRedemptions(1, this.pageSize());
        },
        error: (err: HttpErrorResponse) => {
          console.error('Failed to record redemption', err);
          this.showError('redemption.toast.submitFailed', err);
        },
      });
  }

  private resetForm(): void {
    this.redemptionForm.reset({
      transactionType: 'SINGLE',
      membershipId: '',
      mobileNumber: '',
      badgeNumber: '',
      transactionDate: '',
      startDate: '',
      endDate: '',
      offer: null,
      branch: null,
      totalInvoiceAmount: '',
      totalAmountPaid: '',
      currency: '',
      discountAmount: '',
    });
    this.offerLocations.set([]);
  }

  private discountFor(invoice: unknown, paid: unknown): number {
    return Math.round((this.toNumber(invoice) - this.toNumber(paid)) * 100) / 100;
  }

  private updateDiscountAmount(): void {
    const { totalInvoiceAmount, totalAmountPaid } = this.redemptionForm.getRawValue();
    const ready = String(totalInvoiceAmount ?? '').trim() && String(totalAmountPaid ?? '').trim();
    this.redemptionForm
      .get('discountAmount')!
      .setValue(ready ? this.discountFor(totalInvoiceAmount, totalAmountPaid).toFixed(2) : '', {
        emitEvent: false,
      });
  }

  private toNumber(value: unknown): number {
    const n = Number(String(value ?? '').trim());
    return Number.isFinite(n) ? n : 0;
  }

  private toIsoDate(value: unknown, endOfDay = false): string {
    const parsed = value instanceof Date ? value : new Date(String(value ?? ''));
    const date = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
    const ms = endOfDay
      ? Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 0)
      : Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
    return new Date(ms).toISOString();
  }

  private showError(summaryKey: string, err: HttpErrorResponse): void {
    if (err.status === 0) return;
    this.messageService.add({
      severity: 'error',
      summary: this.i18n.t(summaryKey),
      detail: extractApiErrorMessage(err) ?? this.i18n.t('redemption.toast.genericErrorDetail'),
      life: 6000,
      closable: true,
    });
  }
}
