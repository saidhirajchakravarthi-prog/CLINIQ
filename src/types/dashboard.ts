// View-model types retained for dashboard components and isolated fixtures.

export interface KPICard {
  id: string;
  title: string;
  value: string;
  subtitle: string;
  trend: string;
  trendDirection: 'up' | 'down' | 'neutral';
  icon: string;
}

export interface ClinicalTrial {
  id: string;
  trialId: string;
  studyName: string;
  therapeuticArea: string;
  principalInvestigator: string;
  researchSites: number;
  enrollmentPercent: number;
  status: 'Recruiting' | 'Active' | 'Under Review' | 'Completed' | 'On Hold';
}

export interface EnrollmentData {
  trialId: string;
  therapeuticArea: string;
  enrolled: number;
  target: number;
  percent: number;
}

export interface ActivityDataPoint {
  date: string;
  enrollment: number;
  visits: number;
  submissions: number;
}

export interface Milestone {
  id: string;
  title: string;
  trialId: string;
  date: string;
  type: 'site-initiation' | 'recruitment' | 'protocol' | 'data-quality';
}

export interface AIFinding {
  id: string;
  message: string;
  severity: 'info' | 'warning' | 'critical';
  count: number;
}

export interface ActivityFeedItem {
  id: string;
  actor: string;
  role: string;
  action: string;
  timestamp: string;
}

export interface NavItem {
  label: string;
  icon: string;
  path: string;
  group: string;
}

export type DateRange = '7d' | '30d' | '90d' | 'custom';
