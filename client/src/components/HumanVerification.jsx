import { useEffect, useRef, useState } from 'react';
import { ShieldCheck, RefreshCw } from 'lucide-react';
import { API_BASE } from '../api/client.js';

const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY;

export default function HumanVerification({ onChange }) {
  const widgetRef = useRef(null);
  const onChangeRef = useRef(onChange);
  const [challenge, setChallenge] = useState(null);
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(!SITE_KEY);
  onChangeRef.current = onChange;

  async function loadChallenge() {
    setLoading(true);
    setError('');
    setAnswer('');
    onChangeRef.current(null);
    try {
      const response = await fetch(`${API_BASE}/auth/human-challenge`, { credentials: 'include' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Could not load human check.');
      setChallenge(data);
    } catch (cause) {
      setError(cause.message);
    } finally { setLoading(false); }
  }

  useEffect(() => {
    if (!SITE_KEY) {
      loadChallenge();
      return undefined;
    }
    const scriptId = 'cloudflare-turnstile-script';
    let widgetId;
    let cancelled = false;
    const renderWidget = () => {
      if (cancelled || !widgetRef.current || !window.turnstile) return;
      widgetId = window.turnstile.render(widgetRef.current, {
        sitekey: SITE_KEY,
        callback: (token) => onChangeRef.current({ turnstileToken: token }),
        'expired-callback': () => onChangeRef.current(null),
        'error-callback': () => onChangeRef.current(null)
      });
    };
    let script = document.getElementById(scriptId);
    if (window.turnstile) renderWidget();
    else if (!script) {
      script = document.createElement('script');
      script.id = scriptId;
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.defer = true;
      script.addEventListener('load', renderWidget);
      document.head.appendChild(script);
    } else script.addEventListener('load', renderWidget);
    return () => {
      cancelled = true;
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
    };
  }, []);

  if (SITE_KEY) return <div className="human-check"><div ref={widgetRef} /><span><ShieldCheck size={14} /> Verify you are human to create an account.</span></div>;

  return <div className="human-check human-check-local">
    <div className="human-check-heading"><ShieldCheck size={15} /><strong>Human verification</strong><span>Quick check</span></div>
    {loading ? <span className="human-check-prompt">Loading challenge…</span> : challenge ? <>
      <label className="human-challenge-question" htmlFor="human-answer">{challenge.question}</label>
      <div className="human-answer-row"><input id="human-answer" type="number" inputMode="numeric" value={answer} onChange={(event) => { setAnswer(event.target.value); onChangeRef.current({ humanChallengeId: challenge.id, humanAnswer: event.target.value }); }} required /><button className="icon-button" type="button" title="Get a new check" onClick={loadChallenge}><RefreshCw size={15} /></button></div>
    </> : <span className="human-check-error">{error}</span>}
    <span className="human-check-caption">Configure Cloudflare Turnstile for production deployments.</span>
  </div>;
}

