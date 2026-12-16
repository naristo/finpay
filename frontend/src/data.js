export const DEMO = {
  accountNumber: "1234567890",
  accountName: "DEMO USER",
  bankCode: "014",
  bankName: "BCA",
};

export const BANKS = [
  { code: "014", name: "BCA" },
  { code: "002", name: "BRI" },
  { code: "008", name: "Mandiri" },
  { code: "009", name: "BNI" },
  { code: "022", name: "CIMB Niaga" },
  { code: "013", name: "Permata" },
  { code: "011", name: "Danamon" },
  { code: "200", name: "BTN" },
];

export const SAMPLES = [
  { bankCode: "002", accountNumber: "9876543210", accountName: "SITI RAHMA" },
  { bankCode: "008", accountNumber: "1122334455", accountName: "BUDI SANTOSO" },
  { bankCode: "009", accountNumber: "5566778899", accountName: "DEWI LESTARI" },
  { bankCode: "022", accountNumber: "9988776655", accountName: "ANDI WIJAYA" },
  { bankCode: "013", accountNumber: "6677889900", accountName: "LINDA KUSUMA" },
  { bankCode: "011", accountNumber: "4455667788", accountName: "RIZKY PRATAMA" },
  { bankCode: "200", accountNumber: "3344556677", accountName: "AGUS SETIAWAN" },
  { bankCode: "008", accountNumber: "1000000001", accountName: "CLOSED ACCOUNT" },
];

export const FEES = { BI_FAST: 2500, REALTIME: 6500 };
export const LIMITS = { min: 10000, BI_FAST: 250000000, REALTIME: 1000000000 };

export function bankName(code) {
  return BANKS.find((bank) => bank.code === code)?.name || code;
}

export function formatIdr(value) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(Number(value || 0));
}

export function formatTime(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}
