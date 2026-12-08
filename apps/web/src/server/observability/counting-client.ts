import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Wraps a Supabase client so the database requests made through it can be
 * counted (every `from(...)` and `rpc(...)` starts one). Used to log how many
 * queries a slow read made; everything else passes through unchanged.
 */
export function countingClient(supabase: SupabaseClient): {
  client: SupabaseClient;
  count: () => number;
} {
  let requests = 0;
  const client = new Proxy(supabase, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if ((property === "from" || property === "rpc") && typeof value === "function") {
        return (...args: unknown[]) => {
          requests += 1;
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      }
      return value;
    },
  });
  return { client, count: () => requests };
}

/** Size of a value as JSON, in bytes (UTF-8); undefined when it cannot be serialized. */
export function jsonByteSize(value: unknown): number | undefined {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).length;
  } catch {
    return undefined;
  }
}
