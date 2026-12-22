/**
 * localStorage 的安全包裝：瀏覽器封鎖網站資料時，連讀取 localStorage 都會丟出例外；空間用完時寫入會失敗。
 * 這兩種情況都不應該讓網站無法使用：寫不進去的內容先留在記憶體，關閉網頁前仍可使用。
 */
const unsaved = new Map<string, string>();

export const readLocal = (key: string): string | null => {
  const pending = unsaved.get(key);
  if (pending !== undefined) return pending;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

/** 回傳是否寫入成功 */
export const writeLocal = (key: string, value: string): boolean => {
  try {
    localStorage.setItem(key, value);
    unsaved.delete(key);
    return true;
  } catch (error) {
    console.warn('Unable to save', key, error);
    unsaved.set(key, value);
    return false;
  }
};

export const removeLocal = (key: string) => {
  unsaved.delete(key);
  try {
    localStorage.removeItem(key);
  } catch (error) {
    console.warn('Unable to remove', key, error);
  }
};

/** 這項內容只在記憶體中，關閉網頁後會消失 */
export const isUnsaved = (key: string): boolean => unsaved.has(key);
