import {
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router-dom';

type DistributionItem = { label: string; count: number };

const chartColors = ['#244638', '#64816C', '#D6C4A5', '#A8B9AC', '#C4AD88', '#52675A'];

function displayLabel(value: string) {
  return value.replaceAll('_', ' ').replace(/\bPHASE(\d)\b/gi, 'Phase $1');
}

export function ResearchAnalytics({
  status,
  phase,
  conditions,
  modalities,
  studyTotal,
  loading,
}: {
  status: DistributionItem[];
  phase: DistributionItem[];
  conditions: DistributionItem[];
  modalities: DistributionItem[];
  studyTotal: number | undefined;
  loading: boolean;
}) {
  const statusTotal = status.reduce((sum, item) => sum + item.count, 0);
  const chartData = status.map((item) => ({ ...item, label: displayLabel(item.label) }));
  const phaseData = phase.map((item) => ({ ...item, label: displayLabel(item.label) }));

  return (
    <section className="trials-overview-card" aria-labelledby="trials-overview-title">
      <header className="dashboard-card-heading">
        <div>
          <h2 id="trials-overview-title">Clinical Trials Overview</h2>
          <p>Live from ClinicalTrials.gov · stored registry metadata</p>
        </div>
        <Link to="/clinical-trials" className="dashboard-view-all">
          View all <ArrowUpRight size={13} />
        </Link>
      </header>

      {loading ? (
        <p className="dashboard-chart-empty">Loading registry distributions…</p>
      ) : (
      <div className="trials-overview-content">
        <div className="recruitment-chart-section">
          <div
            className="recruitment-donut"
            role="img"
            aria-label={`Recruitment status distribution across ${statusTotal.toLocaleString()} stored registry records.`}
          >
            {chartData.length ? (
              <>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={chartData}
                      dataKey="count"
                      nameKey="label"
                      innerRadius="69%"
                      outerRadius="94%"
                      paddingAngle={2}
                      stroke="none"
                      isAnimationActive={false}
                    >
                      {chartData.map((item, index) => (
                        <Cell key={item.label} fill={chartColors[index % chartColors.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        border: '1px solid #E6E5DE',
                        borderRadius: 4,
                        fontSize: 11,
                      }}
                      formatter={(value) => Number(value).toLocaleString()}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="recruitment-donut-center" aria-hidden="true">
                  <strong>{studyTotal === undefined ? '—' : studyTotal.toLocaleString()}</strong>
                  <span>Clinical trials</span>
                </div>
              </>
            ) : (
              <span className="recruitment-donut-empty">
                {studyTotal === undefined ? 'Unavailable' : 'No status data'}
              </span>
            )}
          </div>
          <ul className="recruitment-status-legend">
            {chartData.map((item, index) => (
              <li key={item.label}>
                <span style={{ backgroundColor: chartColors[index % chartColors.length] }} />
                <span>{item.label}</span>
                <strong>{item.count.toLocaleString()}</strong>
              </li>
            ))}
          </ul>
        </div>

        <div className="trial-phase-section">
          <div className="dashboard-chart-subheading">
            <h3>Study phase</h3>
            <span>Source-reported</span>
          </div>
          {phaseData.length ? (
            <div className="trial-phase-chart" role="img" aria-label="Clinical trial counts by reported study phase">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={phaseData} margin={{ top: 8, right: 4, bottom: 0, left: -18 }}>
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: '#78847C', fontSize: 9 }}
                    interval={0}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: '#78847C', fontSize: 9 }}
                    allowDecimals={false}
                    width={28}
                  />
                  <Tooltip
                    contentStyle={{ border: '1px solid #E6E5DE', borderRadius: 4, fontSize: 11 }}
                    formatter={(value) => [`${Number(value).toLocaleString()} studies`, 'Phase']}
                  />
                  <Bar dataKey="count" fill="#64816C" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="dashboard-chart-empty">
              {studyTotal === undefined ? 'Phase data is unavailable.' : 'No phase values were reported.'}
            </p>
          )}
        </div>
      </div>
      )}

      {!loading && <footer className="research-context-strip">
        <div>
          <span>Frequent reported conditions</span>
          <strong>{conditions.slice(0, 3).map((item) => `${item.label} (${item.count})`).join(' · ') || 'Not reported'}</strong>
        </div>
        <div>
          <span>TCIA modalities</span>
          <strong>{modalities.map((item) => `${item.label} (${item.count})`).join(' · ') || 'Not reported'}</strong>
        </div>
      </footer>}
    </section>
  );
}
