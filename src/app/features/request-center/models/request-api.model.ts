// HTTP contract for the request-cms-vendor endpoints. Mirrors the backend DTOs/schemas in
// OfferAppBackend/src/app/request. Kept separate from the UI models (request.model.ts) so the
// wire shape and the view-model can evolve independently.

export type ApiRequestEntityType = 'OFFER' | 'STORE' | 'HIGHLIGHT' | 'PROFILE';
export type ApiRequestType = 'CREATE' | 'UPDATE' | 'CANCEL';

export interface BranchCancellationPreview {
  offers: {
    offerId: string;
    title: string;
    titleAr: string;
    willDeactivate: boolean;
  }[];
}
export type ApiRequestStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'RETURNED'
  | 'APPROVED'
  | 'REJECTED'
  | 'RECALLED'
  | 'CANCELLED';

/** GET /cmsVendor/requests/metrics — matches the RequestStats UI shape 1:1. */
export interface RequestMetricsResponse {
  pendingOffer: number;
  pendingStore: number;
  pendingProfile: number;
  rejected: number;
  pendingRequests: number;
  completedRequests: number;
  totalRequests: number;
  /** Offer-list KPI cards. Optional until the backend adds them; render as 0. */
  activeOffers?: number;
  scheduledOffers?: number;
  expiringSoonOffers?: number;
  totalOffers?: number;
}

/** One row of GET /cmsVendor/requests (the summary projection). */
export interface RequestSummaryResponse {
  requestId: string;
  entityType: ApiRequestEntityType;
  requestType: ApiRequestType;
  title: string;
  /** Arabic name of the target entity (offer `title_ar`, branch `branch_name_ar`); null when none. */
  titleAr?: string | null;
  status: ApiRequestStatus;
  updatedOn: string;
}

/** Paginated envelope returned by GET /cmsVendor/requests. */
export interface PaginatedRequestsResponse {
  data: RequestSummaryResponse[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ListRequestsQuery {
  page?: number;
  pageSize?: number;
  sortBy?: 'requestId' | 'entityType' | 'requestType' | 'title' | 'status' | 'updatedOn';
  sortOrder?: 'asc' | 'desc';
  status?: ApiRequestStatus | ApiRequestStatus[] | string | string[];
  type?: ApiRequestEntityType | string;
  action?: ApiRequestType | string;
  search?: string;
}

/** POST /cmsVendor/requests body. */
export interface CreateRequestPayload {
  entityType: ApiRequestEntityType;
  /** Required for UPDATE requests, must be omitted/null for CREATE. */
  entityId?: string | null;
  requestType: ApiRequestType;
  title: string;
  /**
   * For UPDATE requests the backend stores only the *changed* fields here, so send a diff
   * against the loaded entity rather than the whole form.
   */
  requestData: Record<string, unknown>;
  /**
   * `DRAFT` (default) saves without submitting; `SUBMIT` creates and submits in one call,
   * so no follow-up submit() is needed.
   */
  actionType?: 'DRAFT' | 'SUBMIT';
  /** Vendor's reason — used by CANCEL requests. */
  remarks?: string;
}

/** PUT /cmsVendor/requests/{id} body — every field optional. */
export type UpdateRequestPayload = Partial<CreateRequestPayload>;

/** Optional remarks accepted by submit/recall/cancel. */
export interface RequestRemarksPayload {
  remarks?: string;
}

export interface RequestAdminAction {
  action: string | null;
  reason: string | null;
  actionBy: string | null;
  actionOn: string | null;
}

/** The persisted request document returned by create/update/submit/recall/cancel. */
export interface RequestEntityResponse {
  requestId: string;
  entityType: ApiRequestEntityType;
  entityId: string | null;
  requestType: ApiRequestType;
  vendorId: string;
  title: string;
  status: ApiRequestStatus;
  requestData: Record<string, unknown>;
  adminAction: RequestAdminAction | null;
  createdBy: string;
  createdOn: string;
  updatedOn: string;
  submittedOn: string | null;
  /** True when the vendor saved a RETURNED request as a draft without resubmitting it. */
  vendorDraft?: boolean;
  /** CANCEL requests only: what approving the cancellation will switch off. */
  cancellationImpact?: {
    offersDeactivated: { offerId: string; title: string }[];
  };
}

/**
 * GET /cmsVendor/requests/{id} — the full request document plus `current` (the live entity,
 * null for CREATE requests) and `changes` (the field-level diff). Lets the detail page render
 * the entity in full and flag what this request edits, without a second lookup.
 */
export interface RequestDetailsResponse extends RequestEntityResponse {
  current: Record<string, unknown> | null;
  changes: RequestChangeResponse[];
}

/**
 * One entry of GET /cmsVendor/requests/getHistory/{id} — the RequestLog audit trail, oldest
 * first. A request can collect several admin actions over its life (returned, resubmitted,
 * approved), which is exactly what `adminAction` on the request document cannot express: it
 * only ever holds the most recent one.
 */
export interface RequestHistoryResponse {
  _id: string;
  requestId: string;
  /** Vendor-visible lifecycle action. ASSIGNED/UNASSIGNED are intentionally omitted by the API. */
  action: string;
  performedBy: string | null;
  performedRole: string | null;
  remarks: string | null;
  createdOn: string;
}

/** One row from GET /cmsVendor/requests/{id}/changes. */
export interface RequestChangeResponse {
  /** Present on the standalone changes endpoint; absent from the copies embedded in details. */
  _id?: string;
  requestId: string;
  field: string;
  oldValue: unknown;
  newValue: unknown;
  displayOrder: number | null;
  /**
   * True when an admin made this edit rather than the vendor. Optional so the copies embedded
   * in the details response, which omit it, simply read as a vendor edit.
   */
  isChangedByAdmin?: boolean;
}
