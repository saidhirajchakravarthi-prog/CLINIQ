# CLINIQ: 12-Slide Hackathon Presentation

## Slide 1 - CLINIQ

Clinical Research Intelligence

Traceable public research and protected study operations.

## Slide 2 - Problem

Clinical teams manage trials, participants, safety events and manufacturing records across disconnected systems.

## Slide 3 - Proposed Solution

CLINIQ combines stored research metadata with authorized participant, consent, safety and formulation workflows.

## Slide 4 - System Architecture

React frontend -> Node.js API -> SQLite/SQLCipher-compatible provider

Connected source modules: ClinicalTrials.gov, PubMed, TCIA, CTRI, FHIR and CDISC export.

## Slide 5 - Core Clinical Workflow

Authenticate -> study access -> participant consent -> visits/labs -> safety/deviations -> audit.

## Slide 6 - Ayurveda Traceability

Formulation -> ingredients -> batch/lot -> quality/provenance -> participant visit/dose.

## Slide 7 - Security

- Database-backed sessions
- HttpOnly cookies
- CSRF and trusted-origin checks
- Study-scoped authorization
- Active consent enforcement
- Hash-linked immutable audit history

## Slide 8 - Unique Differentiator

The platform connects manufacturing quality evidence and participant exposure in a visible traceability chain.

## Slide 9 - Live Demo

1. Login
2. Dashboard
3. Participants
4. Visit/lab
5. Safety/deviation
6. Formulation/batch/exposure
7. Cross-study denial

## Slide 10 - Implemented Evidence

- Production build passed
- OXLint passed
- Isolated tests passed
- Disposable SQLCipher staging tested
- 500 KB chunk warning resolved by lazy routes

## Slide 11 - Limitations

- FHIR structural validation only
- CDISC export only
- CTRI structured import only
- No verified live NDCT or EHR connector
- TCIA metadata only
- No certification claim

## Slide 12 - Future Scope

Verified EDC, profile-aware FHIR, external identity provider, production HSM/KMS, formal quality governance and independent compliance validation.
