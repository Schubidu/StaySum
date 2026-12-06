# PDF evaluation corpus

## Separation and provenance

The initial corpus comprises 30 authored synthetic PDF documents, including layout variants and deliberate failure cases. They are generated at test time by a minimal deterministic writer and parsed by the same PDF.js text/geometry extraction used in the browser. No real invoice, guest information, or third-party PDF is committed. This is a fixed development/evaluation corpus, not a blinded independent holdout; do not train on it. Expected group counts, net/VAT/gross in integer cents, printed total, reconciliation and review flags are authored independently of the extractor's output. A score of 30/30 would not establish production accuracy. The measured initial baseline was 27/30 (28/30 grouping and totals, 27/30 review flags). The next iteration removes the three known-failure exceptions and adds four independent synthetic challenges: dated quantity with currency on each cell and repeated totals, explicitly net unit-price totals, inconsistent quantity multiplication, and conflicting summary totals. The review adds five cases for section changes, flattened quantities, percentage semantics and currency context. Existing bare percentages now have an unknown VAT oracle when the printed fixture has no VAT label, rate column or legend. Every case must pass its authored oracle. Existing targeted regression tests remain gating. The benchmark report is written before the gate.

## Public reference candidates (not redistributed or automatically downloaded)

- FernUniversität Hagen, example hotel invoice: https://www.fernuni-hagen.de/uniintern/docs/arbeitsthemen/service/dienstreisen/hotelrechnung.pdf — publicly presented as an example; text inspected on 2026-12-06. Quantity × unit price, separate tax summary. Printed EUR 182.00; accommodation gross 158.00 (7%), breakfast gross 24.00 (19%). Net/VAT available at rate summary level, not per line. Screenshot retrieval failed; no end-to-end parsing yet.
- Smartsheet, hotel room invoice example: https://www.smartsheet.com/sites/default/files/2025-01/IC-Hotel-Room-Invoice-Template-Example-12292_PDF.pdf — text inspected on 2026-12-06. USD, charges, credits, running balance, later summary and blank templates in same document. Expected behavior in current EUR-only PoC: refuse calculation rather than convert or assume EUR. Screenshot retrieval failed; no end-to-end parsing yet.
- Oracle OPERA folio styles: https://docs.oracle.com/cd/E98457_01/opera_5_6_core_help/folio_styles_1.htm — discovery reference, not a verified PDF sample; exact page retrieval failed.
- Spesen-Ratgeber: https://www.spesen-ratgeber.de/wp-content/uploads/2012/05/Hotelrechnung-Muster.pdf — discovery reference, PDF retrieval failed.
- F&Bos: https://fandbos.com/templates/hotel-bill-format — publisher describes fictional sample PDF; not yet inspected.

Before adding actual external PDFs, verify redistribution permissions and absence of identifying data. Keep originals local or fetch explicitly outside routine CI, pin reviewed versions by SHA-256, store only authorized synthetic/public samples. Never include a user's real invoice in a report or the repository. Public accessibility is not permission to redistribute or train on a document.

Additional reference: [Schmitt & Partner, example on page 2](https://www.steuerkanzlei-schmitt.de/wp-content/uploads/2024/04/Hotelrechnungen.pdf), reviewed text, 2026-12-06. Net unit price and extended net, separate rate subtotals and gross invoice total. Ambiguous unlabeled amount basis remains unsupported; the synthetic net fixture uses an explicit net header rather than treating an unlabeled amount as gross. [ACM receipt format samples](https://www.acm.org/binaries/content/assets/sigs/conference-planning-guide/receipt-format-samples.pdf) includes an image-based USD lodging sample with guests and quantity; OCR and USD remain unsupported. PDF screenshot retrieval failed for all three references; no original PDF benchmark was performed.

## Run

```sh
npm run benchmark:pdf
STAYSUM_PDF_REPORT=1 npm run benchmark:pdf
```

GitHub Actions publishes a synthetic-only JSON report. The 39 cases cover distinct scenarios, not 30 independently sourced hotel systems. Blank PDF is only a no-text proxy, not an OCR test. Real scans, device tests, independently licensed samples and a blind holdout remain separate milestones.
