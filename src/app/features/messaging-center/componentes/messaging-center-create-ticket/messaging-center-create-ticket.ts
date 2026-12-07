import { CommonModule } from '@angular/common';
import { Component, OnDestroy, computed, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import {
  CreateTicketForm,
  ParticipantType,
  SelectOption,
  TicketCategory,
} from '../../models/messaging-center.model';
import { TranslatePipe } from '../../../../shared/i18n/translate.pipe';
import { Button } from '../../../../shared/Components/button/button';
import { BackButton } from '../../../../shared/Components/back-button/back-button';
import { CancelButton } from '../../../../shared/Components/cancel-button/cancel-button';

const IMAGE_MIME_TYPES: ReadonlyMap<string, string> = new Map([
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['png', 'image/png'],
  ['webp', 'image/webp'],
  ['gif', 'image/gif'],
]);
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;

interface TicketAttachment {
  file: File;
  previewUrl: string;
  sizeKb: number;
}

@Component({
  selector: 'app-messaging-center-create-ticket',
  standalone: true,
  imports: [CommonModule, FormsModule, InputTextModule, SelectModule, Button, BackButton, CancelButton, TranslatePipe],
  templateUrl: './messaging-center-create-ticket.html',
  styleUrl: './messaging-center-create-ticket.scss',
})
export class MessagingCenterCreateTicket implements OnDestroy {
  readonly participantTypeOptions = input<SelectOption[]>([]);
  readonly vendorOptions = input<SelectOption[]>([]);
  readonly ticketTypeOptions = input<SelectOption[]>([]);
  readonly categoryOptions = input<SelectOption[]>([]);
  readonly offerOptions = input<SelectOption[]>([]);
  readonly offersLoading = input(false);
  readonly offersLoadFailed = input(false);
  readonly categoriesLoading = input<boolean>(false);
  readonly saving = input<boolean>(false);

  readonly submitTicket = output<CreateTicketForm>();
  readonly cancel = output<void>();
  readonly back = output<void>();

  readonly participantType = signal<ParticipantType | null>('Vendor');
  readonly sendTo = signal<string | null>('Admin');
  readonly title = signal<string>('');
  readonly ticketType = signal<TicketCategory | null>(null);
  readonly categoryId = signal<string | null>(null);
  readonly linkedOfferId = signal<string | null>(null);
  readonly description = signal<string>('');

  readonly attachments = signal<TicketAttachment[]>([]);
  readonly maxAttachments = 5;
  readonly acceptedImages = [...IMAGE_MIME_TYPES.keys()].map((extension) => `.${extension}`).join(',');
  readonly isDragging = signal(false);
  readonly attachmentErrors = signal<string[]>([]);

  readonly showCategory = computed(() => this.ticketType() === 'Suggestion');
  readonly attachmentRequired = computed(() => this.ticketType() === 'Technical');
  readonly submitted = signal(false);
  readonly titleMissing = computed(() => !this.title().trim());
  readonly typeMissing = computed(() => !this.ticketType());
  readonly categoryMissing = computed(() => this.showCategory() && !this.categoryId());
  readonly descriptionMissing = computed(() => !this.description().trim());
  readonly attachmentMissing = computed(() => this.attachmentRequired() && !this.attachments().length);

  readonly invalid = computed(
    () =>
      this.titleMissing() ||
      this.typeMissing() ||
      this.categoryMissing() ||
      this.descriptionMissing() ||
      this.attachmentMissing(),
  );

  onTicketTypeChange(value: TicketCategory | null): void {
    this.ticketType.set(value);
    if (value !== 'Suggestion') {
      this.categoryId.set(null);
    }
  }

  readonly form = computed<CreateTicketForm>(() => ({
    participantType: this.participantType(),
    sendTo: this.sendTo(),
    title: this.title(),
    ticketType: this.ticketType(),
    categoryId: this.showCategory() ? this.categoryId() : null,
    linkedOfferId: this.linkedOfferId(),
    description: this.description(),
    attachments: this.attachments().map(({ file }) => file),
  }));

  onSubmit(): void {
    if (this.saving()) return;
    this.submitted.set(true);
    if (this.invalid()) return;
    this.submitTicket.emit(this.form());
  }

  onCancel(): void {
    this.cancel.emit();
  }

  onBack(): void {
    this.back.emit();
  }

  onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.addFiles(Array.from(input.files ?? []));
    input.value = '';
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.isDragging.set(!this.saving());
  }

  onDragLeave(event: DragEvent): void {
    const dropzone = event.currentTarget as HTMLElement;
    if (!(event.relatedTarget instanceof Node) || !dropzone.contains(event.relatedTarget)) {
      this.isDragging.set(false);
    }
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.isDragging.set(false);
    this.addFiles(Array.from(event.dataTransfer?.files ?? []));
  }

  removeAttachment(attachment: TicketAttachment): void {
    if (this.saving()) return;
    URL.revokeObjectURL(attachment.previewUrl);
    this.attachments.update((attachments) => attachments.filter((item) => item !== attachment));
    this.attachmentErrors.set([]);
  }

  ngOnDestroy(): void {
    this.attachments().forEach(({ previewUrl }) => URL.revokeObjectURL(previewUrl));
  }

  private addFiles(files: File[]): void {
    if (this.saving() || !files.length) return;

    const attachments = [...this.attachments()];
    const errors = new Set<string>();
    for (const file of files) {
      const dotIndex = file.name.lastIndexOf('.');
      const extension = dotIndex > 0 ? file.name.slice(dotIndex + 1).toLowerCase() : '';
      if (IMAGE_MIME_TYPES.get(extension) !== file.type) {
        errors.add('messaging.create.error.attachmentType');
      } else if (file.size > MAX_IMAGE_SIZE) {
        errors.add('messaging.create.error.attachmentSize');
      } else if (attachments.length >= this.maxAttachments) {
        errors.add('messaging.create.error.attachmentLimit');
      } else {
        attachments.push({
          file,
          previewUrl: URL.createObjectURL(file),
          sizeKb: Math.max(1, Math.round(file.size / 1024)),
        });
      }
    }
    this.attachments.set(attachments);
    this.attachmentErrors.set([...errors]);
  }
}
