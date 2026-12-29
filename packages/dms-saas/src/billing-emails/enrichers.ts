import { Logging } from "@antelopejs/interface-core/logging";
import type {
  BillingEmailBlock,
  BillingEmailContext,
  BillingEmailEnricher,
} from "@antelopejs/interface-dms-saas/billing-emails";
import { z } from "zod";

const LOG_PREFIX = "[dms-saas:billing-emails]";
/** Bounds what one enricher can add to an e-mail. */
const MAX_PARAGRAPHS = 10;
const MAX_TEXT_LENGTH = 1000;

const enrichers = new Map<string, BillingEmailEnricher>();

/**
 * Last writer wins, as for the lifecycle consumers: RegisteringProxy records
 * the name before this runs, so refusing a collision would leave the unload of
 * the refused module dropping the live enricher.
 */
function register(name: string, enricher: BillingEmailEnricher): void {
  if (enrichers.has(name)) {
    Logging.Error(
      `${LOG_PREFIX} enricher name '${name}' is already taken: the previous enricher is replaced`,
    );
  }
  enrichers.set(name, enricher);
}

function unregister(name: string): void {
  enrichers.delete(name);
}

export namespace internal {
  export const RegisterBillingEmailEnricher = { register, unregister };
}

/** An enricher's answer, read whatever the module that wrote it compiled against. */
const blockSchema = z.object({
  title: z.string().optional(),
  paragraphs: z.array(z.string()),
});

function hasText(text: string): boolean {
  return text.trim().length > 0;
}

/** Keeps the text of a block within its bounds, and drops a block with none. */
function boundedBlock(
  answer: BillingEmailBlock | null,
): BillingEmailBlock | null {
  const parsed = blockSchema.safeParse(answer);
  if (!parsed.success) return null;
  const { title, paragraphs } = parsed.data;
  const texts = paragraphs
    .filter(hasText)
    .slice(0, MAX_PARAGRAPHS)
    .map((text) => text.slice(0, MAX_TEXT_LENGTH));
  if (texts.length === 0) return null;
  return title !== undefined && hasText(title)
    ? { title: title.slice(0, MAX_TEXT_LENGTH), paragraphs: texts }
    : { paragraphs: texts };
}

/** The answer of `work`, or a rejection once it took `timeoutMs`. */
export async function withTimeout<T>(
  work: Promise<T>,
  timeoutMs: number,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`no answer within ${timeoutMs} ms`)),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function enrichOne(
  enricher: BillingEmailEnricher,
  context: BillingEmailContext,
  timeoutMs: number,
): Promise<BillingEmailBlock | null> {
  try {
    const block = await withTimeout(
      Promise.resolve().then(() => enricher.enrich(context)),
      timeoutMs,
    );
    return boundedBlock(block);
  } catch (error) {
    Logging.Warn(
      `${LOG_PREFIX} enricher '${enricher.name}' left out of ${context.subject} for ${context.tenantId}`,
      error,
    );
    return null;
  }
}

/**
 * The blocks of every enricher registered for the subject, in name order. An
 * enricher that fails or is late is left out; the e-mail never waits on it
 * for longer than `timeoutMs`.
 */
export async function collectBillingEmailBlocks(
  context: BillingEmailContext,
  timeoutMs: number,
): Promise<BillingEmailBlock[]> {
  const registered = [...enrichers.values()]
    .filter((enricher) => enricher.subjects.includes(context.subject))
    .sort((left, right) => left.name.localeCompare(right.name));
  const blocks = await Promise.all(
    registered.map((enricher) => enrichOne(enricher, context, timeoutMs)),
  );
  return blocks.filter((block): block is BillingEmailBlock => block !== null);
}
