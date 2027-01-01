import { bankAccountId, type BankAccount } from './bankApi';
import { bankState } from './bank.svelte';
import { checkBalance, summarizeChecks, type BalanceCheck, type BankCheck } from './bankCheck';
import { getTransactions } from './store.svelte';
import { getAccountsView } from './wealth.svelte';

/** The check of one bank account against the app's account of the same number (#375). */
export function accountCheck(a: BankAccount, aspsp: string): BalanceCheck | null {
	const id = bankAccountId(a, aspsp);
	const view = getAccountsView().find((v) => v.id === id);
	return view ? checkBalance(view, bankState.mark?.balances?.[a.uid], getTransactions()) : null;
}

export function bankCheck(s: { aspsp: string; accounts: BankAccount[] }): BankCheck | null {
	return summarizeChecks(s.accounts.map((a) => accountCheck(a, s.aspsp)));
}
