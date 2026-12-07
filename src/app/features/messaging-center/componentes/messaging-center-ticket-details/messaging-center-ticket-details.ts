import { CommonModule } from '@angular/common';
import {
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { catchError, of } from 'rxjs';

import { I18nService } from '../../../../shared/i18n/i18n.service';
import { toVendorMediaUrl } from '../../../../shared/utils/media-url';
import { OfferDetailApi } from '../../../Offers/models/offerList';
import { OfferDetailService } from '../../../Offers/services/offer-detail.service';
import {
  TicketStatus,
  TicketCategory,
  SENDER_ROLE_KEYS,
  TICKET_STATUS_KEYS,
  TICKET_CATEGORY_KEYS,
} from '../../models/messaging-center.model';
import { MessagingCenterStore } from '../../services/messaging-center-store';
import { DialogModule } from 'primeng/dialog';
import { TranslatePipe } from '../../../../shared/i18n/translate.pipe';
import { VendorProfileService } from '../../../Profile/pages/vendor-profile.service';

const MAX_FILE_BYTES = 10 * 1024 * 1024;

@Component({
  selector: 'app-messaging-center-ticket-details',
  standalone: true,
  imports: [CommonModule, FormsModule, DialogModule, TranslatePipe],
  templateUrl: './messaging-center-ticket-details.html',
  styleUrl: './messaging-center-ticket-details.scss',
})
export class MessagingCenterTicketDetails {
  readonly store = inject(MessagingCenterStore);
  private readonly i18n = inject(I18nService);
  private readonly messageDateFormatter = computed(() => new Intl.DateTimeFormat(this.i18n.locale(), {
    calendar: 'gregory',
    numberingSystem: 'latn',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }));
  private readonly offerDetails = inject(OfferDetailService);

  readonly ticket = this.store.selectedTicket;
  readonly messages = this.store.selectedMessages;
  private readonly vendorProfile = toSignal(
    inject(VendorProfileService).getVendorProfile().pipe(catchError(() => of(null))),
  );

  readonly creatorLabel = computed(() => {
    const creator = this.ticket()?.createdBy;
    if (!creator) return '';

    const name = this.forwardedParticipant(creator.name, creator.role);
    const roleKey = this.roleKey(creator.role);
    const role = roleKey ? this.i18n.t(roleKey) : '';
    return role && name !== role ? `${name} · ${role}` : name;
  });

  readonly targetLabel = computed(() => {
    const ticket = this.ticket();
    const target = ticket?.target?.trim() ?? '';
    const profile = this.vendorProfile();
    const isCurrentVendor = profile && (ticket?.targetId
      ? ticket.targetId === profile.vendorId
      : target !== '' && target === profile.vendorName?.trim());

    if (this.i18n.isRtl() && isCurrentVendor) {
      return profile.vendorNameAr?.trim() || target;
    }
    return target;
  });
  private readonly linkedOfferId = computed(() => this.ticket()?.linkedOfferId);
  private readonly linkedOfferResult = signal<{ id: string; offer: OfferDetailApi | null } | null>(null);

  readonly linkedOffer = computed(() => {
    const result = this.linkedOfferResult();
    if (!result || result.id !== this.linkedOfferId()) return null;

    const offer = result.offer;
    return {
      title: this.i18n.lang() === 'ar'
        ? offer?.offerTitleAr || offer?.offerTitle
        : offer?.offerTitle || offer?.offerTitleAr,
      description: offer?.description,
      imageUrl: toVendorMediaUrl(offer?.offerImages?.image || offer?.offerImages?.imageLandscape || offer?.offerLogo),
      unavailable: !offer,
    };
  });

  /**
   * A forwarded ticket's opening message is the admin's forward note, written at `forwardedAt`.
   * It renders as the forward card, with the carried-in (`isForwarded`) history quoted inside.
   * Same rule as the admin CMS.
   */
  readonly openingNote = computed(() => {
    const at = this.ticket()?.forwardedAt;
    return at ? this.messages().find((m) => !m.isForwarded && m.createdAt === at) ?? null : null;
  });
  readonly linkedOfferMessageId = computed(() => {
    const openingNote = this.openingNote();
    if (openingNote) return openingNote.id;

    const createdAt = this.ticket()?.createdAt;
    return createdAt
      ? this.messages().find((message) => !message.isForwarded && message.createdAt === createdAt)?.id
      : undefined;
  });
  // Without a card (note not loaded yet) the carried-in history stays in the thread instead of vanishing.
  readonly threadMessages = computed(() =>
    this.openingNote() ? this.messages().filter((m) => !m.isForwarded) : this.messages(),
  );
  readonly forwardedMessages = computed(() =>
    this.openingNote() ? this.messages().filter((m) => m.isForwarded) : [],
  );
  // With no note the backend reuses the original description, which the quoted conversation already shows.
  readonly showForwardNote = computed(() => {
    const note = this.openingNote()?.body;
    return !!note && !this.forwardedMessages().some((m) => m.body === note);
  });

  readonly isClosed = computed(() => this.ticket()?.status === 'Closed');

  readonly draft = signal<string>('');

  // readonly attachments = signal<{ name: string; url: string }[]>([]);
  readonly attachments = signal<File[]>([]);
  /** Set when a picked file wasn't an image or was over 10 MB, and was left out. */
  readonly fileError = signal(false);

  displayFilePopup = false;
  readonly selectedFileUrl = signal<string | null>(null);

  private readonly thread = viewChild<ElementRef<HTMLElement>>('thread');

  readonly isHeaderCollapsed = signal(false);
  private lastScrollTop = 0;

  constructor() {
    effect((onCleanup) => {
      const id = this.linkedOfferId();
      this.linkedOfferResult.set(null);
      if (!id) return;

      const subscription = this.offerDetails.getOfferDetail(id).subscribe({
        next: (offer) => this.linkedOfferResult.set({ id, offer }),
        error: () => this.linkedOfferResult.set({ id, offer: null }),
      });
      onCleanup(() => subscription.unsubscribe());
    });

    // Scroll to the newest message whenever the thread changes.
    effect(() => {
      this.messages();
      this.ticket();
      untracked(() => {
        this.isHeaderCollapsed.set(false);
        setTimeout(() => this.scrollToBottom(), 0);
      });
    });
  }

  onThreadScroll(event: Event): void {
    const el = event.target as HTMLElement;
    if (!el) return;

    const currentScrollTop = el.scrollTop;
    const delta = currentScrollTop - this.lastScrollTop;

    if (currentScrollTop <= 15) {
      this.isHeaderCollapsed.set(false);
    } else if (delta > 10) {
      this.isHeaderCollapsed.set(true);
    } else if (delta < -10) {
      this.isHeaderCollapsed.set(false);
    }

    this.lastScrollTop = currentScrollTop;
  }

  onBack(): void {
    this.store.selectedTicketId.set(null);
  }

  formatMessageDate(value: string): string {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : this.messageDateFormatter().format(date);
  }

  forwardedParticipant(name: string | null | undefined, role: string): string {
    const label = name?.trim() || role || '';
    const key = this.roleKey(label);
    return key ? this.i18n.t(key) : label;
  }

  statusKey(status: TicketStatus): string {
    return TICKET_STATUS_KEYS[status];
  }

  categoryKey(category: TicketCategory): string {
    return TICKET_CATEGORY_KEYS[category];
  }

  roleKey(role: string | null | undefined): string {
    if (!role) return '';
    const key = (role.charAt(0).toUpperCase() + role.slice(1).toLowerCase()) as keyof typeof SENDER_ROLE_KEYS;
    return Object.hasOwn(SENDER_ROLE_KEYS, key) ? SENDER_ROLE_KEYS[key] : '';
  }

  onSend(): void {
    if (this.isClosed()) {
      return;
    }
    const text = this.draft().trim();
    const files = this.attachments();
    if (!text && files.length === 0) {
      return;
    }

    this.store.sendMessage(text, false, files);

    this.draft.set('');
    this.clearAttachments();
  }

  onComposerKeydown(event: KeyboardEvent): void {
    if (this.isClosed()) {
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      this.onSend();
    }
  }

  onClose(): void {
    const t = this.ticket();
    if (t) {
      this.store.closeTicket(t.id);
    }
  }

  onAttachClick(fileInput: HTMLInputElement): void {
    if (this.isClosed()) {
      return;
    }
    fileInput.click();
  }

  // onFilesSelected(event: Event): void {
  //   const input = event.target as HTMLInputElement;
  //   const files = input.files ? Array.from(input.files) : [];
  //   for (const file of files) {
  //     if (this.attachments().length >= 5) {
  //       break;
  //     }
  //     this.attachments.update((list) => [
  //       ...list,
  //       { name: file.name, url: URL.createObjectURL(file) },
  //     ]);
  //   }
  //   input.value = '';
  // }

  onFilesSelected(event: Event): void {
  const input = event.target as HTMLInputElement;
  const all = input.files ? Array.from(input.files) : [];
  // Vendors may only send images up to 10 MB; anything else is dropped before it reaches the API.
  // `accept` on the input only filters the picker, so the type is checked here too.
  const files = all.filter(f => f.type.startsWith('image/') && f.size <= MAX_FILE_BYTES);
  this.fileError.set(files.length < all.length);

  this.attachments.update(existing => {
    const remaining = 5 - existing.length;
    return [...existing, ...files.slice(0, remaining)];
  });

  input.value = '';
}

 removeAttachment(index: number): void {
  this.attachments.update(list =>
    list.filter((_, i) => i !== index)
  );
}

 private clearAttachments(): void {
  this.attachments.set([]);
  this.fileError.set(false);
}

  openPreview(url: string | undefined): void {
    if (!url) return;
    this.selectedFileUrl.set(url);
    this.displayFilePopup = true;
  }

  private scrollToBottom(): void {
    const el = this.thread()?.nativeElement;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }
}
