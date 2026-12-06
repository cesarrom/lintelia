/** What the API answers (the same contract as the institution's web app). */
export interface Widget { id: string; type: string; props: Record<string, any>; visibleIf?: string; children?: Widget[] }
export interface PageDefinition { title: string; description?: string; icon?: string; hideTitle?: boolean; visibleIf?: string; widgets: Widget[] }
export interface JourneyDefinition { title: string; description?: string; icon?: string; category?: string; hidden?: boolean; donePage?: string; presentation?: { mode?: string; size?: string; side?: string; dismissible?: boolean }; stages?: Array<{ key: string; label: string }> }
export interface ProfileField { key: string; label: string; type: string; options?: string[]; editable?: boolean; required?: boolean }
export interface AppDefinition {
  name: string; home: string; navigation: Array<{ page: string; label: string; icon?: string; visibleIf?: string }>; pages: Record<string, PageDefinition>; journeys: Record<string, JourneyDefinition>;
  profile?: { fields?: ProfileField[] }; registration?: { enabled?: boolean; methods?: string[]; fields?: string[]; consents?: Array<{ key: string; label: string; version: string; url?: string; required?: boolean }> };
  theme?: { primary?: string; accent?: string; radius?: string; header?: string; font?: string; buttonShape?: string; colorScheme?: string; background?: string; logoUrl?: string }; currency?: string; locale?: string; pageOrder?: string[];
}
export interface Me { id: string; email: string; name: string; firstName: string; consents?: Array<{ key: string; version: string }>; [key: string]: any }
export interface MyCase { id: string; reference: string; title: string; status: string; statusLabel: string; journey: string | null; icon: string | null; stage: string | null; waitingForMe: boolean; final: boolean; progress: number; updatedAt: string }
export interface MyRequest { id: string; kind: string; title: string; description: string | null; status: string; dueAt: string | null; case: { id: string; reference: string; title: string } | null; journey: string | null }
export interface NotificationItem { id: string; title: string; body: string | null; tone: string; link: { page?: string; params?: Record<string, string>; caseId?: string } | null; read: boolean; createdAt: string }
export interface JourneyItem { key: string; title: string; description: string | null; icon: string | null; category: string | null }
export interface AppData { me: Me; records: Record<string, Array<Record<string, any>>>; cases?: MyCase[]; requests?: MyRequest[]; notifications?: NotificationItem[]; journeys?: JourneyItem[] }

export interface ScreenField {
  key: string; label: string; type: 'text' | 'email' | 'phone' | 'number' | 'money' | 'date' | 'select' | 'choice' | 'checkbox' | 'textarea' | 'file' | 'scan' | 'signature' | 'otp' | 'slider' | 'display';
  required?: boolean; help?: string; placeholder?: string; options?: Array<{ value: string; label: string }>; min?: number; max?: number; step?: number; visibleIf?: string; pattern?: string; patternMessage?: string;
  check?: 'iban' | 'luhn' | 'email'; scanCodes?: 'qr' | 'barcode' | 'any'; parse?: 'raw' | 'auto' | 'emv' | 'epc' | 'url' | 'json'; length?: number; secret?: boolean; capture?: 'environment' | 'user'; expression?: string; format?: string;
}
export interface ScreenView {
  taskId: string; title: string; description?: string; content?: string; fields: ScreenField[]; buttons: Array<{ key: string; label: string; style: 'primary' | 'secondary' | 'danger'; skipValidation?: boolean }>; values: Record<string, unknown>;
  autoSubmit?: { button: string; when: 'complete' | 'expression'; expression?: string; delay?: number };
}
export interface JourneyState {
  notices?: Array<{ id: string; title: string; body: string; issuedAt: string }>;
  case: { id: string; reference: string; title: string; status: string; statusLabel: string; outcome: string | null };
  journey: { key: string; title: string; donePage: string | null; icon: string | null } | null;
  state: 'screen' | 'request' | 'waiting' | 'working' | 'done'; stages: Array<{ key: string; label: string; status: 'done' | 'current' | 'todo' }>; screen: ScreenView | null; message: { title: string; body: string | null; tone: string } | null;
  requests: Array<{ id: string; kind: string; title: string; description: string | null; status: string; dueAt: string | null; items: Array<{ key: string; label: string; type: string }>; action: { type: string; url: string; title: string | null; instructions: string | null } | null }>;
}
