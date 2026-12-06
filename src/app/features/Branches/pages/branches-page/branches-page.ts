import { Component, inject, OnInit, signal, computed, AfterViewInit, OnDestroy, ElementRef, ViewChild, NgZone, effect } from '@angular/core';
import { openRowMenu } from '../../../../shared/utils/row-menu';
import { CommonModule, DOCUMENT } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { InfoTip } from '../../../../shared/Components/info-tip/info-tip';
import { PrimeUIModules } from '../../../../core/prime.import';
import { BranchesService, BranchKPIs, TopPerformer, BranchRow } from '../../services/branches.service';
import { Button } from '../../../../shared/Components/button/button';
import { AppSearch } from '../../../../shared/Components/app-search/app-search';
import { AppBottomSheet } from '../../../../shared/Components/app-bottom-sheet/app-bottom-sheet';
import { OfferTile } from '../../../../shared/Components/offer-tile/offer-tile';
import { ThemeService } from '../../../../shared/services/theme.service';
import { environment } from '../../../../../environments/environment';
import { I18nService } from '../../../../shared/i18n/i18n.service';
import { TranslatePipe } from '../../../../shared/i18n/translate.pipe';
import { createCountUp } from '../../../../shared/animation/count-up';
import { importLibrary, setOptions } from '@googlemaps/js-api-loader';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toVendorMediaUrl } from '../../../../shared/utils/media-url';
import { HttpErrorResponse } from '@angular/common/http';
import { MessageService } from 'primeng/api';
import { Subscription } from 'rxjs';
import { BranchCancellationPreview } from '../../../request-center/models/request-api.model';
import { RequestCenterApiService } from '../../../request-center/services/request-center-api.service';
import { extractApiErrorMessage } from '../../../../shared/utils/api-error-message';
import { ConfirmationPopUp } from '../../../../shared/Components/confirmation-pop-up/confirmation-pop-up';
import { AuthService } from '../../../../core/services/auth.service';

type BranchLocationField = 'country' | 'region' | 'city';
type BranchFilterKey = BranchLocationField | 'accessibility';
type BranchFilterOption = { label: string; value: string | null; nameAr?: string };

const EMPTY_BRANCH_FILTERS: Record<BranchFilterKey, string | null> = {
  country: null,
  region: null,
  city: null,
  accessibility: null,
};

@Component({
  selector: 'app-branches-page',
  standalone: true,
  imports: [CommonModule, PrimeUIModules, FormsModule, Button, AppSearch, AppBottomSheet, TranslatePipe, RouterLink, ConfirmationPopUp, OfferTile, InfoTip],
  templateUrl: './branches-page.html',
  styleUrl: './branches-page.scss'
})
export class BranchesPage implements OnInit, AfterViewInit, OnDestroy {
  readonly auth = inject(AuthService);
  /** Staff edit their assigned branch; adding a new one is vendor-wide. */
  readonly canAddBranch = computed(() => this.auth.canManage('locations') && !this.auth.isStaff());
  /** Closes any other row's menu first — see shared/utils/row-menu.ts. */
  readonly openRowMenu = openRowMenu;
  private readonly branchesService = inject(BranchesService);
  private readonly document = inject(DOCUMENT);
  private readonly themeService = inject(ThemeService);
  private readonly zone = inject(NgZone);
  private readonly i18n = inject(I18nService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private readonly requestApi = inject(RequestCenterApiService);
  private readonly messageService = inject(MessageService);

  kpis = signal<BranchKPIs | null>(null);
  topPerformers = signal<TopPerformer[]>([]);
  allBranches = signal<BranchRow[]>([]);

  // Explicit flags, not `length === 0`: an empty array is the loaded-but-empty
  // state too, and the table has its own emptymessage template for that.
  performersLoading = signal(true);
  branchesLoading = signal(true);
  branchesLoadFailed = signal(false);

  // Table filters
  readonly selectedFilters = signal(EMPTY_BRANCH_FILTERS);
  readonly first = signal(0);
  searchQuery = signal<string>('');
  showMobileFilters = signal(false);

  readonly filterControls = computed<{ key: BranchFilterKey; options: BranchFilterOption[] }[]>(() => {
    this.i18n.loadSeq();
    const { country, region } = this.selectedFilters();
    const branches = this.allBranches();
    const inCountry = branches.filter((branch) => !country || this.locationFilterValue(branch, 'country') === country);
    const inRegion = inCountry.filter((branch) => !region || this.locationFilterValue(branch, 'region') === region);

    return [
      { key: 'country', options: this.locationFilterOptions(branches, 'country') },
      { key: 'region', options: this.locationFilterOptions(inCountry, 'region') },
      { key: 'city', options: this.locationFilterOptions(inRegion, 'city') },
      {
        key: 'accessibility',
        options: [
          { label: this.i18n.t('branches.accessibility.all'), value: null },
          { label: this.i18n.t('branches.accessibility.friendly'), value: 'friendly' },
          { label: this.i18n.t('branches.accessibility.notMarked'), value: 'not-marked' },
        ],
      },
    ];
  });

  readonly activeFilterChips = computed(() => {
    const selected = this.selectedFilters();
    return this.filterControls().flatMap(({ key, options }) => {
      const value = selected[key];
      if (value === null) return [];
      const label = options.find((option) => option.value === value)?.label ?? value;
      return [{ key, label: `${this.i18n.t(`branches.filter.${key}`)}: ${label}` }];
    });
  });

  readonly activeFilterCount = computed(() => this.activeFilterChips().length);

  setFilter(key: BranchFilterKey, value: string | null): void {
    const selected = this.selectedFilters();
    if (selected[key] === value) return;

    const next = { ...selected, [key]: value };
    if (key === 'country') next.region = null;
    if (key === 'country' || key === 'region') next.city = null;
    this.selectedFilters.set(next);
    this.first.set(0);
  }

  clearFilters(): void {
    this.selectedFilters.set(EMPTY_BRANCH_FILTERS);
    this.first.set(0);
  }

  setSearchQuery(value: string): void {
    this.searchQuery.set(value);
    this.first.set(0);
  }

  // Sort
  sortField = signal<keyof BranchRow | null>('locationName');
  sortOrder = signal<1 | -1>(-1); // Newest first by default

  private locationFilterValue(branch: BranchRow, field: BranchLocationField): string {
    return branch[field]?.trim() || branch[`${field}Ar`]?.trim() || '';
  }

  private locationFilterOptions(branches: BranchRow[], field: BranchLocationField) {
    const arabicNames = new Map<string, string>();
    for (const branch of branches) {
      const value = this.locationFilterValue(branch, field);
      if (!value || arabicNames.get(value)) continue;
      arabicNames.set(value, branch[`${field}Ar`]?.trim() ?? '');
    }
    const lang = this.i18n.lang();
    return [
      { label: this.i18n.t(`branches.${field}.all`), value: null },
      ...Array.from(arabicNames, ([value, nameAr]) => ({
        label: this.localizedBranchText(value, nameAr),
        value,
        nameAr,
      }))
        .sort((a, b) => a.label.localeCompare(b.label, lang)),
    ];
  }

  // Map state
  isMapLoading = false;
  mapError: string | null = null;
  private map: any | null = null;
  private markers: any[] = [];
  private resizeObserver: ResizeObserver | null = null;
  private pendingRender = false;
  private mapsInitPromise: Promise<void> | null = null;
  private zoomListener: any | null = null;
  private vendorLogo = '';
  private mapContainer?: ElementRef<HTMLElement>;

  debug = { scriptLoaded: false, mapsAvailable: false, mapCreated: false };

  readonly selectedRow = signal<BranchRow | null>(null);

  readonly rowActions = computed(() => {
    this.i18n.loadSeq();
    const row = this.selectedRow();
    return [
      {
        label: this.i18n.t('branchActions.action.viewBranch'),
        icon: 'pi pi-eye',
        command: () => {
          if (row) this.router.navigate(['view', row.locationId], { relativeTo: this.route });
        },
      },
      ...(this.auth.canManage('locations')
        ? [
            {
              label: this.i18n.t('branchActions.action.requestChanges'),
              icon: 'pi pi-arrows-v',
              command: () => {
                if (row) this.router.navigate(['edit', row.locationId], { relativeTo: this.route });
              },
            },
          ]
        : []),
      // Cancelling a branch removes it from the vendor, so it stays with the admin even
      // though staff hold cms_locations:manage for editing their own branch.
      ...(this.canAddBranch()
        ? [
            {
              label: this.i18n.t('branchActions.action.cancelBranch'),
              icon: 'pi pi-ban',
              styleClass: 'p-menuitem-danger',
              command: () => {
                if (!row) return;
                this.cancelTarget.set(row);
                this.cancelRemarks.set('');
                this.loadCancellationPreview();
              },
            },
          ]
        : []),
    ];
  });

  @ViewChild('mapContainer')
  set mapContainerRef(ref: ElementRef<HTMLElement> | undefined) {
    this.mapContainer = ref;
    if (ref) {
      this.prepareMapContainer();
    }
  }

  readonly filteredBranches = computed(() => {
    const { country, region, city, accessibility } = this.selectedFilters();
    let rows = this.allBranches().filter((branch) =>
      (!country || this.locationFilterValue(branch, 'country') === country)
      && (!region || this.locationFilterValue(branch, 'region') === region)
      && (!city || this.locationFilterValue(branch, 'city') === city)
      && (!accessibility || (branch.isPwdAvailable === true) === (accessibility === 'friendly')),
    );

    const search = this.searchQuery().trim().toLocaleLowerCase();
    if (search) {
      rows = rows.filter((row) =>
        [
          row.locationName,
          row.locationNameAr,
          row.city,
          row.cityAr,
          row.representativeName,
          row.representativeNameAr,
          row.region,
          row.regionAr,
          row.country,
          row.countryAr,
        ].some((value) => String(value ?? '').toLocaleLowerCase().includes(search)),
      );
    }

    const field = this.sortField();
    if (!field) return rows;

    const order = this.sortOrder();
    return [...rows].sort((a, b) => {
      const valA: unknown = a[field];
      const valB: unknown = b[field];

      if (valA === undefined || valB === undefined) return 0;
      if (typeof valA === 'number' && typeof valB === 'number') return (valA - valB) * order;
      if (valA instanceof Date && valB instanceof Date) return (valA.getTime() - valB.getTime()) * order;
      return String(valA).localeCompare(String(valB)) * order;
    });
  });

  // While loading, feed the table 5 falsy rows. PrimeNG's TableBody renders
  // `rowData ? bodyTemplate : loadingBodyTemplate` per row, so each null draws
  // the loadingbody skeleton row while the header and table chrome stay real.
  readonly tableRows = computed(() =>
    this.branchesLoading() ? new Array(5).fill(null) : this.filteredBranches().map((branch) => ({
      ...branch,
      display: {
        name: this.localizedBranchText(branch.locationName, branch.locationNameAr),
        city: this.localizedBranchText(branch.city, branch.cityAr),
        region: this.localizedBranchText(branch.region, branch.regionAr),
        country: this.localizedBranchText(branch.country, branch.countryAr),
        manager: this.localizedBranchText(branch.representativeName, branch.representativeNameAr),
      },
    })),
  );

  protected localizedBranchText(english?: string, arabic?: string): string {
    const en = english?.trim() ?? '';
    const ar = arabic?.trim() ?? '';
    return this.i18n.lang() === 'ar' ? ar || en : en || ar;
  }

  constructor() {
    effect(() => {
      this.themeService.isDarkMode();
      if (!this.map) return;
      void this.initMap(true);
    });

    // We also want to re-render pins if filteredBranches change
    effect(() => {
      this.filteredBranches(); // track it
      this.scheduleJsMapRender();
    });
  }

  ngOnInit() {
    this.branchesService.getKPIs().subscribe(data => {
      this.kpis.set(data);
      this.animateTo('totalBranches', data.totalLocations);
      this.animateTo('activeBranches', data.activeLocations);
      this.animateTo('totalRedemptions', data.totalRedemptions);
      this.animateTo('pendingRequests', data.pendingRequests);
    });
    this.loadBranches();
  }

  loadBranches(): void {
    this.branchesLoading.set(true);
    this.performersLoading.set(true);
    this.branchesLoadFailed.set(false);
    this.branchesService.getBranches().subscribe({
      next: response => {
        const branches = response.locations ?? [];
        this.vendorLogo = toVendorMediaUrl(response.vendorLogo);
        this.allBranches.set(branches);
        this.branchesLoading.set(false);

        const performers: TopPerformer[] = [...branches]
          .sort((a, b) => (b.totalRedemptions ?? 0) - (a.totalRedemptions ?? 0))
          .slice(0, 4)
          .map(branch => ({
            id: branch.locationId,
            name: branch.locationName,
            nameAr: branch.locationNameAr,
            redemptions: branch.totalRedemptions ?? 0,
          }));
        this.topPerformers.set(performers);
        this.performersLoading.set(false);
        // keyed per performer, so re-fetching animates from each row's current value
        performers.forEach(p => this.animateTo(`perf-${p.id}`, p.redemptions));

        this.ensureMapReady();
      },
      error: (err: HttpErrorResponse) => {
        console.error('Failed to load branches', err);
        this.branchesLoading.set(false);
        this.performersLoading.set(false);
        this.branchesLoadFailed.set(true);
      },
    });
  }

  ngAfterViewInit() {
    setTimeout(() => this.ensureMapReady());
  }

  ngOnDestroy() {
    this.cancellationPreviewRequest?.unsubscribe();
    try { this.resizeObserver?.disconnect(); } catch {}
    this.resizeObserver = null;
    for (const m of this.markers) {
      try { m.setMap(null); } catch {}
    }
    this.markers = [];
    try { this.zoomListener?.remove?.(); } catch {}
    this.zoomListener = null;
    this.map = null;
  }

  toggleSort(field: keyof BranchRow) {
    if (this.sortField() === field) {
      this.sortOrder.set(this.sortOrder() === 1 ? -1 : 1);
    } else {
      this.sortField.set(field);
      this.sortOrder.set(1);
    }
  }

  sortIcon(field: keyof BranchRow): string {
    if (this.sortField() !== field) return 'pi-sort';
    return this.sortOrder() === 1 ? 'pi-sort-up' : 'pi-sort-down';
  }

  // ---- Count-up stats (shared/animation/count-up.ts) ------------------------
  // The cards skeleton while the data is absent, then count up once it lands —
  // sequential, never both at once.
  private readonly countUp = createCountUp();
  readonly animatedCount = this.countUp.animatedCount;
  private readonly animateTo = this.countUp.animateTo;

  // ==== Map logic ====

  get hasMapsKey(): boolean {
    return !!(environment as any).googleMapsApiKey;
  }

  private prepareMapContainer() {
    if (!this.mapContainer?.nativeElement) return;
    if (typeof ResizeObserver !== 'undefined' && !this.resizeObserver) {
      this.resizeObserver = new ResizeObserver(() => this.ensureMapReady());
      this.resizeObserver.observe(this.mapContainer.nativeElement);
    }
  }

  private ensureMapReady() {
    if (!this.hasMapsKey) return;
    if (!this.mapContainer?.nativeElement) return;
    void this.loadGoogleMaps().then(() => {
      this.scheduleJsMapRender();
    });
  }

  private async loadGoogleMaps() {
    if (this.mapsInitPromise) return this.mapsInitPromise;

    this.mapsInitPromise = (async () => {
      try {
        setOptions({ key: (environment as any).googleMapsApiKey, v: 'weekly' });
        await importLibrary('maps');
        this.debug.scriptLoaded = true;
        this.debug.mapsAvailable = !!(window as any).google?.maps;

        if (!this.debug.mapsAvailable) {
          this.mapError = this.i18n.t('branches.map.apiUnavailable');
          return;
        }

        await this.initMap();
      } catch (e) {
        this.mapError = this.i18n.t('branches.map.loadFailed');
        this.debug.scriptLoaded = false;
        this.debug.mapsAvailable = false;
      }
    })();

    return this.mapsInitPromise;
  }

  private async initMap(recreate = false) {
    if (!this.mapContainer?.nativeElement) {
      setTimeout(() => void this.initMap(), 100);
      return;
    }

    const google = (window as any).google;
    if (!google?.maps) return;
    if (this.map && !recreate) {
      this.scheduleJsMapRender();
      return;
    }

    if (recreate) {
      for (const marker of this.markers) {
        try { marker.setMap(null); } catch {}
      }
      this.markers = [];
      try { this.zoomListener?.remove?.(); } catch {}
      this.zoomListener = null;
      this.map = null;
    }

    const center = { lat: 24.7136, lng: 46.6753 }; // Riyadh default
    try {
      const mapOptions: any = {
        center,
        zoom: 5,
        minZoom: 4,
        colorScheme: this.themeService.isDarkMode() ? 'DARK' : 'LIGHT',
      };
      this.map = new google.maps.Map(this.mapContainer.nativeElement, mapOptions);
      this.zoomListener = this.map.addListener('zoom_changed', () => this.updateMarkerZoomState());
      this.debug.mapCreated = true;
      this.scheduleJsMapRender();
    } catch (e) {
      this.mapError = this.i18n.t('branches.map.initFailed');
    }
  }

  private scheduleJsMapRender() {
    if (!this.map) return;
    if (this.pendingRender) return;
    this.pendingRender = true;
    queueMicrotask(() => {
      this.pendingRender = false;
      this.updateMarkers();
    });
  }

  private updateMarkers() {
    if (!this.mapContainer?.nativeElement) return;
    const google = (window as any).google;
    if (!google?.maps) return;

    for (const m of this.markers) {
      try { m.setMap(null); } catch {}
    }
    this.markers = [];

    const branches = this.filteredBranches().filter(b => b.latitude && b.longitude);
    if (branches.length === 0) return;

    const bounds = new google.maps.LatLngBounds();
    for (const loc of branches) {
      const pos = {
        lat: Number(loc.latitude),
 lng: Number(loc.longitude)
      };
      bounds.extend(pos);
      const marker = this.createBranchMapMarker(pos, loc);
      this.markers.push(marker);
    }

    this.updateMarkerZoomState();

    this.zone.runOutsideAngular(() => {
      try { google.maps.event.trigger(this.map, 'resize'); } catch {}
      try { this.map.fitBounds(bounds, 40); } catch {}
    });
  }

  private updateMarkerZoomState() {
    const zoom = Number(this.map?.getZoom?.() ?? 0);
    const compact = zoom < 15;
    for (const marker of this.markers) {
      marker?.setCompact?.(compact);
    }
  }

  private createBranchMapMarker(position: { lat: number; lng: number }, loc: BranchRow): any {
    const google = (window as any).google;
    const markerTitle = loc.locationName ?? loc.locationName ?? '';
    const logo = this.vendorLogo;
    // Fallback here is a JS-level guard on a getComputedStyle() read, not a CSS
    // var() fallback — --app-primary always resolves from :root, but kept in
    // case this runs before global styles are attached. Left as-is (styling
    // refactor scope; changing the guard is a logic decision, not a token one).
    const markerColor = this.getThemeColor('--app-primary', '#0033A0');

    class BranchMapMarker extends google.maps.OverlayView {
      private div: HTMLDivElement | null = null;
      private textDiv: HTMLDivElement | null = null;
      private image: HTMLElement | null = null;
      private compact = true;

      constructor(
        private markerPosition: { lat: number; lng: number },
        private title: string,
        private imageUrl: string,
      ) {
        super();
      }

      onAdd() {
        const wrapper = document.createElement('div');
        wrapper.style.position = 'absolute';
        wrapper.style.transform = 'translate(-50%, calc(-100% - 12px))';
        wrapper.style.display = 'flex';
        wrapper.style.alignItems = 'center';
        wrapper.style.gap = '12px';
        wrapper.style.minWidth = '260px';
        wrapper.style.maxWidth = '420px';
        wrapper.style.height = '68px';
        wrapper.style.padding = '8px 18px 8px 8px';
        wrapper.style.background = markerColor;
        wrapper.style.color = '#ffffff'; // sanctioned: on-primary contrast over the brand-fill pin
        wrapper.style.boxShadow = '0 8px 18px rgba(15, 23, 42, 0.22)';
        wrapper.style.cursor = 'pointer';
        wrapper.style.userSelect = 'none';
        wrapper.style.zIndex = '10';

        const makePlaceholder = () => {
          const box = document.createElement('div');
          box.style.width = '52px';
          box.style.height = '52px';
          box.style.flex = '0 0 52px';
          box.style.display = 'flex';
          box.style.alignItems = 'center';
          box.style.justifyContent = 'center';
          box.style.background = 'color-mix(in srgb, var(--app-surface) 88%, var(--app-border) 12%)';
          box.style.color = 'var(--app-muted)';
          box.style.border = '2px solid #ffffff';
          box.style.fontSize = '22px';
          box.innerHTML = '<i class="pi pi-image"></i>';
          return box;
        };

        let media: HTMLElement;
        if (this.imageUrl) {
          const image = document.createElement('img');
          image.src = this.imageUrl;
          image.alt = `${this.title} logo`;
          image.style.width = '52px';
          image.style.height = '52px';
          image.style.flex = '0 0 52px';
          image.style.objectFit = 'cover';
          image.style.background = '#ffffff';
          image.style.border = '2px solid #ffffff';
          image.onerror = () => {
            const box = makePlaceholder();
            image.replaceWith(box);
            this.image = box;
            this.applyCompactState();
          };
          media = image;
        } else {
          media = makePlaceholder();
        }

        const text = document.createElement('div');
        text.textContent = this.title;
        text.style.minWidth = '0';
        text.style.overflow = 'hidden';
        text.style.textOverflow = 'ellipsis';
        text.style.whiteSpace = 'nowrap';
        text.style.fontSize = '22px';
        text.style.lineHeight = '1.15';
        text.style.fontWeight = '500';

        const pointer = document.createElement('div');
        pointer.style.position = 'absolute';
        pointer.style.left = '50%';
        pointer.style.bottom = '-13px';
        pointer.style.width = '0';
        pointer.style.height = '0';
        pointer.style.transform = 'translateX(-50%)';
        pointer.style.borderLeft = '13px solid transparent';
        pointer.style.borderRight = '13px solid transparent';
        pointer.style.borderTop = `13px solid ${markerColor}`;

        wrapper.appendChild(media);
        wrapper.appendChild(text);
        wrapper.appendChild(pointer);

        // Zoom to 15+ so the marker leaves compact mode and shows the branch name.
        wrapper.addEventListener('click', () => {
          const map = (this as any).getMap();
          if (!map) return;
          map.panTo(this.markerPosition);
          map.setZoom(Math.max(Number(map.getZoom() ?? 0), 15));
        });

        this.div = wrapper;
        this.textDiv = text;
        this.image = media;
        this.applyCompactState();

        (this as any).getPanes()?.overlayMouseTarget.appendChild(wrapper);
      }

      draw() {
        if (!this.div) return;
        const projection = (this as any).getProjection();
        if (!projection) return;
        const point = projection.fromLatLngToDivPixel(new google.maps.LatLng(this.markerPosition.lat, this.markerPosition.lng));
        if (!point) return;
        this.div.style.left = `${point.x}px`;
        this.div.style.top = `${point.y}px`;
      }

      onRemove() {
        this.div?.remove();
        this.div = null;
      }

      setCompact(compact: boolean) {
        this.compact = compact;
        this.applyCompactState();
      }

      private applyCompactState() {
        if (!this.div || !this.textDiv || !this.image) return;
        if (this.compact) {
          this.div.style.width = '68px';
          this.div.style.minWidth = '68px';
          this.div.style.maxWidth = '68px';
          this.div.style.height = '68px';
          this.div.style.padding = '8px';
          this.div.style.gap = '0';
          this.textDiv.style.display = 'none';
          this.image.style.width = '52px';
          this.image.style.height = '52px';
          this.image.style.flex = '0 0 52px';
        } else {
          this.textDiv.style.display = 'block';
          this.div.style.width = 'auto';
          this.div.style.minWidth = '260px';
          this.div.style.maxWidth = '420px';
          this.div.style.height = '68px';
          this.div.style.padding = '8px 18px 8px 8px';
          this.div.style.gap = '12px';
          this.image.style.width = '52px';
          this.image.style.height = '52px';
          this.image.style.flex = '0 0 52px';
        }
      }
    }

    const marker = new BranchMapMarker(position, markerTitle, logo);
    marker['setMap'](this.map);
    return marker;
  }

  private getThemeColor(variableName: string, fallback: string): string {
    const value = getComputedStyle(this.document.documentElement).getPropertyValue(variableName).trim();
    return value || fallback;
  }

  navigateBranchDetail(id:any){
    this.router.navigate(['/branches/view/', id]);
  }

  // ---- Cancel branch: raises a CANCEL request for admin review ----
  readonly cancelTarget = signal<BranchRow | null>(null);
  readonly cancelRemarks = signal('');
  readonly cancelling = signal(false);
  readonly cancellationPreview = signal<
    { status: 'idle' | 'loading' | 'error' } | ({ status: 'ready' } & BranchCancellationPreview)
  >({ status: 'idle' });
  private cancellationPreviewRequest?: Subscription;

  readonly cancelMessage = computed(() => {
    this.i18n.loadSeq();
    return this.i18n.t('branchActions.cancel.message', { name: this.cancelTarget()?.locationName ?? '' });
  });

  loadCancellationPreview(): void {
    const branch = this.cancelTarget();
    if (!branch || this.cancelling()) return;

    this.cancellationPreviewRequest?.unsubscribe();
    this.cancellationPreview.set({ status: 'loading' });
    this.cancellationPreviewRequest = this.requestApi.previewBranchCancellation(branch.locationId)
      .subscribe({
        next: ({ offers }) => this.cancellationPreview.set({ status: 'ready', offers }),
        error: () => this.cancellationPreview.set({ status: 'error' }),
      });
  }

  closeCancelDialog(): void {
    if (this.cancelling()) return;
    this.cancellationPreviewRequest?.unsubscribe();
    this.cancellationPreview.set({ status: 'idle' });
    this.cancelTarget.set(null);
  }

  cancellationOfferTitle(offer: BranchCancellationPreview['offers'][number]): string {
    return (this.i18n.lang() === 'ar' ? offer.titleAr || offer.title : offer.title || offer.titleAr) || offer.offerId;
  }

  confirmCancelBranch(): void {
    const branch = this.cancelTarget();
    if (!branch || this.cancelling() || this.cancellationPreview().status === 'loading') return;

    this.cancelling.set(true);
    this.requestApi
      .create({
        entityType: 'STORE',
        requestType: 'CANCEL',
        entityId: branch.locationId,
        title: `Delete branch - ${branch.locationName}`,
        remarks: this.cancelRemarks().trim() || undefined,
        requestData: {},
        actionType: 'SUBMIT',
      })
      .subscribe({
        next: (res) => {
          this.cancelling.set(false);
          this.closeCancelDialog();
          const offers = res.cancellationImpact?.offersDeactivated ?? [];
          const detail = [this.i18n.t('branchActions.cancel.successDetail', { requestId: res.requestId })];
          if (offers.length) {
            detail.push(
              this.i18n.t('branchActions.cancel.offersDeactivated', {
                count: String(offers.length),
                titles: offers.map((o) => o.title).join(', '),
              }),
            );
          }
          this.messageService.add({
            severity: 'success',
            summary: this.i18n.t('branchActions.cancel.successSummary'),
            detail: detail.join(' '),
            life: 8000,
            closable: true,
          });
        },
        error: (err: HttpErrorResponse) => {
          this.cancelling.set(false);
          console.error('Failed to raise branch delete request', err);
          const isConflict = err?.status === 409;
          this.messageService.add({
            severity: isConflict ? 'warn' : 'error',
            summary: this.i18n.t(isConflict ? 'branchForm.toast.requestConflictSummary' : 'branchForm.toast.requestFailedSummary'),
            detail:
              extractApiErrorMessage(err) ??
              this.i18n.t(isConflict ? 'branchForm.toast.requestConflictDetail' : 'branchForm.toast.requestFailedDetail'),
            life: isConflict ? 10000 : 5000,
            closable: true,
          });
        },
      });
  }
}
