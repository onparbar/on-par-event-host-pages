export const OPTIONAL_STAFF_LOOKUP_MS = 2_500;

/** Limit how long a food dispatch waits on read-only attribution. */
export async function withStaffLookupDeadline<T>(lookup: Promise<T>, timeoutMs = OPTIONAL_STAFF_LOOKUP_MS) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([lookup, new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new Error("Staff attribution lookup timed out.")), timeoutMs);
    })]);
  } finally {
    clearTimeout(timeout);
  }
}
