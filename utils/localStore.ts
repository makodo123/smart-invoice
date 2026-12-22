/**
 * localStorage 的安全包裝：瀏覽器封鎖網站資料時，連讀取 localStorage 都會丟出例外；空間用完時寫入會失敗。
 * 這兩種情況都不應該讓網站無法使用，只是設定與紀錄無法保存。
 */
export const readLocal = (key: string): string | null => {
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
    return true;
  } catch (error) {
    console.warn('Unable to save', key, error);
    return false;
  }
};

export const removeLocal = (key: string) => {
  try {
    localStorage.removeItem(key);
  } catch (error) {
    console.warn('Unable to remove', key, error);
  }
};
