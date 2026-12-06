import type { ComponentType } from 'react';
import { Accounts, PaymentCards, Transactions } from './banking';
import { Callout, Embed, Faq, Heading, Hero, Paragraph, Picture, Section } from './content';
import { Chart, Details, List, ProgressList, Stat, Table } from './data';
import { ActionButton, Applications, FloatingButton, Journeys, Notifications, QrCode, QuickActions, Requests } from './process';
import { Privacy, Profile, Security } from './profile';
import type { WidgetProps } from './shared';

export { Accounts, PaymentCards, Transactions, Callout, Embed, Faq, Heading, Hero, Paragraph, Picture, Section, Chart, Details, List, ProgressList, Stat, Table, ActionButton, Applications, FloatingButton, Journeys, Notifications, QrCode, QuickActions, Requests, Privacy, Profile, Security };

/** By the type the studio gives them: for pages published after this build. */
export const WIDGETS: Record<string, ComponentType<WidgetProps>> = {
  section: Section, hero: Hero, heading: Heading, text: Paragraph, callout: Callout, image: Picture, faq: Faq, embed: Embed, stat: Stat, list: List, table: Table, details: Details, chart: Chart, 'progress-list': ProgressList,
  accounts: Accounts, transactions: Transactions, 'payment-cards': PaymentCards, 'quick-actions': QuickActions, journeys: Journeys, button: ActionButton, fab: FloatingButton, 'qr-code': QrCode, applications: Applications, requests: Requests, notifications: Notifications,
  profile: Profile, security: Security, privacy: Privacy,
};
