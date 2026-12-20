# CLINIQ Known Limitations Register

| Area | Current limitation | Risk/operational response |
|---|---|---|
| FHIR | Structural validation only | Require approved profile/terminology validation before real exchange |
| CDISC | Metadata import/export only | No live EDC or certified submission claim |
| CTRI | Structured import/manual | Verify source records and approval before use |
| NDCT | Structured import only | No verified live API connector |
| TCIA | Metadata only | No diagnostic image workflow or licensing inference |
| External EHR | Not configured | No real hospital integration |
| Regulatory | No certification | Institutional review and independent validation required |
| Database encryption | SQLCipher conversion remains controlled | Never migrate live data without approval |
| Identity provider | Database-authenticated local accounts | Human identity-provider integration remains future work |
| Audit | Hash chain is not independently certified | Export and independently verify in recovery/pilot procedures |
