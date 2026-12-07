import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { EMPTY } from 'rxjs';
import { I18nService } from '../../../../shared/i18n/i18n.service';
import { AuthService } from '../../../../core/services/auth.service';
import { VendorProfileService } from '../../../Profile/pages/vendor-profile.service';
import { MessagingCenterStore } from '../../services/messaging-center-store';
import { MessagingSocketService } from '../../services/messaging-socket.service';
import { MessagingCenterTicketDetails } from './messaging-center-ticket-details';

describe('MessagingCenterTicketDetails linked offers', () => {
  const createdAt = '2026-12-07T07:00:00.000Z';
  const firstTicket = {
    id: 'ticket-1',
    ticketId: 'TK-1',
    ticketType: 'Technical',
    status: 'new',
    createdAt,
    createdByUsername: 'Vendor',
    createdByType: 'vendor',
    linkedItem: 'offer-1',
    linkedItemType: 'offer',
  };
  const message = {
    id: 'message-1',
    senderName: 'Vendor',
    senderType: 'vendor',
    createdAt,
    text: 'The offer needs review.',
    fileUrls: ['/api/v1/media/ticket-attachment/screenshot.png'],
  };

  let fixture: ComponentFixture<MessagingCenterTicketDetails>;
  let http: HttpTestingController;
  let store: MessagingCenterStore;
  let lang: WritableSignal<'en' | 'ar'>;

  beforeEach(() => {
    lang = signal<'en' | 'ar'>('en');
    TestBed.configureTestingModule({
      imports: [MessagingCenterTicketDetails],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: {} },
        {
          provide: I18nService,
          useValue: {
            lang,
            locale: () => lang() === 'ar' ? 'ar-SA' : 'en-US',
            isRtl: () => lang() === 'ar',
            loadSeq: () => 0,
            t: (key: string) => key,
          },
        },
        { provide: VendorProfileService, useValue: { getVendorProfile: () => EMPTY } },
        {
          provide: MessagingSocketService,
          useValue: {
            connect: () => {},
            joinTicketRoom: () => {},
            leaveTicketRoom: () => {},
            ticketUpdated$: EMPTY,
            messageCreated$: EMPTY,
          },
        },
      ],
    });
    fixture = TestBed.createComponent(MessagingCenterTicketDetails);
    http = TestBed.inject(HttpTestingController);
    store = TestBed.inject(MessagingCenterStore);
  });

  afterEach(() => http.verify());

  function loadTickets(tickets: object[]): void {
    store.loadTickets();
    http.expectOne(({ url }) => url.endsWith('/cmsVendor/messaging-center/tickets'))
      .flush({ data: tickets });
  }

  function selectTicket(id: string, reference: string) {
    store.selectTicket(id);
    http.expectOne(({ url }) => url.endsWith(`/tickets/${reference}/read`)).flush({});
    fixture.detectChanges();
    return http.expectOne(({ url }) => url.endsWith(`/tickets/${reference}/messages`));
  }

  it('shows the linked offer above the opening message with its localized title, image, and description', () => {
    loadTickets([firstTicket]);
    selectTicket('ticket-1', 'TK-1').flush({ data: [message] });
    http.expectOne(({ url }) => url.endsWith('/cmsVendor/offer/offer-1')).flush({
      offerTitle: 'Test Offer',
      offerTitleAr: 'عرض تجريبي',
      description: 'Save 15% on skincare.',
      offerImages: { image: '/api/v1/media/offer-image/thumbnail.png' },
    });
    fixture.detectChanges();

    const bubble = fixture.nativeElement.querySelector('.mc-details__bubble');
    const card = bubble.firstElementChild;
    expect(card.classList.contains('mc-details__linked-offer')).toBe(true);
    expect(card.textContent).toContain('Test Offer');
    expect(card.textContent).toContain('Save 15% on skincare.');
    expect(card.querySelector('img').getAttribute('src')).toContain('/cmsVendor/media/offer-image/thumbnail.png');
    expect(bubble.querySelector('.mc-details__bubble-text').textContent).toContain(message.text);
    expect(bubble.querySelector('.mc-details__file-chip').textContent).toContain('screenshot.png');

    lang.set('ar');
    fixture.detectChanges();
    expect(card.textContent).toContain('عرض تجريبي');
    http.expectNone(({ url }) => url.includes('/cmsVendor/offer/'));
  });

  it('cancels the previous offer lookup and shows an unavailable card when the current offer cannot be read', () => {
    const secondTicket = {
      ...firstTicket,
      id: 'ticket-2',
      ticketId: 'TK-2',
      linkedItem: { $oid: 'offer-2' },
    };
    loadTickets([firstTicket, secondTicket]);
    const firstMessages = selectTicket('ticket-1', 'TK-1');
    const firstOffer = http.expectOne(({ url }) => url.endsWith('/cmsVendor/offer/offer-1'));
    const secondMessages = selectTicket('ticket-2', 'TK-2');
    expect(firstOffer.cancelled).toBe(true);

    secondMessages.flush({ data: [{ ...message, id: 'reply', createdAt: '2026-12-07T07:05:00.000Z', text: 'A newer reply' }] });
    firstMessages.flush({ data: [message] });
    http.expectOne(({ url }) => url.endsWith('/cmsVendor/offer/offer-2'))
      .flush({}, { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();

    const thread = fixture.nativeElement.querySelector('.mc-details__thread');
    expect(thread.firstElementChild.classList.contains('mc-details__linked-offer')).toBe(true);
    expect(thread.textContent).toContain('messaging.details.linkedOfferUnavailable');
    expect(thread.textContent).toContain('A newer reply');
    expect(thread.textContent).not.toContain(message.text);
  });

  it('renders the linked offer and each forwarded message once with the migrated date', () => {
    const forwardedAt = '2026-12-07T07:05:00.000Z';
    loadTickets([{ ...firstTicket, forwardedAt }]);
    selectTicket('ticket-1', 'TK-1').flush({
      data: [
        { ...message, isForwarded: true },
        { ...message, id: 'forward-note', createdAt: forwardedAt, text: 'Please review this offer.' },
      ],
    });
    http.expectOne(({ url }) => url.endsWith('/cmsVendor/offer/offer-1')).flush({
      offerTitle: 'Test Offer',
    });
    fixture.detectChanges();

    const forward = fixture.nativeElement.querySelector('.mc-details__forward');
    expect(forward.querySelector('.mc-details__linked-offer').textContent).toContain('Test Offer');
    expect(forward.querySelector('.mc-details__forward-note .mc-details__bubble-text > bdi')?.textContent)
      .toBe('Please review this offer.');
    const original = forward.querySelectorAll('.mc-details__forward-message');
    expect(original).toHaveLength(1);
    expect(original[0].querySelector('time').getAttribute('datetime')).toBe(createdAt);
    expect(original[0].querySelector('.mc-details__bubble-text > bdi')?.textContent).toBe(message.text);
  });
});
