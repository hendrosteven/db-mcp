import { z } from "zod";
import { readOnlyQuery } from "./db.ts";

/**
 * Tiga tool read-only, sama dengan tool data nasabah di Lab 4 (rag-banking-lab, apps/api/src/rag/customer/tools.ts).
 * Prinsip:
 *  - TIDAK ada text-to-SQL. Klien/model hanya memilih tool + argumen; SQL tetap dan terparameter ($1, $2).
 *  - Argumen divalidasi ketat (CIF 8 digit, rekening 10 digit, limit maks. 20) sebelum menyentuh database.
 *  - Tidak ada tool "cari semua nasabah": setiap panggilan hanya untuk satu CIF / satu rekening.
 *  - Data dibaca dari VIEW yang sudah memasking NIK dan nomor HP.
 */

const cif = z.string().regex(/^\d{8}$/, "CIF harus 8 digit angka").describe("Nomor CIF nasabah, 8 digit, mis. 10000103");
const accountNo = z.string().regex(/^\d{10}$/, "Nomor rekening harus 10 digit angka").describe("Nomor rekening, 10 digit, mis. 3301000103");

export const IdInput = z.object({
  cif: cif.optional(),
  account_no: accountNo.optional(),
});
export const TxInput = IdInput.extend({
  limit: z.number().int().min(1).max(20).default(10).describe("Jumlah transaksi (1-20), default 10"),
});
export type ToolArgs = { cif?: string; account_no?: string; limit?: number };

// CIF dari argumen, atau dicari dari nomor rekening
const CIF_OF = `coalesce($1::text, (SELECT cif FROM core.v_accounts WHERE account_no = $2::text))`;

export type ToolDef = {
  title: string;
  description: string;
  input: typeof IdInput | typeof TxInput;
  run: (a: ToolArgs) => Promise<Record<string, unknown>[]>;
};

export const TOOLS: Record<string, ToolDef> = {
  customer_profile: {
    title: "Profil nasabah",
    description:
      "Profil SATU nasabah (sintetis): nama, segmen, cabang, status KYC, rating risiko, catatan. NIK dan HP sudah dimasking. " +
      "Isi dengan cif ATAU account_no.",
    input: IdInput,
    run: (a) =>
      readOnlyQuery(
        `SELECT cif, full_name, segment, branch, kyc_status, risk_rating, opened_at, nik_masked, phone_masked, notes
           FROM core.v_customer_profile WHERE cif = ${CIF_OF}`,
        [a.cif ?? null, a.account_no ?? null],
      ),
  },
  customer_accounts: {
    title: "Daftar rekening nasabah",
    description: "Semua rekening milik SATU nasabah: produk, mata uang, saldo, status. Isi dengan cif ATAU account_no.",
    input: IdInput,
    run: (a) =>
      readOnlyQuery(
        `SELECT account_no, cif, product, currency, balance::text AS balance, status, opened_at
           FROM core.v_accounts WHERE cif = ${CIF_OF} ORDER BY opened_at`,
        [a.cif ?? null, a.account_no ?? null],
      ),
  },
  recent_transactions: {
    title: "Transaksi terakhir",
    description:
      "Transaksi terbaru (maks. 20) untuk satu rekening (account_no), atau untuk semua rekening milik satu CIF.",
    input: TxInput,
    run: (a) =>
      a.account_no
        ? readOnlyQuery(
            `SELECT posted_at, account_no, direction, amount::text AS amount, channel, description
               FROM core.v_transactions WHERE account_no = $1 ORDER BY posted_at DESC LIMIT $2`,
            [a.account_no, a.limit ?? 10],
          )
        : readOnlyQuery(
            `SELECT posted_at, account_no, direction, amount::text AS amount, channel, description
               FROM core.v_transactions WHERE cif = $1 ORDER BY posted_at DESC LIMIT $2`,
            [a.cif, a.limit ?? 10],
          ),
  },
};
