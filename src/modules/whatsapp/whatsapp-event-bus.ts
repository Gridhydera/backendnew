export interface WhatsappBusinessEventContext {
  entityId: string;
  entityType?: string;
  recipientPhone?: string | null;
  variables?: Record<string, any>;
}

type EventListener = (
  organizationId: string,
  eventKey: string,
  context: WhatsappBusinessEventContext,
) => Promise<unknown> | unknown;

type JobExecutor = (organizationId: string, payload: Record<string, any>) => Promise<unknown>;

const listeners: EventListener[] = [];
let jobExecutor: JobExecutor | null = null;

export function registerWhatsappEventListener(listener: EventListener): void {
  if (!listeners.includes(listener)) {
    listeners.push(listener);
  }
}

export function registerWhatsappJobExecutor(executor: JobExecutor): void {
  jobExecutor = executor;
}

export async function executeWhatsappAutomationJob(
  organizationId: string,
  payload: Record<string, any>,
): Promise<unknown> {
  if (!jobExecutor) {
    throw new Error('WhatsApp automation job executor is not initialized');
  }
  return jobExecutor(organizationId, payload);
}

export function emitWhatsappBusinessEvent(
  organizationId: string | null | undefined,
  eventKey: string,
  context: WhatsappBusinessEventContext,
): void {
  if (!organizationId || listeners.length === 0) return;
  for (const fn of listeners) {
    Promise.resolve()
      .then(() => fn(organizationId, eventKey, context))
      .catch(() => {
        // Non-blocking: WhatsApp automation failures must never break business workflows
      });
  }
}
