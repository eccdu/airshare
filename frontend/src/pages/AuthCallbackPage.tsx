import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export function AuthCallbackPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { completeOAuthCallback } = useAuth();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const errParam = searchParams.get("error");
    if (errParam) {
      navigate(`/login?error=${encodeURIComponent(errParam)}`, { replace: true });
      return;
    }

    const code = searchParams.get("code");
    if (!code) {
      navigate("/login?error=missing_code", { replace: true });
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        await completeOAuthCallback(code);
        if (!cancelled) navigate("/drive/root", { replace: true });
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Authentication failed");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [completeOAuthCallback, navigate, searchParams]);

  return (
    <div
      style={{
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "var(--as-bg-app)",
        color: "var(--as-text-secondary)",
        padding: 24,
      }}
    >
      {error ? (
        <div style={{ textAlign: "center" }}>
          <p style={{ color: "var(--as-danger)", marginBottom: 12 }}>{error}</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => navigate("/login", { replace: true })}
          >
            Back to sign in
          </button>
        </div>
      ) : (
        <span>Completing Google sign-in…</span>
      )}
    </div>
  );
}
