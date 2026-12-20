# CLINIQ Interoperability Limitations

## FHIR R4

Implemented: authorized resource import and Patient/ResearchSubject/Observation export Bundle mapping.

Not implemented: full-profile conformance, terminology validation, signature validation or live EHR exchange.

## CDISC

Implemented: ODM 1.3.2 JSON metadata import/export.

Not implemented: live EDC connector, SDTM/ADaM transformation, certified ODM validation or external submission.

## CTRI

Implemented: authorized structured record import and local search.

Limitations: public search is CAPTCHA-protected and no verified live retrieval connector is configured.

## NDCT

Implemented: structured import/search with source provenance.

Limitations: no verified live official API or approved connector.

## TCIA

Implemented: collection and series metadata synchronization.

Limitations: metadata only; diagnostic image storage/rendering and license decisions remain external.

## External EHR

No hospital/EHR integration is configured. Participant import requires authorization and approved study scope.
