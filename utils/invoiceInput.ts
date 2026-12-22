/**
 * 把使用者打字或貼上的內容整理成最多 8 碼數字：
 * 全形數字轉半形；內容含「字軌＋8 碼」時（例如貼上「2026/10/05 AB-12345678」）只取發票號碼。
 */
export const toInvoiceDigits = (raw: string): string => {
  const text = raw.normalize('NFKC');
  const full = text.match(/[A-Za-z]{2}[-\s]?(\d{8})(?!\d)/);
  return (full ? full[1] : text.replace(/\D/g, '')).slice(0, 8);
};
