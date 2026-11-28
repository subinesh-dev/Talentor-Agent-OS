import "./loading-landing.css";
export function LoadingLanding({message = "Opening your workspace…", error = false, onRetry}: {message?: string; error?: boolean; onRetry?: () => void}) {
  return <div className="loading-landing">
    <div className="landing-brand" aria-label="Talentor Agent OS"><img className="landing-brand-mark landing-circle-logo" src={import.meta.env.BASE_URL + "favicon.png?v=3"} alt="" /><span><strong>Talentor</strong><small>AGENT OS</small></span></div>
    <div className="landing-watermark" aria-hidden="true">TALENTOR</div>
    <div className="landing-status" role={error ? "alert" : "status"} aria-live="polite">
      <span className="landing-status-mark" aria-hidden="true" />
      <div><p className="landing-kicker">TALENTOR AGENT OS</p><h1>{error ? "Workspace unavailable" : "Recruitment, working together."}</h1><p className="landing-message">{message}</p>{onRetry && <button type="button" className="landing-retry" onClick={onRetry}>Retry connection</button>}</div>
    </div>
    <p className="landing-footer">Singapore · All industries · Human decisions</p>
  </div>;
}


