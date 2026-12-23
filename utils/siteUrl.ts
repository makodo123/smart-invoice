/** 網站首頁的完整網址，放進行事曆讓使用者點回來 */
export const siteUrl = (): string => new URL(import.meta.env.BASE_URL, window.location.origin).href;
