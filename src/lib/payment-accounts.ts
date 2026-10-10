import { PaymentMethod } from './sales';

export interface BankAccount {
  id: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
  enabled: boolean;
}

export interface StorePaymentSettings {
  bankName: string;
  accountName: string;
  accountNumber: string;
  enabledPaymentMethods: PaymentMethod[];
  bankAccounts?: BankAccount[];
  whatsappNumber?: string;
}

export const emptyPaymentSettings: StorePaymentSettings = {
  bankName: '',
  accountName: '',
  accountNumber: '',
  enabledPaymentMethods: ['cash', 'bank_transfer'],
};

const LEGACY_BANK_ID = 'primary';

export const newBankAccountId = () => `bank_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

/**
 * Store settings predate multi-bank support and stored a single account in
 * top-level fields, so fold that into the list on first read.
 */
export const normalizeBankAccounts = (settings: Partial<StorePaymentSettings> | undefined): BankAccount[] => {
  const accounts = Array.isArray(settings?.bankAccounts) ? settings!.bankAccounts! : [];

  const cleaned = accounts
    .filter((account) => account && (account.bankName || account.accountNumber))
    .map((account) => ({
      id: account.id || newBankAccountId(),
      bankName: String(account.bankName || '').trim(),
      accountName: String(account.accountName || '').trim(),
      accountNumber: String(account.accountNumber || '').trim(),
      enabled: account.enabled !== false,
    }));

  // Only fold the pre-multi-bank top-level fields in when no `bankAccounts`
  // array exists yet. Once an array is present it is the source of truth
  // (saveBankAccounts mirrors the primary back into these fields), so
  // re-adding them here would resurrect a deleted account after a refresh.
  const hasLegacy = Boolean(settings?.bankName || settings?.accountNumber || settings?.accountName);
  if (cleaned.length === 0 && hasLegacy) {
    cleaned.push({
      id: LEGACY_BANK_ID,
      bankName: String(settings?.bankName || '').trim(),
      accountName: String(settings?.accountName || '').trim(),
      accountNumber: String(settings?.accountNumber || '').trim(),
      enabled: true,
    });
  }

  return cleaned;
};

export const enabledBankAccounts = (accounts: BankAccount[]) => accounts.filter((account) => account.enabled);

export const findBankAccount = (accounts: BankAccount[], accountId: string | null | undefined) =>
  accounts.find((account) => account.id === accountId) || null;

export const describeTender = (paymentMethod: string | undefined, account: BankAccount | null) => {
  if (paymentMethod !== 'bank_transfer') return 'Cash';
  return account?.bankName ? `Bank transfer · ${account.bankName}` : 'Bank transfer';
};
