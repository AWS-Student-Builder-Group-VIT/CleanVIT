/**
 * Row Level Security. While a signed-in request is being handled, every query runs in a
 * transaction as the non-owner role cleanvit_user with app.user_id set, so the database's
 * policies apply. Work with no signed-in person (login, timers) stays on the owner role.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Prisma, PrismaClient } from '@prisma/client';

const context = new AsyncLocalStorage<{ userId: string | null }>();
const TX = { maxWait: 10_000, timeout: 15_000 };
const RAW = new Set(['$queryRaw', '$queryRawUnsafe', '$executeRaw', '$executeRawUnsafe']);

const currentUser = () => (process.env.RLS_ENABLED === 'false' ? null : (context.getStore()?.userId ?? null));

/** Runs `fn` with `userId`'s row access. */
export const runAsUser = <T>(userId: string | null, fn: () => T): T => context.run({ userId }, fn);

/** For server rules that must see other people's rows (notifications, shared checks). */
export const asSystem = <T>(fn: () => Promise<T>): Promise<T> => context.run({ userId: null }, async () => await fn());

/** The same, inside a transaction that is already running as the signed-in person. */
export async function asSystemIn<T>(tx: Prisma.TransactionClient, fn: () => Promise<T>): Promise<T> {
  if (!currentUser()) return fn();
  // Calls can nest, so put back whatever role was active rather than assuming.
  const [{ role }] = await tx.$queryRaw<[{ role: string }]>`SELECT current_setting('role') AS role`;
  if (role === 'none') return fn();
  await tx.$executeRaw`SELECT set_config('role', 'none', true)`;
  const result = await fn();
  // If fn threw, the whole transaction rolls back, so there is nothing to restore.
  await tx.$executeRaw`SELECT set_config('role', ${role}, true)`;
  return result;
}

const enter = (tx: Prisma.TransactionClient, userId: string) =>
  tx.$executeRaw`SELECT set_config('role', 'cleanvit_user', true), set_config('app.user_id', ${userId}, true)`;

type Run = (tx: any) => Promise<unknown>;

export function withRls(base: PrismaClient): PrismaClient {
  const client = base as any;
  const scoped = <T>(userId: string, fn: (tx: any) => Promise<T>, options = TX): Promise<T> =>
    client.$transaction(async (tx: any) => {
      await enter(tx, userId);
      return fn(tx);
    }, options);

  // Like a Prisma promise, it runs only when awaited, so $transaction([...]) can collect it.
  const lazy = (userId: string, run: Run) => {
    let started: Promise<unknown> | undefined;
    const start = () => (started ??= scoped(userId, run));
    return {
      run,
      then: (ok?: any, fail?: any) => start().then(ok, fail),
      catch: (fail: any) => start().catch(fail),
      finally: (done: any) => start().finally(done),
    };
  };

  return new Proxy(client, {
    get(target, prop: string) {
      const value = target[prop];
      if (prop === '$transaction') {
        return (arg: any, options?: any) => {
          const userId = currentUser();
          if (!userId) return value.call(target, arg, options);
          if (typeof arg === 'function') return scoped(userId, arg, { ...TX, ...options });
          return scoped(userId, async (tx) => {
            const results: unknown[] = [];
            for (const query of arg) results.push(await query.run(tx));
            return results;
          });
        };
      }
      if (RAW.has(prop)) {
        return (...args: unknown[]) => {
          const userId = currentUser();
          return userId ? lazy(userId, (tx) => tx[prop](...args)) : value.apply(target, args);
        };
      }
      if (typeof prop !== 'string' || prop.startsWith('$') || prop.startsWith('_') || typeof value !== 'object' || !value) {
        return typeof value === 'function' ? value.bind(target) : value;
      }
      // A model, e.g. prisma.request
      return new Proxy(value, {
        get(model, op: string) {
          const method = model[op];
          if (typeof method !== 'function') return method;
          return (...args: unknown[]) => {
            const userId = currentUser();
            return userId ? lazy(userId, (tx) => tx[prop][op](...args)) : method.apply(model, args);
          };
        },
      });
    },
  }) as PrismaClient;
}
