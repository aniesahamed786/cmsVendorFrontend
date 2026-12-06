import {
  MessagingFilterOption,
  SelectOption,
  Ticket,
  TicketMessage,
} from '../models/messaging-center.model';

/** The signed-in support agent (no auth layer in this in-memory build). */
export const CURRENT_AGENT = 'Anies Ahamed';

export const TICKET_TYPE_OPTIONS: MessagingFilterOption[] = [
  { label: 'All', value: null },
  { label: 'Technical', value: 'Technical' },
  { label: 'Suggestion', value: 'Suggestion' },
  { label: 'VendorIssue', value: 'VendorIssue' },
];

export const TICKET_STATUS_OPTIONS: MessagingFilterOption[] = [
  { label: 'All', value: null },
  { label: 'New', value: 'new' },
  { label: 'In Progress', value: 'inprogress' },
  { label: 'Closed', value: 'closed' },
];

export const TICKET_SORT_OPTIONS: MessagingFilterOption[] = [
  { label: 'Sort by', value: null },
  { label: 'Newest first', value: 'newest' },
  { label: 'Oldest first', value: 'oldest' },
];

export const ASSIGNEE_OPTIONS: SelectOption[] = [
  { label: 'Unassigned', value: 'Unassigned' },
  { label: 'Anies Ahamed', value: 'Anies Ahamed' },
  { label: 'Admin', value: 'Admin' },
];

export const PARTICIPANT_TYPE_OPTIONS: SelectOption[] = [
  { label: 'Vendor', value: 'Vendor' },
  { label: 'Admin', value: 'Admin' },
  { label: 'User', value: 'User' },
];

export const VENDOR_OPTIONS: SelectOption[] = [
  { label: 'Lumee Street', value: 'lumee' },
  { label: 'Khalid Al-Otaibi', value: 'khalid' },
  { label: 'Hasan', value: 'hasan' },
];

export const TICKET_CATEGORY_OPTIONS: SelectOption[] = [
  { label: 'Technical', value: 'Technical' },
  { label: 'Suggestion', value: 'Suggestion' },
  { label: 'VendorIssue', value: 'VendorIssue' },
];

export const MOCK_TICKETS: Ticket[] = [
  {
    id: 'tk-0010',
    reference: 'TK-2026-0010',
    category: 'Technical',
    title: 'test4',
    status: 'New',
    assignedTo: 'Unassigned',
    createdByName: 'Khalid Al-Otaibi',
    createdByRole: 'User',
    createdBy: { name: 'Khalid Al-Otaibi', role: 'User' },
    target: 'Not Selected',
    updatedBy: { name: 'Admin', role: 'Admin' },
    createdDate: '06/21/2026',
    lastUpdated: '06/21/2026',
    preview: 'pls describe the issue',
    lastActivityAt: '2026-06-21T12:40:00',
    unread: true,
    unreadCount: 2,
    order: 10,
  },
  {
    id: 'tk-0009',
    reference: 'TK-2026-0009',
    category: 'Technical',
    title: 'test ticket 2',
    status: 'New',
    assignedTo: 'Unassigned',
    createdByName: 'Khalid Al-Otaibi',
    createdByRole: 'User',
    createdBy: { name: 'Khalid Al-Otaibi', role: 'User' },
    target: 'Not Selected',
    updatedBy: { name: 'Admin', role: 'Admin' },
    createdDate: '06/21/2026',
    lastUpdated: '06/21/2026',
    preview: 'test ticket 2',
    lastActivityAt: '2026-06-21T12:24:00',
    unread: false,
    unreadCount: 0,
    order: 9,
  },
  {
    id: 'tk-0008',
    reference: 'TK-2026-0008',
    category: 'Technical',
    title: 'test ticket',
    status: 'In Progress',
    assignedTo: 'Anies Ahamed',
    createdByName: 'Khalid Al-Otaibi',
    createdByRole: 'User',
    createdBy: { name: 'Khalid Al-Otaibi', role: 'User' },
    target: 'Not Selected',
    updatedBy: { name: 'Anies Ahamed', role: 'Admin' },
    createdDate: '06/21/2026',
    lastUpdated: '06/21/2026',
    preview: 'test desc',
    lastActivityAt: '2026-06-21T12:24:00',
    unread: true,
    unreadCount: 1,
    order: 8,
  },
  {
    id: 'tk-0005',
    reference: 'TK-2026-0005',
    category: 'Technical',
    title: 'test 2',
    status: 'New',
    assignedTo: 'Unassigned',
    createdByName: 'Khalid Al-Otaibi',
    createdByRole: 'User',
    createdBy: { name: 'Khalid Al-Otaibi', role: 'User' },
    target: 'Not Selected',
    updatedBy: { name: 'Admin', role: 'Admin' },
    createdDate: '06/21/2026',
    lastUpdated: '06/21/2026',
    preview: 'jj',
    lastActivityAt: '2026-06-21T11:24:00',
    unread: false,
    unreadCount: 0,
    order: 5,
  },
  {
    id: 'tk-0007',
    reference: 'TK-2026-0007',
    category: 'Technical',
    title: 'test',
    status: 'Closed',
    assignedTo: 'Anies Ahamed',
    createdByName: 'Hasan',
    createdByRole: 'User',
    createdBy: { name: 'Hasan', role: 'User' },
    target: 'Not Selected',
    updatedBy: { name: 'Anies Ahamed', role: 'Admin' },
    createdDate: '06/20/2026',
    lastUpdated: '06/21/2026',
    preview: 'testing',
    lastActivityAt: '2026-06-21T11:24:00',
    unread: false,
    unreadCount: 0,
    order: 7,
  },
];

export const MOCK_MESSAGES: Record<string, TicketMessage[]> = {
  'tk-0010': [
    {
      id: 'm1',
      authorName: 'Khalid Al-Otaibi',
      senderRole: 'User',
      outgoing: false,
      createdAt: '2026-06-21T12:40:00',
      body: 'test desc',
      isInternalNote: false,
      linkedItem: {
        id: 'offer-1',
        label: 'Offer',
        badge: 'أوفر',
        reference: '1782034855813-O...',
      },
    },
    {
      id: 'm2',
      authorName: 'Anies Ahamed',
      senderRole: 'Admin',
      outgoing: true,
      createdAt: '2026-06-21T13:28:00',
      body: 'pls describe the issue',
      isInternalNote: false,
    },
  ],
  'tk-0009': [
    {
      id: 'm1',
      authorName: 'Khalid Al-Otaibi',
      senderRole: 'User',
      outgoing: false,
      createdAt: '2026-06-21T11:55:00',
      body: 'test ticket 2',
      isInternalNote: false,
    },
  ],
  'tk-0008': [
    {
      id: 'm1',
      authorName: 'Khalid Al-Otaibi',
      senderRole: 'User',
      outgoing: false,
      createdAt: '2026-06-21T11:30:00',
      body: 'test desc',
      isInternalNote: false,
    },
    {
      id: 'm2',
      authorName: 'Anies Ahamed',
      senderRole: 'Admin',
      outgoing: true,
      createdAt: '2026-06-21T11:45:00',
      body: 'Looking into this now.',
      isInternalNote: false,
    },
  ],
  'tk-0005': [
    {
      id: 'm1',
      authorName: 'Khalid Al-Otaibi',
      senderRole: 'User',
      outgoing: false,
      createdAt: '2026-06-21T10:10:00',
      body: 'jj',
      isInternalNote: false,
    },
  ],
  'tk-0007': [
    {
      id: 'm1',
      authorName: 'Hasan',
      senderRole: 'User',
      outgoing: false,
      createdAt: '2026-06-20T16:00:00',
      body: 'testing',
      isInternalNote: false,
    },
    {
      id: 'm2',
      authorName: 'Anies Ahamed',
      senderRole: 'Admin',
      outgoing: true,
      createdAt: '2026-06-20T16:20:00',
      body: 'Resolved and closing this ticket.',
      isInternalNote: false,
    },
  ],
};
