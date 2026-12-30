/** A read the page can stand without: a failure is logged and comes back as null. */
export async function held<T>(what: string, read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (e) {
    console.error(`left out, ${what}: ${(e as Error).message}`);
    return null;
  }
}
