import {
  FinanceAccount,
  FinanceAccountKind,
  FinanceCategory,
  FinanceDatabaseState,
  FinanceObosEntry,
  FinanceObosEntryType,
  FinancePaymentMethod,
  FinanceTransaction,
  FinanceTransactionType,
  FinanceTransfer,
  FinanceWorkspaceAccess,
  FinanceWorkspaceId,
  PayrollAdjustment,
  PayrollDatabaseState,
  PayrollMonthlyStatus,
} from '../types';
import { auditFetch, executeApiWithFallback, HttpApiError } from './apiClient';
import {
  deleteFinanceAccountFromFirestore,
  deleteFinanceCategoryFromFirestore,
  deleteFinanceObosEntryFromFirestore,
  deleteFinanceTransactionFromFirestore,
  deleteFinanceTransferFromFirestore,
  upsertFinanceAccountToFirestore,
  upsertFinanceCategoryToFirestore,
  upsertFinanceObosEntryToFirestore,
  upsertFinanceTransactionToFirestore,
  upsertFinanceTransferToFirestore,
  upsertPayrollAdjustmentToFirestore,
  upsertPayrollStatusToFirestore,
} from './firebaseClient';
import { isFirestoreEngineActive, notifyLocalScopeMutation } from './realtimeService';
import {
  emitAppNotification,
  formatRupiahNotif,
} from './notificationCenterService';
import {
  clientCreateFinanceAccount,
  clientCreateFinanceCategory,
  clientCreateFinanceObosEntry,
  clientCreateFinanceTransaction,
  clientCreateFinanceTransfer,
  clientDeleteFinanceAccount,
  clientDeleteFinanceCategory,
  clientDeleteFinanceObosEntry,
  clientDeleteFinanceTransaction,
  clientDeleteFinanceTransfer,
  clientFetchFinancePayrollOverview,
  clientFetchFinanceState,
  clientGetFinanceBackupPayload,
  clientPayEmployeeKasbon,
  clientPayEmployeeSalary,
  clientRestoreFinanceBackup,
  clientUpdateFinanceAccount,
  clientUpdateFinanceCategory,
  clientUpdateFinanceObosEntry,
  clientUpdateFinanceTransaction,
} from './clientFallbackStore';

export class AdminModeUnauthorizedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AdminModeUnauthorizedError';
  }
}

async function runFinanceApi<T>(
  requestFn: () => Promise<Response>,
  fallbackFn: () => Promise<T>
): Promise<T> {
  try {
    return await executeApiWithFallback(requestFn, fallbackFn);
  } catch (err) {
    if (err instanceof HttpApiError && err.status === 401) {
      throw new AdminModeUnauthorizedError(err.message);
    }
    throw err;
  }
}

function buildFinanceHeaders(
  adminToken: string,
  workspaceId?: FinanceWorkspaceAccess,
  includeJsonContentType = false
): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Admin-Token': adminToken,
    'X-Finance-Token': adminToken,
  };
  if (workspaceId) {
    headers['X-Finance-Workspace'] = workspaceId;
  }
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

export async function fetchFinanceState(
  adminToken: string,
  workspaceId?: FinanceWorkspaceAccess
): Promise<FinanceDatabaseState> {
  const url = workspaceId
    ? `/api/finance/state?workspace=${encodeURIComponent(workspaceId)}`
    : '/api/finance/state';
  return runFinanceApi(
    () =>
      auditFetch(url, {
        headers: buildFinanceHeaders(adminToken, workspaceId),
      }),
    () => clientFetchFinanceState(adminToken, workspaceId)
  );
}

export async function fetchFinancePayrollOverview(
  adminToken: string
): Promise<PayrollDatabaseState> {
  return runFinanceApi(
    () =>
      auditFetch('/api/finance/payroll-overview', {
        headers: buildFinanceHeaders(adminToken),
      }),
    () => clientFetchFinancePayrollOverview(adminToken)
  );
}

export async function payEmployeeSalaryFromFinance(
  adminToken: string,
  payload: {
    employeeId: string;
    yearMonth: string;
    date?: string;
    method: FinancePaymentMethod;
    accountId?: string;
    categoryId?: string;
    title?: string;
    referenceNo?: string;
    amount: number;
    notes?: string;
    markPayrollPaid?: boolean;
    workspaceId?: FinanceWorkspaceId;
  }
): Promise<{
  transaction: FinanceTransaction;
  categoryCreated?: FinanceCategory;
  payrollStatus?: PayrollMonthlyStatus;
}> {
  const result = await runFinanceApi(
    () =>
      auditFetch('/api/finance/pay-salary', {
        method: 'POST',
        headers: buildFinanceHeaders(adminToken, payload.workspaceId, true),
        body: JSON.stringify(payload),
      }),
    () => clientPayEmployeeSalary(adminToken, payload)
  );

  notifyLocalScopeMutation('finance', 'pay_employee_salary');
  if (result.payrollStatus) {
    notifyLocalScopeMutation('payroll', 'pay_employee_salary');
  }
  if (isFirestoreEngineActive()) {
    if (result.categoryCreated) {
      void upsertFinanceCategoryToFirestore(result.categoryCreated).catch(() => undefined);
    }
    void upsertFinanceTransactionToFirestore(result.transaction).catch(() => undefined);
    if (result.payrollStatus) {
      void upsertPayrollStatusToFirestore(result.payrollStatus).catch(() => undefined);
    }
  }

  emitAppNotification({
    title: `Pembayaran Gaji: ${result.transaction.counterparty || result.transaction.title}`,
    message: `${result.transaction.title} · ${result.transaction.bankAccount} (${result.transaction.date})`,
    module: 'keuangan',
    severity: 'warning',
    actionType: 'pay_employee_salary',
    amountValue: result.transaction.amount,
    amountLabel: `-${formatRupiahNotif(result.transaction.amount)}`,
    targetLabel: result.transaction.counterparty || result.transaction.categoryName,
    targetNav: 'keuangan',
  });

  return result;
}

export async function payEmployeeKasbonFromFinance(
  adminToken: string,
  payload: {
    employeeId: string;
    direction?: 'cairkan' | 'pelunasan';
    yearMonth?: string;
    date?: string;
    method: FinancePaymentMethod;
    accountId?: string;
    categoryId?: string;
    title?: string;
    referenceNo?: string;
    amount: number;
    notes?: string;
    syncToPayrollDeduction?: boolean;
    workspaceId?: FinanceWorkspaceId;
  }
): Promise<{
  transaction: FinanceTransaction;
  categoryCreated?: FinanceCategory;
  payrollAdjustment?: PayrollAdjustment;
}> {
  const result = await runFinanceApi(
    () =>
      auditFetch('/api/finance/pay-kasbon', {
        method: 'POST',
        headers: buildFinanceHeaders(adminToken, payload.workspaceId, true),
        body: JSON.stringify(payload),
      }),
    () => clientPayEmployeeKasbon(adminToken, payload)
  );

  notifyLocalScopeMutation('finance', 'pay_employee_kasbon');
  if (result.payrollAdjustment) {
    notifyLocalScopeMutation('payroll', 'pay_employee_kasbon');
  }
  if (isFirestoreEngineActive()) {
    void (async () => {
      try {
        if (result.categoryCreated) {
          await upsertFinanceCategoryToFirestore(result.categoryCreated);
        }
        await upsertFinanceTransactionToFirestore(result.transaction);
      } catch {
        // Ignore transient background Firestore error
      }
      if (result.payrollAdjustment) {
        void upsertPayrollAdjustmentToFirestore(result.payrollAdjustment).catch(() => undefined);
      }
    })();
  }

  const isRepayment = payload.direction === 'pelunasan';
  emitAppNotification({
    title: isRepayment
      ? `Pelunasan Kasbon: ${result.transaction.counterparty || result.transaction.title}`
      : `Kasbon Karyawan: ${result.transaction.counterparty || result.transaction.title}`,
    message: `${result.transaction.title} · ${result.transaction.bankAccount} (${result.transaction.date})`,
    module: 'keuangan',
    severity: isRepayment ? 'success' : 'warning',
    actionType: isRepayment ? 'repay_employee_kasbon' : 'pay_employee_kasbon',
    amountValue: result.transaction.amount,
    amountLabel: `${isRepayment ? '+' : '-'}${formatRupiahNotif(result.transaction.amount)}`,
    targetLabel: result.transaction.counterparty || result.transaction.categoryName,
    targetNav: 'keuangan',
  });

  return result;
}

export async function createFinanceAccount(
  adminToken: string,
  payload: {
    name: string;
    kind: FinanceAccountKind;
    bankName?: string;
    accountNumber?: string;
    holderName?: string;
    openingBalance?: number;
    workspaceId?: FinanceWorkspaceId;
  }
): Promise<FinanceAccount> {
  const created = await runFinanceApi(
    () =>
      auditFetch('/api/finance/accounts', {
        method: 'POST',
        headers: buildFinanceHeaders(adminToken, payload.workspaceId, true),
        body: JSON.stringify(payload),
      }),
    () => clientCreateFinanceAccount(adminToken, payload)
  );
  notifyLocalScopeMutation('finance', 'create_finance_account');
  if (isFirestoreEngineActive()) {
    void upsertFinanceAccountToFirestore(created).catch(() => undefined);
  }
  emitAppNotification({
    title: 'Akun Keuangan Dibuat',
    message: `${created.name} (${created.kind === 'cash' ? 'Kas Tunai' : created.bankName || 'Rekening Bank'})`,
    module: 'keuangan',
    severity: 'success',
    actionType: 'create_finance_account',
    ...(created.openingBalance > 0
      ? {
          amountValue: created.openingBalance,
          amountLabel: `Saldo Awal ${formatRupiahNotif(created.openingBalance)}`,
        }
      : {}),
    targetLabel: created.name,
    targetNav: 'keuangan',
  });
  return created;
}

export async function updateFinanceAccount(
  adminToken: string,
  accountId: string,
  payload: Partial<{
    name: string;
    bankName: string;
    accountNumber: string;
    holderName: string;
    openingBalance: number;
    workspaceId: FinanceWorkspaceId;
  }>
): Promise<FinanceAccount> {
  const updated = await runFinanceApi(
    () =>
      auditFetch(`/api/finance/accounts/${encodeURIComponent(accountId)}`, {
        method: 'PUT',
        headers: buildFinanceHeaders(adminToken, payload.workspaceId, true),
        body: JSON.stringify(payload),
      }),
    () => clientUpdateFinanceAccount(adminToken, accountId, payload)
  );
  notifyLocalScopeMutation('finance', 'update_finance_account');
  if (isFirestoreEngineActive()) {
    void upsertFinanceAccountToFirestore(updated).catch(() => undefined);
  }
  emitAppNotification({
    title: 'Akun Keuangan Diperbarui',
    message: `${updated.name} · Saldo awal ${formatRupiahNotif(updated.openingBalance)}`,
    module: 'keuangan',
    severity: 'info',
    actionType: 'update_finance_account',
    amountValue: updated.openingBalance,
    amountLabel: formatRupiahNotif(updated.openingBalance),
    targetLabel: updated.name,
    targetNav: 'keuangan',
  });
  return updated;
}

export async function deleteFinanceAccount(
  adminToken: string,
  accountId: string,
  workspaceId?: FinanceWorkspaceId
): Promise<void> {
  await runFinanceApi<{ ok: boolean }>(
    () =>
      auditFetch(`/api/finance/accounts/${encodeURIComponent(accountId)}`, {
        method: 'DELETE',
        headers: buildFinanceHeaders(adminToken, workspaceId),
      }),
    async () => {
      await clientDeleteFinanceAccount(adminToken, accountId, workspaceId);
      return { ok: true };
    }
  );
  notifyLocalScopeMutation('finance', 'delete_finance_account');
  if (isFirestoreEngineActive()) {
    void deleteFinanceAccountFromFirestore(accountId).catch(() => undefined);
  }
  emitAppNotification({
    title: 'Akun Keuangan Dihapus',
    message: `Akun kas/rekening #${accountId} dihapus dari daftar aktif.`,
    module: 'keuangan',
    severity: 'warning',
    actionType: 'delete_finance_account',
    targetNav: 'keuangan',
  });
}

export async function createFinanceTransfer(
  adminToken: string,
  payload: {
    date: string;
    fromAccountId: string;
    toAccountId: string;
    amount: number;
    referenceNo?: string;
    notes?: string;
    workspaceId?: FinanceWorkspaceId;
  }
): Promise<FinanceTransfer> {
  const transfer = await runFinanceApi(
    () =>
      auditFetch('/api/finance/transfers', {
        method: 'POST',
        headers: buildFinanceHeaders(adminToken, payload.workspaceId, true),
        body: JSON.stringify(payload),
      }),
    () => clientCreateFinanceTransfer(adminToken, payload)
  );
  notifyLocalScopeMutation('finance', 'create_finance_transfer');
  if (isFirestoreEngineActive()) {
    void upsertFinanceTransferToFirestore(transfer).catch(() => undefined);
  }
  emitAppNotification({
    title: 'Transfer Saldo Internal',
    message: `${transfer.fromAccountName} → ${transfer.toAccountName} (${transfer.date})`,
    module: 'keuangan',
    severity: 'info',
    actionType: 'create_finance_transfer',
    amountValue: transfer.amount,
    amountLabel: formatRupiahNotif(transfer.amount),
    targetNav: 'keuangan',
  });
  return transfer;
}

export async function deleteFinanceTransfer(
  adminToken: string,
  transferId: string,
  workspaceId?: FinanceWorkspaceId
): Promise<void> {
  await runFinanceApi<{ ok: boolean }>(
    () =>
      auditFetch(`/api/finance/transfers/${encodeURIComponent(transferId)}`, {
        method: 'DELETE',
        headers: buildFinanceHeaders(adminToken, workspaceId),
      }),
    async () => {
      await clientDeleteFinanceTransfer(adminToken, transferId, workspaceId);
      return { ok: true };
    }
  );
  notifyLocalScopeMutation('finance', 'delete_finance_transfer');
  if (isFirestoreEngineActive()) {
    void deleteFinanceTransferFromFirestore(transferId).catch(() => undefined);
  }
  emitAppNotification({
    title: 'Transfer Internal Dihapus',
    message: `Mutasi transfer internal #${transferId} telah dibatalkan.`,
    module: 'keuangan',
    severity: 'warning',
    actionType: 'delete_finance_transfer',
    targetNav: 'keuangan',
  });
}

export async function createFinanceCategory(
  adminToken: string,
  payload: {
    name: string;
    type: FinanceTransactionType;
    description?: string;
    workspaceId?: FinanceWorkspaceId;
  }
): Promise<FinanceCategory> {
  const created = await runFinanceApi(
    () =>
      auditFetch('/api/finance/categories', {
        method: 'POST',
        headers: buildFinanceHeaders(adminToken, payload.workspaceId, true),
        body: JSON.stringify(payload),
      }),
    () => clientCreateFinanceCategory(adminToken, payload)
  );
  notifyLocalScopeMutation('finance', 'create_finance_category');
  if (isFirestoreEngineActive()) {
    void upsertFinanceCategoryToFirestore(created).catch(() => undefined);
  }
  emitAppNotification({
    title: 'Kategori Keuangan Ditambahkan',
    message: `${created.name} (${created.type === 'pendapatan' ? 'Pendapatan' : 'Pengeluaran'})`,
    module: 'keuangan',
    severity: 'success',
    actionType: 'create_finance_category',
    targetNav: 'keuangan',
  });
  return created;
}

export async function updateFinanceCategory(
  adminToken: string,
  categoryId: string,
  payload: {
    name?: string;
    description?: string;
    workspaceId?: FinanceWorkspaceId;
  }
): Promise<FinanceCategory> {
  const updated = await runFinanceApi(
    () =>
      auditFetch(`/api/finance/categories/${encodeURIComponent(categoryId)}`, {
        method: 'PUT',
        headers: buildFinanceHeaders(adminToken, payload.workspaceId, true),
        body: JSON.stringify(payload),
      }),
    () => clientUpdateFinanceCategory(adminToken, categoryId, payload)
  );
  notifyLocalScopeMutation('finance', 'update_finance_category');
  if (isFirestoreEngineActive()) {
    void upsertFinanceCategoryToFirestore(updated).catch(() => undefined);
  }
  emitAppNotification({
    title: 'Kategori Keuangan Diperbarui',
    message: `Kategori "${updated.name}" telah diperbarui.`,
    module: 'keuangan',
    severity: 'info',
    actionType: 'update_finance_category',
    targetNav: 'keuangan',
  });
  return updated;
}

export async function deleteFinanceCategory(
  adminToken: string,
  categoryId: string,
  workspaceId?: FinanceWorkspaceId
): Promise<void> {
  await runFinanceApi<{ ok: boolean }>(
    () =>
      auditFetch(`/api/finance/categories/${encodeURIComponent(categoryId)}`, {
        method: 'DELETE',
        headers: buildFinanceHeaders(adminToken, workspaceId),
      }),
    async () => {
      await clientDeleteFinanceCategory(adminToken, categoryId, workspaceId);
      return { ok: true };
    }
  );
  notifyLocalScopeMutation('finance', 'delete_finance_category');
  if (isFirestoreEngineActive()) {
    void deleteFinanceCategoryFromFirestore(categoryId).catch(() => undefined);
  }
  emitAppNotification({
    title: 'Kategori Keuangan Dihapus',
    message: `Kategori #${categoryId} dihapus dari daftar kategori.`,
    module: 'keuangan',
    severity: 'warning',
    actionType: 'delete_finance_category',
    targetNav: 'keuangan',
  });
}

export async function createFinanceTransaction(
  adminToken: string,
  payload: {
    date: string;
    type: FinanceTransactionType;
    method: FinancePaymentMethod;
    categoryId: string;
    accountId?: string;
    title: string;
    counterparty?: string;
    bankAccount?: string;
    referenceNo?: string;
    amount: number;
    notes?: string;
    workspaceId?: FinanceWorkspaceId;
  }
): Promise<FinanceTransaction> {
  const tx = await runFinanceApi(
    () =>
      auditFetch('/api/finance/transactions', {
        method: 'POST',
        headers: buildFinanceHeaders(adminToken, payload.workspaceId, true),
        body: JSON.stringify(payload),
      }),
    () => clientCreateFinanceTransaction(adminToken, payload)
  );
  notifyLocalScopeMutation('finance', 'create_finance_transaction');
  if (isFirestoreEngineActive()) {
    void upsertFinanceTransactionToFirestore(tx).catch(() => undefined);
  }
  const isIncome = tx.type === 'pendapatan';
  const sign = isIncome ? '+' : '-';
  emitAppNotification({
    title: isIncome ? 'Pendapatan Perusahaan Tercatat' : 'Pengeluaran Perusahaan Tercatat',
    message: `${tx.title} · ${tx.categoryName}${tx.counterparty ? ` · ${tx.counterparty}` : ''} (${tx.date})`,
    module: 'keuangan',
    severity: isIncome ? 'success' : 'warning',
    actionType: 'create_finance_transaction',
    amountValue: tx.amount,
    amountLabel: `${sign}${formatRupiahNotif(tx.amount)}`,
    targetLabel: tx.categoryName,
    targetNav: 'keuangan',
  });
  return tx;
}

export async function updateFinanceTransaction(
  adminToken: string,
  txId: string,
  payload: Partial<{
    date: string;
    type: FinanceTransactionType;
    method: FinancePaymentMethod;
    categoryId: string;
    accountId: string;
    title: string;
    counterparty: string;
    bankAccount: string;
    referenceNo: string;
    amount: number;
    notes: string;
    workspaceId: FinanceWorkspaceId;
  }>
): Promise<FinanceTransaction> {
  const tx = await runFinanceApi(
    () =>
      auditFetch(`/api/finance/transactions/${encodeURIComponent(txId)}`, {
        method: 'PUT',
        headers: buildFinanceHeaders(adminToken, payload.workspaceId, true),
        body: JSON.stringify(payload),
      }),
    () => clientUpdateFinanceTransaction(adminToken, txId, payload)
  );
  notifyLocalScopeMutation('finance', 'update_finance_transaction');
  if (isFirestoreEngineActive()) {
    void upsertFinanceTransactionToFirestore(tx).catch(() => undefined);
  }
  const sign = tx.type === 'pendapatan' ? '+' : '-';
  emitAppNotification({
    title: 'Transaksi Keuangan Diperbarui',
    message: `${tx.title} · ${tx.categoryName} (${tx.date})`,
    module: 'keuangan',
    severity: 'info',
    actionType: 'update_finance_transaction',
    amountValue: tx.amount,
    amountLabel: `${sign}${formatRupiahNotif(tx.amount)}`,
    targetLabel: tx.categoryName,
    targetNav: 'keuangan',
  });
  return tx;
}

export async function deleteFinanceTransaction(
  adminToken: string,
  txId: string,
  workspaceId?: FinanceWorkspaceId
): Promise<void> {
  await runFinanceApi<{ ok: boolean }>(
    () =>
      auditFetch(`/api/finance/transactions/${encodeURIComponent(txId)}`, {
        method: 'DELETE',
        headers: buildFinanceHeaders(adminToken, workspaceId),
      }),
    async () => {
      await clientDeleteFinanceTransaction(adminToken, txId, workspaceId);
      return { ok: true };
    }
  );
  notifyLocalScopeMutation('finance', 'delete_finance_transaction');
  if (isFirestoreEngineActive()) {
    void deleteFinanceTransactionFromFirestore(txId).catch(() => undefined);
  }
  emitAppNotification({
    title: 'Transaksi Keuangan Dihapus',
    message: `Entri transaksi keuangan #${txId} telah dihapus.`,
    module: 'keuangan',
    severity: 'warning',
    actionType: 'delete_finance_transaction',
    targetNav: 'keuangan',
  });
}

export async function createFinanceObosEntry(
  adminToken: string,
  payload: {
    entryType: FinanceObosEntryType;
    date: string;
    title: string;
    amount: number;
    notes?: string;
    recordInLedger?: boolean;
    ledgerTxType?: FinanceTransactionType;
    method?: FinancePaymentMethod;
    accountId?: string;
    categoryId?: string;
    referenceNo?: string;
    workspaceId?: FinanceWorkspaceId;
  }
): Promise<{
  entry: FinanceObosEntry;
  transaction?: FinanceTransaction;
  categoryCreated?: FinanceCategory;
}> {
  const result = await runFinanceApi(
    () =>
      auditFetch('/api/finance/obos-entries', {
        method: 'POST',
        headers: buildFinanceHeaders(adminToken, payload.workspaceId, true),
        body: JSON.stringify(payload),
      }),
    () => clientCreateFinanceObosEntry(adminToken, payload)
  );
  notifyLocalScopeMutation('finance', 'create_finance_obos_entry');
  if (isFirestoreEngineActive()) {
    void upsertFinanceObosEntryToFirestore(result.entry).catch(() => undefined);
    if (result.categoryCreated) {
      void upsertFinanceCategoryToFirestore(result.categoryCreated).catch(() => undefined);
    }
    if (result.transaction) {
      void upsertFinanceTransactionToFirestore(result.transaction).catch(() => undefined);
    }
  }
  const kindLabel =
    result.entry.entryType === 'pinjaman'
      ? 'Pinjaman Pokok Obos'
      : result.entry.entryType === 'masuk'
      ? 'Pembayaran / Masuk Obos'
      : 'Cicilan / Angsuran';
  emitAppNotification({
    title: `Rekapan Obos: ${kindLabel}`,
    message: `${result.entry.title} (${result.entry.date})${
      result.transaction ? ` · Juga dicatat ke ${result.transaction.bankAccount}` : ''
    }`,
    module: 'keuangan',
    severity: result.entry.entryType === 'masuk' ? 'success' : 'info',
    actionType: 'create_finance_obos_entry',
    amountValue: result.entry.amount,
    amountLabel: formatRupiahNotif(result.entry.amount),
    targetLabel: result.entry.title,
    targetNav: 'keuangan',
  });
  return result;
}

export async function updateFinanceObosEntry(
  adminToken: string,
  entryId: string,
  payload: Partial<{
    entryType: FinanceObosEntryType;
    date: string;
    title: string;
    amount: number;
    notes: string;
    workspaceId: FinanceWorkspaceId;
  }>
): Promise<FinanceObosEntry> {
  const updated = await runFinanceApi(
    () =>
      auditFetch(`/api/finance/obos-entries/${encodeURIComponent(entryId)}`, {
        method: 'PUT',
        headers: buildFinanceHeaders(adminToken, payload.workspaceId, true),
        body: JSON.stringify(payload),
      }),
    () => clientUpdateFinanceObosEntry(adminToken, entryId, payload)
  );
  notifyLocalScopeMutation('finance', 'update_finance_obos_entry');
  if (isFirestoreEngineActive()) {
    void upsertFinanceObosEntryToFirestore(updated).catch(() => undefined);
  }
  emitAppNotification({
    title: 'Entri Rekapan Obos Diperbarui',
    message: `${updated.title} (${updated.date})`,
    module: 'keuangan',
    severity: 'info',
    actionType: 'update_finance_obos_entry',
    amountValue: updated.amount,
    amountLabel: formatRupiahNotif(updated.amount),
    targetLabel: updated.title,
    targetNav: 'keuangan',
  });
  return updated;
}

export async function deleteFinanceObosEntry(
  adminToken: string,
  entryId: string,
  workspaceId?: FinanceWorkspaceId
): Promise<void> {
  await runFinanceApi<{ ok: boolean }>(
    () =>
      auditFetch(`/api/finance/obos-entries/${encodeURIComponent(entryId)}`, {
        method: 'DELETE',
        headers: buildFinanceHeaders(adminToken, workspaceId),
      }),
    async () => {
      await clientDeleteFinanceObosEntry(adminToken, entryId, workspaceId);
      return { ok: true };
    }
  );
  notifyLocalScopeMutation('finance', 'delete_finance_obos_entry');
  if (isFirestoreEngineActive()) {
    void deleteFinanceObosEntryFromFirestore(entryId).catch(() => undefined);
  }
  emitAppNotification({
    title: 'Entri Rekapan Obos Dihapus',
    message: `Entri rekapan obos #${entryId} telah dihapus.`,
    module: 'keuangan',
    severity: 'warning',
    actionType: 'delete_finance_obos_entry',
    targetNav: 'keuangan',
  });
}

export async function downloadFinanceBackupJson(
  adminToken: string,
  workspaceId?: FinanceWorkspaceAccess
): Promise<void> {
  const url = workspaceId
    ? `/api/finance/backup?workspace=${encodeURIComponent(workspaceId)}`
    : '/api/finance/backup';
  const data = await runFinanceApi<Record<string, unknown>>(
    () =>
      auditFetch(url, {
        headers: buildFinanceHeaders(adminToken, workspaceId),
      }),
    () => clientGetFinanceBackupPayload(adminToken, workspaceId)
  );
  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(
    2,
    '0'
  )}${String(now.getMinutes()).padStart(2, '0')}`;
  const wsSuffix = workspaceId ? `-${workspaceId}` : '';
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const urlObj = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = urlObj;
  link.download = `karyapresensi-keuangan${wsSuffix}-${stamp}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(urlObj);

  emitAppNotification({
    title: 'Backup Keuangan Diekspor',
    message: `File karyapresensi-keuangan${wsSuffix}-${stamp}.json berhasil diunduh.`,
    module: 'keuangan',
    severity: 'info',
    actionType: 'download_finance_backup',
    targetNav: 'keuangan',
  });
}

export async function restoreFinanceBackup(
  adminToken: string,
  backupPayload: unknown,
  workspaceId?: FinanceWorkspaceId
): Promise<FinanceDatabaseState> {
  const url = workspaceId
    ? `/api/finance/restore?workspace=${encodeURIComponent(workspaceId)}`
    : '/api/finance/restore';
  const restored = await runFinanceApi(
    () =>
      auditFetch(url, {
        method: 'POST',
        headers: buildFinanceHeaders(adminToken, workspaceId, true),
        body: JSON.stringify(backupPayload),
      }),
    () => clientRestoreFinanceBackup(adminToken, backupPayload, workspaceId)
  );
  notifyLocalScopeMutation('finance', 'restore_finance_backup');
  if (isFirestoreEngineActive()) {
    void (async () => {
      for (const acc of restored.accounts) {
        await upsertFinanceAccountToFirestore(acc).catch(() => undefined);
      }
      for (const cat of restored.categories) {
        await upsertFinanceCategoryToFirestore(cat).catch(() => undefined);
      }
      for (const tx of restored.transactions) {
        await upsertFinanceTransactionToFirestore(tx).catch(() => undefined);
      }
      for (const tr of restored.transfers) {
        await upsertFinanceTransferToFirestore(tr).catch(() => undefined);
      }
      for (const obos of restored.obosEntries ?? []) {
        await upsertFinanceObosEntryToFirestore(obos).catch(() => undefined);
      }
    })();
  }
  emitAppNotification({
    title: 'Restore Data Keuangan Berhasil',
    message: `${restored.transactions.length} transaksi & ${restored.accounts.length} akun dipulihkan.`,
    module: 'keuangan',
    severity: 'success',
    actionType: 'restore_finance_backup',
    targetNav: 'keuangan',
  });
  return restored;
}
