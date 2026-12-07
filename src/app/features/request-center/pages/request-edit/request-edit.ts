import { CommonModule } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { MessageService } from 'primeng/api';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../shared/i18n/i18n.service';
import { TranslatePipe } from '../../../../shared/i18n/translate.pipe';
import { BackButton } from '../../../../shared/Components/back-button/back-button';
import { Button } from '../../../../shared/Components/button/button';
// import { CancelButton } from '../../../../shared/Components/cancel-button/cancel-button';
import { RequestCenterApiService } from '../../services/request-center-api.service';
import { ApiRequestStatus, RequestDetailsResponse } from '../../models/request-api.model';
import { buildProposedEntity } from '../../models/request-entity-view.mapper';
import {
  fromBranchFormModel,
  fromBranchFormSubmit,
  mergeRequestData,
  toBranchFormModel,
  toProfileEditData,
} from '../../models/request-edit.mapper';
import { OfferForm, OfferFormSubmit } from '../../../../shared/Components/offer-form/offer-form';
import { BranchForm, BranchFormModel, BranchFormSubmit } from '../../../Branches/pages/branch-form/branch-form';
import { VendorProfileEditForm } from '../../../Profile/components/vendor-profile-edit-form/vendor-profile-edit-form';
import { VendorProfileEditData } from '../../../Profile/models/vendor-profile-edit.model';
import { PROFILE_REQUEST_TITLE } from '../../../Profile/pages/edit-vendor-profile-page/edit-vendor-profile-page';
import { toVendorSchemaPayload, VendorClassificationOption } from '../../../Profile/models/vendor-profile-request.mapper';
import { VendorProfileService } from '../../../Profile/pages/vendor-profile.service';
import { getChangedFields } from '../../../../shared/utils/object-diff';
import { extractApiErrorMessage } from '../../../../shared/utils/api-error-message';
 
/** Mirrors the backend's EDITABLE_STATUSES — once the admin's decision sticks, it's read-only. */
export const EDITABLE_REQUEST_STATUSES: ApiRequestStatus[] = ['DRAFT', 'SUBMITTED', 'RETURNED'];
 
/**
* Edit a pending request.
*
* The vendor edits the *request*, not the entity, so this page reuses the real offer / profile
* / branch forms — seeded with the request's proposed entity (live values overlaid with what
* the request already changes) — and saves through PUT /cmsVendor/requests/{id} instead of
* raising a new request.
*/
@Component({
  selector: 'app-request-edit',
  standalone: true,
  imports: [
    CommonModule,
    TranslatePipe,
    BackButton,
    Button,
    // CancelButton,
    OfferForm,
    BranchForm,
    VendorProfileEditForm,
  ],
  templateUrl: './request-edit.html',
  styleUrl: './request-edit.scss',
})
export class RequestEdit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(RequestCenterApiService);
  private readonly i18n = inject(I18nService);
  private readonly messageService = inject(MessageService);
  private readonly vendorProfile = inject(VendorProfileService);
 
  readonly requestId = this.route.snapshot.paramMap.get('id') ?? '';
 
  /** Ref name differs from the property so the template variable doesn't shadow the query. */
  private readonly profileForm = viewChild<VendorProfileEditForm>('profileFormRef');
 
  readonly details = signal<RequestDetailsResponse | null>(null);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly loadError = signal<string | null>(null);
 
  readonly entityType = computed(() => this.details()?.entityType ?? null);
  readonly requestType = computed(() => this.details()?.requestType ?? 'UPDATE');
 
  /** Live entity overlaid with this request's edits — what the vendor should see in the form. */
  private readonly proposed = computed(() => buildProposedEntity(this.details()));
 
  /** OfferForm.mapOfferToForm reads the raw offer-document shape, which `proposed` already is. */
  readonly offerFormData = computed(() => (this.details() ? this.proposed() : null));
  readonly branchFormData = computed(() => (this.details() ? toBranchFormModel(this.proposed()) : null));
  readonly profileData = computed(() => toProfileEditData(this.proposed()));
  readonly classificationOptions = signal<VendorClassificationOption[]>([]);
 
  constructor() {
    this.loadRequest();
 
    // The profile form renders before the request arrives, so re-seed it (and its
    // change-detection baseline) once the data lands. Seeding is untracked: reset() reads the
    // form's own value signals, and tracking them here would patch the vendor's typing straight
    // back to the loaded values on every keystroke.
    effect(() => {
      const data = this.profileData();
      const form = this.profileForm();
      const loading = this.loading();
      untracked(() => {
        if (form && !loading) form.reset(data);
      });
    });
  }
 
  /** Optional: without the list the picker is empty and the request's classification is kept as-is. */
  private loadClassifications(): void {
    this.vendorProfile.getClassifications().subscribe({
      next: (res) => this.classificationOptions.set(res?.classifications ?? []),
      error: (err) => console.error('Failed to load vendor classifications', err),
    });
  }

  private loadRequest(): void {
    if (!this.requestId) {
      this.loading.set(false);
      return;
    }
 
    this.loading.set(true);
    this.api
      .getDetails(this.requestId)
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (details) => {
          // A request the admin has already decided on cannot be edited (the backend rejects
          // it too) — send the vendor back to the read-only view rather than showing a form
          // whose save is guaranteed to fail.
          // A CANCEL request has no fields of its own. Only a RETURNED one is edited here, and
          // editing it turns it into an UPDATE (see isCancelConversion); any other CANCEL goes
          // back to the detail page, e.g. when this URL is opened directly.
          const cancelNotReturned = details.requestType === 'CANCEL' && details.status !== 'RETURNED';
          if (!EDITABLE_REQUEST_STATUSES.includes(details.status) || cancelNotReturned) {
            this.goBack();
            return;
          }
          this.details.set(details);
          if (details.entityType === 'PROFILE') this.loadClassifications();
        },
        error: (err) => {
          console.error('Failed to load request for editing', err);
          this.loadError.set(
            extractApiErrorMessage(err) ?? this.i18n.t('requestCenter.detail.changesFailed'),
          );
        },
      });
  }
 
  goBack(): void {
    this.router.navigate(['/request-center', this.requestId]);
  }
 
  // ---- Saves ---------------------------------------------------------------
 
  onOfferSave(event: OfferFormSubmit, asDraft = false): void {
    // An UPDATE request stores the diff and a CREATE request the whole payload — exactly the
    // split create-offer/edit-offer already make when raising one.
    const payload = event.payload as unknown as Record<string, unknown>;
    // The form runs in edit mode, so changedFields is the diff against the seeded request.
    const edits = event.changedFields ?? {};
    const data = this.requestType() === 'CREATE' ? getChangedFields(null, payload) : edits;
 
    this.persist(data, edits, String(payload?.['title'] ?? ''), asDraft);
  }

onBranchSave(event: BranchFormSubmit, asDraft = false): void {
  const full = fromBranchFormSubmit(event);
  const edits = getChangedFields(fromBranchFormModel(this.branchFormData() ?? {}), full);
  const data = this.requestType() === 'CREATE' ? full : edits;
  this.persist(data, edits, event.payload.branch_name ?? '', asDraft);
}
 
  /** The profile form has no footer of its own — the hosting page owns the save button. */
  triggerProfileSave(): void {
    this.profileForm()?.onUpdateChanges();
  }
 
  onProfileSave(payload: VendorProfileEditData, asDraft = false): void {
    const full = toVendorSchemaPayload(payload);
    // Newly cropped images stay in as `File`s — the request is posted as multipart, so the
    // API service lifts them out into their own parts.
    const edits = getChangedFields(toVendorSchemaPayload(this.profileData()), full);
    const data = this.requestType() === 'CREATE' ? getChangedFields(null, full) : edits;
 
    // Same fixed title the profile page sends, so editing a request never renames it.
    this.persist(data, edits, PROFILE_REQUEST_TITLE, asDraft);
  }

  /** Only a RETURNED request offers "Save as draft" alongside cancel and resubmit. */
  readonly isReturned = computed(() => this.details()?.status === 'RETURNED');

  /**
   * A returned CANCEL being edited. A cancellation cannot carry field changes (the backend refuses
   * them), so saving edits turns the request into an UPDATE of the same offer or branch: once
   * approved, it keeps running with the changes instead of being cancelled. Resubmitting without
   * edits stays on the detail page's Resubmit, which keeps it a cancellation.
   */
  readonly isCancelConversion = computed(() => this.details()?.requestType === 'CANCEL');

  readonly isResubmission = computed(() => {
    const status = this.details()?.status;
    return status === 'RETURNED' || status === 'SUBMITTED';
  });
 
  readonly submitButtonLabel = computed(() => {
    this.i18n.loadSeq();
    return this.isResubmission()
      ? this.i18n.t('requestCenter.edit.saveAndResubmit')
      : this.i18n.t('requestCenter.edit.saveChanges');
  });
 
  /**
   * PUT /cmsVendor/requests/{id}. Only `title` and `requestData` are sent — entityType,
   * entityId and requestType are the request's identity and must not change. If the request
   * was RETURNED or SUBMITTED, actionType: 'SUBMIT' is sent to resubmit it; `asDraft` sends
   * actionType: 'DRAFT' instead.
   *
   * `edits` is what the vendor changed on this page. It gates the save: the merged requestData
   * is never empty (an UPDATE keeps its earlier edits, a CREATE its whole payload), so checking
   * that would let a RETURNED request be resubmitted untouched.
   */
  private persist(
    formData: Record<string, unknown>,
    edits: Record<string, unknown>,
    title: string,
    asDraft = false,
  ): void {
    if (this.saving()) return;
 
    const details = this.details();
    if (!details) return;
 
    const converting = this.isCancelConversion();
    if (Object.keys(edits).length === 0) {
      this.toast(
        'info',
        'requestCenter.edit.noChangesSummary',
        converting ? 'requestCenter.edit.cancelNoChangesDetail' : 'requestCenter.edit.noChangesDetail',
      );
      return;
    }

    // A converted CANCEL is saved as the UPDATE it becomes (its own requestData is always empty).
    const requestType = converting ? 'UPDATE' : details.requestType;
    const requestData = mergeRequestData(
      requestType,
      details.requestData ?? {},
      formData,
    );

    if (details.entityType === 'OFFER') {
      requestData['targetAudience'] = ['all'];
    }
 
    this.saving.set(true);
    const isResubmit = !asDraft && this.isResubmission();
    this.api
      .update(this.requestId, {
        title: title || details.title,
        ...(converting ? { requestType: 'UPDATE' as const } : {}),
        requestData,
        ...(asDraft ? { actionType: 'DRAFT' as const } : isResubmit ? { actionType: 'SUBMIT' as const } : {}),
      })
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: () => {
          if (asDraft) {
            this.toast('success', 'requestCenter.edit.draftSavedSummary', 'requestCenter.edit.draftSavedDetail');
          } else if (isResubmit) {
            this.toast('success', 'requestCenter.edit.resubmittedSummary', 'requestCenter.edit.resubmittedDetail');
          } else {
            this.toast('success', 'requestCenter.edit.savedSummary', 'requestCenter.edit.savedDetail');
          }
          this.goBack();
        },
        error: (err: HttpErrorResponse) => {
          console.error('Failed to update request', err);
          this.messageService.add({
            severity: 'error',
            summary: this.i18n.t('requestCenter.edit.failedSummary'),
            detail: extractApiErrorMessage(err) ?? this.i18n.t('requestCenter.edit.failedDetail'),
            life: 8000,
            closable: true,
          });
        },
      });
  }
 
  private toast(severity: 'success' | 'error' | 'info', summaryKey: string, detailKey: string): void {
    this.messageService.add({
      severity,
      summary: this.i18n.t(summaryKey),
      detail: this.i18n.t(detailKey),
      life: 3000,
    });
  }
}
