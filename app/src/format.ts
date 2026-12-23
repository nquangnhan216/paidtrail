import { formatTotals, type Network, type Totals } from "@paidtrail/core";
import { NETWORKS } from "@paidtrail/stellar";

const inUtc = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options });
const day = inUtc({ day: "numeric", month: "long", year: "numeric" });
const clock = inUtc({ hour: "2-digit", minute: "2-digit", hour12: false });
const month = inUtc({ month: "long", year: "numeric" });

export const formatDay = (seconds: number) => day.format(seconds * 1000);
export const formatTime = (seconds: number) => `${formatDay(seconds)}, ${clock.format(seconds * 1000)} UTC`;
export const formatMonth = (yearMonth: string) => month.format(Date.parse(`${yearMonth}-01T00:00:00Z`));
export const formatPeriod = (from: number, to: number) => (formatDay(from) === formatDay(to) ? formatDay(from) : `${formatDay(from)} to ${formatDay(to)}`);
export const totalsText = (totals: Totals) => formatTotals(totals);
export const accountUrl = (network: Network, address: string) => `${NETWORKS[network].explorer}/${address.startsWith("C") ? "contract" : "account"}/${address}`;
export const transactionUrl = (network: Network, hash: string) => `${NETWORKS[network].explorer}/tx/${hash}`;
