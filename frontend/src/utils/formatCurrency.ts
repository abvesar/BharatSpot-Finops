import type { CurrencyCode, DataSource, EvictionSource } from "../types";

export function formatCurrencyAmount(
  amount: number,
  currency: CurrencyCode,
  decimals = 2
): string {
  const locale = currency === "INR" ? "en-IN" : "en-US";
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(amount);
}

export function formatCompactCurrencyAmount(
  amount: number,
  currency: CurrencyCode
): string {
  const locale = currency === "INR" ? "en-IN" : "en-US";
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(amount);
}

export function pickCurrencyAmount(
  usdValue: number,
  inrValue: number | undefined,
  currency: CurrencyCode,
  fallbackRate = 84.5
): number {
  if (currency === "USD") return usdValue;
  return inrValue ?? usdValue * fallbackRate;
}

export function formatPairMoney(
  usdValue: number,
  inrValue: number | undefined,
  currency: CurrencyCode,
  decimals = 2,
  fallbackRate = 84.5
): string {
  return formatCurrencyAmount(
    pickCurrencyAmount(usdValue, inrValue, currency, fallbackRate),
    currency,
    decimals
  );
}

export function formatCompactPairMoney(
  usdValue: number,
  inrValue: number | undefined,
  currency: CurrencyCode,
  fallbackRate = 84.5
): string {
  return formatCompactCurrencyAmount(
    pickCurrencyAmount(usdValue, inrValue, currency, fallbackRate),
    currency
  );
}

export function dataSourceLabel(source?: DataSource): string {
  if (source === "real") return "Real data";
  if (source === "derived") return "Derived data";
  return "Demo data";
}

export function evictionSourceLabel(source?: EvictionSource): string {
  return source === "aws_advisor" ? "aws_advisor" : "assumed";
}

export function formatISTTime(isoString?: string): string {
  if (!isoString) return "";
  const dt = new Date(isoString);
  if (Number.isNaN(dt.getTime())) return "";
  return (
    new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(dt) + " IST"
  );
}
