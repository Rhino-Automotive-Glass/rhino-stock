/**
 * Work that is not saved yet, kept in this tab: it survives a reload and a phone
 * that closes the page in the background. One entry per person, because phones
 * in the warehouse are shared.
 */
export function readStored<T>(name: string, userId: string): T | null {
  try {
    return JSON.parse(sessionStorage.getItem(`${name}:${userId}`) ?? "null");
  } catch {
    return null;
  }
}

export function writeStored(name: string, userId: string, value: object | null) {
  try {
    if (value === null) sessionStorage.removeItem(`${name}:${userId}`);
    else sessionStorage.setItem(`${name}:${userId}`, JSON.stringify(value));
  } catch {
    // Without storage the page still works; only a reload would lose the list.
  }
}
