import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, HostListener, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { MenuItem, MessageService } from 'primeng/api';
import { catchError, distinctUntilChanged, finalize, forkJoin, map, of } from 'rxjs';
import { OfferDetailService } from '../../../Offers/services/offer-detail.service';
import { AuthService } from '../../../../core/services/auth.service';

interface AffectedOffer {
  offerId: string;
  title: string;
  subtitle: string;
  image: string;
}
import { PrimeUIModules } from '../../../../core/prime.import';
import { I18nService } from '../../../../shared/i18n/i18n.service';
import { TranslatePipe } from '../../../../shared/i18n/translate.pipe';
import { BackButton } from '../../../../shared/Components/back-button/back-button';
import { Button } from '../../../../shared/Components/button/button';
import { ConfirmationPopUp } from '../../../../shared/Components/confirmation-pop-up/confirmation-pop-up';
import { RequestCenterService } from '../../services/request-center.service';
import { RequestCenterApiService } from '../../services/request-center-api.service';
import { RequestStatus, RequestTimelineStep } from '../../models/request.model';
import {
  buildRequestView,
  changeFieldLabelKey,
  formatChangeValue,
  RequestViewField,
  RequestViewSection,
} from '../../models/request-change.model';
import {
  buildEditedFieldSet,
  buildProposedEntity,
  toBranchView,
  isPwdAvailable,
  toOfferDetailsView,
  toProfileRequestView,
} from '../../models/request-entity-view.mapper';
import { OfferHeroVendor } from '../../../Offers/Components/offer-hero-card/offer-hero-card';
import { BranchesService } from '../../../Branches/services/branches.service';
import { VendorProfileService } from '../../../Profile/pages/vendor-profile.service';
import { VendorClassificationOption } from '../../../Profile/models/vendor-profile-request.mapper';
import {
  RequestAdminAction,
  RequestChangeResponse,
  RequestDetailsResponse,
  RequestHistoryResponse,
} from '../../models/request-api.model';
import { extractApiErrorMessage } from '../../../../shared/utils/api-error-message';
import { toVendorMediaUrl } from '../../../../shared/utils/media-url';
import { RequestOfferDetail } from '../../components/request-offer-detail/request-offer-detail';
import { RequestProfileDetail } from '../../components/request-profile-detail/request-profile-detail';
import { RequestBranchDetail } from '../../components/request-branch-detail/request-branch-detail';
import { HotelRoomsListComponent } from '../../../Offers/Components/hotel-room-card/hotel-room-card';
import { AccessDenied } from '../../../../shared/Components/access-denied/access-denied';

/** Admin queue routing is not part of the vendor-visible request lifecycle. */
const VENDOR_HIDDEN_HISTORY_ACTIONS = new Set(['ASSIGNED', 'UNASSIGNED']);

function vendorVisibleHistory(entries: RequestHistoryResponse[]): RequestHistoryResponse[] {
  return entries.filter(
    (entry) => !VENDOR_HIDDEN_HISTORY_ACTIONS.has(String(entry.action ?? '').toUpperCase()),
  );
}

/**
 * Location ids as stored on an offer, which vary by source: plain strings in a request
 * payload, `{ $oid }` wrappers straight off a Mongo document.
 */
function toIdList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => {
      if (typeof entry === 'string') return entry;
      const record = (entry ?? {}) as Record<string, unknown>;
      return String(record['$oid'] ?? record['id'] ?? record['_id'] ?? '');
    })
    .filter(Boolean);
}

/** A diff value that holds ids: an array, a JSON array string, or a single id. */
function parseIdArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return [];
  const trimmed = value.trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // not JSON — fall through to the single-id reading
    }
  }
  return [trimmed];
}

/** An object value, whether it arrives as one or as a JSON string. */
function toRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed.startsWith('{')) return null;
    try {
      const parsed = JSON.parse(trimmed);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * The diff reports the whole hotel block as one `hotel_details` change, which would render as
 * raw JSON. Split it into one row per sub-field so amenities and rooms reach their renderers,
 * keeping only the sub-fields that actually differ.
 */
function expandHotelDetails(change: RequestChangeResponse): RequestChangeResponse[] {
  if (!/^hotel_?details$/i.test(change.field ?? '')) return [change];

  const oldRecord = toRecord(change.oldValue) ?? {};
  const newRecord = toRecord(change.newValue) ?? {};
  const keys = [...new Set([...Object.keys(oldRecord), ...Object.keys(newRecord)])];
  if (!keys.length) return [change];

  return keys
    .map((key) => ({
      ...change,
      _id: `${change._id ?? change.field}:${key}`,
      field: key,
      oldValue: oldRecord[key],
      newValue: newRecord[key],
    }))
    .filter((row) => JSON.stringify(row.oldValue ?? null) !== JSON.stringify(row.newValue ?? null));
}

function parseRoomDetails(value: unknown): any[] {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return parsed;
        if (parsed && typeof parsed === 'object') {
          if (Array.isArray(parsed.roomDetails)) return parsed.roomDetails;
          if (Array.isArray(parsed.rooms)) return parsed.rooms;
          return [parsed];
        }
      } catch {
        return [];
      }
    }
  }
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    if (Array.isArray(record['roomDetails'])) return record['roomDetails'] as any[];
    if (Array.isArray(record['rooms'])) return record['rooms'] as any[];
  }
  return [];
}

function parseAmenitiesList(value: unknown): string[] {
  if (!value) return [];
  const list: string[] = [];
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === 'string') {
        const parts = item.split(/[,،]+/).map((s) => s.trim()).filter(Boolean);
        list.push(...parts);
      }
    }
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      try {
        const parsed = JSON.parse(trimmed);
        return parseAmenitiesList(parsed);
      } catch {
        // not JSON
      }
    }
    const parts = trimmed.split(/[,،]+/).map((s) => s.trim()).filter(Boolean);
    list.push(...parts);
  }
  return list;
}

const IMAGE_PATH = /\.(png|jpe?g|webp|gif|avif|svg)(\?|$)/i;

/**
 * A diff value that is an image, as a renderable URL — '' for anything else.
 *
 * Keyed off the value, not a list of field names: every image field the backend ever adds
 * renders as a thumbnail without this having to know about it.
 */
function toImageUrl(value: unknown): string {
  const raw = typeof value === 'string' ? value : (value as { url?: string } | null)?.url;
  return typeof raw === 'string' && IMAGE_PATH.test(raw) ? toVendorMediaUrl(raw) : '';
}

/**
 * How each logged action renders. The audit trail speaks in verbs (`RETURNED`), the timeline
 * in outcomes ("Returned for Changes") — this is the one place that translation lives.
 */
const ACTION_META: Record<string, { titleKey: string; descriptionKey: string; tone?: 'danger' | 'muted' | 'warning' }> = {
  SUBMITTED: { titleKey: 'submitted.title', descriptionKey: 'submitted.description' },
  APPROVED: { titleKey: 'approved.title', descriptionKey: 'approved.description' },
  REJECTED: { titleKey: 'rejected.title', descriptionKey: 'rejected.description', tone: 'danger' },
  RETURNED: { titleKey: 'returned.title', descriptionKey: 'returned.description', tone: 'warning' },
  RECALLED: { titleKey: 'recalled.title', descriptionKey: 'recalled.description', tone: 'muted' },
  CANCELLED: { titleKey: 'cancelled.title', descriptionKey: 'cancelled.description', tone: 'muted' },
};

/** `VENDOR_ADMIN` → `Vendor Admin`. Roles are stored as enum-ish constants, not labels. */
function prettyRole(role: string | null | undefined): string {
  if (!role) return '';
  return role
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

@Component({
  selector: 'app-request-detail',
  standalone: true,
  imports: [
    CommonModule,
    PrimeUIModules,
    TranslatePipe,
    BackButton,
    Button,
    ConfirmationPopUp,
    RequestOfferDetail,
    RequestProfileDetail,
    RequestBranchDetail,
    HotelRoomsListComponent,
    AccessDenied,
  ],
  templateUrl: './request-detail.html',
  styleUrl: './request-detail.scss',
})
export class RequestDetail {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18nService);
  private readonly messageService = inject(MessageService);
  private readonly requestCenterService = inject(RequestCenterService);
  private readonly api = inject(RequestCenterApiService);
  private readonly branchesService = inject(BranchesService);
  private readonly vendorProfileService = inject(VendorProfileService);
  private readonly offerDetailService = inject(OfferDetailService);
  private readonly auth = inject(AuthService);

  private readonly rowKey = signal('');
  private readonly requestRows = this.requestCenterService.getRows();
  readonly row = computed(
    () => this.requestRows().find((row) => row.rowKey === this.rowKey()) ?? null,
  );

  /**
   * The requestId from the URL. The summary row lives only in the session store, so on a
   * deep link/refresh `row()` is null — but the changes below still load, since the changes
   * endpoint keys on this id alone.
   */
  readonly requestIdParam = computed(() => this.rowKey());

  // ---- Request details (GET /cmsVendor/requests/{id}) -----------------------
  /** The request plus its live entity and diff — everything this page renders. */
  readonly details = signal<RequestDetailsResponse | null>(null);
  readonly changesLoading = signal(true);
  readonly changesError = signal<string | null>(null);
  readonly permissionDenied = signal(false);

  // ---- Audit trail (GET /cmsVendor/requests/getHistory/{id}) -----------------
  /**
   * Every action taken on this request, oldest first. This is what drives the timeline: a
   * request can be returned, resubmitted and approved, and only the log holds all of it —
   * `adminAction` on the request document keeps just the most recent decision.
   */
  readonly history = signal<RequestHistoryResponse[]>([]);
  readonly historyLoading = signal(true);

  /** The entity rendered in full, with this request's edits applied and flagged. */
  readonly changeSections = computed<RequestViewSection[]>(() => buildRequestView(this.details()));

  // ---- Entity-shaped preview ------------------------------------------------
  // A request is reviewed by looking at the thing itself, so it renders in that entity's own
  // detail design: offers via <app-offer-details>, profiles via <app-vendor-preview>, stores
  // as a branch card. The generic field list stays as the fallback for anything else.
  private readonly proposedEntity = computed(() => buildProposedEntity(this.details()));

  readonly entityType = computed(() => {
    const fromDetails = this.details()?.entityType;
    if (fromDetails) return fromDetails;
    const rowType = this.row()?.type?.toUpperCase();
    return rowType ?? null;
  });
  /** STORE/OFFER + CANCEL: a cancellation notice, followed by the live entity it will remove. */
  readonly isDeletion = computed(
    () =>
      (this.entityType() === 'STORE' || this.entityType() === 'OFFER') &&
      this.details()?.requestType === 'CANCEL',
  );
  /**
   * OFFER + UPDATE whose only changed field is `expiryDate` — what the offer list's Renew dialog
   * submits. Read from `changes`, not `requestData`: the backend adds server-resolved fields there.
   * ponytail: inferred from the diff; switch to a backend flag if one ever lands.
   */
  readonly isRenewal = computed(() => {
    const details = this.details();
    const changes = details?.changes ?? [];
    return (
      details?.entityType === 'OFFER' &&
      details.requestType === 'UPDATE' &&
      changes.length > 0 &&
      changes.every((change) => change.field === 'expiryDate')
    );
  });
  readonly offerView = computed(() => toOfferDetailsView(this.proposedEntity()));

  // ---- Tabs -----------------------------------------------------------------
  /** `details` shows the entity as it would look approved; `changes` shows the raw diff; `history` shows the audit table. */
  readonly activeTab = signal<'details' | 'changes' | 'history'>('details');

  // ---- Field diff (GET /cmsVendor/requests/{id}/changes) ---------------------
  readonly changeRowsRaw = signal<RequestChangeResponse[]>([]);
  readonly changesTabLoading = signal(false);
  private changesRequested = false;

  /** Old/new pairs for the Changes tab, in the order the backend assigns. */
  readonly changeRows = computed(() => {
    this.i18n.loadSeq();
    const entityType = this.details()?.entityType;
    const currency = (this.proposedEntity()['currency'] as string) || (this.details()?.requestData?.['currency'] as string) || 'SAR';
    const raw = this.changeRowsRaw().flatMap(expandHotelDetails);
    const hasCurrency = raw.some((c) => (c.field ?? '').toLowerCase() === 'currency');
    const filteredRows = raw.filter((c) => {
      const f = (c.field ?? '').toLowerCase();
      if (f === 'currency_ar') return !hasCurrency;
      return true;
    });

    return [...filteredRows]
      .sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0))
      .map((change) => {
        const fieldName = change.field?.toLowerCase() ?? '';
        const isAmenityField =
          fieldName === 'hotelamenitites' ||
          fieldName === 'hotelamenities' ||
          fieldName === 'hotelamenitites_ar' ||
          fieldName === 'hotelamenities_ar';
        const isRoomDetailsField = fieldName === 'roomdetails' || fieldName === 'room_details';
        const isLocationField = fieldName === 'locationids' || fieldName === 'locations';
        const isClassificationField = fieldName === 'classification';

        const oldRooms = isRoomDetailsField ? parseRoomDetails(change.oldValue) : [];
        const newRooms = isRoomDetailsField ? parseRoomDetails(change.newValue) : [];
        const isRoomDetails = isRoomDetailsField;

        const oldAmenities = isAmenityField ? parseAmenitiesList(change.oldValue) : [];
        const newAmenities = isAmenityField ? parseAmenitiesList(change.newValue) : [];
        const isAmenities = isAmenityField;

        return {
          key: change._id ?? change.field,
          label: this.i18n.t(changeFieldLabelKey(change.field, entityType)),
          // Drives the green "By Admin" treatment — an admin edited this field, not the vendor.
          byAdmin: !!change.isChangedByAdmin,
          // An image field shows the picture, not its storage path.
          oldImage: toImageUrl(change.oldValue),
          newImage: toImageUrl(change.newValue),
          isRoomDetails,
          oldRooms,
          newRooms,
          isAmenities,
          oldAmenities,
          newAmenities,
          currency,
          oldValue: isRoomDetails || isAmenities
            ? ''
            : isLocationField
              ? this.locationNames(change.oldValue)
              : isClassificationField
                ? this.classificationName(change.oldValue)
                : formatChangeValue(change.oldValue, change.field),
          newValue: isRoomDetails || isAmenities
            ? ''
            : isLocationField
              ? this.locationNames(change.newValue)
              : isClassificationField
                ? this.classificationName(change.newValue)
                : formatChangeValue(change.newValue, change.field),
        };
      });
  });

  // ---- Image lightbox -------------------------------------------------------
  /** The image being previewed full-size, or null. */
  readonly imagePreview = signal<string | null>(null);
  /** How far the preview has been dragged down, in px — 0 unless a drag is in progress. */
  readonly previewDragY = signal(0);
  private dragStartY: number | null = null;

  openImagePreview(url: string): void {
    this.previewDragY.set(0);
    this.imagePreview.set(url);
  }

  @HostListener('document:keydown.escape')
  closeImagePreview(): void {
    this.dragStartY = null;
    this.previewDragY.set(0);
    this.imagePreview.set(null);
  }

  // Pointer events rather than touch: one set of handlers covers a finger drag and a
  // mouse drag. `touch-action: none` on the image is what keeps the page from scrolling
  // underneath instead.
  onPreviewDragStart(event: PointerEvent): void {
    this.dragStartY = event.clientY;
    (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
  }

  onPreviewDragMove(event: PointerEvent): void {
    if (this.dragStartY === null) return;
    // Downwards only — dragging up does nothing rather than lifting the image off-screen.
    this.previewDragY.set(Math.max(0, event.clientY - this.dragStartY));
  }

  /** Past ~a fifth of the viewport the drag reads as a dismissal; short of that it snaps back. */
  onPreviewDragEnd(): void {
    if (this.dragStartY === null) return;
    const dismissed = this.previewDragY() > Math.min(160, window.innerHeight * 0.2);
    this.dragStartY = null;
    if (dismissed) this.closeImagePreview();
    else this.previewDragY.set(0);
  }

  /** History audit trail rows for the History tab. */
  readonly historyRows = computed(() => {
    this.i18n.loadSeq();
    return [...this.history()]
      .sort((a, b) => new Date(b.createdOn).getTime() - new Date(a.createdOn).getTime())
      .map((entry) => ({
        ...entry,
        formattedDate: this.formatTimestamp(entry.createdOn),
        statusKey: this.statusKey(entry.action as RequestStatus),
        statusClass: this.statusClass(entry.action as RequestStatus),
        roleLabel: prettyRole(entry.performedRole) || entry.performedBy || '—',
      }));
  });

  selectTab(tab: 'details' | 'changes' | 'history'): void {
    this.activeTab.set(tab);
    // Fetched on first open rather than with the page — most visits never leave the details
    // tab, and the diff is already implied by the badges there.
    if (tab === 'changes' && !this.changesRequested) this.loadChanges();
    if (tab === 'history' && !this.history().length && !this.historyLoading()) this.loadHistory();
  }

  private loadChanges(): void {
    const requestId = this.rowKey();
    if (!requestId) return;
    this.changesRequested = true;
    this.changesTabLoading.set(true);
    this.api
      .getChanges(requestId)
      .pipe(
        finalize(() => {
          if (this.rowKey() === requestId) this.changesTabLoading.set(false);
        }),
      )
      .subscribe({
        next: (rows) => {
          if (this.rowKey() === requestId) this.changeRowsRaw.set(rows ?? []);
        },
        error: (err) => {
          if (this.rowKey() !== requestId) return;
          console.error('Failed to load request changes', err);
          this.changeRowsRaw.set([]);
          // Allow a retry the next time the tab is opened.
          this.changesRequested = false;
        },
      });
  }

  // ---- Offer hero banner ----------------------------------------------------
  /**
   * Vendor identity for the hero. A request payload only carries `vendorId`, so the name and
   * logo come from the caller's own profile — which is always the right vendor here, since a
   * vendor can only ever see their own requests.
   */
  readonly heroVendor = signal<OfferHeroVendor>({ name: '', nameAr: '', logo: '' });

  // ---- Offer locations ------------------------------------------------------
  // An offer payload stores `locationIds` only, so the branch names have to be resolved
  // against the vendor's own locations (GET /cmsVendor/locations) before they can be shown.
  readonly vendorLocations = signal<Record<string, unknown>[]>([]);
  /** The vendor's role categories, so a PROFILE request's classification id reads as a name. */
  readonly classificationOptions = signal<VendorClassificationOption[]>([]);

  /** The vendor's branches this offer is available at, in the order the payload lists them. */
  readonly offerLocations = computed(() => {
    const ids = toIdList(this.proposedEntity()['locationIds']);
    if (ids.length === 0) return [];

    const byId = new Map(
      this.vendorLocations().map((location) => [String(location['id']), location] as const),
    );
    return ids
      .map((id) => byId.get(id))
      .filter((location): location is Record<string, unknown> => !!location);
  });
  /**
   * Branch names for a diff value that carries location ids. Falls back to the raw id when the
   * branch is gone or the list hasn't loaded — a reviewer needs to see *something* either way.
   */
  private locationNames(value: unknown): string {
    const ids = toIdList(Array.isArray(value) ? value : parseIdArray(value));
    if (!ids.length) return '';

    const isAr = this.i18n.lang() === 'ar';
    const byId = new Map(this.vendorLocations().map((loc) => [String(loc['id']), loc] as const));
    return ids
      .map((id) => {
        const loc = byId.get(id);
        if (!loc) return id;
        const name = isAr
          ? loc['branch_name_ar'] || loc['branch_name']
          : loc['branch_name'] || loc['branch_name_ar'];
        return String(name || id);
      })
      .join(', ');
  }

  /**
   * Category name for a classification id. Falls back to the raw value when the list hasn't
   * loaded or the category is outside the vendor's role — same as locationNames.
   */
  private classificationName(value: unknown): string {
    const id = formatChangeValue(value);
    if (!id) return '';
    const match = this.classificationOptions().find((option) => option._id === id);
    if (!match) return id;
    return (this.i18n.lang() === 'ar' && match.name_ar) || match.name;
  }

  readonly profileView = computed(() => toProfileRequestView(this.proposedEntity()));
  readonly profileClassification = computed(() => this.classificationName(this.proposedEntity()['classification']));
  readonly branchView = computed(() => toBranchView(this.proposedEntity()));
  readonly branchPwdFriendly = computed(() => isPwdAvailable(this.proposedEntity()));

  /**
   * Field names this request edits. Fields stay in the entity's natural order and are simply
   * marked in place — no separate "what changed" list, which pulled edits out of context.
   */
  readonly editedFieldSet = computed(() => buildEditedFieldSet(this.details()));
  private readonly editedFields = this.editedFieldSet;

  isEdited(...keys: string[]): boolean {
    const edited = this.editedFields();
    return keys.some((key) => edited.has(key));
  }

  /** True once loading finished and there is nothing to render. */
  readonly hasNoChanges = computed(
    () => !this.changesLoading() && !this.changesError() && this.changeSections().length === 0,
  );

  /**
   * Status comes from the API when available, falling back to the list row. This is what lets
   * the page work on a deep link, where the session store is empty.
   */
  readonly status = computed<RequestStatus | null>(
    () => (this.details()?.status as RequestStatus | undefined) ?? this.row()?.status ?? null,
  );

  readonly requestTitle = computed(() => this.details()?.title ?? this.row()?.targetEntity ?? '');

  readonly summaryCreatedDate = computed(() => {
    this.i18n.loadSeq();
    return this.formatSummaryDateTime(this.details()?.createdOn ?? this.row()?.date ?? '');
  });

  readonly summaryLastUpdated = computed(() => {
    this.i18n.loadSeq();
    return this.formatSummaryDateTime(
      this.details()?.updatedOn ?? this.row()?.timestamp ?? this.details()?.createdOn ?? '',
    );
  });

  private formatSummaryDateTime(raw: string | number | Date): string {
    if (!raw) return '—';
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return String(raw);
    const datePart = date.toLocaleDateString(this.i18n.lang() === 'ar' ? 'ar-SA' : 'en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    const timePart = date.toLocaleTimeString(this.i18n.lang() === 'ar' ? 'ar-SA' : 'en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
    return `${datePart} • ${timePart}`;
  }

  readonly summaryEntityType = computed(() => {
    this.i18n.loadSeq();
    const entity = this.details()?.entityType ?? this.row()?.type?.toUpperCase();
    switch (entity) {
      case 'OFFER':
        return this.i18n.t('requestCenter.type.offer');
      case 'STORE':
        return this.i18n.t('requestCenter.type.store');
      case 'PROFILE':
        return this.i18n.t('requestCenter.type.profile');
      case 'HIGHLIGHT':
        return this.i18n.t('requestCenter.type.highlight');
      default:
        return this.row()?.type || '—';
    }
  });

  readonly summaryActionType = computed(() => {
    this.i18n.loadSeq();
    const type = this.details()?.requestType;
    if (type === 'CANCEL') return this.i18n.t('requestCenter.actionType.cancelled');
    if (type === 'CREATE') return this.i18n.t('requestCenter.actionType.created');
    if (type === 'UPDATE') return this.i18n.t('requestCenter.actionType.updated');
    // Details not loaded yet — fall back to the list row's mapped action type.
    return this.i18n.t(`requestCenter.actionType.${(this.row()?.actionType ?? 'Updated').toLowerCase()}`);
  });

  readonly summaryRequestType = this.summaryActionType;

  constructor() {
    this.route.paramMap
      .pipe(
        map((params) => params.get('id') ?? ''),
        distinctUntilChanged(),
        takeUntilDestroyed(),
      )
      .subscribe((requestId) => {
        this.rowKey.set(requestId);
        this.resetRequestState();
        this.loadDetails(requestId);
        this.loadHistory(requestId);
      });
  }

  private resetRequestState(): void {
    this.details.set(null);
    this.changesError.set(null);
    this.permissionDenied.set(false);
    this.history.set([]);
    this.changeRowsRaw.set([]);
    this.affectedOffers.set([]);
    this.activeTab.set('details');
    this.changesTabLoading.set(false);
    this.changesRequested = false;
    this.closeImagePreview();
  }

  /**
   * Keyed on the requestId alone, so it works on a deep link. A failure leaves the log empty
   * and the timeline falls back to the status-derived one — losing the audit trail should not
   * cost the vendor the whole sidebar.
   */
  private loadHistory(requestId = this.rowKey()): void {
    if (!requestId) {
      this.historyLoading.set(false);
      return;
    }

    this.historyLoading.set(true);
    this.api
      .getHistory(requestId)
      .pipe(
        finalize(() => {
          if (this.rowKey() === requestId) this.historyLoading.set(false);
        }),
      )
      .subscribe({
        next: (entries) => {
          if (this.rowKey() === requestId) {
            // The API filters these too. Keep this boundary defensive for older deployments and
            // cached responses so internal assignment events never reach the table or timeline.
            this.history.set(vendorVisibleHistory(entries ?? []));
          }
        },
        error: (err) => {
          if (this.rowKey() !== requestId) return;
          console.error('Failed to load request history', err);
          this.history.set([]);
        },
      });
  }

  // ---- Offers a CANCEL request will deactivate (cancellationImpact) ---------------
  readonly affectedOffers = signal<AffectedOffer[]>([]);

  /** Fetches each impacted offer for its image/discount; a failed fetch keeps the title from the impact list. */
  private loadAffectedOffers(
    impact: { offerId: string; title: string }[],
    requestId = this.rowKey(),
  ): void {
    if (!impact.length) return;
    this.affectedOffers.set(impact.map((o) => ({ offerId: o.offerId, title: o.title, subtitle: '', image: '' })));
    forkJoin(
      impact.map((o) =>
        this.offerDetailService.getOfferDetail(o.offerId).pipe(
          map((offer): AffectedOffer => {
            const isAr = this.i18n.lang() === 'ar';
            const type = (offer.discountType ?? '').toLowerCase();
            const amount = isAr ? offer.discountAmountAr || offer.discount : offer.discount;
            const discountWord = isAr ? 'خصم' : 'Discount';
            const title =
              amount && type === 'percentage' ? `${String(amount).replace('%', '')}% ${discountWord}`
              : amount && type === 'fixed' ? `${amount} ${discountWord}`
              : (isAr && offer.offerTitleAr) || offer.offerTitle || o.title;
            return {
              offerId: o.offerId,
              title,
              subtitle: (isAr && offer.vendorNameAr) || offer.vendorName || '',
              image: toVendorMediaUrl(offer.offerImages?.image || offer.offerLogo),
            };
          }),
          catchError(() => of<AffectedOffer>({ offerId: o.offerId, title: o.title, subtitle: '', image: '' })),
        ),
      ),
    ).subscribe((offers) => {
      if (this.rowKey() === requestId) this.affectedOffers.set(offers);
    });
  }

  openOffer(offerId: string): void {
    this.router.navigate(['/offers', offerId]);
  }

  private loadDetails(requestId = this.rowKey()): void {
    // The route param is the requestId every workflow endpoint keys on.
    if (!requestId) {
      this.changesLoading.set(false);
      return;
    }

    this.changesLoading.set(true);
    this.changesError.set(null);
    this.permissionDenied.set(false);
    this.api
      .getDetails(requestId)
      .pipe(
        finalize(() => {
          if (this.rowKey() === requestId) this.changesLoading.set(false);
        }),
      )
      .subscribe({
        next: (details) => {
          if (this.rowKey() !== requestId) return;
          this.details.set(details);
          // Only offers reference branches or render the vendor hero; every other entity
          // type would waste both calls.
          if (details?.entityType === 'OFFER') {
            this.loadVendorLocations();
            this.loadHeroVendor();
          } else if (details?.entityType === 'PROFILE') {
            this.loadClassifications();
          }
          this.loadAffectedOffers(details?.cancellationImpact?.offersDeactivated ?? []);
        },
        error: (err: HttpErrorResponse) => {
          if (this.rowKey() !== requestId) return;
          console.error('Failed to load request details', err);
          this.details.set(null);
          this.permissionDenied.set(err.status === 403);
          if (err.status === 403) return;
          this.changesError.set(
            extractApiErrorMessage(err) ?? this.i18n.t('requestCenter.detail.changesFailed'),
          );
        },
      });
  }

  /**
   * The vendor's branches, mapped to the field names <app-offer-details> reads. Failing here
   * only costs the locations card — the rest of the request still renders — so it degrades to
   * an empty list rather than an error state.
   */
  /**
   * The vendor's own name and logo for the hero banner. Degrades to the placeholder logo and
   * "Unknown vendor" on failure — the request itself still renders.
   */
  private loadHeroVendor(): void {
    this.vendorProfileService.getVendorProfile().subscribe({
      next: (profile) =>
        this.heroVendor.set({
          name: profile?.vendorName ?? '',
          nameAr: profile?.vendorNameAr ?? '',
          logo: profile?.vendorLogo ?? '',
        }),
      error: (err) => console.error('Failed to load vendor for request hero', err),
    });
  }

  /** Only costs the readable name — on failure the id is shown instead. */
  private loadClassifications(): void {
    this.vendorProfileService.getClassifications().subscribe({
      next: (res) => this.classificationOptions.set(res?.classifications ?? []),
      error: (err) => console.error('Failed to load vendor classifications', err),
    });
  }

  private loadVendorLocations(): void {
    this.branchesService.getBranches().subscribe({
      next: (response) =>
        this.vendorLocations.set(
          (response.locations ?? []).map((row) => ({
            id: row?.locationId ?? '',
            branch_name: row?.locationName ?? '',
            branch_name_ar: row?.locationNameAr ?? '',
            city: row?.city ?? '',
          })),
        ),
      error: (err) => {
        console.error('Failed to load vendor locations', err);
        this.vendorLocations.set([]);
      },
    });
  }

  /** Route the "View <Type>" button to the section the request belongs to. */
  /** Prefer the API's entityType; the list row's `type` is the session-store fallback. */
  private readonly entityKind = computed(() => {
    const entityType = this.details()?.entityType;
    if (entityType === 'STORE') return 'Store';
    if (entityType === 'PROFILE') return 'Profile';
    if (entityType === 'OFFER') return 'Offer';
    return this.row()?.type;
  });

  readonly relatedListRoute = computed(() => {
    switch (this.entityKind()) {
      case 'Store':
        return '/branches';
      case 'Profile':
        return '/profile';
      default:
        return '/offers';
    }
  });

  readonly relatedListLabelKey = computed(() => {
    switch (this.entityKind()) {
      case 'Store':
        return 'requestCenter.detail.viewStores';
      case 'Profile':
        return 'requestCenter.detail.viewProfile';
      default:
        return 'requestCenter.detail.viewOffers';
    }
  });

  /** A RETURNED request the vendor already edited and saved as a draft — ready to submit as-is. */
  readonly isDrafted = computed(() => this.status() === 'RETURNED' && !!this.details()?.vendorDraft);

  // Mirrors the backend's ALLOWED_TRANSITIONS: submit from DRAFT, recall only from SUBMITTED.
  // A drafted RETURNED request submits straight away; editing it moves to the action menu.
  readonly canSubmit = computed(
    () => this.auth.canManage('request_center') && (this.status() === 'DRAFT' || this.isDrafted()),
  );
  readonly canDiscardDraft = computed(
    () => this.auth.canManage('request_center') && (this.status() === 'DRAFT' || this.isDrafted()),
  );
  readonly canRecall = computed(
    () => this.auth.canManage('request_center') && this.status() === 'SUBMITTED',
  );
  /**
   * A CANCEL request only names its branch or offer; it has no fields of its own, and the backend
   * refuses field changes on one. A *returned* CANCEL goes back through Edit & Resubmit, where
   * saving changes turns it into an UPDATE of the same offer or branch (see
   * RequestEdit.isCancelConversion). A submitted or draft CANCEL is not edited at all.
   */
  readonly isCancelRequest = computed(() => this.details()?.requestType === 'CANCEL');
  readonly canEditAndResubmit = computed(
    () =>
      this.auth.canManage('request_center') &&
      (this.isCancelRequest()
        ? this.status() === 'RETURNED' && !this.isDrafted()
        : (this.status() === 'RETURNED' && !this.isDrafted()) || this.status() === 'SUBMITTED'),
  );
  readonly canCancel = computed(
    () => this.auth.canManage('request_center') && this.status() === 'RETURNED',
  );

  /**
   * A request can be edited until an admin decision sticks — mirrors the backend's
   * EDITABLE_STATUSES. APPROVED / REJECTED / RECALLED / CANCELLED are final, so the button
   * is hidden rather than shown-and-rejected.
   */
  readonly canEdit = computed(() => {
    if (!this.auth.canManage('request_center')) return false;
    // Only a returned CANCEL is editable, and editing it makes it an UPDATE — see isCancelRequest.
    if (this.isCancelRequest()) return this.status() === 'RETURNED';
    const status = this.status();
    return status === 'DRAFT' || status === 'SUBMITTED' || status === 'RETURNED';
  });

  readonly menuActions = computed<MenuItem[]>(() => {
    this.i18n.loadSeq();
    const items: MenuItem[] = [];

    // An onboarding PROFILE draft is only a proposal, not an approved live profile. Do not
    // offer a link to the locked profile page until approval completes.
    if (this.entityKind() !== 'Profile' || !this.auth.isOnboarding()) {
      items.push({
        label: this.i18n.t(this.relatedListLabelKey()),
        icon: 'pi pi-external-link',
        command: () => {
          this.router.navigate([this.relatedListRoute()]);
        },
      });
    }

    if (this.canEdit()) {
      items.push({
        label: this.i18n.t('requestCenter.detail.editRequest'),
        icon: 'pi pi-pencil',
        command: () => this.goToEdit(),
      });
    }

    if (this.canDiscardDraft()) {
      items.push({
        label: this.i18n.t('requestCenter.detail.discardDraft'),
        icon: 'pi pi-trash',
        styleClass: 'p-menuitem-danger',
        command: () => this.confirmDiscardDraft(),
      });
    }

    if (this.canRecall()) {
      items.push({
        label: this.i18n.t('requestCenter.detail.recallRequest'),
        icon: 'pi pi-replay',
        command: () => this.confirmRecall(),
      });
    }

    if (this.canCancel()) {
      items.push({
        label: this.i18n.t('requestCenter.detail.cancelRequest'),
        icon: 'pi pi-times',
        styleClass: 'p-menuitem-danger',
        command: () => this.confirmCancel(),
      });
    }

    return items;
  });

  goToEdit(): void {
    this.router.navigate(['/request-center', this.requestIdParam(), 'edit']);
  }

  readonly timeline = computed<RequestTimelineStep[]>(() => {
    this.i18n.loadSeq();
    const status = this.status();
    if (!status) return [];

    // The audit trail is the real record — use it whenever there is one. The status-derived
    // timeline below stays as the fallback for a request with no logged action yet (a DRAFT
    // that was never submitted) or if the history call failed.
    const log = this.history();
    if (log.length) return this.buildTimelineFromHistory(log, status);

    const details = this.details();
    // submittedOn is the real submission stamp; fall back to the row's timestamp, then createdOn.
    const submittedAt = details?.submittedOn ?? this.row()?.timestamp ?? details?.createdOn ?? '';
    return this.buildTimeline(status, submittedAt, details?.adminAction ?? null);
  });

  /**
   * The logged actions in order, each its own step, followed by an "Under Review" step while
   * the request is still sitting with the admin.
   *
   * Every entry is rendered, not just the latest: a request that was returned, fixed and
   * approved should read as that whole story, which is the difference between this and the
   * three-step timeline it replaces.
   */
  private buildTimelineFromHistory(
    log: RequestHistoryResponse[],
    status: RequestStatus,
  ): RequestTimelineStep[] {
    const t = (key: string) => this.i18n.t(`requestCenter.detail.timeline.${key}`);

    const hasSubmittedRecord = log.some(
      (entry) => String(entry.action ?? '').toUpperCase() === 'SUBMITTED',
    );

    if (status === 'DRAFT' && !hasSubmittedRecord) {
      return [
        {
          key: 'submitted',
          title: t('submitted.title'),
          state: 'upcoming',
          date: '',
          description: '',
        },
      ];
    }

    const steps: RequestTimelineStep[] = [...log]
      .sort((a, b) => new Date(a.createdOn).getTime() - new Date(b.createdOn).getTime())
      .map((entry, index) => {
        const meta = ACTION_META[String(entry.action ?? '').toUpperCase()];
        const isSubmitted = String(entry.action ?? '').toUpperCase() === 'SUBMITTED';
        return {
          key: `${entry.action}-${index}`,
          title: meta ? t(meta.titleKey) : prettyRole(entry.action),
          description: isSubmitted ? '' : (meta ? t(meta.descriptionKey) : ''),
          state: 'done' as const,
          tone: meta?.tone,
          date: this.formatTimestamp(entry.createdOn),
          // The admin's note is the vendor's only guidance on a rejection or return.
          reason: entry.remarks ?? undefined,
          actor: isSubmitted ? undefined : prettyRole(entry.performedRole),
        };
      });

    // Only on "SUBMITTED" the "Under Review" shows. Otherwise it should not come.
    if (status === 'SUBMITTED') {
      steps.push({
        key: 'underReview',
        title: t('underReview.title'),
        state: 'upcoming',
        description: t('underReview.description'),
      });
    }

    return steps;
  }

  /** Timestamps arrive as ISO strings; formatted like "Aug. 18, 2026 | 1:04 pm". */
  private formatTimestamp(value: string | null | undefined): string {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    if (this.i18n.lang() === 'ar') {
      const datePart = date.toLocaleDateString('ar-SA', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
      const timePart = date.toLocaleTimeString('ar-SA', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      });
      return `${datePart} | ${timePart}`;
    }
    const datePart = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    const timePart = date
      .toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
      .toLowerCase();
    const formattedDate = datePart.replace(/^(\w{3}) /, '$1. ');
    return `${formattedDate} | ${timePart}`;
  }

  private buildTimeline(
    status: RequestStatus,
    submittedAt: string,
    adminAction: RequestAdminAction | null = null,
  ): RequestTimelineStep[] {
    const t = (key: string) => this.i18n.t(key);

    if (status === 'DRAFT') {
      return [
        {
          key: 'submitted',
          title: t('requestCenter.detail.timeline.submitted.title'),
          state: 'upcoming',
          date: '',
          description: '',
        },
      ];
    }

    // The admin's reason is the whole point of a RETURNED/REJECTED decision — surface it.
    const reason = adminAction?.reason ?? undefined;
    const decidedOn = this.formatTimestamp(adminAction?.actionOn) || undefined;
    submittedAt = this.formatTimestamp(submittedAt);

    const submitted: RequestTimelineStep = {
      key: 'submitted',
      title: t('requestCenter.detail.timeline.submitted.title'),
      state: 'done',
      date: submittedAt,
      description: '',
    };

    // Terminal outcomes render a resolved second step (no Under Review step).
    const finalStep: Partial<Record<RequestStatus, RequestTimelineStep>> = {
      APPROVED: { key: 'final', title: t('requestCenter.detail.timeline.approved.title'), state: 'done', date: decidedOn, description: t('requestCenter.detail.timeline.approved.description') },
      REJECTED: { key: 'final', title: t('requestCenter.detail.timeline.rejected.title'), state: 'done', tone: 'danger', date: decidedOn, reason, description: t('requestCenter.detail.timeline.rejected.description') },
      RECALLED: { key: 'final', title: t('requestCenter.detail.timeline.recalled.title'), state: 'done', tone: 'muted', date: decidedOn, description: t('requestCenter.detail.timeline.recalled.description') },
      CANCELLED: { key: 'final', title: t('requestCenter.detail.timeline.cancelled.title'), state: 'done', tone: 'muted', date: decidedOn, description: t('requestCenter.detail.timeline.cancelled.description') },
      RETURNED: { key: 'final', title: t('requestCenter.detail.timeline.returned.title'), state: 'done', tone: 'warning', date: decidedOn, reason, description: t('requestCenter.detail.timeline.returned.description') },
    };

    if (finalStep[status]) {
      return [submitted, finalStep[status]!];
    }

    // Only on "SUBMITTED" the "Under Review" shows. Otherwise it should not come.
    if (status === 'SUBMITTED') {
      return [
        submitted,
        {
          key: 'underReview',
          title: t('requestCenter.detail.timeline.underReview.title'),
          state: 'upcoming',
          description: t('requestCenter.detail.timeline.underReview.description'),
        },
      ];
    }

    return [submitted];
  }

  markerModifier(step: RequestTimelineStep): 'done' | 'active' | 'upcoming' | 'danger' | 'muted' | 'warning' {
    if (step.state === 'done' && step.tone === 'danger') return 'danger';
    if (step.state === 'done' && step.tone === 'warning') return 'warning';
    if (step.state === 'done' && step.tone === 'muted') return 'muted';
    return step.state;
  }

  goBack(): void {
    this.router.navigate(['/request-center']);
  }

  statusClass(status: string): string {
    const modifier = status.toUpperCase() === 'DRAFT_SAVED' ? 'draft' : status.toLowerCase();
    return `request-detail__status request-detail__status--${modifier}`;
  }

  statusKey(status: RequestStatus): string {
    return `requestCenter.value.${status.toLowerCase()}`;
  }

  /** The persisted requestId every workflow endpoint keys on. */
  private get requestId(): string {
    // The route param is itself the requestId, so recall/cancel work on a deep link too.
    return this.details()?.requestId ?? this.row()?.id ?? this.rowKey();
  }

  // The confirm button spins while its endpoint is in flight.
  readonly actionLoading = signal(false);

  // ---- Submit confirmation (POST /cmsVendor/requests/{id}/submit) -----------
  showSubmitConfirm = false;

  confirmSubmit(): void {
    this.showSubmitConfirm = true;
  }

  onSubmitConfirmed(): void {
    this.actionLoading.set(true);
    // resubmit() posts /submit for a DRAFT and PUTs actionType: 'SUBMIT' for a drafted RETURNED.
    this.api
      .resubmit(this.requestId, this.status() ?? undefined)
      .pipe(finalize(() => this.actionLoading.set(false)))
      .subscribe({
        next: (res) => {
          this.toast('success', 'requestCenter.detail.submitSuccessSummary', 'requestCenter.detail.submitSuccessDetail');
          if (this.entityType() === 'PROFILE') this.auth.refreshOnboarding();
          this.afterSubmit(res);
        },
        error: (err: HttpErrorResponse) => {
          console.error('Submit request failed', err);
          this.showSubmitConfirm = false;
          if (err?.status === 400) {
            this.messageService.add({
              severity: 'error',
              summary: this.i18n.t('requestCenter.detail.submitMissingFieldsSummary'),
              detail: this.i18n.t('requestCenter.detail.submitMissingFieldsDetail'),
              life: 8000,
              closable: true,
            });
          } else {
            this.messageService.add({
              severity: 'error',
              summary: this.i18n.t('requestCenter.detail.submitFailedSummary'),
              detail: extractApiErrorMessage(err) ?? this.i18n.t('requestCenter.detail.submitFailedDetail'),
              life: 8000,
              closable: true,
            });
          }
        },
      });
  }

  private afterSubmit(res?: any): void {
    this.requestCenterService.updateStatus(this.rowKey(), 'SUBMITTED');
    this.details.update((details) => (details ? {
      ...details,
      status: 'SUBMITTED',
      vendorDraft: false,
      submittedOn: res?.submittedOn ?? details.submittedOn ?? new Date().toISOString()
    } : details));
    this.showSubmitConfirm = false;
    this.loadHistory();
  }

  // ---- Recall confirmation (POST /cmsVendor/requests/{id}/recall) -----------
  showRecallConfirm = false;

  confirmRecall(): void {
    this.showRecallConfirm = true;
  }

  onRecallConfirmed(): void {
    this.actionLoading.set(true);
    this.api
      .recall(this.requestId)
      .pipe(finalize(() => this.actionLoading.set(false)))
      .subscribe({
        next: () => {
          this.toast('success', 'requestCenter.detail.recallSuccessSummary', 'requestCenter.detail.recallSuccessDetail');
          this.afterRecall();
        },
        error: (err: HttpErrorResponse) => {
          console.error('Recall request failed', err);
          this.showRecallConfirm = false;
          this.messageService.add({
            severity: 'error',
            summary: this.i18n.t('requestCenter.detail.recallFailedSummary'),
            detail: extractApiErrorMessage(err) ?? this.i18n.t('requestCenter.detail.recallFailedDetail'),
            life: 8000,
            closable: true,
          });
        },
      });
  }

  private afterRecall(): void {
    this.requestCenterService.recall(this.rowKey());
    this.details.update((details) => (details ? { ...details, status: 'RECALLED' } : details));
    this.showRecallConfirm = false;
    if (this.entityType() === 'PROFILE' && this.auth.isOnboarding()) this.auth.reopenOnboardingProfile();
  }

  // ---- Discard Draft confirmation (DELETE /cmsVendor/requests/{id}/draft) ----
  showDiscardDraftConfirm = false;

  confirmDiscardDraft(): void {
    this.showDiscardDraftConfirm = true;
  }

  onDiscardDraftConfirmed(): void {
    const returnedDraft = this.isDrafted();
    this.actionLoading.set(true);
    this.api
      .discardDraft(this.requestId)
      .pipe(finalize(() => this.actionLoading.set(false)))
      .subscribe({
        next: () => {
          this.toast('success', 'requestCenter.detail.discardSuccessSummary', 'requestCenter.detail.discardSuccessDetail');
          this.afterDiscardDraft(returnedDraft);
        },
        error: (err: HttpErrorResponse) => {
          console.error('Discard draft request failed', err);
          this.showDiscardDraftConfirm = false;
          this.messageService.add({
            severity: 'error',
            summary: this.i18n.t('requestCenter.detail.discardFailedSummary'),
            detail: extractApiErrorMessage(err) ?? this.i18n.t('requestCenter.detail.discardFailedDetail'),
            life: 8000,
            closable: true,
          });
        },
      });
  }

  private afterDiscardDraft(returnedDraft: boolean): void {
    this.showDiscardDraftConfirm = false;

    if (returnedDraft) {
      this.loadDetails();
      this.loadHistory();
      return;
    }

    // Capture this before remove(): on a list-sourced navigation, removing the row can make
    // entityType() lose its fallback immediately and turn the PROFILE request into null.
    const wasOnboardingProfileDraft =
      this.entityType() === 'PROFILE' && this.auth.isOnboarding();
    this.requestCenterService.remove(this.rowKey());

    // An initial PROFILE draft was the onboarding session's active request. Clear the stale
    // request id/status before routing, reopen the form immediately, then refresh in the
    // background. Waiting for the refresh leaves the user stranded if that read is delayed.
    // Without this, the profile route guard keeps redirecting to the draft that was just deleted.
    if (wasOnboardingProfileDraft) {
      this.auth.reopenOnboardingProfile();
      return;
    }

    this.goBack();
  }

  // ---- Cancel confirmation (POST /cmsVendor/requests/{id}/cancel) -----------
  showCancelConfirm = false;

  confirmCancel(): void {
    this.showCancelConfirm = true;
  }

  onCancelConfirmed(): void {
    this.actionLoading.set(true);
    this.api
      .cancel(this.requestId)
      .pipe(finalize(() => this.actionLoading.set(false)))
      .subscribe({
        next: () => {
          this.toast('success', 'requestCenter.detail.cancelSuccessSummary', 'requestCenter.detail.cancelSuccessDetail');
          this.afterCancel();
        },
        error: (err: HttpErrorResponse) => {
          console.error('Cancel request failed', err);
          this.showCancelConfirm = false;
          this.messageService.add({
            severity: 'error',
            summary: this.i18n.t('requestCenter.detail.cancelFailedSummary'),
            detail: extractApiErrorMessage(err) ?? this.i18n.t('requestCenter.detail.cancelFailedDetail'),
            life: 8000,
            closable: true,
          });
        },
      });
  }

  private afterCancel(): void {
    this.requestCenterService.remove(this.rowKey());
    this.showCancelConfirm = false;
    this.goBack();
  }

  private toast(severity: 'success' | 'error' | 'info' | 'warn', summaryKey: string, detailKey: string): void {
    this.messageService.add({
      severity,
      summary: this.i18n.t(summaryKey),
      detail: this.i18n.t(detailKey),
      life: 5000,
      closable: true,
    });
  }
}
