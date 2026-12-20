import { db } from '../db.mjs';

export function runAiDataQualityAudit() {
  const now = new Date().toISOString();
  const findings = [];
  const trials = db.prepare('SELECT * FROM clinical_trials').all();

  for (const trial of trials) {
    if (trial.status === 'COMPLETED' && trial.has_results === 0) {
      findings.push({
        finding_id: `DQ-${trial.nct_id}-NO-RESULTS`,
        rule_id: 'RULE-CT-01',
        rule_name: 'Registry record reports no posted results',
        severity: 'info',
        source_type: 'ClinicalTrials.gov',
        source_id: trial.nct_id,
        source_url: trial.source_url || `https://clinicaltrials.gov/study/${trial.nct_id}`,
        field_name: 'hasResults',
        evidence: `The registry record currently reports hasResults=false. This check reports source metadata only; review the registry record for current details.`,
        detected_at: now,
      });
    }

    if (!trial.source_url) {
      findings.push({
        finding_id: `DQ-${trial.nct_id}-SOURCE-URL`,
        rule_id: 'RULE-CT-05',
        rule_name: 'Registry source link is missing',
        severity: 'warning',
        source_type: 'ClinicalTrials.gov',
        source_id: trial.nct_id,
        source_url: null,
        field_name: 'source_url',
        evidence: 'A source URL is not stored for this record; verify its registry identifier before using the record.',
        detected_at: now,
      });
    }
  }

  const publications = db.prepare('SELECT * FROM publications').all();
  for (const publication of publications) {
    if (!publication.source_url) {
      findings.push({
        finding_id: `DQ-PUB-${publication.pmid}-SOURCE-URL`,
        rule_id: 'RULE-PUB-02',
        rule_name: 'PubMed source link is missing',
        severity: 'warning',
        source_type: 'PubMed',
        source_id: `PMID:${publication.pmid}`,
        source_url: null,
        field_name: 'source_url',
        evidence: 'A PubMed source URL is not stored for this citation.',
        detected_at: now,
      });
    } else if (!publication.abstract) {
      findings.push({
        finding_id: `DQ-PUB-${publication.pmid}-ABSTRACT`,
        rule_id: 'RULE-PUB-01',
        rule_name: 'Abstract is not stored locally',
        severity: 'info',
        source_type: 'PubMed',
        source_id: `PMID:${publication.pmid}`,
        source_url: publication.source_url,
        field_name: 'abstract',
        evidence: 'Abstract text is not part of the locally stored citation metadata. The PubMed source record remains authoritative.',
        detected_at: now,
      });
    }
  }

  const insertFinding = db.prepare(`
    INSERT INTO ai_data_quality_findings (
      finding_id, rule_id, rule_name, severity, source_type, source_id,
      source_url, field_name, evidence, detected_at, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')
    ON CONFLICT(finding_id) DO UPDATE SET
      rule_id = excluded.rule_id,
      rule_name = excluded.rule_name,
      severity = excluded.severity,
      source_type = excluded.source_type,
      source_id = excluded.source_id,
      source_url = excluded.source_url,
      field_name = excluded.field_name,
      evidence = excluded.evidence,
      detected_at = excluded.detected_at
  `);

  for (const finding of findings) {
    insertFinding.run(
      finding.finding_id,
      finding.rule_id,
      finding.rule_name,
      finding.severity,
      finding.source_type,
      finding.source_id,
      finding.source_url,
      finding.field_name,
      finding.evidence,
      finding.detected_at,
    );
  }

  db.prepare(`
    UPDATE ai_data_quality_findings
    SET status = 'resolved',
        resolution_notes = 'Superseded: this rule was removed because it inferred clinical or regulatory issues from incomplete public metadata.'
    WHERE rule_id IN ('RULE-CT-02', 'RULE-CT-03', 'RULE-CT-04')
      AND status = 'open'
  `).run();

  const openCount = db.prepare(`
    SELECT COUNT(*) AS count FROM ai_data_quality_findings WHERE status = 'open'
  `).get().count;
  return {
    success: true,
    ruleBased: true,
    findingsCount: findings.length,
    openFindings: openCount,
    timestamp: now,
  };
}
