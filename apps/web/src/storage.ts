// Store blobs separately so moving the comparison slider never rewrites photos.
export class BrowserStore {
  private memory = new Map<string, unknown>();
  private db = this.open();
  volatile = false;
  private async open() {
    try {
      return await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('lookroom-web-v1', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('data');
        request.onerror = request.onblocked = () => reject();
        request.onsuccess = () => resolve(request.result);
      });
    } catch {
      this.volatile = true;
      return undefined;
    }
  }
  async read<T>(key: string): Promise<T | undefined> {
    if (this.memory.has(key)) return this.memory.get(key) as T;
    const db = await this.db;
    if (!db) return;
    try {
      return await new Promise<T>((resolve, reject) => {
        const request = db.transaction('data').objectStore('data').get(key);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject();
      });
    } catch {
      this.volatile = true;
      return;
    }
  }
  async write(entries: Record<string, unknown>) {
    const db = await this.db;
    if (db && !this.volatile)
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('data', 'readwrite');
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject();
          try {
            for (const [key, value] of Object.entries(entries)) tx.objectStore('data').put(value, key);
          } catch (error) {
            tx.abort();
            reject(error);
          }
        });
        return;
      } catch {
        this.volatile = true;
      }
    for (const [key, value] of Object.entries(entries)) this.memory.set(key, value);
  }
}
