import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nService } from '../../../../shared/i18n/i18n.service';
import { MessagingCenterCreateTicket } from './messaging-center-create-ticket';

describe('MessagingCenterCreateTicket attachments', () => {
  let fixture: ComponentFixture<MessagingCenterCreateTicket>;
  let fileInput: HTMLInputElement;
  const createObjectURL = vi.fn<(source: Blob | MediaSource) => string>();
  const revokeObjectURL = vi.fn();

  beforeEach(() => {
    createObjectURL.mockReset().mockImplementation((source) => `blob:${(source as File).name}`);
    revokeObjectURL.mockClear();
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = createObjectURL;
      static override revokeObjectURL = revokeObjectURL;
    });
    TestBed.configureTestingModule({
      imports: [MessagingCenterCreateTicket],
      providers: [
        { provide: I18nService, useValue: { lang: () => 'en', loadSeq: () => 0, t: (key: string) => key } },
      ],
    });
    fixture = TestBed.createComponent(MessagingCenterCreateTicket);
    fixture.detectChanges();
    fileInput = fixture.nativeElement.querySelector('input[type="file"]');
  });

  afterEach(() => {
    fixture?.destroy();
    vi.unstubAllGlobals();
  });

  function selectFiles(...files: File[]): void {
    Object.defineProperty(fileInput, 'files', { configurable: true, value: files });
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    fixture.detectChanges();
  }

  it('requires an image for Technical tickets and includes the selected offer when submitted', () => {
    const component = fixture.componentInstance;
    const submit = vi.fn();
    component.submitTicket.subscribe(submit);
    component.title.set('Offer problem');
    component.description.set('The offer does not load.');
    component.linkedOfferId.set('offer-id');
    component.onTicketTypeChange('Technical');
    component.onSubmit();
    fixture.detectChanges();

    expect(submit).not.toHaveBeenCalled();
    expect(fileInput.getAttribute('aria-required')).toBe('true');
    expect(fileInput.getAttribute('aria-invalid')).toBe('true');

    const screenshot = new File(['image'], 'screen.png', { type: 'image/png' });
    selectFiles(screenshot);
    component.onSubmit();
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      linkedOfferId: 'offer-id',
      attachments: [screenshot],
    }));

    component.removeAttachment(component.attachments()[0]);
    component.onTicketTypeChange('VendorIssue');
    component.onSubmit();
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it('previews images from separate selections and excludes removed images from the ticket', () => {
    const screenshot = new File(['image'], 'screen.png', { type: 'image/png' });
    const photo = new File(['photo'], 'photo.jpg', { type: 'image/jpeg' });
    fixture.componentInstance.onTicketTypeChange('Technical');
    selectFiles(screenshot);
    selectFiles(photo);

    expect(fixture.nativeElement.querySelectorAll('.create-ticket__thumbnail')).toHaveLength(2);
    const buttons = fixture.nativeElement.querySelectorAll('.create-ticket__file button');
    buttons[0].click();
    fixture.detectChanges();
    expect(fixture.componentInstance.form().attachments).toEqual([photo]);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:screen.png');

    buttons[1].click();
    fixture.detectChanges();
    expect(fixture.componentInstance.form().attachments).toEqual([]);
    expect(fixture.componentInstance.attachmentMissing()).toBe(true);
    selectFiles(screenshot);
    expect(fixture.componentInstance.form().attachments).toEqual([screenshot]);
  });

  it('accepts dropped images and reports unsupported files or files beyond the limit', () => {
    const images = Array.from({ length: 6 }, (_, index) => new File(['image'], `${index}.png`, { type: 'image/png' }));
    const unsupported = new File(['doc'], 'notes.pdf', { type: 'application/pdf' });
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', { value: { files: [unsupported, ...images] } });
    fixture.nativeElement.querySelector('.create-ticket__dropzone').dispatchEvent(drop);
    fixture.detectChanges();

    expect(drop.defaultPrevented).toBe(true);
    expect(fixture.componentInstance.form().attachments).toEqual(images.slice(0, 5));
    expect(fixture.componentInstance.attachmentErrors()).toEqual([
      'messaging.create.error.attachmentType',
      'messaging.create.error.attachmentLimit',
    ]);
  });
});
