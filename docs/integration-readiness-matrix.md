# CLINIQ Integration Readiness Matrix

| Integration | Implemented capability | Readiness class | Remaining limitation |
|---|---|---|---|
| FHIR R4 | Authorization-gated JSON import and Patient/ResearchSubject/Observation Bundle export | Partial | No profile, terminology or live EHR conformance |
| CDISC ODM | ODM 1.3.2 metadata import/export and validation | Partial | No live EDC, SDTM/ADaM or certified validation pipeline |
| ClinicalTrials.gov | Live API v2 synchronization and stored search/detail | Implemented source connector | External availability and source terms |
| PubMed | Live E-utilities synchronization and stored citation search | Implemented source connector | Abstract retrieval is not implemented |
| CTRI | Structured import and stored search | Manual | Live public search is CAPTCHA-protected |
| NDCT | Structured import and stored search | Manual | No verified live API connector |
| TCIA | Collection/series metadata synchronization | Partial | No diagnostic image rendering or licensing inference |
| External EHR | No live connector | Unavailable | Requires approved institution/system contract |

## Pilot rehearsal status

The matrix reflects implemented code and an isolated synthetic rehearsal. It does not verify live external connectivity or production regulatory compliance.

## Classification

- **Implemented:** executable code and isolated tests exist.
- **Partial:** core capability exists but external profile, platform or governance dependency remains.
- **Manual:** authorized structured import is supported; live retrieval is unavailable.
- **Unavailable:** no verified implementation or connector exists.
