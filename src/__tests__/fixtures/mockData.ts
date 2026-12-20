/**
 * CLINIQ — Synthetic Demonstration Data
 *
 * IMPORTANT: All data in this file is fabricated for prototype demonstration
 * purposes only. These are NOT real clinical trials, participants, or
 * organizational metrics. Do not present this data as actual clinical research.
 *
 * Replace this module with real API integrations in production.
 */

import type {
  ActivityDataPoint,
  ActivityFeedItem,
  AIFinding,
  ClinicalTrial,
  EnrollmentData,
  KPICard,
  Milestone,
} from '../../types/dashboard';

export const kpiCards: KPICard[] = [
  {
    id: 'kpi-1',
    title: 'Total Participants',
    value: '2,486',
    subtitle: 'Across registered studies',
    trend: '+12.8%',
    trendDirection: 'up',
    icon: 'Users',
  },
  {
    id: 'kpi-2',
    title: 'Active Clinical Trials',
    value: '24',
    subtitle: 'Currently running studies',
    trend: '+8.2%',
    trendDirection: 'up',
    icon: 'FlaskConical',
  },
  {
    id: 'kpi-3',
    title: 'Research Sites',
    value: '18',
    subtitle: 'Registered study locations',
    trend: '+4.5%',
    trendDirection: 'up',
    icon: 'Hospital',
  },
  {
    id: 'kpi-4',
    title: 'Pending Data Queries',
    value: '36',
    subtitle: 'Awaiting review or resolution',
    trend: '6 fewer than last period',
    trendDirection: 'down',
    icon: 'ClipboardCheck',
  },
];

export const enrollmentData: EnrollmentData[] = [
  { trialId: 'CLN-001', therapeuticArea: 'Oncology Research', enrolled: 156, target: 200, percent: 78 },
  { trialId: 'CLN-002', therapeuticArea: 'Cardiovascular Study', enrolled: 128, target: 200, percent: 64 },
  { trialId: 'CLN-003', therapeuticArea: 'Diabetes Research', enrolled: 182, target: 200, percent: 91 },
  { trialId: 'CLN-004', therapeuticArea: 'Neurology Study', enrolled: 90, target: 200, percent: 45 },
  { trialId: 'CLN-005', therapeuticArea: 'Respiratory Study', enrolled: 114, target: 200, percent: 57 },
];

export const activityData7d: ActivityDataPoint[] = [
  { date: 'Mon', enrollment: 12, visits: 24, submissions: 18 },
  { date: 'Tue', enrollment: 15, visits: 28, submissions: 22 },
  { date: 'Wed', enrollment: 8, visits: 20, submissions: 15 },
  { date: 'Thu', enrollment: 18, visits: 32, submissions: 26 },
  { date: 'Fri', enrollment: 22, visits: 35, submissions: 30 },
  { date: 'Sat', enrollment: 6, visits: 12, submissions: 8 },
  { date: 'Sun', enrollment: 4, visits: 8, submissions: 5 },
];

export const activityData30d: ActivityDataPoint[] = [
  { date: 'Week 1', enrollment: 65, visits: 120, submissions: 95 },
  { date: 'Week 2', enrollment: 78, visits: 140, submissions: 110 },
  { date: 'Week 3', enrollment: 55, visits: 105, submissions: 85 },
  { date: 'Week 4', enrollment: 90, visits: 160, submissions: 130 },
];

export const activityData90d: ActivityDataPoint[] = [
  { date: 'Jan', enrollment: 180, visits: 350, submissions: 280 },
  { date: 'Feb', enrollment: 210, visits: 400, submissions: 320 },
  { date: 'Mar', enrollment: 195, visits: 380, submissions: 300 },
];

export const clinicalTrials: ClinicalTrial[] = [
  {
    id: 'trial-1',
    trialId: 'CLN-001',
    studyName: 'Oncology Drug Study',
    therapeuticArea: 'Oncology',
    principalInvestigator: 'Dr. Meera Rao',
    researchSites: 4,
    enrollmentPercent: 78,
    status: 'Recruiting',
  },
  {
    id: 'trial-2',
    trialId: 'CLN-002',
    studyName: 'Cardiac Outcomes Study',
    therapeuticArea: 'Cardiology',
    principalInvestigator: 'Dr. Arjun Kumar',
    researchSites: 3,
    enrollmentPercent: 64,
    status: 'Active',
  },
  {
    id: 'trial-3',
    trialId: 'CLN-003',
    studyName: 'Diabetes Intervention Study',
    therapeuticArea: 'Endocrinology',
    principalInvestigator: 'Dr. Priya Sharma',
    researchSites: 5,
    enrollmentPercent: 91,
    status: 'Recruiting',
  },
  {
    id: 'trial-4',
    trialId: 'CLN-004',
    studyName: 'Neurological Research Study',
    therapeuticArea: 'Neurology',
    principalInvestigator: 'Dr. Vikram Reddy',
    researchSites: 2,
    enrollmentPercent: 45,
    status: 'Under Review',
  },
  {
    id: 'trial-5',
    trialId: 'CLN-005',
    studyName: 'Respiratory Therapy Trial',
    therapeuticArea: 'Pulmonology',
    principalInvestigator: 'Dr. Ananya Iyer',
    researchSites: 3,
    enrollmentPercent: 57,
    status: 'Active',
  },
  {
    id: 'trial-6',
    trialId: 'CLN-006',
    studyName: 'Immunology Biomarker Study',
    therapeuticArea: 'Immunology',
    principalInvestigator: 'Dr. Rahul Verma',
    researchSites: 4,
    enrollmentPercent: 32,
    status: 'Recruiting',
  },
];

export const milestones: Milestone[] = [
  {
    id: 'ms-1',
    title: 'Site Initiation Visit',
    trialId: 'CLN-001',
    date: '2026-12-02',
    type: 'site-initiation',
  },
  {
    id: 'ms-2',
    title: 'Recruitment Target Review',
    trialId: 'CLN-002',
    date: '2026-12-05',
    type: 'recruitment',
  },
  {
    id: 'ms-3',
    title: 'Protocol Review Deadline',
    trialId: 'CLN-003',
    date: '2026-12-08',
    type: 'protocol',
  },
  {
    id: 'ms-4',
    title: 'Data Quality Review',
    trialId: 'CLN-004',
    date: '2026-12-12',
    type: 'data-quality',
  },
];

export const aiFindings: AIFinding[] = [
  {
    id: 'ai-1',
    message: '12 records flagged for missing required fields',
    severity: 'warning',
    count: 12,
  },
  {
    id: 'ai-2',
    message: '4 potential data inconsistencies awaiting human review',
    severity: 'critical',
    count: 4,
  },
  {
    id: 'ai-3',
    message: '3 upcoming compliance deadlines',
    severity: 'info',
    count: 3,
  },
];

export const recentActivity: ActivityFeedItem[] = [
  {
    id: 'act-1',
    actor: 'Sarah M.',
    role: 'Research Coordinator',
    action: 'Updated participant visit record for Study CLN-001',
    timestamp: '12 min ago',
  },
  {
    id: 'act-2',
    actor: 'James K.',
    role: 'Data Manager',
    action: 'Resolved data query #DQ-2847',
    timestamp: '34 min ago',
  },
  {
    id: 'act-3',
    actor: 'Dr. Meera R.',
    role: 'Principal Investigator',
    action: 'Reviewed protocol document v3.2',
    timestamp: '1 hr ago',
  },
  {
    id: 'act-4',
    actor: 'Priya L.',
    role: 'Regulatory Officer',
    action: 'Uploaded regulatory submission evidence',
    timestamp: '2 hr ago',
  },
  {
    id: 'act-5',
    actor: 'Arjun S.',
    role: 'Clinical Monitor',
    action: 'Completed monitoring visit at Site 004',
    timestamp: '3 hr ago',
  },
];
