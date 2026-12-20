import { useEffect, useState } from 'react';
import { Activity, ArrowRight, BookOpen, FlaskConical, ScanLine } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiGet } from '../lib/api';
import type { DashboardResponse } from '../lib/api';

type LandingMetrics = Pick<DashboardResponse['metrics'], 'registeredStudiesRetrieved' | 'publicationsRetrieved' | 'imagingCollectionsRetrieved'>;

function displayMetric(value: number | undefined, loading: boolean) {
  if (loading) return '—';
  return value === undefined ? 'Unavailable' : value.toLocaleString();
}

export function LandingPage() {
  const [metrics, setMetrics] = useState<LandingMetrics>();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    apiGet<DashboardResponse>('/dashboard/stats', controller.signal)
      .then((response) => setMetrics(response.metrics))
      .catch(() => setMetrics(undefined))
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  return (
    <div className="cliniq-landing">
      <div className="landing-atmosphere" aria-hidden="true" />

      <header className="landing-header">
        <Link to="/" className="landing-brand" aria-label="CLINIQ home">
          <svg viewBox="0 0 42 42" aria-hidden="true">
            <path d="M21 2.8 37.4 12.2v18.6L21 40.2 4.6 30.8V12.2L21 2.8Z" />
            <path d="m21 8.3 11.6 6.7v13.4L21 35.1 9.4 28.4V15L21 8.3Z" />
            <path d="M15.2 25.9V16.1L21 12.7l5.8 3.4v9.8L21 29.3l-5.8-3.4Z" />
            <circle cx="21" cy="21" r="2.6" />
          </svg>
          <span>CLINIQ</span>
        </Link>

        <nav className="landing-nav" aria-label="Main navigation">
          <a className="landing-nav-active" href="#overview">Overview</a>
          <Link to="/publications">Research</Link>
          <Link to="/clinical-trials">Trials</Link>
          <Link to="/ai-intelligence">Analytics</Link>
          <a href="#platform">About</a>
        </nav>

        <Link to="/dashboard" className="landing-dashboard-link">
          Access Dashboard <ArrowRight size={15} />
        </Link>
      </header>

      <main>
        <section id="overview" className="landing-hero" aria-labelledby="landing-title">
          <div className="landing-hero-copy">
            <p className="landing-eyebrow"><span /> Clinical research intelligence</p>
            <h1 id="landing-title">
              <span>Advanced</span>
              <span><em>Clinical</em> Intelligence</span>
            </h1>
            <p className="landing-subtitle">Real-time research. Real-world impact.</p>
            <div className="landing-actions">
              <Link to="/dashboard" className="landing-primary-action">
                Explore Platform <ArrowRight size={17} />
              </Link>
              <a className="landing-secondary-action" href="#platform">
                <span className="landing-play-mark">›</span> Learn More
              </a>
            </div>

            <div className="landing-metrics" aria-label="Research records from connected sources" aria-live="polite">
              <article>
                <FlaskConical aria-hidden="true" />
                <div><strong>{displayMetric(metrics?.registeredStudiesRetrieved, loading)}</strong><span>Clinical trials</span></div>
              </article>
              <article>
                <BookOpen aria-hidden="true" />
                <div><strong>{displayMetric(metrics?.publicationsRetrieved, loading)}</strong><span>Publications</span></div>
              </article>
              <article>
                <ScanLine aria-hidden="true" />
                <div><strong>{displayMetric(metrics?.imagingCollectionsRetrieved, loading)}</strong><span>Imaging collections</span></div>
              </article>
            </div>
          </div>

          <div className="landing-side-indicator" aria-hidden="true"><i /><span /><i /></div>
        </section>

        <section id="platform" className="landing-platform" aria-labelledby="platform-title">
          <div className="landing-platform-heading">
            <p className="landing-eyebrow"><span /> A connected research workspace</p>
            <h2 id="platform-title">Evidence, made <em>actionable.</em></h2>
            <p>Explore public study records, publications, imaging metadata, and source quality in one traceable workspace.</p>
          </div>
          <div className="landing-workflow-links">
            <Link to="/clinical-trials"><FlaskConical /><span><strong>Clinical trials</strong><small>Browse registry records and study status</small></span><ArrowRight /></Link>
            <Link to="/publications"><BookOpen /><span><strong>Research literature</strong><small>Review retrieved publication metadata</small></span><ArrowRight /></Link>
            <Link to="/imaging"><ScanLine /><span><strong>Imaging archive</strong><small>Explore collection and series metadata</small></span><ArrowRight /></Link>
            <Link to="/ai-intelligence"><Activity /><span><strong>Data intelligence</strong><small>Review source metadata quality findings</small></span><ArrowRight /></Link>
          </div>
          <footer className="landing-footer"><span>CLINIQ · Clinical Research Intelligence</span><Link to="/dashboard">Open workspace <ArrowRight size={13} /></Link></footer>
        </section>
      </main>
    </div>
  );
}
