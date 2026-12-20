export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  let response: Response;
  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  try {
    response = await fetch(`/api${path}`, {
      ...options,
      headers,
    });
  } catch {
    throw new ApiError('CLINIQ API is unavailable. Start the backend service and retry.', 0);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ApiError('The API returned an unreadable response.', response.status);
  }

  if (!response.ok) {
    const message = (
      typeof payload === 'object'
      && payload !== null
      && 'error' in payload
      && typeof payload.error === 'string'
    ) ? payload.error : `Request failed with status ${response.status}.`;
    throw new ApiError(message, response.status);
  }
  return payload as T;
}

export function apiGet<T>(path: string, signal?: AbortSignal) {
  return apiRequest<T>(path, { signal });
}

export function apiPost<T>(path: string, body?: unknown, signal?: AbortSignal) {
  return apiRequest<T>(path, {
    method: 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
}

export async function apiMutateWithCsrf<T>(
  path: string,
  method: 'POST' | 'PUT' | 'PATCH',
  body: unknown,
  signal?: AbortSignal,
) {
  const { csrfToken } = await apiGet<{ csrfToken: string }>('/auth/csrf', signal);
  return apiRequest<T>(path, {
    method,
    body: JSON.stringify(body),
    headers: { 'X-CSRF-Token': csrfToken },
    signal,
  });
}

export interface DataSource {
  id: string;
  name: string;
  type: string;
  status: string;
  last_sync: string | null;
  last_attempt: string | null;
  records_retrieved: number;
  records_validated: number;
  records_rejected: number;
  error_message: string | null;
  source_url: string | null;
}

export interface TrialRecord {
  nct_id: string;
  title: string;
  official_title: string | null;
  status: string;
  phase: string | null;
  study_type: string | null;
  lead_sponsor_class?: string | null;
  conditions: string[];
  sponsor_name: string | null;
  enrollment_count: number | null;
  enrollment_type: string | null;
  start_date: string | null;
  completion_date: string | null;
  primary_completion_date?: string | null;
  eligibility_criteria?: string | null;
  source_updated_at: string | null;
  source_url: string | null;
  ingested_at: string;
  locations: Array<{
    facility: string | null;
    city: string;
    state: string;
    country: string;
  }>;
  primary_outcomes?: Array<{ measure: string; timeFrame: string; description?: string }> | null;
  secondary_outcomes?: Array<{ measure: string; timeFrame: string }> | null;
  interventions?: Array<{ name: string | null; type: string | null }>;
  countries?: string[];
}

export interface CtriTrialRecord {
  ctri_id: string;
  title: string;
  study_type: string | null;
  phase: string | null;
  status: string;
  sponsor_name: string | null;
  registration_date: string | null;
  last_update_date: string | null;
  locations_json: string | null;
  locations: unknown[];
  countries: string[];
  import_source: string | null;
  ingested_at: string;
}

export interface PublicationRecord {
  pmid: string;
  title: string;
  authors: string[];
  journal: string | null;
  pub_date: string | null;
  doi: string | null;
  abstract: string | null;
  source_url: string;
  ingested_at: string;
}

export interface ImagingCollection {
  collection_id: string;
  collection_name: string;
  modalities_json: string | null;
  patient_count: number | null;
  image_count: number | null;
  access_type: string | null;
  licensing_notes: string | null;
  source_url: string | null;
  last_sync: string | null;
  modalities: string[];
}

export interface ImagingSeries {
  series_uid: string;
  collection_id: string;
  study_uid: string | null;
  modality: string | null;
  body_part_examined: string | null;
  series_description: string | null;
  image_count: number | null;
  manufacturer: string | null;
  source_url: string | null;
  ingested_at: string;
}

export interface ParticipantRecord {
  participant_id: string;
  study_id: string;
  cohort: string | null;
  gender: string | null;
  age: number | null;
  enrollment_date: string | null;
  status: string;
}

export interface ParticipantConsent {
  consent_id: string;
  participant_id: string;
  study_id: string;
  consent_type: string;
  document_version_id: string;
  previous_consent_id: string | null;
  metadata_json: string;
  created_by: string;
  created_at: string;
  document_id: string;
  document_version: number;
  content_hash: string;
  document_title: string;
  latest_event_type: string | null;
  status: 'PENDING' | 'CONSENTED' | 'WITHDRAWN' | 'RECONSENT_REQUIRED' | null;
  status_changed_at: string | null;
}

export interface ConsentVersion {
  document_version_id: string;
  study_id: string;
  consent_type: string;
  document_id: string;
  document_version: number;
  content_hash: string;
  approval_status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';
  document_title: string;
  current_document_version_id: string | null;
  approved_by: string | null;
  approved_at: string | null;
}

export interface ConsentEvent {
  event_id: string;
  event_type: string;
  from_status: string | null;
  to_status: string;
  actor_id: string;
  occurred_at: string;
  evidence_reference: string | null;
  reason: string | null;
  details_json: string;
}

export interface DashboardResponse {
  metrics: {
    registeredStudiesRetrieved: number;
    recruitingStudies: number;
    activeStudies: number;
    completedStudies: number;
    publicationsRetrieved: number;
    imagingCollectionsRetrieved: number;
    imagingSeriesRetrieved: number;
    authorizedParticipantsImported: number;
    pendingDataQueries: number;
    openQualityFindings: number;
  };
  phaseDistribution: Array<{ phase: string; count: number }>;
  statusDistribution: Array<{ status: string; count: number }>;
  conditionDistribution: Array<{ condition: string; count: number }>;
  imagingModalityDistribution: Array<{ modality: string; count: number }>;
  recentTrials: TrialRecord[];
  recentPublications: Array<Pick<
    PublicationRecord,
    'pmid' | 'title' | 'journal' | 'pub_date' | 'doi' | 'source_url' | 'ingested_at'
  >>;
  recentImagingCollections: Array<Pick<
    ImagingCollection,
    'collection_id' | 'collection_name' | 'source_url' | 'last_sync'
  >>;
  sources: DataSource[];
  calculatedAt: string;
}

export interface QualityFinding {
  finding_id: string;
  rule_id: string;
  rule_name: string;
  severity: 'critical' | 'warning' | 'info';
  source_type: string;
  source_id: string;
  source_url: string | null;
  evidence: string;
  detected_at: string;
  status: 'open' | 'resolved' | 'dismissed';
  field_name?: string | null;
  protocol_deviation?: boolean;
  adverse_event?: boolean;
  related_participant_id?: string;
  related_visit_id?: string;
  related_lab_id?: string;
  resolution_notes?: string | null;
}

export interface SyncHistoryRecord {
  sync_id: string;
  source_id: string;
  operation: string;
  status: string;
  started_at: string;
  completed_at: string | null;
  records_retrieved: number;
  records_inserted: number;
  records_updated: number;
  records_skipped: number;
  error_message: string | null;
  source_url: string;
}

export interface AuditEvent {
  id: string;
  timestamp: string;
  actor: string;
  role: string;
  action: string;
  entityType: string;
  entityId: string;
  details: Record<string, unknown>;
  hash: string | null;
}

export interface ProtocolDeviation {
  deviation_id: string;
  study_id: string;
  participant_id: string;
  visit_id: string | null;
  lab_id: string | null;
  description: string;
  severity: 'critical' | 'warning' | 'info';
  reported_at: string;
  resolved_at: string | null;
  status: 'open' | 'resolved';
  reported_by: string;
  evidence_reference: string | null;
  corrective_action: string | null;
}

export interface AdverseEvent {
  event_id: string;
  participant_id: string;
  study_id: string;
  event_type: 'mild' | 'moderate' | 'severe' | 'life_threatening' | 'death';
  title: string;
  description: string;
  severity: 'mild' | 'moderate' | 'severe';
  status: 'pending' | 'confirmed' | 'resolved';
  reported_at: string;
  resolved_at: string | null;
  related_treatment: string | null;
  outcome: string | null;
  evidence_reference: string | null;
}

export interface AccrualSummary {
  totalEnrolled: number;
  activelyRecruiting: number;
  completed: number;
  withdrawn: number;
  byCohort: Array<{ cohort: string; count: number }>;
  byPhase: Array<{ phase: string; count: number }>;
}

export interface Formulation {
  formulation_id: string;
  name: string;
  description: string | null;
  base_ingredients: Array<{ ingredient_id: string; quantity: string; unit: string }>;
  preparation_method: string;
  potency: string;
  status: 'active' | 'inactive' | 'retired';
  created_at: string;
  updated_at: string;
}

export interface BatchLot {
  batch_id: string;
  formulation_id: string;
  lot_number: string;
  manufacturing_date: string;
  expiry_date: string;
  quality_certificate: string | null;
  source_ingredients: Array<{ ingredient_id: string; source: string; traceability_id: string }>;
  storage_conditions: string;
  status: 'active' | 'pending' | 'expired' | 'recalled';
}

export interface FormulationBatchTraceability {
  administration_id: string;
  participant_id: string;
  study_id: string;
  visit_id: string | null;
  batch_id: string;
  dose: string | null;
  route: string | null;
  administered_at: string;
  administered_by: string | null;
  evidence_reference: string | null;
  lot_number: string;
  formulation_name: string;
}


export function getProtocolDeviations(studyId?: string, participantId?: string, status?: string) {
  let params = new URLSearchParams();
  if (studyId) params.append('studyId', studyId);
  if (participantId) params.append('participantId', participantId);
  if (status) params.append('status', status);
  return apiGet<{ deviations: ProtocolDeviation[] }>('/protocol-deviations?' + params.toString());
}

export function createProtocolDeviation(deviation: Omit<ProtocolDeviation, 'deviation_id' | 'reported_at' | 'resolved_at' | 'status'>) {
  return apiMutateWithCsrf<ProtocolDeviation>('/protocol-deviations', 'POST', deviation);
}

export function updateProtocolDeviationStatus(deviationId: string, status: 'open' | 'resolved') {
  return apiMutateWithCsrf<void>('/protocol-deviations/' + deviationId, 'PATCH', { status });
}

export function getAdverseEvents(studyId?: string, participantId?: string, status?: string) {
  let params = new URLSearchParams();
  if (studyId) params.append('studyId', studyId);
  if (participantId) params.append('participantId', participantId);
  if (status) params.append('status', status);
  return apiGet<{ adverseEvents: AdverseEvent[] }>('/safety/adverse-events?' + params.toString());
}

export function createAdverseEvent(event: Omit<AdverseEvent, 'event_id' | 'reported_at' | 'resolved_at' | 'status'>) {
  return apiMutateWithCsrf<AdverseEvent>('/safety/adverse-events', 'POST', event);
}

export function updateAdverseEventStatus(eventId: string, status: 'pending' | 'confirmed' | 'resolved') {
  return apiMutateWithCsrf<void>('/safety/adverse-events/' + eventId, 'PATCH', { status });
}

export function getFormulations() {
  return apiGet<{ formulations: Formulation[] }>('/formulations');
}

export function getFormulation(formulationId: string) {
  return apiGet<Formulation>('/formulations/' + formulationId);
}

export function createFormulation(formulation: Omit<Formulation, 'formulation_id' | 'created_at' | 'updated_at'>) {
  return apiMutateWithCsrf<Formulation>('/formulations', 'POST', formulation);
}

export function getBatchLots(formulationId?: string, status?: string) {
  let params = new URLSearchParams();
  if (formulationId) params.append('formulationId', formulationId);
  if (status) params.append('status', status);
  return apiGet<BatchLot[]>('/batch-lots?' + params.toString());
}

export function createBatchLot(batch: Omit<BatchLot, 'batch_id'>) {
  return apiMutateWithCsrf<BatchLot>('/batch-lots', 'POST', batch);
}

export function getFormulationBatchTraceability(
  participantId?: string,
  batchId?: string
) {
  let params = new URLSearchParams();
  if (participantId) params.append('participantId', participantId);
  if (batchId) params.append('batchId', batchId);
  return apiGet<FormulationBatchTraceability[]>('/formulation-batch-traceability?' + params.toString());
}

export function recordFormulationAdministration(
  traceability: Omit<FormulationBatchTraceability, 'batch_id' | 'administered_at' | 'lot_number' | 'formulation_name'>
) {
  return apiMutateWithCsrf<FormulationBatchTraceability>('/formulation-batch-traceability', 'POST', traceability);
}

export function getAccrualSummary() {
  return apiGet<AccrualSummary>('/accrual-summary');
}