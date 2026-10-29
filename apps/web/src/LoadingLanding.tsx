import { Component, Suspense, lazy, useEffect, useState, type ReactNode } from "react";
import "./loading-landing.css";

const RobotScene = lazy(() => import("./RobotScene"));

function RobotFallback() {
  return <div className="loading-robot-fallback" aria-hidden="true"><span /></div>;
}

class RobotBoundary extends Component<{children: ReactNode}, {failed: boolean}> {
  state = {failed: false};
  static getDerivedStateFromError() { return {failed: true}; }
  render() { return this.state.failed ? <RobotFallback /> : this.props.children; }
}

export function LoadingLanding({message = "Opening your workspace…", error = false, onRetry}: {message?: string; error?: boolean; onRetry?: () => void}) {
  const [reducedMotion, setReducedMotion] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(media.matches);
    update(); media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return <div className="loading-landing">
    <div className="landing-brand" aria-label="Talentor Agent OS"><span className="landing-brand-mark">T</span><span><strong>Talentor</strong><small>AGENT OS</small></span></div>
    <div className="landing-watermark" aria-hidden="true">TALENTOR</div>
    <div className="landing-robot" aria-hidden="true"><RobotBoundary><Suspense fallback={<RobotFallback />}><RobotScene reducedMotion={reducedMotion} /></Suspense></RobotBoundary></div>
    <div className="landing-ground" aria-hidden="true" />
    <div className="landing-status" role={error ? "alert" : "status"} aria-live="polite">
      <span className="landing-status-mark" aria-hidden="true" />
      <div><p className="landing-kicker">TALENTOR AGENT OS</p><h1>{error ? "Workspace unavailable" : "Recruitment, working together."}</h1><p className="landing-message">{message}</p>{onRetry && <button type="button" className="landing-retry" onClick={onRetry}>Retry connection</button>}</div>
    </div>
    <p className="landing-footer">Singapore · All industries · Human decisions</p>
  </div>;
}
