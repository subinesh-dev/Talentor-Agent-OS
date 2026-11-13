import "./loading-landing.css";
export function LoadingLanding({message = "Opening your workspace…", error = false, onRetry}: {message?: string; error?: boolean; onRetry?: () => void}) {
  return <div className="loading-landing">
    <div className="landing-brand" aria-label="Talentor Agent OS"><span className="landing-brand-mark">T</span><span><strong>Talentor</strong><small>AGENT OS</small></span></div>
    <div className="landing-watermark" aria-hidden="true">TALENTOR</div>
    <div className="landing-status" role={error ? "alert" : "status"} aria-live="polite">
      <span className="landing-status-mark" aria-hidden="true" />
      <div><p className="landing-kicker">TALENTOR AGENT OS</p><h1>{error ? "Workspace unavailable" : "Recruitment, working together."}</h1><p className="landing-message">{message}</p>{onRetry && <button type="button" className="landing-retry" onClick={onRetry}>Retry connection</button>}</div>
    </div>
    <p className="landing-footer">Singapore · All industries · Human decisions</p>
  </div>;
}

