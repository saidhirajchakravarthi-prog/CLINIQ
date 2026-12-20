import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface InventoryMetric {
  label: string;
  count: number;
  source: string;
}

export function SourceInventoryChart({ items, loading }: { items: InventoryMetric[]; loading: boolean }) {
  return (
    <section className="source-inventory-card" aria-labelledby="source-inventory-title">
      <header className="dashboard-card-heading">
        <div>
          <h2 id="source-inventory-title">Research activity</h2>
          <p>Current stored records · source-reported totals</p>
        </div>
        <span className="inventory-current-label">Current inventory</span>
      </header>

      {loading ? (
        <p className="dashboard-chart-empty">Loading source record counts…</p>
      ) : items.some((item) => item.count > 0) ? (
        <div className="source-inventory-chart" role="img" aria-label="Stored research record counts by source">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={items} layout="vertical" margin={{ top: 4, right: 12, bottom: 0, left: 2 }}>
              <CartesianGrid horizontal={false} stroke="#E6E5DE" strokeDasharray="3 4" />
              <XAxis
                type="number"
                axisLine={false}
                tickLine={false}
                tick={{ fill: '#78847C', fontSize: 10 }}
                allowDecimals={false}
              />
              <YAxis
                type="category"
                dataKey="label"
                axisLine={false}
                tickLine={false}
                width={120}
                tickMargin={7}
                tick={{ fill: '#52675A', fontSize: 10 }}
              />
              <Tooltip
                cursor={{ fill: 'rgba(230, 236, 229, 0.45)' }}
                contentStyle={{ border: '1px solid #E6E5DE', borderRadius: 4, fontSize: 11 }}
                formatter={(value, _name, item) => [
                  `${Number(value).toLocaleString()} records`,
                  item.payload.source,
                ]}
              />
              <Bar dataKey="count" fill="#244638" radius={[0, 4, 4, 0]} maxBarSize={17} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <p className="dashboard-chart-empty">No source records are currently reported.</p>
      )}
    </section>
  );
}
