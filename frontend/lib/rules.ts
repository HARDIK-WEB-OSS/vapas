import type { Finding } from "@/lib/types";

export const TAT_CIRCULAR = "RBI circular DPSS.CO.PD No.629/02.01.014/2019-20";

export type IssueKind =
  | "atm_cash_not_dispensed"
  | "card_to_card"
  | "card_pos"
  | "card_cnp"
  | "imps_not_credited"
  | "upi_p2p_not_credited"
  | "upi_merchant"
  | "aeps_merchant"
  | "aeps_not_credited"
  | "nach_debit_after_revocation"
  | "ppi_off_us"
  | "duplicate"
  | "duplicate_charge"
  | "partial_reversal"
  | "unreversed_failed"
  | "other";

const ANNEX_ROWS: Record<string, { kind: IssueKind; row: string }> = {
  "rbi.tat.atm_cash_not_dispensed": { kind: "atm_cash_not_dispensed", row: "1(a)" },
  "rbi.tat.card_to_card": { kind: "card_to_card", row: "2(a)" },
  "rbi.tat.card_pos": { kind: "card_pos", row: "2(b)" },
  "rbi.tat.card_cnp": { kind: "card_cnp", row: "2(c)" },
  "rbi.tat.imps_not_credited": { kind: "imps_not_credited", row: "3(a)" },
  "rbi.tat.upi_p2p_not_credited": { kind: "upi_p2p_not_credited", row: "4(a)" },
  "rbi.tat.upi_merchant": { kind: "upi_merchant", row: "4(b)" },
  "rbi.tat.aeps_merchant": { kind: "aeps_merchant", row: "5(a)" },
  "rbi.tat.aeps_not_credited": { kind: "aeps_not_credited", row: "5(b)" },
  "rbi.tat.nach_debit_after_revocation": { kind: "nach_debit_after_revocation", row: "7(b)" },
  "rbi.tat.ppi_off_us": { kind: "ppi_off_us", row: "8(a)" },
};

const DETECTOR_KINDS: Record<string, IssueKind> = {
  duplicate: "duplicate",
  duplicate_charge: "duplicate_charge",
  partial_reversal: "partial_reversal",
  unreversed_failed: "unreversed_failed",
};

export function issueKind(finding: Finding): IssueKind {
  const annex = finding.rule_id ? ANNEX_ROWS[finding.rule_id] : undefined;
  if (annex) return annex.kind;
  return DETECTOR_KINDS[finding.detector] ?? "other";
}

export function annexRow(finding: Finding): string | null {
  return finding.rule_id ? (ANNEX_ROWS[finding.rule_id]?.row ?? null) : null;
}
